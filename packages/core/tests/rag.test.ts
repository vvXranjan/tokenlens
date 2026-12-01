import { describe, expect, it } from "vitest";
import { contentWords, evaluateRag, extractChunks, splitSentences } from "../src/rag";
import { segmentPrompt } from "../src/segments";

const refundDoc = "Refunds are issued to the original payment method within 5 business days after the return is received.";
const shippingDoc = "Standard shipping takes 3 to 7 business days. Express shipping arrives in 1 to 2 days.";
const warrantyDoc = "All devices include a two year limited warranty covering manufacturing defects.";

describe("extractChunks", () => {
  it("reads <doc> tags with ids and messages named rag", () => {
    const chunks = extractChunks({
      messages: [
        { role: "system", content: `Answer from context.\n<doc id="r1">${refundDoc}</doc>\n<doc id='s1'>${shippingDoc}</doc>` },
        { role: "user", name: "retrieval", content: warrantyDoc },
        { role: "user", content: "How long do refunds take?" },
      ],
    });
    expect(chunks.map((c) => c.id)).toEqual(["r1", "s1", null]);
    expect(chunks[2]!.text).toBe(warrantyDoc);
  });

  it("finds nothing when retrieval is not marked", () => {
    expect(extractChunks({ messages: [{ role: "user", content: refundDoc }] })).toEqual([]);
  });
});

describe("evaluateRag", () => {
  const chunks = [
    { id: "r1", text: refundDoc },
    { id: "s1", text: shippingDoc },
    { id: "w1", text: warrantyDoc },
  ];

  it("marks chunks the answer drew on, and flags unsupported sentences", () => {
    const answer =
      "Refunds go back to the original payment method within 5 business days after we receive the return. " +
      "You will also get a free gift card for the inconvenience caused.";
    const r = evaluateRag(chunks, answer);
    expect(r.chunks.map((c) => [c.id, c.used])).toEqual([
      ["r1", true],
      ["s1", false],
      ["w1", false],
    ]);
    expect(r).toMatchObject({ usedChunks: 1, answerSentences: 2, passSentences: 1, flagSentences: 1 });
  });

  it("handles an empty answer or no chunks", () => {
    expect(evaluateRag(chunks, "")).toMatchObject({ usedChunks: 0, answerSentences: 0 });
    expect(evaluateRag([], "Refunds take five business days to arrive back.")).toMatchObject({ passSentences: 0, flagSentences: 1 });
  });
});

describe("text helpers", () => {
  it("drops stop words and short tokens", () => {
    expect([...contentWords("The refund is in 5 days, OK?")]).toEqual(["refund", "days", "ok"]);
  });

  it("keeps only sentences with real content", () => {
    expect(splitSentences("Sure! Refunds take five business days. Thanks.")).toEqual(["Refunds take five business days."]);
  });
});

describe("segmentPrompt with retrieval", () => {
  it("counts marked retrieval as rag_chunk, not system or history", () => {
    const segs = segmentPrompt({
      messages: [
        { role: "system", content: `Be brief. <doc id="a">${refundDoc}</doc>` },
        { role: "user", name: "rag", content: warrantyDoc },
        { role: "user", content: "Question?" },
      ],
    });
    const rag = segs.find((s) => s.type === "rag_chunk")!;
    expect(rag.text).toContain("Refunds are issued");
    expect(rag.text).toContain("two year limited warranty");
    expect(segs.find((s) => s.type === "system")!.text).toBe("Be brief.");
  });
});
