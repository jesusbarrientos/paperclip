import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyManagedAiCredentialToPiEnv,
  buildPiMcpConfig,
  preparePiAgentDir,
  readPiExtensionConfig,
  resolveHostPiAgentDir,
  resolvePiRuntimeStateDir,
  resolvePiToolSelection,
} from "./agent-dir.js";

const tempDirs: string[] = [];
async function tempDir(prefix: string) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

const server = (name: string, connectionId: string, token = "tok") => ({
  name,
  url: `https://paperclip.test/mcp/${connectionId}`,
  token,
  connectionId,
});

const emptyExtensions = () => readPiExtensionConfig({});

describe("buildPiMcpConfig", () => {
  it("maps Paperclip servers to Pi HTTP entries with run-scoped bearer headers", () => {
    const config = buildPiMcpConfig([server("Paperclip projects", "c1", "secret-token")]);
    expect(config).toEqual({
      mcpServers: {
        "paperclip-projects": {
          url: "https://paperclip.test/mcp/c1",
          headers: { Authorization: "Bearer secret-token" },
          description: "Paperclip projects (managed by Paperclip)",
          exposure: "direct",
        },
      },
    });
  });

  it("keeps names valid and unique, treating - and _ as the same character", () => {
    const names = Object.keys(
      buildPiMcpConfig([
        server("GitHub (prod)", "aaaaaaaa-1"),
        server("github-prod", "bbbbbbbb-2"),
        server("github_prod", "bbbbbbbb-2"),
        server("!!!", "cccccccc-3"),
      ]).mcpServers,
    );
    expect(names).toHaveLength(4);
    expect(new Set(names.map((name) => name.replace(/-/g, "_"))).size).toBe(4);
    for (const name of names) expect(name).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(names).toContain("paperclip");
  });

  it("returns an empty server map when Paperclip manages none", () => {
    expect(buildPiMcpConfig([])).toEqual({ mcpServers: {} });
  });
});

describe("resolvePiToolSelection", () => {
  it("adds a glob per managed MCP server so --tools does not hide them", () => {
    expect(resolvePiToolSelection({ configuredTools: undefined, mcpServerNames: ["paperclip-projects", "github"] })).toBe(
      "read,bash,edit,write,grep,find,ls,mcp__paperclip_projects__*,mcp__github__*",
    );
  });

  it("keeps the built-in set when there are no MCP servers", () => {
    expect(resolvePiToolSelection({ configuredTools: "", mcpServerNames: [] })).toBe("read,bash,edit,write,grep,find,ls");
  });

  it("honours an explicit allowlist verbatim", () => {
    expect(resolvePiToolSelection({ configuredTools: " read,codemode ", mcpServerNames: ["x"] })).toBe("read,codemode");
  });
});

describe("readPiExtensionConfig", () => {
  it("reads extensions, packages, settings and agent files", () => {
    const parsed = readPiExtensionConfig({
      extensions: ["/opt/model-router", " ./local-ext "],
      packages: ["npm:@scope/pkg@1.0.0", { source: "git:github.com/a/b", extensions: [] }],
      piSettings: { defaultThinkingLevel: "high" },
      agentFiles: { "agents-config.json": { modelRouter: { planThenExecute: true } }, "NOTES.md": "hello" },
    });
    expect(parsed).toEqual({
      extensions: ["/opt/model-router", "./local-ext"],
      packages: ["npm:@scope/pkg@1.0.0", { source: "git:github.com/a/b", extensions: [] }],
      settings: { defaultThinkingLevel: "high" },
      agentFiles: { "agents-config.json": { modelRouter: { planThenExecute: true } }, "NOTES.md": "hello" },
      warnings: [],
    });
  });

  it("drops malformed values with a warning instead of failing the run", () => {
    const parsed = readPiExtensionConfig({
      extensions: ["ok", 3, ""],
      packages: [42, "npm:x"],
      piSettings: "nope",
      agentFiles: { "../escape.json": "x", "mcp.json": "{}", "auth.json": "{}", "good.json": 5, fine: "ok" },
    });
    expect(parsed.extensions).toEqual(["ok"]);
    expect(parsed.packages).toEqual(["npm:x"]);
    expect(parsed.settings).toEqual({});
    expect(parsed.agentFiles).toEqual({ fine: "ok" });
    expect(parsed.warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining("`extensions` entry"),
        expect.stringContaining("`packages` entry"),
        expect.stringContaining("`piSettings`"),
        expect.stringContaining('"../escape.json"'),
        expect.stringContaining('"mcp.json"'),
        expect.stringContaining('"auth.json"'),
        expect.stringContaining('"good.json"'),
      ]),
    );
  });

  it("warns when container fields have the wrong type", () => {
    const parsed = readPiExtensionConfig({ extensions: "x", packages: "y", agentFiles: [] });
    expect(parsed.warnings).toHaveLength(3);
    expect(parsed.extensions).toEqual([]);
    expect(parsed.packages).toEqual([]);
    expect(parsed.agentFiles).toEqual({});
  });
});

