---
title: Pi
summary: Pi local adapter with a Paperclip-managed agent directory (MCP, per-agent skills, extensions, AI connections)
---

The `pi_local` adapter runs [Pi](https://pi.dev) (`pi`) locally in print/JSON mode. Paperclip owns everything Pi would normally read from the operator's home: for every run it builds a private Pi agent directory, so each agent gets its own MCP servers, skills, extensions and credentials and never touches `~/.pi/agent`.

## Prerequisites

- Pi installed (`pi` on `PATH`, or `command` / `PAPERCLIP_PI_COMMAND`). Tested with Pi 1.5.2.
- Credentials through one of:
  - a Paperclip **AI connection** (recommended, see below);
  - the operator's Pi login (`pi` then `/login`), which Paperclip links read-only into the run;
  - provider environment variables in the agent's `env` (`ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, ...);
  - custom providers through `PAPERCLIP_PI_PROVIDERS`.

## What Paperclip builds for each run

`$PI_CODING_AGENT_DIR` points at `<instance>/organization/agents/<agentId>/pi-runtime/runs/<runId>/agent/`, created before the run and deleted after it:

| Path | Content |
|---|---|
| `mcp.json` | The MCP servers Paperclip manages for the run (project tools, runtime connections, connected apps), each with its run-scoped bearer token. File mode `0600`. |
| `skills/` | Symlinks to the skills enabled for this agent only. Pi is started with `--no-skills --skill <dir>`, so neither `~/.pi/agent/skills` nor `~/.agents/skills` leak in. |
| `settings.json` | The agent's `extensions`, `packages` and `piSettings`. |
| extra files | Whatever the agent declares in `agentFiles` (for example an extension's `agents-config.json`). |
| `models.json` | Custom providers from `PAPERCLIP_PI_PROVIDERS`, when set. |
| `auth.json`, `models-store.json` | Symlinks to the host's Pi login. Only without an AI connection and without custom providers. |
| `git/`, `npm/` | Symlinks to a per-agent package cache that survives between runs, so `packages` are not reinstalled on every heartbeat. |

Tool delivery is `native_mcp`: Paperclip hands the adapter the same MCP server list it gives `claude_local`, and the adapter passes `--tools read,bash,edit,write,grep,find,ls,mcp__<server>__*` so Pi declares the managed MCP tools (Pi hides MCP tools behind an explicit `--tools` list unless they are named). Set `tools` to override the allowlist.

## Configuration fields

| Field | Type | Description |
|---|---|---|
| `cwd` | string | Working directory fallback. |
| `model` | string | `provider/model` (for example `anthropic/claude-sonnet-4-5`, or `router/auto` with the router extension). Required. |
| `thinking` | string | `off`, `minimal`, `low`, `medium`, `high`, `xhigh`. |
| `instructionsFilePath` | string | Markdown appended to Pi's system prompt. |
| `promptTemplate` | string | User prompt template. |
| `tools` | string | Comma-separated Pi tool allowlist (default: built-ins plus managed MCP servers). |
| `extensions` | string[] | Pi extension files/directories on the Paperclip host, loaded for this agent. |
| `packages` | array | Pi package sources (`npm:`, `git:`, local path), installed into the agent's package cache. |
| `piSettings` | object | Extra Pi settings merged into `settings.json`. |
| `agentFiles` | object | File name to text/JSON content, written into the agent dir. Reserved names (`mcp.json`, `auth.json`, `settings.json`, ...) are rejected. |
| `command`, `env`, `timeoutSec`, `graceSec`, `extraArgs` | | As in the other local adapters. |

Invalid `extensions`/`packages`/`piSettings`/`agentFiles` entries are dropped and reported in the run's command notes instead of failing the run.

## AI connections

A pi_local agent can use a Paperclip AI connection like `claude_local` does. The connection's credential is injected for the run and host Pi credentials are not linked.

| Connection | Pi model prefix | Delivered as |
|---|---|---|
| Anthropic subscription | `anthropic/…` | `ANTHROPIC_OAUTH_TOKEN` (Paperclip maps the Claude Code OAuth token) |
| Anthropic API key | `anthropic/…` | `ANTHROPIC_API_KEY` |
| OpenAI API key | `openai/…` | `OPENAI_API_KEY` |
| OpenRouter API key | `openrouter/…` | `OPENROUTER_API_KEY` |
| xAI API key | `xai/…` | `XAI_API_KEY` |

The model's provider must match the connection (`isAiConnectionCompatible`). **OpenAI and xAI subscriptions are not supported**: Paperclip stores them as Codex/Grok CLI credential files, which Pi cannot read (Pi has its own OAuth). Use an API key for those providers.

## Extensions (for example `model-router`)

Extensions are configured per agent. A model-router agent looks like:

```json
{
  "model": "router/auto",
  "extensions": ["/opt/agents/harnesses/pi/extensions/model-router"],
  "agentFiles": { "agents-config.json": { "modelRouter": { "classifier": "...", "tiers": { } } } }
}
```

`router/auto` appears in `pi --list-models` only when the extension is loaded, which Paperclip guarantees by setting `PI_CODING_AGENT_DIR` before validating the model.

### Router with a managed AI connection

Each Paperclip instance has its own AI connection and Paperclip hands that single credential to Pi. The router runs on that provider only:

- The classifier and every tier in `modelRouter` must use models of the connection's provider (for example all `anthropic/…` with an Anthropic connection). `router/*` models are accepted with any supported connection; the UI offers the Anthropic connection for them.
- There is no second provider: other provider keys are blanked and host credentials are not linked, so leave out `modelRouter.fallback`. If the provider hits its usage limit the run fails instead of switching to OpenRouter.
- OpenAI and xAI subscriptions are a follow-up; use API keys for those providers.

## Connecting it to the `agents` installer (DEV-27)

`agents install <org> --harness paperclip` writes each agent's `adapter: { type, config }` from `harness.paperclip.adapter` (`shared/defaults.json`, org or profile override). To run a profile on pi_local:

```json
{ "harness": { "paperclip": { "adapter": { "type": "pi_local", "config": {
  "model": "router/auto",
  "extensions": ["<path on the Paperclip host>/harnesses/pi/extensions/model-router"],
  "agentFiles": { "agents-config.json": { "modelRouter": { } } }
} } } } }
```

The installer (`agents install <org> --harness paperclip`, DEV-33) generates this block from the profile's `harness.pi` instead of hand-written config: `model`/`thinking`, `extensions`, `agentFiles["agents-config.json"]` (from `extensionConfig`, without `modelRouter.fallback`) and `piSettings`. Notes from running it on staging:

1. **Extension paths must be absolute.** With a managed AI connection Paperclip gives Pi a private `HOME`, so `~/…` resolves to the wrong place and `router/auto` is not found. The installer copies each extension to `~/.config/agents-config/paperclip/extensions/<name>-<content hash>/` on the Paperclip host and references that absolute path (a new version is a new folder, so staging and production do not share code). A remote or containerised Paperclip would need the extensions published as a Pi package (`packages`).
2. **An import replaces `runtimeConfig`**, which drops the AI connection picked in the UI. The installer binds it again afterwards (the instance's only connected connection of the router's provider) and warns when the router's models belong to another provider.
3. Skills and instructions already travel in the company package; MCP servers come from Paperclip (connections, project tools), not from the profile's `mcp.json`.

The environment test (`/adapters/pi_local/test-environment`, used when binding a connection) probes with the same managed agent dir as a run, so `router/auto` and the connection credential are visible to it.

## Limits

- Managed MCP gateways (`toolMcpGateways`) are still delivered only to `codex_local`.
- On remote targets the dir is shipped without skill/credential symlinks; skills keep using the existing `--skill` asset sync and the sandbox keeps its own Pi login unless a managed AI connection is selected.
- Pi does not read `CLAUDE_CODE_OAUTH_TOKEN`; the adapter maps it to `ANTHROPIC_OAUTH_TOKEN` (verified with `pi auth check`).
