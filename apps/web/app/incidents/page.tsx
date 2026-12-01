import Link from "next/link";
import { connection } from "next/server";
import { recentIncidents, tryQuery } from "../../src/db/queries";
import { formatDate } from "../../src/lib/format";
import { IncidentSignals } from "../../src/lib/incident-signals";

export default async function IncidentsPage() {
  await connection();
  const result = await tryQuery(() => recentIncidents(50));

  return (
    <>
      <h1>Loop incidents</h1>
      <p className="sub">Runs the loop guard stopped (enforce) or flagged (monitor), with the repeated pattern.</p>
      {"error" in result ? (
        <p className="error">{result.error}</p>
      ) : result.data.length === 0 ? (
        <p className="empty">No loops caught yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Run</th>
              <th>Agent</th>
              <th>Action</th>
              <th>Pattern</th>
            </tr>
          </thead>
          <tbody>
            {result.data.map((i) => (
              <tr key={i.id}>
                <td>{formatDate(i.createdAt)}</td>
                <td>
                  <Link href={`/runs/${i.runId}`}>{i.externalRunId ?? i.runId.slice(0, 8)}</Link>
                </td>
                <td>{i.agentName}</td>
                <td>
                  <IncidentMode detail={i.detail} />
                </td>
                <td>
                  <IncidentSignals detail={i.detail} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

function IncidentMode({ detail }: { detail: unknown }) {
  const mode = (detail as { mode?: string } | null)?.mode;
  return mode === "monitor" ? <span className="badge">flagged</span> : <span className="badge bad">stopped</span>;
}
