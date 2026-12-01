import { notFound } from "next/navigation";
import { connection } from "next/server";
import { runDetail, tryQuery } from "../../../src/db/queries";
import {
  CACHE_ISSUE_LABELS,
  INCIDENT_LABELS,
  LEAK_LABELS,
  SEGMENT_LABELS,
  formatDate,
  formatPercent,
  formatTokens,
  formatUsd,
  isUuid,
} from "../../../src/lib/format";
import { IncidentSignals } from "../../../src/lib/incident-signals";
import { summarizeRag } from "../../../src/lib/rag-summary";
import { cacheForRun } from "../../../src/lib/run-cache";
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
  const cache = cacheForRun(requests, segments);
  const ragRows = requests.map((r) => r.ragFindings).filter((f) => f !== null);
  const rag = summarizeRag(ragRows);
  const totalCost = requests.reduce((a, r) => a + r.costMicroUsd, 0);
  const withReasoning = requests.filter((r) => r.providerReasoningTokens !== null);
  const reasoning = withReasoning.reduce((a, r) => a + (r.providerReasoningTokens ?? 0), 0);
  const reasoningOutput = withReasoning.reduce((a, r) => a + (r.providerOutputTokens ?? 0), 0);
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
          label="Reasoning share of output"
          value={reasoningOutput > 0 ? `${formatPercent(reasoning / reasoningOutput)} (${formatTokens(reasoning)})` : "—"}
        />
        <Tile
          label="Cached input"
          value={waste.inputTokens > 0 ? formatPercent(waste.cachedInputTokens / waste.inputTokens) : "—"}
        />
      </div>

      {incidents.length > 0 && (
        <>
          <h2>Incidents</h2>
          {incidents.map((i) => (
            <div className="leak" key={i.id}>
              <div className="head">
                <span>{INCIDENT_LABELS[i.type] ?? i.type}</span>
                <span className="note">{formatDate(i.createdAt)}</span>
              </div>
              <IncidentSignals detail={i.detail} type={i.type} />
            </div>
          ))}
        </>
      )}

      {ragRows.length > 0 && (
        <>
          <h2>Retrieval (RAG)</h2>
          <p className="note">
            {rag.unusedChunks} of {rag.chunks} retrieved chunks were not used by the answer (~{formatTokens(rag.unusedTokens)} tokens).{" "}
            {rag.flaggedSentences} of {rag.sentences} answer sentences had no supporting chunk (FLAG). Word-overlap check, not a judge.
          </p>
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

      <h2>Prompt cache</h2>
      <p className="note">
        Hit rate from the provider&apos;s own <code>cached_tokens</code>:{" "}
        <strong>{cache.hitRate === null ? "not reported" : formatPercent(cache.hitRate)}</strong>{" "}
        ({formatTokens(cache.cachedInputTokens)} of {formatTokens(cache.inputTokens)} input tokens). Caches only reuse an exact prompt prefix.
      </p>
      {cache.issues.length === 0 ? (
        <p className="empty">No cache-breaking patterns found.</p>
      ) : (
        cache.issues.map((i) => (
          <div className="leak" key={i.kind}>
            <div className="head">
              <span>{CACHE_ISSUE_LABELS[i.kind] ?? i.kind}</span>
              <span>{i.requests} call(s)</span>
            </div>
            <p>
              {i.detail} {i.advice}
            </p>
          </div>
        ))
      )}
      <details>
        <summary className="note">Suggested prompt layout (static first)</summary>
        <ol className="note">
          {cache.suggestedLayout.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
      </details>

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
            <th className="num">Reasoning</th>
            <th className="num">TTFT</th>
            <th>Semantic cache</th>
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
              <td className="num">{formatTokens(r.providerReasoningTokens)}</td>
              <td className="num">{r.timeToFirstTokenMs === null ? "—" : `${r.timeToFirstTokenMs} ms`}</td>
              <td>
                <SemanticCacheCell value={r.semanticCache} />
              </td>
              <td className="num">
                {r.priced ? formatUsd(r.costMicroUsd) : r.status === "ok" ? <span className="note">unpriced</span> : <span className="note">not billed</span>}
              </td>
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

function SemanticCacheCell({ value }: { value: unknown }) {
  const v = value as { status?: string; similarity?: number | null; reason?: string } | null;
  if (!v?.status) return <span className="note">—</span>;
  const sim = typeof v.similarity === "number" ? ` ${v.similarity.toFixed(3)}` : "";
  if (v.status === "hit") return <span className="badge">hit{sim}</span>;
  if (v.status === "miss") return <span className="note">miss{sim}</span>;
  return <span className="note" title={v.reason}>skipped</span>;
}

