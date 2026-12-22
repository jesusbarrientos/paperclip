import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AdapterRuntimeMcpServer } from "@paperclipai/adapter-utils";
import { resolvePaperclipInstanceRootForAdapter } from "@paperclipai/adapter-utils/server-utils";

/**
 * Per-run Pi agent directory owned by Paperclip.
 *
 * Pi reads its user-level configuration (settings, MCP servers, models,
 * credentials, skills, extensions) from `$PI_CODING_AGENT_DIR`, falling back to
 * `~/.pi/agent`. Pointing every run at a directory Paperclip writes keeps each
 * agent isolated from the host's personal Pi setup and from other agents:
 *
 *   <state>/runs/<runId>/agent/
 *     settings.json   extensions, packages and extra settings declared on the agent
 *     mcp.json        Paperclip-managed MCP servers for this run (0600, run-scoped tokens)
 *     models.json     custom providers from PAPERCLIP_PI_PROVIDERS (written by runtime-config)
 *     skills/<name>   symlinks to the agent's desired Paperclip skills only
 *     <agentFiles>    extra JSON/text files for extensions (e.g. agents-config.json)
 *     auth.json       symlink to the host credentials, only without a managed AI connection
 *     git/, npm/      symlinks to a per-agent package cache shared across runs
 *
 * The run directory is removed after the run; the package cache survives so Pi
 * does not reinstall extension packages on every heartbeat.
 */

const MANAGED_FILE_NAMES = new Set([
  "settings.json",
  "mcp.json",
  "mcp-auth.json",
  "models.json",
  "models-store.json",
  "auth.json",
  "trust.json",
  "keybindings.json",
  "skills",
  "extensions",
  "prompts",
  "themes",
  "sessions",
  "git",
  "npm",
  "tmp",
]);
const AGENT_FILE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const PACKAGE_CACHE_DIRS = ["git", "npm"] as const;
const HOST_CREDENTIAL_FILES = ["auth.json", "models-store.json"] as const;
const DEFAULT_PI_TOOLS = ["read", "bash", "edit", "write", "grep", "find", "ls"] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmpty(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

export type PiExtensionConfig = {
  extensions: string[];
  packages: unknown[];
  settings: Record<string, unknown>;
  agentFiles: Record<string, unknown>;
  warnings: string[];
};

/**
 * Reads the per-agent Pi extension configuration from the adapter config.
 * Invalid entries are dropped with a warning instead of failing the run.
 */
export function readPiExtensionConfig(config: Record<string, unknown>): PiExtensionConfig {
  const warnings: string[] = [];

  const extensions: string[] = [];
  if (config.extensions !== undefined) {
    if (!Array.isArray(config.extensions)) {
      warnings.push("Ignored `extensions`: expected an array of extension paths.");
    } else {
      for (const entry of config.extensions) {
        const value = nonEmpty(entry);
        if (value) extensions.push(value);
        else warnings.push("Ignored an `extensions` entry that is not a non-empty string.");
      }
    }
  }

  const packages: unknown[] = [];
  if (config.packages !== undefined) {
    if (!Array.isArray(config.packages)) {
      warnings.push("Ignored `packages`: expected an array of Pi package sources.");
    } else {
      for (const entry of config.packages) {
        if (nonEmpty(entry) || isPlainObject(entry)) packages.push(typeof entry === "string" ? entry.trim() : entry);
        else warnings.push("Ignored a `packages` entry that is neither a source string nor an object.");
      }
    }
  }

  let settings: Record<string, unknown> = {};
  if (config.piSettings !== undefined) {
    if (isPlainObject(config.piSettings)) settings = { ...config.piSettings };
    else warnings.push("Ignored `piSettings`: expected an object.");
  }

  const agentFiles: Record<string, unknown> = {};
  if (config.agentFiles !== undefined) {
    if (!isPlainObject(config.agentFiles)) {
      warnings.push("Ignored `agentFiles`: expected an object of file name to content.");
    } else {
      for (const [name, content] of Object.entries(config.agentFiles)) {
        if (!AGENT_FILE_NAME_RE.test(name) || MANAGED_FILE_NAMES.has(name)) {
          warnings.push(`Ignored agent file "${name}": use a plain file name that Paperclip does not manage.`);
          continue;
        }
        if (typeof content !== "string" && !isPlainObject(content) && !Array.isArray(content)) {
          warnings.push(`Ignored agent file "${name}": content must be text or JSON.`);
          continue;
        }
        agentFiles[name] = content;
      }
    }
  }

  return { extensions, packages, settings, agentFiles, warnings };
}

/**
 * Pi server names may only contain letters, digits, `_` and `-`, and names
 * that differ only in `-`/`_` collide. Paperclip names are human labels
 * ("Paperclip projects"), so normalize them and keep them unique.
 */
export function buildPiMcpConfig(servers: AdapterRuntimeMcpServer[]): {
  mcpServers: Record<string, Record<string, unknown>>;
} {
  const used = new Set<string>();
  const mcpServers: Record<string, Record<string, unknown>> = {};
  for (const server of servers) {
    const base =
      server.name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "-")
        .replace(/^[-_]+|[-_]+$/g, "") || "paperclip";
    const key = (name: string) => name.replace(/-/g, "_");
    let name = base;
    if (used.has(key(name))) name = `${base}-${server.connectionId.replace(/[^A-Za-z0-9]/g, "").slice(0, 8)}`;
    let suffix = 2;
    while (used.has(key(name))) {
      name = `${base}-${suffix}`;
      suffix += 1;
    }
    used.add(key(name));
    mcpServers[name] = {
      url: server.url,
      headers: { Authorization: `Bearer ${server.token}` },
      description: `${server.name} (managed by Paperclip)`,
      exposure: "direct",
    };
  }
  return { mcpServers };
}

