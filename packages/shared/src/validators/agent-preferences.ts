import { z } from "zod";
import { AGENT_RESPONSE_LANGUAGE_CODES } from "../agent-response-language.js";

export const agentResponseLanguageSchema = z.enum(AGENT_RESPONSE_LANGUAGE_CODES);

/** `null` clears the personal choice so the instance default applies. */
export const upsertUserAgentPreferencesSchema = z
  .object({ responseLanguage: agentResponseLanguageSchema.nullable() })
  .strict();

export type UpsertUserAgentPreferences = z.infer<typeof upsertUserAgentPreferencesSchema>;
