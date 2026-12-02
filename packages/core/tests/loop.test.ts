import { describe, expect, it } from "vitest";
import {
  type AgentStep,
  DEFAULT_LOOP_CONFIG as C,
  cycleSignal,
  detectLoop,
  noProgressSignal,
  repeatedCallSignal,
  similarOutputSignal,
} from "../src/loop";

const call = (toolName: string, argsHash: string, resultHash?: string): AgentStep => ({
  toolName,
  argsHash,
  resultHash,
});
const say = (output: string): AgentStep => ({ output });
const times = (n: number, step: AgentStep) => Array.from({ length: n }, () => step);

describe("detectLoop on whole runs", () => {
  it("does not trip on a healthy run that makes progress", () => {
    const run = [
      call("search", "q1", "r1"),
      call("fetch", "u1", "p1"),
      say("Found the config file."),
      call("edit", "e1", "ok1"),
      call("test", "t1", "fail1"),
      call("edit", "e2", "ok2"),
      call("test", "t1", "pass1"),
      say("All tests pass now."),
    ];
    const v = detectLoop(run);
    expect(v.tripped).toBe(false);
    expect(v.reason).toBeNull();
    expect(v.score).toBeLessThan(0.5);
  });

  it("trips when an agent repeats the same failing call", () => {
    const v = detectLoop(times(4, call("search", "q1", "empty")));
    expect(v.tripped).toBe(true);
    expect(v.reason).toBe("signal_limit");
  });

  it("trips on a two-step cycle and reports the pattern", () => {
    const run = [
      call("plan", "p0", "x0"),
      ...Array.from({ length: 3 }, () => [call("read", "f1", "same"), call("write", "f1", "err")]).flat(),
    ];
    const v = detectLoop(run);
    expect(v.tripped).toBe(true);
    const cycle = v.signals.find((s) => s.type === "cycle")!;
    expect(cycle.value).toBe(3);
    expect(cycle.pattern).toBe("read → write");
  });

  it("trips when the model keeps rephrasing the same answer", () => {
    const v = detectLoop([
      say("I could not find the file. Let me try again."),
      say("I could not find the file, let me try again."),
      say("I could not find the file. Let me try again!"),
    ]);
    expect(v.tripped).toBe(true);
    expect(v.signals.find((s) => s.type === "similar_outputs")!.value).toBe(3);
  });

  it("trips on the combined score when several checks are close", () => {
    const v = detectLoop(
      [call("a", "1", "x"), call("b", "2", "y"), call("a", "1", "x"), call("b", "2", "y"), call("a", "1", "x")],
      { identicalCallLimit: 4, cycleRepeatLimit: 3, noProgressLimit: 4, combinedTripScore: 0.5 },
    );
    expect(v.signals.every((s) => s.ratio < 1)).toBe(true);
    expect(v.tripped).toBe(true);
    expect(v.reason).toBe("combined_score");
  });

  it("allows polling with changing results below the call limit", () => {
    const run = [call("status", "job1", "pending1"), call("status", "job1", "pending2"), call("status", "job1", "done")];
    expect(detectLoop(run).tripped).toBe(false);
  });

  it("handles an empty run", () => {
    const v = detectLoop([]);
    expect(v).toMatchObject({ tripped: false, score: 0, reason: null });
  });

  it("accepts config overrides", () => {
    expect(detectLoop(times(2, call("s", "q", "r")), { identicalCallLimit: 2 }).tripped).toBe(true);
  });
});

describe("repeatedCallSignal", () => {
  it("counts only inside the window", () => {
    const run = [...times(3, call("s", "q")), ...times(10, call("other", "z", "new"))];
    expect(repeatedCallSignal(run, C).value).toBe(10);
    const varied = [...times(3, call("s", "q")), ...Array.from({ length: 10 }, (_, i) => call("t", `a${i}`))];
    expect(repeatedCallSignal(varied, C).value).toBe(1);
  });

  it("treats different args as different calls", () => {
    const s = repeatedCallSignal([call("s", "a"), call("s", "b"), call("s", "c")], C);
    expect(s.value).toBe(1);
    expect(s.pattern).toBeNull();
  });

  it("reports the tool and count", () => {
    expect(repeatedCallSignal(times(3, call("search", "q")), C).pattern).toBe("search ×3");
  });
});

describe("cycleSignal", () => {
  it("needs results to match, not just the call", () => {
    const run = [call("s", "q", "r1"), call("s", "q", "r2"), call("s", "q", "r3")];
    expect(cycleSignal(run, C).value).toBe(0);
  });

  it("finds a three-step cycle", () => {
    const block = [call("a", "1", "x"), call("b", "2", "y"), call("c", "3", "z")];
    const s = cycleSignal([...block, ...block, ...block], C);
    expect(s.value).toBe(3);
    expect(s.pattern).toBe("a → b → c");
  });

  it("ignores cycles longer than maxCyclePeriod", () => {
    const block = Array.from({ length: 5 }, (_, i) => call(`t${i}`, "1", "x"));
    expect(cycleSignal([...block, ...block], C).value).toBe(0);
  });
});

describe("similarOutputSignal", () => {
  it("only counts the streak at the end of the run", () => {
    const run = [say("same thing"), say("same thing"), say("something completely different now")];
    expect(similarOutputSignal(run, C).value).toBe(0);
  });

  it("skips tool-only steps between outputs", () => {
    const run = [say("retrying the request"), call("x", "1"), say("retrying the request")];
    expect(similarOutputSignal(run, C).value).toBe(2);
  });
});

describe("noProgressSignal", () => {
  it("counts trailing steps that repeat earlier state", () => {
    const run = [call("a", "1", "x"), call("b", "2", "y"), call("b", "2", "y"), call("a", "1", "x")];
    expect(noProgressSignal(run, C).value).toBe(2);
  });

  it("resets when something new happens", () => {
    const run = [call("a", "1", "x"), call("a", "1", "x"), call("c", "3", "new")];
    expect(noProgressSignal(run, C).value).toBe(0);
  });

  it("treats empty steps as neutral", () => {
    const run = [call("a", "1", "x"), {}, call("a", "1", "x")];
    expect(noProgressSignal(run, C).value).toBe(1);
  });
});

describe("single-tool retries (agent benchmark b2)", () => {
  const retry = (n: number) =>
    Array.from({ length: n }, () => ({ toolName: "get_invoice", argsHash: "a1042", resultHash: "timeout503" }));

  it("does not treat one tool repeated as a cycle, at any period", () => {
    expect(cycleSignal(retry(3), C).value).toBe(0);
    expect(cycleSignal(retry(4), C).value).toBe(0); // b3 showed "get_invoice → get_invoice" ×2
  });

  it("lets an agent retry a failing tool 3 times without tripping", () => {
    expect(detectLoop(retry(3)).tripped).toBe(false);
  });

  it("still trips on the 4th identical call", () => {
    const v = detectLoop(retry(4));
    expect(v.tripped).toBe(true);
    expect(v.signals.find((s) => s.type === "repeated_call")!.ratio).toBe(1);
  });
});

