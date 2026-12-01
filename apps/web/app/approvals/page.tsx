import { desc, eq } from "drizzle-orm";
import Link from "next/link";
import { connection } from "next/server";
import { getDb } from "../../src/db/client";
import { tryQuery } from "../../src/db/queries";
import { approvals, runs } from "../../src/db/schema";
import { formatDate, formatUsd } from "../../src/lib/format";
import { approve, deny } from "./actions";

export default async function ApprovalsPage() {
  await connection();
  const result = await tryQuery(() =>
    getDb()
      .select({
        id: approvals.id,
        status: approvals.status,
        spent: approvals.spentMicroUsd,
        threshold: approvals.thresholdMicroUsd,
        decidedBy: approvals.decidedBy,
        createdAt: approvals.createdAt,
        decidedAt: approvals.decidedAt,
        runId: runs.id,
        externalRunId: runs.externalRunId,
        agentName: runs.agentName,
      })
      .from(approvals)
      .innerJoin(runs, eq(runs.id, approvals.runId))
      .orderBy(desc(approvals.createdAt))
      .limit(100),
  );

  return (
    <>
      <h1>Approvals</h1>
      <p className="sub">
        Runs that crossed their approval threshold wait here. Approve to let the run continue (its hard budget still applies), or deny to stop it.
        The agent must retry its call after you decide.
      </p>
      {"error" in result ? (
        <p className="error">{result.error}</p>
      ) : result.data.length === 0 ? (
        <p className="empty">Nothing waiting for approval.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Requested</th>
              <th>Run</th>
              <th>Agent</th>
              <th className="num">Spent</th>
              <th className="num">Threshold</th>
              <th>Decision</th>
            </tr>
          </thead>
          <tbody>
            {result.data.map((a) => (
              <tr key={a.id}>
                <td>{formatDate(a.createdAt)}</td>
                <td>
                  <Link href={`/runs/${a.runId}`}>{a.externalRunId ?? a.runId.slice(0, 8)}</Link>
                </td>
                <td>{a.agentName}</td>
                <td className="num">{formatUsd(a.spent)}</td>
                <td className="num">{formatUsd(a.threshold)}</td>
                <td>
                  {a.status === "pending" ? (
                    <div className="actions">
                      <form action={approve}>
                        <input type="hidden" name="id" value={a.id} />
                        <button type="submit">Approve</button>
                      </form>
                      <form action={deny}>
                        <input type="hidden" name="id" value={a.id} />
                        <button type="submit" className="danger">Deny</button>
                      </form>
                    </div>
                  ) : (
                    <span className={`badge ${a.status === "denied" ? "bad" : ""}`}>
                      {a.status} by {a.decidedBy ?? "?"}
                      {a.decidedAt && ` · ${formatDate(a.decidedAt)}`}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
