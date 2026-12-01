import { describe, expect, it } from "vitest";
import { detectSecrets, secretKinds } from "../src/secrets";

// Fake values shaped like real secrets. None of these are real credentials.
const FAKE = {
  openai: "sk-proj-" + "a1B2c3D4e5F6g7H8i9J0kLmN",
  anthropic: "sk-ant-api03-" + "Zz9Yy8Xx7Ww6Vv5Uu4Tt3",
  aws: "AKIA" + "ABCDEFGHIJKLMNOP",
  github: "ghp_" + "a".repeat(36),
  slack: "xoxb-" + "1234567890-abcdef",
  google: "AIza" + "B".repeat(35),
  stripe: "sk_live_" + "c".repeat(24),
  jwt: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.abcdefghijklmnop",
};

describe("secretKinds", () => {
  it.each([
    ["openai_key", FAKE.openai],
    ["anthropic_key", FAKE.anthropic],
    ["aws_access_key", FAKE.aws],
    ["github_token", FAKE.github],
    ["slack_token", FAKE.slack],
    ["google_api_key", FAKE.google],
    ["stripe_secret_key", FAKE.stripe],
    ["jwt", FAKE.jwt],
    ["private_key", "-----BEGIN RSA PRIVATE KEY-----\nMIIE..."],
    ["db_url_with_password", "postgresql://app:hunter22@db.example.com/prod"],
    ["password_assignment", "password = 'correct-horse-battery'"],
  ])("finds %s", (kind, text) => {
    expect(secretKinds(`config: ${text} end`)).toContain(kind);
  });

  it("does not mistake an Anthropic key for an OpenAI key", () => {
    expect(secretKinds(FAKE.anthropic)).toEqual(["anthropic_key"]);
  });

  it("ignores ordinary text", () => {
    expect(secretKinds("Reset your password from the settings page. Use sk-learn for ML. postgres://localhost/db")).toEqual([]);
  });
});

describe("detectSecrets", () => {
  it("reports kind and location, never the value", () => {
    const findings = detectSecrets({
      messages: [
        { role: "system", content: "You are helpful." },
        { role: "user", content: `My key is ${FAKE.openai}, why does it fail?` },
        { role: "tool", tool_call_id: "x", content: `DATABASE_URL=postgresql://u:supersecret@h/db` },
      ],
    });
    expect(findings).toEqual([
      { kind: "openai_key", where: "user", count: 1 },
      { kind: "db_url_with_password", where: "tool_output", count: 1 },
    ]);
    expect(JSON.stringify(findings)).not.toContain("a1B2c3");
  });

  it("scans tool-call arguments and tool definitions", () => {
    const findings = detectSecrets({
      tools: [{ type: "function", function: { name: "x", description: `token ${FAKE.github}` } }],
      messages: [{ role: "assistant", content: null, tool_calls: [{ function: { name: "deploy", arguments: JSON.stringify({ key: FAKE.aws }) } }] }],
    });
    expect(findings.map((f) => `${f.kind}@${f.where}`).sort()).toEqual(["aws_access_key@assistant", "github_token@tools"]);
  });

  it("returns nothing for a clean prompt", () => {
    expect(detectSecrets({ messages: [{ role: "user", content: "hello" }] })).toEqual([]);
  });
});
