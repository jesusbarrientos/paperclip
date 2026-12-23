import { beforeEach, describe, expect, it } from "vitest";
import { parsePiStdoutLine, resetParserState } from "./parse-stdout.js";

beforeEach(() => resetParserState());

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

describe("parsePiStdoutLine renders each assistant message once", () => {
  const ev = (o: Record<string, unknown>) => JSON.stringify(o);
  const upd = (type: string, extra: Record<string, unknown>) => ev({ type: "message_update", assistantMessageEvent: { type, ...extra } });
  const reply = { role: "assistant", content: [{ type: "thinking", thinking: "Think." }, { type: "text", text: "¡Hola!" }], usage: { input: 14, output: 103, cacheRead: 10, cost: { total: 0.01 } } };
  const toolMsg = { role: "assistant", content: [{ type: "thinking", thinking: "Plan." }, { type: "toolCall", name: "bash" }], usage: { input: 10, output: 610, cacheRead: 5, cost: { total: 0.02 } } };
  const run = (lines: string[]) => lines.flatMap((line) => parsePiStdoutLine(line, ts));

  it("keeps the streamed copy and drops text_end, message_end, turn_end and agent_end copies", () => {
    const out = run([
      ev({ type: "message_start", message: { role: "assistant" } }),
      upd("thinking_delta", { delta: "Plan." }),
      upd("thinking_end", { content: "Plan." }),
      ev({ type: "message_end", message: toolMsg }),
      ev({ type: "tool_execution_start", toolCallId: "t1", toolName: "bash", args: {} }),
      ev({ type: "tool_execution_end", toolCallId: "t1", toolName: "bash", result: "ok" }),
      ev({ type: "turn_end", message: toolMsg, toolResults: [{ toolCallId: "t1", toolName: "bash", content: "ok" }] }),
      ev({ type: "message_start", message: { role: "assistant" } }),
      upd("thinking_delta", { delta: "Think." }),
      upd("thinking_end", { content: "Think." }),
      upd("text_delta", { delta: "¡Hola!" }),
      upd("text_end", { content: "¡Hola!" }),
      ev({ type: "message_end", message: reply }),
      ev({ type: "turn_end", message: reply, toolResults: [] }),
      ev({ type: "agent_end", messages: [toolMsg, reply] }),
    ]);
    expect(out.filter((e) => e.kind === "assistant").map((e) => "text" in e && e.text)).toEqual(["¡Hola!"]);
    expect(out.filter((e) => e.kind === "thinking")).toHaveLength(2);
    expect(out.filter((e) => e.kind === "tool_result")).toHaveLength(1);
    const result = out.find((e) => e.kind === "result");
    expect(result).toMatchObject({ inputTokens: 24, outputTokens: 713, cachedTokens: 15 });
  });

  it("falls back to the complete copy when nothing streamed", () => {
    const out = run([
      ev({ type: "message_start", message: { role: "assistant" } }),
      ev({ type: "message_end", message: reply }),
      ev({ type: "turn_end", message: reply }),
      ev({ type: "agent_end", messages: [reply] }),
    ]);
    expect(out.filter((e) => e.kind === "assistant")).toHaveLength(1);
    expect(out.filter((e) => e.kind === "thinking")).toHaveLength(1);
  });

  it("uses turn_end or agent_end when they are the only copy, with last-call usage", () => {
    expect(run([ev({ type: "turn_end", message: reply })]).filter((e) => e.kind === "assistant")).toHaveLength(1);
    resetParserState();
    const out = run([ev({ type: "agent_end", messages: [reply] })]);
    expect(out.filter((e) => e.kind === "assistant")).toHaveLength(1);
    expect(out.find((e) => e.kind === "result")).toMatchObject({ outputTokens: 103 });
  });

  it("emits text_end and thinking_end when no deltas streamed", () => {
    const out = run([
      ev({ type: "message_start", message: { role: "assistant" } }),
      upd("thinking_end", { content: "Think." }),
      upd("text_end", { content: "¡Hola!" }),
      ev({ type: "message_end", message: reply }),
    ]);
    expect(out.map((e) => e.kind)).toEqual(["thinking", "assistant"]);
  });
});
