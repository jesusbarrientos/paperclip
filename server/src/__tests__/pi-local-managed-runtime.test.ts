import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execute } from "@paperclipai/adapter-pi-local/server";

/**
 * A fake `pi` that records what a real Pi would read at startup: its argv, the
 * environment variables Paperclip controls, and the contents of its agent dir.
 */
async function writeRecorderPi(commandPath: string, snapshotPath: string): Promise<void> {
  const script = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
if (process.argv.includes("--list-models")) {
  console.log("provider  model");
  console.log("anthropic  claude-sonnet-4-5");
  console.log("router  auto");
  process.exit(0);
}
const dir = process.env.PI_CODING_AGENT_DIR || "";
const readJson = (name) => { try { return JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")); } catch { return null; } };
const list = (name) => { try { return fs.readdirSync(path.join(dir, name)).sort(); } catch { return null; } };
fs.writeFileSync(${JSON.stringify(snapshotPath)}, JSON.stringify({
  argv: process.argv.slice(2),
  agentDir: dir,
  entries: list("") ,
  mcp: readJson("mcp.json"),
  settings: readJson("settings.json"),
  agentsConfig: readJson("agents-config.json"),
  skills: list("skills"),
  hasAuth: fs.existsSync(path.join(dir, "auth.json")),
  env: {
    ANTHROPIC_OAUTH_TOKEN: process.env.ANTHROPIC_OAUTH_TOKEN,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
    CLAUDE_CODE_OAUTH_TOKEN: process.env.CLAUDE_CODE_OAUTH_TOKEN,
  },
}));
console.log(JSON.stringify({ type: "agent_start" }));
console.log(JSON.stringify({ type: "turn_end", message: { role: "assistant", content: "done" }, toolResults: [] }));
console.log(JSON.stringify({ type: "agent_end", messages: [] }));
`;
  await fs.writeFile(commandPath, script, "utf8");
  await fs.chmod(commandPath, 0o755);
}

type Snapshot = {
  argv: string[];
  agentDir: string;
  entries: string[];
  mcp: { mcpServers: Record<string, { url: string; headers: Record<string, string> }> };
  settings: Record<string, unknown>;
  agentsConfig: Record<string, unknown> | null;
  skills: string[];
  hasAuth: boolean;
  env: Record<string, string | undefined>;
};

describe("pi_local managed runtime", () => {
  let root: string;
  let workspace: string;
  let commandPath: string;
  let snapshotPath: string;
  let skillDir: string;
  let previousHome: string | undefined;
  let previousPaperclipHome: string | undefined;
  let previousPiDir: string | undefined;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "paperclip-pi-managed-"));
    workspace = path.join(root, "workspace");
    commandPath = path.join(root, "pi");
    snapshotPath = path.join(root, "snapshot.json");
    skillDir = path.join(root, "skills", "demo-skill");
    await fs.mkdir(workspace, { recursive: true });
    await fs.mkdir(skillDir, { recursive: true });
    await fs.writeFile(path.join(skillDir, "SKILL.md"), "# demo-skill\n", "utf8");
    await writeRecorderPi(commandPath, snapshotPath);
    previousHome = process.env.HOME;
    previousPaperclipHome = process.env.PAPERCLIP_HOME;
    previousPiDir = process.env.PI_CODING_AGENT_DIR;
    process.env.HOME = root;
    process.env.PAPERCLIP_HOME = path.join(root, "paperclip-home");
    delete process.env.PI_CODING_AGENT_DIR;
  });

  afterEach(async () => {
    for (const [key, value] of [
      ["HOME", previousHome],
      ["PAPERCLIP_HOME", previousPaperclipHome],
      ["PI_CODING_AGENT_DIR", previousPiDir],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await fs.rm(root, { recursive: true, force: true });
  });

  async function run(
    config: Record<string, unknown>,
    options: {
      runtimeMcp?: Parameters<typeof execute>[0]["runtimeMcp"];
      onLog?: Parameters<typeof execute>[0]["onLog"];
    } = {},
  ) {
    const result = await execute({
      runId: "run-managed-1",
      agent: { id: "agent-managed", name: "Pi Agent", adapterType: "pi_local", adapterConfig: {} },
      runtime: { sessionId: null, sessionParams: null, sessionDisplayId: null, taskKey: null },
      config: {
        command: commandPath,
        cwd: workspace,
        model: "anthropic/claude-sonnet-4-5",
        promptTemplate: "Keep working.",
        paperclipRuntimeSkills: [{ key: "demo-skill", runtimeName: "demo-skill", source: skillDir }],
        paperclipSkillSync: { desiredSkills: ["demo-skill"] },
        ...config,
      },
      context: {},
      authToken: "run-jwt-token",
      runtimeMcp: options.runtimeMcp,
      onLog: options.onLog ?? (async () => {}),
    });
    const snapshot = JSON.parse(await fs.readFile(snapshotPath, "utf8")) as Snapshot;
    return { result, snapshot };
  }

  const runtimeMcp = {
    getServers: () => [
      { name: "Paperclip projects", url: "https://paperclip.test/api/mcp/project-tools", token: "mcp-run-token", connectionId: "paperclip-project-tools" },
      { name: "Paperclip connections", url: "https://paperclip.test/mcp/runtime", token: "tools-token", connectionId: "paperclip-runtime-tools" },
    ],
  };

  it("gives the run the Paperclip-managed MCP servers and declares their tools", async () => {
    const { result, snapshot } = await run({}, { runtimeMcp });

    expect(result.exitCode).toBe(0);
    expect(Object.keys(snapshot.mcp.mcpServers).sort()).toEqual(["paperclip-connections", "paperclip-projects"]);
    expect(snapshot.mcp.mcpServers["paperclip-projects"]).toMatchObject({
      url: "https://paperclip.test/api/mcp/project-tools",
      headers: { Authorization: "Bearer mcp-run-token" },
    });
    const tools = snapshot.argv[snapshot.argv.indexOf("--tools") + 1];
    expect(tools).toBe(
      "read,bash,edit,write,grep,find,ls,mcp__paperclip_projects__*,mcp__paperclip_connections__*",
    );
  });

  it("isolates skills per agent and never touches the host Pi skills home", async () => {
    const { snapshot } = await run({}, { runtimeMcp });

    expect(snapshot.skills).toEqual(["demo-skill"]);
    expect(snapshot.argv).toContain("--no-skills");
    expect(snapshot.argv[snapshot.argv.indexOf("--skill") + 1]).toBe(path.join(snapshot.agentDir, "skills"));
    await expect(fs.lstat(path.join(root, ".pi"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("writes the agent's extensions and their config into the run's agent dir", async () => {
    const { snapshot } = await run({
      extensions: ["/opt/agents/model-router"],
      piSettings: { defaultThinkingLevel: "medium" },
      agentFiles: { "agents-config.json": { modelRouter: { planThenExecute: true } } },
      model: "router/auto",
    });

    expect(snapshot.settings).toEqual({ defaultThinkingLevel: "medium", extensions: ["/opt/agents/model-router"] });
    expect(snapshot.agentsConfig).toEqual({ modelRouter: { planThenExecute: true } });
    expect(snapshot.argv).toEqual(expect.arrayContaining(["--provider", "router", "--model", "auto"]));
  });

  it("removes the run's agent dir (and its MCP tokens) when the run ends", async () => {
    const { snapshot } = await run({}, { runtimeMcp });
    await expect(fs.stat(snapshot.agentDir)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("reuses the operator's Pi login without a managed AI connection", async () => {
    const hostAgentDir = path.join(root, "host-agent");
    await fs.mkdir(hostAgentDir, { recursive: true });
    await fs.writeFile(path.join(hostAgentDir, "auth.json"), "{}");

    const { snapshot } = await run({ env: { PI_CODING_AGENT_DIR: hostAgentDir } });
    expect(snapshot.hasAuth).toBe(true);
    expect(snapshot.agentDir).not.toBe(hostAgentDir);
  });

  it("uses the managed AI connection's credential instead of host credentials", async () => {
    const hostAgentDir = path.join(root, "host-agent");
    await fs.mkdir(hostAgentDir, { recursive: true });
    await fs.writeFile(path.join(hostAgentDir, "auth.json"), "{}");

    const { snapshot } = await run({
      env: {
        PI_CODING_AGENT_DIR: hostAgentDir,
        ANTHROPIC_API_KEY: "",
        CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat-managed",
      },
      managedAiConnection: { provider: "anthropic", method: "subscription", mode: "responsible_user" },
    });

    expect(snapshot.hasAuth).toBe(false);
    expect(snapshot.env.ANTHROPIC_OAUTH_TOKEN).toBe("sk-ant-oat-managed");
    expect(snapshot.env.ANTHROPIC_API_KEY).toBe("");
  });

  it("skips a desired skill whose files are unavailable and warns instead of mounting a dangling link", async () => {
    const logs: string[] = [];
    const { snapshot } = await run(
      {
        paperclipRuntimeSkills: [
          { key: "demo-skill", runtimeName: "demo-skill", source: skillDir },
          { key: "gone-skill", runtimeName: "gone-skill", source: path.join(root, "gone"), sourceStatus: "missing" },
        ],
        paperclipSkillSync: { desiredSkills: ["demo-skill", "gone-skill"] },
      },
      { onLog: async (_stream, chunk) => void logs.push(chunk) },
    );

    expect(snapshot.skills).toEqual(["demo-skill"]);
    expect(logs.join("")).toContain('skill "gone-skill" is enabled for this agent but its files are unavailable');
  });

  it("runs router/auto on the managed connection alone, without host credentials or a second provider key", async () => {
    const hostAgentDir = path.join(root, "host-agent");
    await fs.mkdir(hostAgentDir, { recursive: true });
    await fs.writeFile(path.join(hostAgentDir, "auth.json"), "{}");

    const { result, snapshot } = await run({
      model: "router/auto",
      extensions: ["/opt/agents/model-router"],
      agentFiles: { "agents-config.json": { modelRouter: { classifier: "anthropic/claude-haiku-4-5" } } },
      env: { PI_CODING_AGENT_DIR: hostAgentDir, OPENROUTER_API_KEY: "", CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat-managed" },
      managedAiConnection: { provider: "anthropic", method: "subscription", mode: "responsible_user" },
    });

    expect(result.exitCode).toBe(0);
    expect(snapshot.argv).toEqual(expect.arrayContaining(["--provider", "router", "--model", "auto"]));
    expect(snapshot.hasAuth).toBe(false);
    expect(snapshot.env.ANTHROPIC_OAUTH_TOKEN).toBe("sk-ant-oat-managed");
    expect(snapshot.env.OPENROUTER_API_KEY).toBe("");
    expect(snapshot.agentsConfig).toEqual({ modelRouter: { classifier: "anthropic/claude-haiku-4-5" } });
  });

  it("keeps working when the agent declares no MCP servers or extensions", async () => {
    const { result, snapshot } = await run({});
    expect(result.exitCode).toBe(0);
    expect(snapshot.mcp).toEqual({ mcpServers: {} });
    expect(snapshot.argv[snapshot.argv.indexOf("--tools") + 1]).toBe("read,bash,edit,write,grep,find,ls");
  });
});
