import { useId } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { agentResponseLanguageName, type UpsertUserAgentPreferences } from "@paperclipai/shared";
import { userAgentPreferencesApi } from "@/api/userAgentPreferences";
import { queryKeys } from "@/lib/queryKeys";
import { Label } from "@/components/ui/label";
import { AgentResponseLanguageSelect } from "@/components/AgentResponseLanguageSelect";

/**
 * Per-user "language agents answer me in" setting. Falls back to the instance
 * default when unset; applies from the agent's next run.
 */
export function AgentResponseLanguageControl() {
  const id = useId();
  const queryClient = useQueryClient();
  const prefsQuery = useQuery({
    queryKey: queryKeys.userAgentPreferences.mine(),
    queryFn: () => userAgentPreferencesApi.getMine(),
  });
  const mutation = useMutation({
    mutationFn: (responseLanguage: string | null) =>
      userAgentPreferencesApi.updateMine({ responseLanguage: responseLanguage as UpsertUserAgentPreferences["responseLanguage"] }),
    onSuccess: (data) => queryClient.setQueryData(queryKeys.userAgentPreferences.mine(), data),
  });
  const prefs = prefsQuery.data;
  const defaultName = agentResponseLanguageName(prefs?.instanceDefaultLanguage);
  const noneLabel = defaultName ? `Instance default (${defaultName})` : "Instance default (agents' own instructions)";

  return (
    <div className="space-y-2" data-testid="agent-response-language">
      <Label htmlFor={id}>Agent response language</Label>
      <AgentResponseLanguageSelect
        id={id}
        value={prefs?.responseLanguage ?? null}
        onChange={(value) => mutation.mutate(value)}
        noneLabel={noneLabel}
        disabled={prefsQuery.isLoading || mutation.isPending}
      />
      <p className="text-xs text-muted-foreground">
        Language your agents reply in. Applied to every agent on its next run, with no changes to
        agent instructions.
      </p>
      {mutation.isError ? (
        <p className="text-xs text-destructive">
          {mutation.error instanceof Error ? mutation.error.message : "Failed to save language."}
        </p>
      ) : null}
    </div>
  );
}
