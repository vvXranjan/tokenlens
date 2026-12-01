import { notFound } from "next/navigation";
import { connection } from "next/server";
import { runDetail, tryQuery } from "../../../src/db/queries";
import {
  LEAK_LABELS,
  SEGMENT_LABELS,
  formatDate,
  formatPercent,
  formatTokens,
  formatUsd,
  isUuid,
} from "../../../src/lib/format";
import { IncidentSignals } from "../../../src/lib/incident-signals";
import { wasteForRun } from "../../../src/lib/run-waste";

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const result = await tryQuery(() => runDetail(id));
  if ("error" in result) return <p className="error">{result.error}</p>;
  if (!result.data) notFound();

  const { run, requests, segments, incidents } = result.data;
  const waste = wasteForRun(requests, segments);
  const totalCost = requests.reduce((a, r) => a + r.costMicroUsd, 0);
  const segmentTotal = Object.values(waste.bySegment).reduce((a, b) => a + (b ?? 0), 0);

  return (
    <>
      <h1>Run {run.externalRunId ?? run.id.slice(0, 8)}</h1>
      <p className="sub">
        {run.agentName} · started {formatDate(run.startedAt)} ·{" "}
        <span className={`badge ${run.status.startsWith("stopped") ? "bad" : ""}`}>{run.status}</span>
      </p>

      <div className="tiles">
        <Tile label="Cost" value={formatUsd(totalCost)} />
        <Tile label="Requests" value={String(requests.length)} />
        <Tile label="Input tokens" value={formatTokens(waste.inputTokens)} />
        <Tile
          label="Cached input"
          value={waste.inputTokens > 0 ? formatPercent(waste.cachedInputTokens / waste.inputTokens) : "—"}
        />
      </div>

      {incidents.length > 0 && (
        <>
          <h2>Loop incidents</h2>
          {incidents.map((i) => (
            <div className="leak" key={i.id}>
              <div className="head">
                <span>{formatDate(i.createdAt)}</span>
              </div>
              <IncidentSignals detail={i.detail} />
            </div>
          ))}
        </>
      )}

      <h2>Waste report</h2>
      <p className="note">
        Token splits are estimates{waste.fullyCalibrated ? ", scaled to the provider's own input-token counts" : " (some calls had no provider usage, so they are not scaled)"}.
      </p>
      {waste.leaks.length === 0 ? (
        <p className="empty">No leaks found in this run.</p>
      ) : (
        waste.leaks.map((l) => (
          <div className="leak" key={l.kind}>
            <div className="head">
              <span>{LEAK_LABELS[l.kind] ?? l.kind}</span>
              <span>
                ~{formatTokens(l.tokens)} tokens · {formatPercent(l.shareOfInput)} of input
                {l.estimatedCostMicroUsd !== null && <> · ~{formatUsd(l.estimatedCostMicroUsd)}</>}
              </span>
            </div>
            <p>{l.advice}</p>
          </div>
        ))
      )}

      <h2>Where the input tokens went</h2>
      {segmentTotal === 0 ? (
        <p className="empty">No prompt segments recorded for this run.</p>
      ) : (
        <table>
          <tbody>
            {Object.entries(waste.bySegment)
              .sort(([, a], [, b]) => (b ?? 0) - (a ?? 0))
              .map(([type, tokens]) => (
                <tr key={type}>
                  <td>{SEGMENT_LABELS[type] ?? type}</td>
                  <td style={{ width: "45%" }}>
                    <div className="bar">
                      <span style={{ width: formatPercent((tokens ?? 0) / segmentTotal) }} />
                    </div>
                  </td>
                  <td className="num">~{formatTokens(tokens)}</td>
                  <td className="num">{formatPercent((tokens ?? 0) / segmentTotal)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      )}

      <h2>Requests</h2>
      <table>
        <thead>
          <tr>
            <th>Time</th>
            <th>Step</th>
            <th>Model</th>
            <th>Status</th>
            <th className="num">Input</th>
            <th className="num">Cached</th>
            <th className="num">Output</th>
            <th className="num">TTFT</th>
            <th className="num">Cost</th>
          </tr>
        </thead>
        <tbody>
          {requests.map((r) => (
            <tr key={r.id}>
              <td>{formatDate(r.createdAt)}</td>
              <td>{r.stepId ?? "—"}</td>
              <td>{r.model}</td>
              <td>
                <span className={`badge ${r.status === "ok" ? "" : "bad"}`}>{r.status}</span>
              </td>
              <td className="num">{formatTokens(r.providerInputTokens)}</td>
              <td className="num">{formatTokens(r.providerCachedInputTokens)}</td>
              <td className="num">{formatTokens(r.providerOutputTokens)}</td>
              <td className="num">{r.timeToFirstTokenMs === null ? "—" : `${r.timeToFirstTokenMs} ms`}</td>
              <td className="num">{r.priced ? formatUsd(r.costMicroUsd) : <span className="note">unpriced</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="tile">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
    </div>
  );
}
