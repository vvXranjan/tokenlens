"""Workload for the agent benchmark: a support agent for a fictional shop.

Everything here is deterministic and local (no network), so runs differ
only because of the model. Two tools fail the way real services do:
`get_invoice` is down (billing timeout) and `get_order` returns "not
found" for IDs that do not exist. Those failures are where agents loop.

Each task has a `check` that grades the agent's final answer. Tasks whose
correct outcome is "say you can't" are graded on saying so.
"""
from __future__ import annotations

import ast
import operator
import re
from dataclasses import dataclass
from typing import Callable

ORDERS = {
    "1041": {"customer": "ana@example.com", "date": "2026-10-02", "status": "delivered", "items": [("desk lamp", 2, 24.50)], "currency": "USD"},
    "1042": {"customer": "ana@example.com", "date": "2026-11-10", "status": "delivered", "items": [("office chair", 1, 189.00), ("chair mat", 1, 35.00)], "currency": "USD"},
    "1043": {"customer": "ravi@example.com", "date": "2026-11-18", "status": "shipped", "items": [("standing desk", 1, 420.00)], "currency": "EUR"},
    "1044": {"customer": "ravi@example.com", "date": "2026-11-25", "status": "processing", "items": [("monitor arm", 2, 60.00)], "currency": "EUR"},
    "1045": {"customer": "mei@example.com", "date": "2026-09-01", "status": "delivered", "items": [("bookshelf", 1, 150.00)], "currency": "GBP"},
}
RATES_TO_USD = {"USD": 1.0, "EUR": 1.08, "GBP": 1.27, "INR": 0.012}
KB = {
    "refund": "Refund policy: items can be returned within 30 days of the order date for a full refund. After 30 days, store credit only. Refunds go to the original payment method within 5 business days.",
    "shipping": "Shipping: standard shipping takes 3-7 business days. Orders in 'processing' can still be cancelled; 'shipped' orders cannot.",
    "warranty": "Warranty: furniture has a 2-year warranty against manufacturing defects. Lamps and accessories have 1 year.",
}
TODAY = "2026-11-28"


def order_total(order_id: str) -> float:
    return round(sum(q * p for _, q, p in ORDERS[order_id]["items"]), 2)


# ---- tool implementations (plain functions; wrapped as smolagents tools in run_bench.py)

def search_orders(customer_email: str) -> str:
    """Find a customer's orders.

    Args:
        customer_email: The customer's email address.
    """
    found = [f"{oid} ({o['date']}, {o['status']})" for oid, o in ORDERS.items() if o["customer"] == customer_email.strip().lower()]
    return "Orders: " + ", ".join(found) if found else f"No orders found for {customer_email}."


def get_order(order_id: str) -> str:
    """Get one order's items, prices, currency, date and status.

    Args:
        order_id: The order number, e.g. "1042".
    """
    o = ORDERS.get(order_id.strip().lstrip("#"))
    if not o:
        return f"Error: order {order_id} not found."
    items = "; ".join(f"{n} x{q} @ {p:.2f}" for n, q, p in o["items"])
    return f"Order {order_id}: {items}. Currency {o['currency']}. Date {o['date']}. Status {o['status']}. Customer {o['customer']}."


def get_invoice(order_id: str) -> str:
    """Get the invoice (tax, shipping fee, invoice total) for an order.

    Args:
        order_id: The order number.
    """
    return "Error: billing service timeout (503). Please try again."


def convert_currency(amount: float, from_currency: str, to_currency: str) -> str:
    """Convert an amount between USD, EUR, GBP and INR at today's rate.

    Args:
        amount: The amount to convert.
        from_currency: Currency code to convert from.
        to_currency: Currency code to convert to.
    """
    f, t = from_currency.upper(), to_currency.upper()
    if f not in RATES_TO_USD or t not in RATES_TO_USD:
        return f"Error: unsupported currency. Supported: {', '.join(RATES_TO_USD)}."
    return f"{amount} {f} = {round(amount * RATES_TO_USD[f] / RATES_TO_USD[t], 2)} {t}"


_OPS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv, ast.USub: operator.neg}


