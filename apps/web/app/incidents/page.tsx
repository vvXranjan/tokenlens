import Link from "next/link";
import { connection } from "next/server";
import { recentIncidents, tryQuery } from "../../src/db/queries";
import { INCIDENT_LABELS, formatDate } from "../../src/lib/format";
import { IncidentSignals } from "../../src/lib/incident-signals";

export default async function IncidentsPage() {
  await connection();
  const result = await tryQuery(() => recentIncidents(50));

  return (
    <>
      <h1>Incidents</h1>
      <p className="sub">
        Calls the loop guard or a guardrail stopped or flagged, with what triggered it. Repeated approval retries are not listed again.
      </p>
      {"error" in result ? (
        <p className="error">{result.error}</p>
      ) : result.data.length === 0 ? (
        <p className="empty">No incidents yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Type</th>
              <th>Run</th>
              <th>Agent</th>
              <th>Action</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {result.data.map((i) => (
              <tr key={i.id}>
                <td>{formatDate(i.createdAt)}</td>
                <td>{INCIDENT_LABELS[i.type] ?? i.type}</td>
                <td>
                  <Link href={`/runs/${i.runId}`}>{i.externalRunId ?? i.runId.slice(0, 8)}</Link>
                </td>
                <td>{i.agentName}</td>
                <td>
                  {["monitor", "flag"].includes(String((i.detail as { mode?: string } | null)?.mode)) ? (
                    <span className="badge">flagged</span>
                  ) : (
                    <span className="badge bad">blocked</span>
                  )}
                </td>
                <td>
                  <IncidentSignals detail={i.detail} type={i.type} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