/**
 * Tools passed to `pi --tools`. A plain allowlist hides MCP tools unless an
 * entry matches them, so Paperclip-managed servers add `mcp__<server>__*`.
 */
export function resolvePiToolSelection(input: {
  configuredTools: unknown;
  mcpServerNames: string[];
}): string {
  const configured = nonEmpty(input.configuredTools);
  if (configured) return configured;
  return [
    ...DEFAULT_PI_TOOLS,
    ...input.mcpServerNames.map((name) => `mcp__${name.replace(/[^A-Za-z0-9_]/g, "_")}__*`),
  ].join(",");
}

export function resolvePiRuntimeStateDir(env: NodeJS.ProcessEnv, agentId: string): string {
  const instanceRoot = resolvePaperclipInstanceRootForAdapter({
    homeDir: nonEmpty(env.PAPERCLIP_HOME) ?? undefined,
    instanceId: nonEmpty(env.PAPERCLIP_INSTANCE_ID) ?? undefined,
    env,
  });
  const safeAgentId = agentId.replace(/[^A-Za-z0-9._-]/g, "_");
  return path.join(instanceRoot, "organization", "agents", safeAgentId, "pi-runtime");
}

/**
 * The directory the host's Pi installation uses when Paperclip does not manage
 * one: an explicit PI_CODING_AGENT_DIR on the agent (for example an agents-config
 * profile), then the server's own, then `~/.pi/agent`.
 */
export function resolveHostPiAgentDir(input: {
  configuredEnv: Record<string, unknown>;
  processEnv: NodeJS.ProcessEnv;
}): string {
  const configured = nonEmpty(input.configuredEnv.PI_CODING_AGENT_DIR) ?? nonEmpty(input.processEnv.PI_CODING_AGENT_DIR);
  if (configured) return path.resolve(configured.replace(/^~(?=$|\/)/, os.homedir()));
  const configuredHome = nonEmpty(input.configuredEnv.HOME);
  return path.join(configuredHome ? path.resolve(configuredHome) : os.homedir(), ".pi", "agent");
}

export type PreparedPiAgentDir = {
  agentDir: string;
  skillsDir: string;
  mcpServerNames: string[];
  notes: string[];
  cleanup: () => Promise<void>;
};

async function pathExists(target: string): Promise<boolean> {
  return fs
    .lstat(target)
    .then(() => true)
    .catch(() => false);
}