describe("preparePiAgentDir", () => {
  it("writes mcp.json, settings.json, skills and extension files into an isolated run dir", async () => {
    const stateDir = await tempDir("pi-state-");
    const skillSource = await tempDir("pi-skill-");
    await fs.writeFile(path.join(skillSource, "SKILL.md"), "# s\n");
    const host = await tempDir("pi-host-");
    await fs.writeFile(path.join(host, "auth.json"), "{}");

    const prepared = await preparePiAgentDir({
      stateDir,
      runId: "run/1",
      mcpServers: [server("Paperclip projects", "c1", "tok-1")],
      skills: [{ runtimeName: "demo", source: skillSource }],
      extensionConfig: readPiExtensionConfig({
        extensions: ["/opt/model-router"],
        packages: ["npm:x@1"],
        piSettings: { defaultThinkingLevel: "low" },
        agentFiles: { "agents-config.json": { modelRouter: {} }, "NOTES.md": "plain text" },
      }),
      hostCredentialsDir: host,
    });

    expect(prepared.agentDir).toBe(path.join(stateDir, "runs", "run_1", "agent"));
    expect(prepared.mcpServerNames).toEqual(["paperclip-projects"]);
    const mcp = JSON.parse(await fs.readFile(path.join(prepared.agentDir, "mcp.json"), "utf8"));
    expect(mcp.mcpServers["paperclip-projects"].headers.Authorization).toBe("Bearer tok-1");
    expect((await fs.stat(path.join(prepared.agentDir, "mcp.json"))).mode & 0o777).toBe(0o600);
    expect(JSON.parse(await fs.readFile(path.join(prepared.agentDir, "settings.json"), "utf8"))).toEqual({
      defaultThinkingLevel: "low",
      extensions: ["/opt/model-router"],
      packages: ["npm:x@1"],
    });
    expect(JSON.parse(await fs.readFile(path.join(prepared.agentDir, "agents-config.json"), "utf8"))).toEqual({ modelRouter: {} });
    expect(await fs.readFile(path.join(prepared.agentDir, "NOTES.md"), "utf8")).toBe("plain text");
    expect(await fs.readlink(path.join(prepared.skillsDir, "demo"))).toBe(skillSource);
    expect(await fs.readdir(prepared.skillsDir)).toEqual(["demo"]);
    expect(await fs.realpath(path.join(prepared.agentDir, "auth.json"))).toBe(await fs.realpath(path.join(host, "auth.json")));
    expect(await fs.readlink(path.join(prepared.agentDir, "git"))).toBe(path.join(stateDir, "cache", "git"));
    expect(prepared.notes.join("\n")).toContain("1 skill(s), 1 MCP server(s), 1 extension(s) and 1 package(s)");
    expect(prepared.notes.join("\n")).toContain("auth.json");

    await prepared.cleanup();
    await expect(fs.stat(path.dirname(prepared.agentDir))).rejects.toMatchObject({ code: "ENOENT" });
    // The package cache survives so extensions are not reinstalled on every run.
    expect((await fs.stat(path.join(stateDir, "cache", "git"))).isDirectory()).toBe(true);
  });

  it("does not link host credentials under a managed AI connection", async () => {
    const stateDir = await tempDir("pi-state-");
    const prepared = await preparePiAgentDir({
      stateDir,
      runId: "r",
      mcpServers: [],
      skills: [],
      extensionConfig: emptyExtensions(),
      hostCredentialsDir: null,
    });
    expect(await fs.readdir(prepared.agentDir)).not.toContain("auth.json");
    expect(await fs.readdir(prepared.agentDir)).not.toContain("models-store.json");
    expect(JSON.parse(await fs.readFile(path.join(prepared.agentDir, "mcp.json"), "utf8"))).toEqual({ mcpServers: {} });
    await prepared.cleanup();
  });

  it("notes when the host has no Pi credentials to reuse", async () => {
    const stateDir = await tempDir("pi-state-");
    const host = await tempDir("pi-host-");
    const prepared = await preparePiAgentDir({
      stateDir,
      runId: "r",
      mcpServers: [],
      skills: [],
      extensionConfig: emptyExtensions(),
      hostCredentialsDir: host,
    });
    expect(prepared.notes.join("\n")).toContain("No host Pi credentials found");
    await prepared.cleanup();
  });

  it("copies a models.json from custom providers", async () => {
    const stateDir = await tempDir("pi-state-");
    const src = await tempDir("pi-models-");
    await fs.writeFile(path.join(src, "models.json"), '{"providers":{}}');
    const prepared = await preparePiAgentDir({
      stateDir,
      runId: "r",
      mcpServers: [],
      skills: [],
      extensionConfig: emptyExtensions(),
      hostCredentialsDir: null,
      modelsJsonPath: path.join(src, "models.json"),
    });
    expect(await fs.readFile(path.join(prepared.agentDir, "models.json"), "utf8")).toBe('{"providers":{}}');
    await prepared.cleanup();
  });

  it("builds a self-contained dir for remote targets (no local symlinks)", async () => {
    const stateDir = await tempDir("pi-state-");
    const skillSource = await tempDir("pi-skill-");
    const host = await tempDir("pi-host-");
    await fs.writeFile(path.join(host, "auth.json"), "{}");
    const prepared = await preparePiAgentDir({
      stateDir,
      runId: "r",
      mcpServers: [server("a", "c1")],
      skills: [{ runtimeName: "demo", source: skillSource }],
      extensionConfig: emptyExtensions(),
      hostCredentialsDir: host,
      remote: true,
    });
    const entries = await fs.readdir(prepared.agentDir);
    expect(entries).toEqual(expect.arrayContaining(["mcp.json", "settings.json"]));
    expect(entries).not.toContain("auth.json");
    expect(entries).not.toContain("git");
    expect(await fs.readdir(prepared.skillsDir)).toEqual([]);
    expect(prepared.notes.join("\n")).toContain("0 skill(s)");
    await prepared.cleanup();
  });

  it("replaces a stale run dir with the same id", async () => {
    const stateDir = await tempDir("pi-state-");
    const stale = path.join(stateDir, "runs", "same", "agent");
    await fs.mkdir(stale, { recursive: true });
    await fs.writeFile(path.join(stale, "leftover.txt"), "x");
    const prepared = await preparePiAgentDir({
      stateDir,
      runId: "same",
      mcpServers: [],
      skills: [],
      extensionConfig: emptyExtensions(),
      hostCredentialsDir: null,
    });
    expect(await fs.readdir(prepared.agentDir)).not.toContain("leftover.txt");
    await prepared.cleanup();
  });

  it("removes the run dir when preparation fails", async () => {
    const stateDir = await tempDir("pi-state-");
    const missing = path.join(stateDir, "does-not-exist", "models.json");
    await expect(
      preparePiAgentDir({
        stateDir,
        runId: "boom",
        mcpServers: [],
        skills: [],
        extensionConfig: emptyExtensions(),
        hostCredentialsDir: null,
        modelsJsonPath: missing,
      }),
    ).rejects.toThrow();
    await expect(fs.stat(path.join(stateDir, "runs", "boom"))).rejects.toMatchObject({ code: "ENOENT" });
  });
});

