/**
 * Language agents answer in. A per-user preference overrides the instance
 * default; when neither is set no directive is injected and agents follow
 * their own instructions.
 */
export const AGENT_RESPONSE_LANGUAGES = [
  { code: "en", name: "English" },
  { code: "es", name: "Spanish" },
  { code: "pt", name: "Portuguese" },
  { code: "fr", name: "French" },
  { code: "de", name: "German" },
  { code: "it", name: "Italian" },
  { code: "nl", name: "Dutch" },
  { code: "ja", name: "Japanese" },
  { code: "ko", name: "Korean" },
  { code: "zh", name: "Chinese" },
] as const;

export type AgentResponseLanguageCode = (typeof AGENT_RESPONSE_LANGUAGES)[number]["code"];

export const AGENT_RESPONSE_LANGUAGE_CODES = AGENT_RESPONSE_LANGUAGES.map(
  (entry) => entry.code,
) as [AgentResponseLanguageCode, ...AgentResponseLanguageCode[]];

export function agentResponseLanguageName(code: string | null | undefined): string | null {
  if (!code) return null;
  return AGENT_RESPONSE_LANGUAGES.find((entry) => entry.code === code.trim().toLowerCase())?.name ?? null;
}

/** Context key the server uses to hand the resolved language to adapters. */
export const PAPERCLIP_RESPONSE_LANGUAGE_CONTEXT_KEY = "paperclipResponseLanguage";

/** Prompt section shared by every adapter. Empty when no language is set. */
export function renderAgentResponseLanguageNote(value: unknown): string {
  const raw = typeof value === "string" ? value : (value as { code?: unknown } | null)?.code;
  const name = typeof raw === "string" ? agentResponseLanguageName(raw) : null;
  if (!name) return "";
  return `## Response language\n\nWrite every reply, comment and status update addressed to people in ${name}. Keep code, identifiers, commands and file names unchanged.`;
}
