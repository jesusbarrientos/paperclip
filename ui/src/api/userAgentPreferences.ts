import type { UpsertUserAgentPreferences, UserAgentPreferences } from "@paperclipai/shared";
import { api } from "./client";

export const userAgentPreferencesApi = {
  getMine: () => api.get<UserAgentPreferences>("/user-agent-preferences/me"),
  updateMine: (data: UpsertUserAgentPreferences) =>
    api.put<UserAgentPreferences>("/user-agent-preferences/me", data),
};