describe("resolvePiRuntimeStateDir", () => {
  it("lives under the instance's agent state and sanitizes the agent id", () => {
    const dir = resolvePiRuntimeStateDir({ PAPERCLIP_HOME: "/data/pc", PAPERCLIP_INSTANCE_ID: "prod" }, "ag/../1");
    expect(dir).toBe("/data/pc/instances/prod/organization/agents/ag_.._1/pi-runtime");
  });
});

describe("resolveHostPiAgentDir", () => {
  it("prefers the agent's PI_CODING_AGENT_DIR, then the server's, then ~/.pi/agent", () => {
    expect(resolveHostPiAgentDir({ configuredEnv: { PI_CODING_AGENT_DIR: "/a" }, processEnv: { PI_CODING_AGENT_DIR: "/b" } })).toBe("/a");
    expect(resolveHostPiAgentDir({ configuredEnv: {}, processEnv: { PI_CODING_AGENT_DIR: "/b" } })).toBe("/b");
    expect(resolveHostPiAgentDir({ configuredEnv: { PI_CODING_AGENT_DIR: "~/p" }, processEnv: {} })).toBe(path.join(os.homedir(), "p"));
    expect(resolveHostPiAgentDir({ configuredEnv: { HOME: "/h" }, processEnv: {} })).toBe("/h/.pi/agent");
    expect(resolveHostPiAgentDir({ configuredEnv: {}, processEnv: {} })).toBe(path.join(os.homedir(), ".pi", "agent"));
  });
});

describe("applyManagedAiCredentialToPiEnv", () => {
  it("maps an Anthropic subscription token to the variable Pi reads", () => {
    const env: Record<string, string> = { CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat-1" };
    const notes = applyManagedAiCredentialToPiEnv(env, { provider: "anthropic", method: "subscription" });
    expect(env.ANTHROPIC_OAUTH_TOKEN).toBe("sk-ant-oat-1");
    expect(notes.join("\n")).toContain("ANTHROPIC_OAUTH_TOKEN");
    expect(notes.join("\n")).toContain("anthropic");
  });

  it("leaves API keys untouched (they already use Pi's variable names)", () => {
    const env: Record<string, string> = { OPENAI_API_KEY: "sk-1", CLAUDE_CODE_OAUTH_TOKEN: "" };
    const notes = applyManagedAiCredentialToPiEnv(env, { provider: "openai", method: "api_key" });
    expect(env).toEqual({ OPENAI_API_KEY: "sk-1", CLAUDE_CODE_OAUTH_TOKEN: "" });
    expect(notes).toEqual(["Using the Paperclip-managed openai AI connection."]);
  });

  it("does nothing without a managed connection", () => {
    const env: Record<string, string> = { CLAUDE_CODE_OAUTH_TOKEN: "x" };
    expect(applyManagedAiCredentialToPiEnv(env, undefined)).toEqual([]);
    expect(env.ANTHROPIC_OAUTH_TOKEN).toBeUndefined();
  });

  it("skips the provider note when the attribution has no provider", () => {
    expect(applyManagedAiCredentialToPiEnv({}, {})).toEqual([]);
  });
});