export async function preparePiAgentDir(input: {
  stateDir: string;
  runId: string;
  mcpServers: AdapterRuntimeMcpServer[];
  skills: Array<{ runtimeName: string; source: string }>;
  extensionConfig: PiExtensionConfig;
  /** Host agent dir to borrow credentials from; null under a managed AI connection. */
  hostCredentialsDir: string | null;
  /** models.json written by runtime-config (PAPERCLIP_PI_PROVIDERS); copied into the dir. */
  modelsJsonPath?: string | null;
  /**
   * The dir is shipped to a remote target: symlinks to local paths would
   * dangle there, so skills, the package cache and host credentials are skipped.
   */
  remote?: boolean;
}): Promise<PreparedPiAgentDir> {
  const safeRunId = input.runId.replace(/[^A-Za-z0-9._-]/g, "_");
  const runDir = path.join(input.stateDir, "runs", safeRunId);
  const agentDir = path.join(runDir, "agent");
  const cleanup = async () => {
    await fs.rm(runDir, { recursive: true, force: true });
  };
  const notes: string[] = [...input.extensionConfig.warnings];

  await fs.rm(runDir, { recursive: true, force: true });
  await fs.mkdir(agentDir, { recursive: true, mode: 0o700 });
  try {
    const skillsDir = path.join(agentDir, "skills");
    await fs.mkdir(skillsDir, { recursive: true });
    if (!input.remote) {
      for (const skill of input.skills) {
        await fs.symlink(skill.source, path.join(skillsDir, skill.runtimeName));
      }
    }
    if (input.modelsJsonPath) {
      await fs.copyFile(input.modelsJsonPath, path.join(agentDir, "models.json"));
      await fs.chmod(path.join(agentDir, "models.json"), 0o600);
    }

    const { extensions, packages, settings, agentFiles } = input.extensionConfig;
    const settingsJson: Record<string, unknown> = { ...settings };
    if (extensions.length > 0) settingsJson.extensions = extensions;
    if (packages.length > 0) settingsJson.packages = packages;
    await fs.writeFile(path.join(agentDir, "settings.json"), `${JSON.stringify(settingsJson, null, 2)}\n`, {
      mode: 0o600,
    });

    const mcpConfig = buildPiMcpConfig(input.mcpServers);
    const mcpServerNames = Object.keys(mcpConfig.mcpServers);
    await fs.writeFile(path.join(agentDir, "mcp.json"), JSON.stringify(mcpConfig), { mode: 0o600 });

    for (const [name, content] of Object.entries(agentFiles)) {
      const text = typeof content === "string" ? content : `${JSON.stringify(content, null, 2)}\n`;
      await fs.writeFile(path.join(agentDir, name), text, { mode: 0o600 });
    }

    if (!input.remote) {
      const cacheDir = path.join(input.stateDir, "cache");
      for (const name of PACKAGE_CACHE_DIRS) {
        await fs.mkdir(path.join(cacheDir, name), { recursive: true });
        await fs.symlink(path.join(cacheDir, name), path.join(agentDir, name));
      }
    }

    const linkedCredentials: string[] = [];
    if (input.hostCredentialsDir && !input.remote) {
      for (const name of HOST_CREDENTIAL_FILES) {
        const source = path.join(input.hostCredentialsDir, name);
        if (!(await pathExists(source))) continue;
        await fs.symlink(source, path.join(agentDir, name));
        linkedCredentials.push(name);
      }
    }

    notes.push(
      `Prepared a Paperclip-managed Pi agent dir with ${input.remote ? 0 : input.skills.length} skill(s), ` +
        `${mcpServerNames.length} MCP server(s), ${extensions.length} extension(s) and ${packages.length} package(s).`,
    );
    if (input.hostCredentialsDir && !input.remote) {
      notes.push(
        linkedCredentials.length > 0
          ? `Using host Pi credentials from ${input.hostCredentialsDir} (${linkedCredentials.join(", ")}).`
          : `No host Pi credentials found in ${input.hostCredentialsDir}; Pi will rely on provider environment variables.`,
      );
    }

    return { agentDir, skillsDir, mcpServerNames, notes, cleanup };
  } catch (error) {
    await cleanup().catch(() => undefined);
    throw error;
  }
}

/**
 * Translates the credential a managed AI connection injects into the variable
 * Pi reads. Anthropic subscriptions arrive as a Claude Code OAuth token; Pi
 * accepts the same token as ANTHROPIC_OAUTH_TOKEN. API keys already use Pi's
 * variable names (ANTHROPIC_API_KEY, OPENAI_API_KEY, OPENROUTER_API_KEY, XAI_API_KEY).
 */
export function applyManagedAiCredentialToPiEnv(
  env: Record<string, string>,
  managedAiConnection: unknown,
): string[] {
  if (!isPlainObject(managedAiConnection)) return [];
  const notes: string[] = [];
  const oauthToken = nonEmpty(env.CLAUDE_CODE_OAUTH_TOKEN);
  if (oauthToken) {
    env.ANTHROPIC_OAUTH_TOKEN = oauthToken;
    notes.push("Mapped the managed Anthropic subscription token to ANTHROPIC_OAUTH_TOKEN for Pi.");
  }
  const provider = nonEmpty(managedAiConnection.provider);
  if (provider) notes.push(`Using the Paperclip-managed ${provider} AI connection.`);
  return notes;
}
