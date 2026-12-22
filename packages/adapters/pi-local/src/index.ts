export const type = "pi_local";
export const label = "Pi";

export const SANDBOX_INSTALL_COMMAND = "npm install -g @earendil-works/pi-coding-agent@0.74.0";

export const models: Array<{ id: string; label: string }> = [];

export const agentConfigurationDoc = `# pi_local agent configuration

Adapter: pi_local

Use when:
- You want Paperclip to run Pi (the AI coding agent) locally as the agent runtime
- You want provider/model routing in Pi format (--provider <name> --model <id>)
- You want Pi session resume across heartbeats via --session
- You need Pi's tool set (read, bash, edit, write, grep, find, ls)

Don't use when:
- You need webhook-style external invocation (use openclaw_gateway or http)
- You only need one-shot shell commands (use process)
- Pi CLI is not installed on the machine

Core fields:
- cwd (string, optional): default absolute working directory fallback for the agent process (created if missing when possible)
- instructionsFilePath (string, optional): absolute path to a markdown instructions file appended to system prompt via --append-system-prompt
- promptTemplate (string, optional): user prompt template passed via -p flag
- model (string, required): Pi model id in provider/model format (for example xai/grok-4)
- thinking (string, optional): thinking level (off, minimal, low, medium, high, xhigh)
- command (string, optional): defaults to "pi"
- env (object, optional): KEY=VALUE environment variables

Managed runtime fields (all optional):
- extensions (string[]): Pi extension files or directories loaded for this agent (written to the run's settings.json), e.g. a model-router extension
- packages (array): Pi package sources (npm:, git: or local paths) installed into a per-agent package cache and loaded for this agent
- piSettings (object): extra Pi settings merged into the run's settings.json (for example defaultThinkingLevel)
- agentFiles (object): extra files written into the run's agent dir, file name to text or JSON content (for example "agents-config.json" for an extension's configuration)
- tools (string): comma-separated Pi tool allowlist; defaults to the built-in tools plus every Paperclip-managed MCP server

Operational fields:
- timeoutSec (number, optional): run timeout in seconds
- graceSec (number, optional): SIGTERM grace period in seconds

Notes:
- Pi supports multiple providers and models. Use \`pi --list-models\` to list available options.
- Paperclip requires an explicit \`model\` value for \`pi_local\` agents.
- Sessions are stored in ~/.pi/paperclips/ and resumed with --session.
- All tools (read, bash, edit, write, grep, find, ls) are enabled by default.
- Each run gets its own Paperclip-managed PI_CODING_AGENT_DIR (under the instance's agent state): mcp.json holds the MCP servers Paperclip manages for the run (connections, project tools), skills/ holds only the skills enabled for the agent, and settings.json holds the agent's extensions. Nothing is written to ~/.pi/agent and the host's global skills are not loaded (--no-skills).
- With a Paperclip AI connection selected, the connection's credential is injected for the run (Anthropic subscription or API key, OpenAI/OpenRouter/xAI API keys) and host Pi credentials are not used. The model's provider must match the connection. OpenAI and xAI subscriptions are not supported by Pi.
- Without a connection, the host's Pi login (auth.json in the host agent dir) is linked read-only into the run's agent dir.
- Agent instructions are appended to Pi's system prompt via --append-system-prompt, while the user task is sent via -p.
`;
