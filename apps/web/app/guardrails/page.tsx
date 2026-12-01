import { asc, eq } from "drizzle-orm";
import { connection } from "next/server";
import { getDb } from "../../src/db/client";
import { tryQuery } from "../../src/db/queries";
import { budgets, guardrailPolicies } from "../../src/db/schema";
import { formatUsd } from "../../src/lib/format";
import { deleteAgentBudget, deletePolicy, saveAgentBudget, savePolicy } from "./actions";

const usdField = (micro: number | null) => (micro === null ? "" : String(micro / 1_000_000));

export default async function GuardrailsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  await connection();
  const { error, saved } = await searchParams;
  const data = await tryQuery(async () => {
    const db = getDb();
    const [policies, agentBudgets] = await Promise.all([
      db.select().from(guardrailPolicies).orderBy(asc(guardrailPolicies.agentName)),
      db.select().from(budgets).where(eq(budgets.scope, "agent")).orderBy(asc(budgets.agentName)),
    ]);
    return { policies, agentBudgets };
  });

  return (
    <>
      <h1>Guardrails</h1>
      <p className="sub">
        Checked before every call is forwarded. Blocked calls get a structured error and never reach the provider.
        Changes apply within 30 seconds.
      </p>
      {error && <p className="error">{error}</p>}
      {saved && <p className="note">Saved.</p>}
      {"error" in data ? (
        <p className="error">{data.error}</p>
      ) : (
        <>
          <h2>Policies</h2>
          <p className="note">
            The <code>*</code> row is the default. An agent&apos;s own row overrides it field by field; empty fields fall back to the default.
            Budgets only count priced calls, and a run can overshoot by the one call in flight.
          </p>
          {data.data.policies.length > 0 && (
            <table>
              <thead>
                <tr>
                  <th>Agent</th>
                  <th className="num">Max steps / run</th>
                  <th className="num">Run budget</th>
                  <th className="num">Approval above</th>
                  <th>Allowed tools</th>
                  <th>Denied tools</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.data.policies.map((p) => (
                  <tr key={p.agentName}>
                    <td><code>{p.agentName}</code></td>
                    <td className="num">{p.maxStepsPerRun ?? "—"}</td>
                    <td className="num">{p.runBudgetMicroUsd === null ? "—" : formatUsd(p.runBudgetMicroUsd)}</td>
                    <td className="num">{p.approvalThresholdMicroUsd === null ? "—" : formatUsd(p.approvalThresholdMicroUsd)}</td>
                    <td>{p.toolAllowlist?.join(", ") ?? "any"}</td>
                    <td>{p.toolDenylist?.join(", ") ?? "—"}</td>
                    <td>
                      <form action={deletePolicy}>
                        <input type="hidden" name="agentName" value={p.agentName} />
                        <button type="submit">Delete</button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <form action={savePolicy} className="form">
            <h3>Add or update a policy</h3>
            <label>Agent name <input name="agentName" placeholder="* or an X-Agent-Name value" required /></label>
            <label>Max steps per run <input name="maxStepsPerRun" inputMode="numeric" placeholder="e.g. 40" /></label>
            <label>Run budget (USD) <input name="runBudget" inputMode="decimal" placeholder="e.g. 2.00" /></label>
            <label>Ask a human above (USD) <input name="approvalThreshold" inputMode="decimal" placeholder="e.g. 1.00" /></label>
            <label>Allowed tools (comma separated, empty = any) <input name="toolAllowlist" /></label>
            <label>Denied tools (comma separated) <input name="toolDenylist" placeholder="e.g. shell, delete_repo" /></label>
            <button type="submit">Save policy</button>
          </form>

          <h2>Agent budgets</h2>
          {data.data.agentBudgets.length > 0 && (
            <table>
              <thead>
                <tr>
                  <th>Agent</th>
                  <th className="num">Limit</th>
                  <th>Resets</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.data.agentBudgets.map((b) => (
                  <tr key={b.id}>
                    <td><code>{b.agentName}</code></td>
                    <td className="num">{formatUsd(b.limitMicroUsd)}</td>
                    <td>{b.period === "total" ? "never" : b.period === "daily" ? "daily (UTC)" : "monthly (UTC)"}</td>
                    <td>
                      <form action={deleteAgentBudget}>
                        <input type="hidden" name="agentName" value={b.agentName ?? ""} />
                        <button type="submit">Delete</button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <form action={saveAgentBudget} className="form">
            <h3>Add or update an agent budget</h3>
            <label>Agent name <input name="agentName" required /></label>
            <label>Limit (USD) <input name="limit" inputMode="decimal" required defaultValue={usdField(null)} /></label>
            <label>
              Resets
              <select name="period" defaultValue="daily">
                <option value="daily">daily (UTC)</option>
                <option value="monthly">monthly (UTC)</option>
                <option value="total">never</option>
              </select>
            </label>
            <button type="submit">Save budget</button>
          </form>
        </>
      )}
    </>
  );
}
