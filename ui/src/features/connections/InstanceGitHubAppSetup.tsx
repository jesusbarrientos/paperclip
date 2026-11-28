import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ExternalLink, Loader2 } from "lucide-react";
import { accessApi } from "@/api/access";
import { toolsApi, type InstanceGitHubAppRegistration } from "@/api/tools";
import { InlineBanner } from "@/components/InlineBanner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { queryKeys } from "@/lib/queryKeys";

/**
 * One-time setup shown while this instance has no GitHub App registered.
 *
 * Connecting GitHub uses a GitHub App owned by this instance: each person
 * authorizes it directly, so agent runs act with the credentials of the person
 * who gave the instructions. Instance admins register the App from here;
 * everyone else is asked to contact an admin.
 */
export function InstanceGitHubAppSetup({ onBack }: { onBack: () => void }) {
  const [name, setName] = useState("");
  const [organization, setOrganization] = useState("");
  const [registration, setRegistration] = useState<InstanceGitHubAppRegistration | null>(null);

  const status = useQuery({
    queryKey: queryKeys.tools.githubApp,
    queryFn: () => toolsApi.getGitHubApp(),
  });
  const boardAccess = useQuery({
    queryKey: queryKeys.access.currentBoardAccess,
    queryFn: () => accessApi.getCurrentBoardAccess(),
    retry: false,
  });
  const isInstanceAdmin = boardAccess.data?.isInstanceAdmin === true;
  const blockedReason = status.data?.registrationBlockedReason ?? null;

  const prepare = useMutation({
    mutationFn: () => toolsApi.startGitHubAppRegistration({
      name: name.trim(),
      ...(organization.trim() ? { organization: organization.trim() } : {}),
    }),
    onSuccess: setRegistration,
  });

  return (
    <div className="mx-auto max-w-xl">
      <div className="rounded-xl border border-border bg-card p-6">
        <h2 className="text-lg font-semibold text-foreground">Register this instance’s GitHub App</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          GitHub connects through a GitHub App owned by this instance. You only need to register it once; afterwards
          everyone connects their own GitHub account.
        </p>

        {status.isLoading || boardAccess.isLoading ? (
          <p className="mt-4 text-sm text-muted-foreground">Loading…</p>
        ) : !isInstanceAdmin ? (
          <InlineBanner tone="info" className="mt-4">
            Ask an instance administrator to register the GitHub App, then come back to connect your account.
          </InlineBanner>
        ) : blockedReason ? (
          <InlineBanner tone="danger" className="mt-4">{blockedReason}</InlineBanner>
        ) : (
          <div className="mt-4 space-y-3">
            <Label htmlFor="instance-github-app-name">GitHub App name</Label>
            <Input
              id="instance-github-app-name"
              maxLength={34}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setRegistration(null);
              }}
            />
            <Label htmlFor="instance-github-app-org">GitHub organization (optional)</Label>
            <Input
              id="instance-github-app-org"
              value={organization}
              placeholder="Leave empty to own the App personally"
              onChange={(event) => {
                setOrganization(event.target.value);
                setRegistration(null);
              }}
            />
            <p className="text-xs text-muted-foreground">
              GitHub requires a unique name. Continue on GitHub, then you return here automatically.
            </p>
            {prepare.isError ? (
              <InlineBanner tone="danger">
                {prepare.error instanceof Error ? prepare.error.message : "Couldn’t prepare the registration."}
              </InlineBanner>
            ) : null}
            {registration ? (
              <form action={registration.registrationUrl} method="POST">
                <input type="hidden" name="manifest" value={JSON.stringify(registration.manifest)} />
                <Button type="submit">
                  Create App on GitHub
                  <ExternalLink className="ml-2 size-4" />
                </Button>
                <p className="mt-2 text-xs text-muted-foreground">
                  Registration expires at {new Date(registration.expiresAt).toLocaleTimeString()}.
                </p>
              </form>
            ) : (
              <Button type="button" disabled={!name.trim() || prepare.isPending} onClick={() => prepare.mutate()}>
                {prepare.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                Continue
              </Button>
            )}
          </div>
        )}

        <div className="mt-6">
          <Button type="button" variant="ghost" onClick={onBack}>Back</Button>
        </div>
      </div>
    </div>
  );
}
