import { describe, expect, it } from "vitest";
import { parsePiStdoutLine } from "./parse-stdout.js";

const ts = "2026-12-23T00:00:00.000Z";
const line = (message: Record<string, unknown>) => JSON.stringify({ type: "message_end", message });

describe("parsePiStdoutLine message_end roles", () => {
  it("reports the prompt sent to the agent as a user entry, not agent output", () => {
    const out = parsePiStdoutLine(line({ role: "user", content: [{ type: "text", text: "## Paperclip Resume Delta\nbody" }] }), ts);
    expect(out).toEqual([{ kind: "user", ts, text: "## Paperclip Resume Delta\nbody" }]);
  });
  it("ignores an empty user message", () => {
    expect(parsePiStdoutLine(line({ role: "user", content: [] }), ts)).toEqual([]);
  });
  it("does not echo tool results as assistant text", () => {
    expect(parsePiStdoutLine(line({ role: "toolResult", content: [{ type: "text", text: "file body" }] }), ts)).toEqual([]);
  });
  it("still emits assistant text and thinking", () => {
    const out = parsePiStdoutLine(line({ role: "assistant", content: [{ type: "thinking", thinking: "hm" }, { type: "text", text: "hi" }] }), ts);
    expect(out).toEqual([{ kind: "thinking", ts, text: "hm" }, { kind: "assistant", ts, text: "hi" }]);
  });
  it("returns nothing when message_end carries no message", () => {
    expect(parsePiStdoutLine(JSON.stringify({ type: "message_end" }), ts)).toEqual([]);
  });
});
