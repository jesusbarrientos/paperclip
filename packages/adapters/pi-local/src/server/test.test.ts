import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetPiModelsCacheForTests } from "./models.js";
import { testEnvironment } from "./test.js";

// A fake `pi`: lists `router/auto` and answers the probe only when the agent dir it was given
// declares an extension (the way the real model-router extension makes `router/auto` exist).
const FAKE_PI = `#!/bin/sh
dir="\${PI_CODING_AGENT_DIR:-}"
has_ext=no
[ -n "$dir" ] && grep -q '"extensions"' "$dir/settings.json" 2>/dev/null && has_ext=yes
case "$1" in
  --list-models)
    echo "provider  model  context  max-out  thinking  images"
    echo "anthropic  claude-haiku-5-5  200K  64K  yes  yes"
    [ "$has_ext" = yes ] && echo "router  auto  200K  64K  yes  yes"
    echo "agentdir=$dir env_oauth=\${ANTHROPIC_OAUTH_TOKEN:-none}" >> "$FAKE_PI_LOG"
    exit 0;;
esac
echo "agentdir=$dir probe_ext=$has_ext oauth=\${ANTHROPIC_OAUTH_TOKEN:-none}" >> "$FAKE_PI_LOG"
if [ "$has_ext" = yes ]; then
  echo '{"type":"turn_end","message":{"role":"assistant","content":[{"type":"text","text":"hello"}]}}'
  exit 0
fi
echo 'Error: Unknown provider "router".' >&2
exit 1
`;

describe("pi_local environment test", () => {
  let root: string;
  let log: string;
  let savedAgentDir: string | undefined;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "pi-envtest-"));
    log = path.join(root, "calls.log");
    fs.writeFileSync(path.join(root, "pi"), FAKE_PI, { mode: 0o755 });
    fs.writeFileSync(log, "");
    process.env.FAKE_PI_LOG = log;
    savedAgentDir = process.env.PI_CODING_AGENT_DIR;
    delete process.env.PI_CODING_AGENT_DIR;
    resetPiModelsCacheForTests();
  });
  afterEach(() => {
    delete process.env.FAKE_PI_LOG;
    if (savedAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = savedAgentDir;
    fs.rmSync(root, { recursive: true, force: true });
  });

  const run = (config: Record<string, unknown>) =>
    testEnvironment({
      adapterType: "pi_local",
      config: { command: path.join(root, "pi"), cwd: root, ...config },
    });
  const calls = () => fs.readFileSync(log, "utf8");

  it("probes a router agent with its own extensions and removes the temporary agent dir", async () => {
    const result = await run({
      model: "router/auto",
      extensions: [path.join(root, "model-router")],
      agentFiles: { "agents-config.json": { modelRouter: {} } },
    });
    const codes = result.checks.map((c) => c.code);
    expect(codes).toContain("pi_model_configured");
    expect(codes).toContain("pi_hello_probe_passed");
    expect(result.status).toBe("pass");
    const dirs = [...calls().matchAll(/agentdir=(\S+)/g)].map((m) => m[1]);
    expect(dirs.length).toBeGreaterThan(0);
    expect(new Set(dirs).size).toBe(1);
    expect(fs.existsSync(dirs[0])).toBe(false);
    expect(path.dirname(path.dirname(dirs[0]!))).not.toBe(root);
  });

  it("maps a managed Anthropic subscription token for Pi and notes it", async () => {
    const result = await run({
      model: "anthropic/claude-haiku-5-5",
      managedAiConnection: { provider: "anthropic", method: "subscription" },
      env: { CLAUDE_CODE_OAUTH_TOKEN: "tok-123" },
    });
    expect(calls()).toContain("oauth=tok-123");
    expect(result.checks[0]).toMatchObject({ code: "pi_agent_dir_note", level: "info" });
    expect(JSON.stringify(result)).not.toContain("tok-123");
  });

  it("keeps probing as before when the agent has no extensions or managed connection", async () => {
    const result = await run({ model: "anthropic/claude-haiku-5-5" });
    expect(calls()).not.toMatch(/agentdir=\S/); // no managed dir was created
    expect(result.checks.map((c) => c.code)).not.toContain("pi_agent_dir_note");
  });

  it("still fails clearly when a router agent declares no extension", async () => {
    const result = await run({ model: "router/auto" });
    expect(result.checks.map((c) => c.code)).toContain("pi_model_not_found");
    expect(result.status).toBe("fail");
  });
});
