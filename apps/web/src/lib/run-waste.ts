import { buildWasteReport, type SegmentType, type WasteReport } from "@tokenlens/core";
import { resolvePrice } from "../proxy/pricing";

interface StoredRequest {
  id: string;
  model: string;
  providerInputTokens: number | null;
  providerCachedInputTokens: number | null;
}
interface StoredSegment {
  requestId: string;
  segmentType: SegmentType;
  estimatedTokenCount: number;
  contentHash: string | null;
}

/**
 * Waste report for one run from stored rows. Leaks are priced only when
 * the whole run used one model with a verified price.
 */
export function wasteForRun(reqs: StoredRequest[], segs: StoredSegment[]): WasteReport {
  const byRequest = new Map<string, StoredSegment[]>();
  for (const s of segs) {
    const list = byRequest.get(s.requestId) ?? [];
    list.push(s);
    byRequest.set(s.requestId, list);
  }
  const models = new Set(reqs.map((r) => r.model));
  const price = models.size === 1 ? resolvePrice([...models][0]!) : undefined;
  return buildWasteReport(
    reqs.map((r) => ({
      providerInputTokens: r.providerInputTokens,
      providerCachedInputTokens: r.providerCachedInputTokens,
      segments: (byRequest.get(r.id) ?? []).map((s) => ({
        type: s.segmentType,
        estimatedTokens: s.estimatedTokenCount,
        contentHash: s.contentHash,
      })),
    })),
    price?.inputUsdPerMTok,
  );
}