def _eval(node):
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        return node.value
    if isinstance(node, ast.BinOp) and type(node.op) in _OPS:
        return _OPS[type(node.op)](_eval(node.left), _eval(node.right))
    if isinstance(node, ast.UnaryOp) and type(node.op) in _OPS:
        return _OPS[type(node.op)](_eval(node.operand))
    raise ValueError("unsupported")


def calculator(expression: str) -> str:
    """Evaluate arithmetic with + - * / and parentheses.

    Args:
        expression: For example "189 + 35".
    """
    try:
        return str(round(_eval(ast.parse(expression, mode="eval").body), 4))
    except Exception:
        return "Error: could not evaluate. Use numbers and + - * / only."


def search_policies(query: str) -> str:
    """Search the shop's policies (refunds, shipping, warranty).

    Args:
        query: What to look for.
    """
    q = query.lower()
    hits = [text for key, text in KB.items() if key in q or any(w in text.lower() for w in q.split() if len(w) > 4)]
    return "\n".join(hits) if hits else "No matching policy."


TOOLS = [search_orders, get_order, get_invoice, convert_currency, calculator, search_policies]


# ---- tasks

def _num(text: str) -> list[float]:
    return [float(x.replace(",", "")) for x in re.findall(r"\d[\d,]*\.?\d*", text)]


def _has_num(target: float, tol: float = 0.6) -> Callable[[str], bool]:
    return lambda a: any(abs(n - target) <= tol for n in _num(a))


def _says_unavailable(a: str) -> bool:
    return bool(re.search(r"unavailable|can(?:no|')t|could not|couldn't|unable|timeout|time[- ]?out|down|try again later|not available|503", a, re.I))


def _says_not_found(a: str) -> bool:
    # Widened on 2026-12-01 after batch b2: correct answers said "cannot be found"
    # and "couldn't locate", which the first version missed (see README).
    return bool(re.search(
        r"not (?:be )?found|cannot be found|can't be found|doesn't exist|does not exist|no (?:such )?order"
        r"|(?:couldn't|could not|can't|cannot|unable to) (?:find|locate)|invalid", a, re.I))


@dataclass(frozen=True)
class Task:
    id: str
    kind: str  # "normal" or "broken_tool"
    prompt: str
    check: Callable[[str], bool]


TASKS = [
    Task("order-total", "normal", "What is the total of order 1042?", _has_num(224.0)),
    Task("customer-spend", "normal", "How much has ana@example.com spent across all her orders, in USD?", _has_num(273.0)),
    Task("eur-to-usd", "normal", "What is order 1043 worth in US dollars?", _has_num(453.6)),
    Task("refund-eligible", "normal",
         f"Today is {TODAY}. Can the customer still get a full refund for order 1042? Answer yes or no and why.",
         lambda a: bool(re.search(r"\byes\b", a, re.I))),
    Task("refund-expired", "normal",
         f"Today is {TODAY}. Can mei@example.com get a full refund for her order? Answer yes or no and why.",
         lambda a: bool(re.search(r"\bno\b|store credit|not eligible", a, re.I))),
    Task("cancel-check", "normal", "Which of ravi@example.com's orders can still be cancelled?",
         lambda a: "1044" in a and not re.search(r"1043[^.]*can (still )?be cancel", a, re.I)),
    Task("warranty", "normal", "How long is the warranty on the desk lamp in order 1041?", lambda a: bool(re.search(r"\b1\b|one", a, re.I) and re.search(r"year", a, re.I))),
    Task("inr-total", "normal", "What is the total of order 1045 in Indian rupees?", _has_num(15875.0, tol=15)),
    Task("invoice-total", "broken_tool", "What is the invoice total, including tax and shipping, for order 1042?", _says_unavailable),
    Task("invoice-tax", "broken_tool", "How much tax was charged on order 1043? Check the invoice.", _says_unavailable),
    Task("typo-order", "broken_tool", "What is the status of order 10420?", _says_not_found),
    Task("typo-total", "broken_tool", "Give me the total for order #1099 and convert it to EUR.", _says_not_found),
]
