import Link from "next/link";
import { connection } from "next/server";
import { recentRagRequests, tryQuery } from "../../src/db/queries";
import { formatDate, formatPercent, formatTokens } from "../../src/lib/format";
import { asRagFindings, summarizeRag } from "../../src/lib/rag-summary";
import { RagOfflineResults } from "./offline-results";

export default async function RagPage() {
  await connection();
  const result = await tryQuery(() => recentRagRequests(200));

  return (
    <>
      <h1>RAG quality</h1>
      <p className="sub">
        For calls that mark retrieved context (<code>&lt;doc id=&quot;…&quot;&gt;…&lt;/doc&gt;</code> or a message named <code>rag</code>), the proxy
        checks which chunks the answer actually used and whether each answer sentence is supported by one. This is word-overlap attribution: a cheap,
        deterministic screen that misses paraphrased support, not a judge.
      </p>
      {"error" in result ? (
        <p className="error">{result.error}</p>
      ) : result.data.length === 0 ? (
        <p className="empty">No calls with marked retrieval yet.</p>
      ) : (
        <Live rows={result.data} />
      )}

      <h2>Offline retrieval evaluation</h2>
      <RagOfflineResults />
    </>
  );
}

function Live({ rows }: { rows: Awaited<ReturnType<typeof recentRagRequests>> }) {
  const s = summarizeRag(rows.map((r) => r.ragFindings));
  return (
    <>
      <div className="tiles">
        <Tile label="Calls with retrieval" value={String(s.requests)} />
        <Tile label="Chunks retrieved" value={String(s.chunks)} />
        <Tile label="Chunks not used" value={s.chunks ? formatPercent(s.unusedChunks / s.chunks) : "—"} />
        <Tile label="Tokens on unused chunks" value={`~${formatTokens(s.unusedTokens)}`} />
        <Tile label="Answer sentences flagged" value={s.sentences ? formatPercent(s.flaggedSentences / s.sentences) : "—"} />
      </div>
      <p className="note">Tokens are estimates (~4 characters per token). Last {rows.length} calls with retrieval.</p>
      <table>
        <thead>
          <tr>
            <th>When</th>
            <th>Agent</th>
            <th className="num">Chunks used</th>
            <th className="num">Unused tokens</th>
            <th className="num">Sentences PASS / FLAG</th>
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, 50).map((r) => {
            const f = asRagFindings(r.ragFindings);
            if (!f) return null;
            const unused = f.chunks.filter((c) => !c.used).reduce((a, c) => a + (c.estimatedTokens ?? 0), 0);
            return (
              <tr key={r.id}>
                <td>
                  <Link href={`/runs/${r.runId}`}>{formatDate(r.createdAt)}</Link>
                </td>
                <td>{r.agentName}</td>
                <td className="num">
                  {f.usedChunks}/{f.chunks.length}
                </td>
                <td className="num">~{formatTokens(unused)}</td>
                <td className="num">
                  {f.passSentences} / <span className={f.flagSentences > 0 ? "bad-text" : ""}>{f.flagSentences}</span>
                </td>
              </tr>
            );
          })}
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
