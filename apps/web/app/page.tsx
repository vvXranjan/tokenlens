import Link from "next/link";
import { connection } from "next/server";
import { costByAgent, dailyUsage, overviewTotals, recentRuns, tryQuery } from "../src/db/queries";
import { fillDays } from "../src/lib/daily";
import { DailyChart } from "./daily-chart";
import { formatDate, formatPercent, formatTokens, formatUsd } from "../src/lib/format";

export default async function OverviewPage() {
  await connection();
  const [totals, agents, runs, daily] = await Promise.all([
    tryQuery(overviewTotals),
    tryQuery(costByAgent),
    tryQuery(() => recentRuns(25)),
    tryQuery(() => dailyUsage(14)),
  ]);

  if ("error" in totals) {
    return (
      <>
        <h1>Overview</h1>
        <p className="error">{totals.error}</p>
      </>
    );
  }
  const t = totals.data;

  return (
    <>
      <h1>Overview</h1>
      <p className="sub">Cost and tokens from the provider&apos;s own usage numbers.</p>

      <div className="tiles">
        <Tile label="Total cost" value={formatUsd(t.cost)} />
        <Tile label="Requests" value={t.requests.toLocaleString("en-US")} />
        <Tile label="Runs" value={t.runs.toLocaleString("en-US")} />
        <Tile label="Input tokens" value={formatTokens(t.inputTokens)} />
        <Tile
          label="Prompt cache hit rate"
          value={t.inputTokens > 0 ? formatPercent(t.cachedInputTokens / t.inputTokens) : "—"}
        />
        <Tile label="Output tokens" value={formatTokens(t.outputTokens)} />
        <Tile
          label="Reasoning share of output"
          value={t.outputWithReasoning > 0 ? formatPercent(t.reasoningTokens / t.outputWithReasoning) : "—"}
        />
        <Tile label="Loop incidents" value={t.loopIncidents.toLocaleString("en-US")} />
        <Tile label="Guardrail blocks" value={t.guardrailBlocks.toLocaleString("en-US")} />
        <Tile label="Secrets flagged" value={t.secretsFlagged.toLocaleString("en-US")} />
      </div>
      {t.rateLimited > 0 && (
        <p className="note">
          Requests include {t.rateLimited.toLocaleString("en-US")} rate-limited (429) responses: the client retried them and the
          provider did not bill them.
        </p>
      )}
      {t.unpriced > 0 && (
        <p className="note">
          {t.unpriced} successful request(s) have no verified price, so their cost counts as $0. Add the model to{" "}
          <code>src/proxy/pricing.ts</code>.
        </p>
      )}

      <h2>Input tokens per day</h2>
      {"error" in daily ? <p className="error">{daily.error}</p> : <DailyChart days={fillDays(daily.data, 14)} />}

      <h2>Cost by agent</h2>
      {"error" in agents ? (
        <p className="error">{agents.error}</p>
      ) : agents.data.length === 0 ? (
        <Empty />
      ) : (
        <table>
          <thead>
            <tr>
              <th>Agent</th>
              <th className="num">Requests</th>
              <th className="num">Input</th>
              <th className="num">Output</th>
              <th className="num">Cost</th>
            </tr>
          </thead>
          <tbody>
            {agents.data.map((a) => (
              <tr key={a.agentName}>
                <td>{a.agentName}</td>
                <td className="num">{a.requests}</td>
                <td className="num">{formatTokens(a.inputTokens)}</td>
                <td className="num">{formatTokens(a.outputTokens)}</td>
                <td className="num">
                  {formatUsd(a.cost)}
                  {a.unpriced > 0 && <span className="note"> ({a.unpriced} unpriced)</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2>Recent runs</h2>
      {"error" in runs ? (
        <p className="error">{runs.error}</p>
      ) : runs.data.length === 0 ? (
        <Empty />
      ) : (
        <table>
          <thead>
            <tr>
              <th>Run</th>
              <th>Agent</th>
              <th>Status</th>
              <th>Started</th>
              <th className="num">Requests</th>
              <th className="num">Input</th>
              <th className="num">Cost</th>
            </tr>
          </thead>
          <tbody>
            {runs.data.map((r) => (
              <tr key={r.id}>
                <td>
                  <Link href={`/runs/${r.id}`}>{r.externalRunId ?? r.id.slice(0, 8)}</Link>
                </td>
                <td>{r.agentName}</td>
                <td>
                  <span className={`badge ${r.status.startsWith("stopped") ? "bad" : ""}`}>{r.status}</span>
                </td>
                <td>{formatDate(r.startedAt)}</td>
                <td className="num">{r.requests}</td>
                <td className="num">{formatTokens(r.inputTokens)}</td>
                <td className="num">{formatUsd(r.cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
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

function Empty() {
  return (
    <p className="empty">
      No traffic yet. Point an agent&apos;s OpenAI base URL at <code>/api/v1</code> on this app.
    </p>
  );
}
