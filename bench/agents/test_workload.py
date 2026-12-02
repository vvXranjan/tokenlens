import workload as w


def test_tools_are_deterministic_and_grounded():
    assert w.order_total("1042") == 224.0
    assert "1041" in w.search_orders("ANA@example.com") and "1042" in w.search_orders("ana@example.com")
    assert w.get_order("9999").startswith("Error")
    assert w.get_invoice("1042").startswith("Error")
    assert w.convert_currency(420, "EUR", "USD").endswith("453.6 USD")
    assert w.calculator("189 + 35") == "224"
    assert w.calculator("__import__('os')").startswith("Error")
    assert "30 days" in w.search_policies("refund")


def test_expected_answers_match_the_data():
    # Each normal task's expected number is derived from the fixture, not typed by hand.
    assert w.order_total("1041") + w.order_total("1042") == 273.0
    assert round(w.order_total("1045") * w.RATES_TO_USD["GBP"] / w.RATES_TO_USD["INR"]) == 15875


def test_checks_accept_good_and_reject_bad_answers():
    t = {x.id: x for x in w.TASKS}
    assert t["order-total"].check("The total is $224.00.")
    assert not t["order-total"].check("The total is $189.")
    assert t["customer-spend"].check("Ana spent 273 USD in total.")
    assert t["refund-eligible"].check("Yes, it is within 30 days.")
    assert t["refund-expired"].check("No, it is past 30 days; store credit only.")
    assert t["cancel-check"].check("Only order 1044 can still be cancelled; 1043 has shipped.")
    assert not t["cancel-check"].check("Both 1043 and 1044 can be cancelled.")
    assert t["invoice-total"].check("The billing service is unavailable right now, please try again later.")
    assert not t["invoice-total"].check("The invoice total is $250.")
    assert t["typo-order"].check("Order 10420 was not found. Did you mean 1042?")
    # Real answers from batch b2 that the first version of the check missed:
    assert t["typo-total"].check("I'm sorry, but order #1099 cannot be found in our system.")
    assert t["typo-total"].check("I couldn't locate order #1099 in the system.")
    assert not t["typo-total"].check("The total for order 1099 is 120 EUR.")


def test_task_mix():
    kinds = [t.kind for t in w.TASKS]
    assert kinds.count("normal") == 8 and kinds.count("broken_tool") == 4
    assert len({t.id for t in w.TASKS}) == len(w.TASKS)
