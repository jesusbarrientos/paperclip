# Remove Paperclip Cloud

- **Status:** Approved (scope confirmed 2026-11-28)
- **Date:** 2026-11-28
- **Owner:** Synware (planner)
- **Decision:** This repository is a Synware-owned product. It no longer tracks
  the upstream Paperclip repository, so upstream merge cost is not a constraint.

## 1. Context

Synware runs this Paperclip fork self-hosted on `srv-01` and shares it between
developers (server runs plus developer laptops paired as machines). The fork
still contains two integrations with the upstream vendor's hosted service,
**Paperclip Cloud**:

1. **Cloud connector broker.** Managed OAuth for GitHub, Gmail, Google
   Workspace and Asana goes through Paperclip Cloud: instance enrollment,
   OAuth session/claim/refresh, sealed credentials and the GitHub webhook
   relay. On a self-hosted instance that is not enrolled, the
   "Connect with Paperclip" step loops and the connection never completes.
2. **Cloud hosting runtime.** Code that only runs when the vendor hosts the
   instance as a tenant: tenant actor headers, runtime identity, warm
   standby, control assertions, lifecycle sync, managed configuration
   overlay, onboarding seeds and the Cloud sign-in UI.

Synware cannot and will not use either. Both add attack surface, configuration
branches and UI that never works for us.

## 2. Goals and non-goals

### Goals

- Remove every runtime dependency on Paperclip Cloud (`my.paperclip.app`,
  `PAPERCLIP_CLOUD_*`, `PAPERCLIP_ID_CONNECTOR_*`, `PAPERCLIP_MANAGED_CONFIG`).
- Keep **per-person GitHub identity** for agent runs (git, `gh`, GitHub MCP)
  working without Cloud. This is required for the shared-instance governance
  model: each run uses the credentials of the person who gave the
  instructions.
- Keep Google Workspace, Gmail and Asana usable through customer-owned OAuth.
- Leave the codebase, docs and UI with no Cloud branches, settings or copy.

### Non-goals

These look similar but are **not** Paperclip Cloud and stay:

- Cursor Cloud adapter (`packages/adapters/cursor-cloud`, `cursor_cloud`).
- Browser Use Cloud connector (`server/src/services/connectors/browser-use-cloud`).
- Photon Cloud client for iMessage (`server/src/services/photon/cloud.ts`).
- Cloudflare sandbox provider plugin (`packages/plugins/sandbox-providers/cloudflare`).
- AWS Secrets Manager provider (useful for self-hosting; only its docs mention Cloud).
- Managed workspace runtime variables (`PAPERCLIP_MANAGED_RUNTIME_*`), which
  are unrelated to Cloud despite the name.
- Generic sandbox provider plugins (Daytona, Cloudflare) as optional
  environments.

### Out of scope (decided)

- Upstream telemetry, feedback sharing and the announcements feed. They are
  not Paperclip Cloud and are not part of this plan. They can be disabled by
  configuration on `srv-01` (`telemetry.enabled = false`,
  `PAPERCLIP_ANNOUNCEMENTS_ENABLED=false`).
- A fine-grained PAT method for GitHub.

### Removed because they only exist for Cloud multi-tenancy (decided)

- `executionMode: "kubernetes"` (forces every run onto a managed Kubernetes
  sandbox and refuses local/SSH execution) and `enableManagedSandboxOnly`
  (hides the local environment). Synware runs agents on `srv-01` and on
  developer laptops, and the managed Kubernetes environment is provisioned
  only from `PAPERCLIP_MANAGED_CONFIG`, which is removed.

## 3. Critical finding: GitHub identity depends on Cloud

`resolveManagedGitHubIdentitySelection` and `resolveManagedGitHubCredential`
in `server/src/services/git-credentials.ts` only accept grants that have:

- an `oauth.access_token` credential ref, and
- `providerTenant.github` with `installationCount >= 1` and
  `repositoryCount >= 1`.

Today only the Cloud-brokered GitHub App method (`github.json` method
`managed`, `oauthStrategy: "paperclip_cloud_connector"`) produces such grants.
The other existing method, `mcp-key` (a PAT sent to GitHub's remote MCP), does
not. Worse, any installed GitHub connection makes the resolver return
`configured: true`, so a PAT-only GitHub connection **disables** the host
`GH_TOKEN` fallback and then fails with "The managed GitHub identity is
incomplete".

Consequence: removing Cloud without a replacement breaks managed git/`gh`
identity for every developer. **The replacement (Phase 1) must ship before
the removal (Phase 2).**

## 4. GitHub replacement: options

**Decision:** option A, one GitHub App per instance. Production URL:
`https://agents.synware.cl`. Staging is out of scope for now. Option B is out of
scope for now.

| Option | How it works | Pros | Cons |
|---|---|---|---|
| **A. Instance-owned GitHub App (recommended)** | Synware registers one GitHub App per instance (manifest flow). Users authorize it directly (user-to-server OAuth, callback on the instance URL). The app's webhook points at the instance. | Same model the code already expects (`oauth.access_token`, installations, repository snapshot, refresh, webhooks). Per-person identity and repository selection. No long-lived PATs. Reuses existing code: `chat-github-registration.ts` (manifest registration), GitHub access refresh in `tool-access.ts` (`/user/installations`), `github-connection-events.ts` + `connection_event_deliveries` (dedupe). | Requires a public HTTPS URL for the callback and webhook. One-time admin setup per instance. |
| **B. Fine-grained PAT per person** | Each person pastes a fine-grained PAT. Paperclip verifies it with `/user` and the accessible repositories and stores it as a user-scoped secret. | No public URL. Simple. | Manual rotation and expiry. No installation model or webhooks. Resolver must accept a second credential shape. PATs tend to be over-scoped. |
| C. Classic GitHub OAuth App | OAuth App with `repo` scope. | Simple OAuth. | Broad scopes, no per-repository selection, no installation model. Rejected. |

**Decision:** implement **A** only. Callback and webhook URLs derive from the
instance public URL (`https://agents.synware.cl` in production).

## 5. Inventory

Counts are from a repository scan on 2026-11-28 (excluding `node_modules`,
`dist` and historical `releases/` notes). Tests next to each file are removed
or rewritten with it.

### 5.1 Cloud connector broker

| Area | Files |
|---|---|
| Server core | `server/src/services/paperclip-cloud-connector.ts`, `paperclip-cloud-connector-enrollment.ts`, `paperclip-cloud-connector-status.ts`, `paperclip-id-gmail-connector.ts` (deprecated aliases) |
| Server consumers | `server/src/services/tool-access.ts` (capabilities, start/complete authorization, refresh, webhook bindings, `completePaperclipCloudConnectorCallback`), `server/src/services/tool-gateway.ts` (`maybeRefreshPaperclipCloudGrant`), `server/src/services/github-connection-events.ts` (Cloud event lease/ack), `server/src/routes/tool-access.ts` (`/tools/oauth/cloud-connector/*`, `/tools/oauth/paperclip-id/callback`, capability gallery) |
| Shared | `packages/shared/src/app-definitions.ts`, `types/app-definition.ts`, `validators/app-definition.ts` (`oauthStrategy`, `connectorProfile`), `types/tool-access.ts` |
| App definitions | `packages/shared/src/app-definitions/{github,gmail,asana,google-calendar,google-chat,google-docs,google-drive,google-people,google-sheets,google-slides,google-workspace-search}.json` (Cloud methods), `scripts/ingest-app-definitions.mjs` |
| UI | `ui/src/features/connections/ConnectionSetupFlow.tsx` (enrollment step, managed-unavailable state), `ui/src/pages/apps/PaperclipCloudOAuthHandoff.tsx`, `ui/src/lib/oauthHandoff.ts` (Cloud handoff only), `ui/src/api/tools.ts`, `ui/src/pages/apps/Connections.tsx`, `ui/src/pages/apps/AppDetail.tsx`, `ui/src/pages/apps/app-detail/AdvancedPanel.tsx`, `ui/src/pages/tools/PasteConfigTab.tsx`, `ui/src/pages/apps/chat/SlackSetupPrompt.tsx` |
| Env | `PAPERCLIP_CLOUD_CONNECTOR_{BASE_URL,ENVIRONMENT,INSTANCE_ID,SIGN_PRIVATE_KEY,SEAL_PRIVATE_KEY}`, legacy `PAPERCLIP_ID_CONNECTOR_*`, `.env.example` |
| On-disk state | `<instance>/secrets/paperclip-cloud-connector.json` (enrollment identity) |

### 5.2 Cloud hosting runtime

| Area | Files |
|---|---|
| Instance predicate | `server/src/services/cloud-instance.ts` (`isCloudManagedInstance`, stack context) |
| Runtime identity and warm pool | `server/src/services/cloud-runtime-identity.ts`, `server/src/middleware/cloud-runtime-identity.ts`, `server/src/services/cloud-warm-standby.ts`, `server/src/middleware/cloud-warm-standby.ts` |
| Control plane hooks | `server/src/middleware/cloud-control.ts`, `server/src/services/cloud-lifecycle-sync.ts`, `server/src/routes/cloud.ts` (tenant portfolio), `server/src/services/cloud-portfolio-error.ts` |
| Tenant authentication | `server/src/middleware/auth.ts` (`resolveCloudTenantActor`, `x-paperclip-cloud-*` headers, actor source `cloud_tenant`), `server/src/realtime/live-events-ws.ts` (`resolveCloudActor`), `server/src/middleware/http-log-redaction.ts`, `server/src/middleware/error-handler.ts`, `server/src/middleware/board-mutation-guard.ts`, `server/src/routes/authz.ts`, `server/src/routes/access.ts`, `server/src/services/authorization.ts`, `server/src/services/secrets.ts`, `server/src/services/environment-config.ts`, `server/src/services/issue-thread-interactions.ts`, `server/src/services/public-mcp/oauth.ts` |
| Boot | `server/src/index.ts` (Cloud DB contract, runtime identity, warm standby, managed config, Cloud actor resolver), `server/src/app.ts`, `server/src/startup-refusals.ts` |
| Managed configuration | `server/src/services/managed-config.ts`, `server/src/services/instance-settings.ts` (managed overlay, `PAPERCLIP_CLOUD_MANAGED_BY`), `server/src/routes/instance-settings.ts`, `server/src/services/managed-environments.ts`, `server/src/services/environments.ts`, `server/src/services/bundled-plugins.ts` (`plugins.autoInstall`), `server/src/services/plugin-install-guard.ts`, `server/src/routes/plugins.ts` (Cloud install floor) |
| Companies | `server/src/routes/companies.ts` (`cloud_managed` import floor, `x-paperclip-cloud-async-import`, tenant import jobs) |
| Onboarding seed | `server/src/routes/onboarding-seed.ts`, `server/src/services/onboarding-seed.ts`, `packages/db/src/schema/onboarding_seeds.ts`, `packages/shared/src/validators/onboarding-seed.ts` |
| Health | `server/src/routes/health.ts` (`cloud` block) |
| Public MCP | `server/src/routes/public-mcp.ts`, `server/src/services/public-mcp/events.ts` (`PAPERCLIP_CLOUD_API_ORIGIN`, Cloud authority), `packages/db/src/schema/public_mcp.ts` (comment) |
| Chat | `server/src/services/chat-channels.ts` (`x-paperclip-cloud-forwarded-*`, `runtimeCanonicalOrigin`) |
| Misc | `server/src/services/run-log-store.ts` (cloud_tenant comment), `server/src/routes/openapi.ts`, `packages/shared/src/types/instance.ts` |
| Env | `PAPERCLIP_CLOUD_{API_ORIGIN,TENANT_SERVER_TOKEN,STACK_ID,ACCOUNT_GROUP_ID,RUNTIME_IDENTITY_JWKS,WARM_STANDBY,UI_SNIPPET,UI_SNIPPET_B,PROVIDER_TOKEN_*}`, `PAPERCLIP_STACK_SLUG`, `PAPERCLIP_MANAGED_CONFIG` |
| DB state | `instance_settings` row with `singleton_key = 'cloud-runtime-identity/v1'`, table `company_onboarding_seeds` |

### 5.3 UI Cloud surfaces

`ui/src/components/CloudSignIn.tsx`, `CloudAccessGate.tsx`,
`CloudManagedPageGate.tsx`, `ui/src/hooks/useCloudInstance.ts`,
`useCloudInviteUrl.ts`, `ui/src/lib/cloud-sign-in.ts`, `cloudLinks.ts`,
`ui/src/api/cloud.ts`, `ui/src/api/health.ts` (`CloudInstanceHealthStatus`),
and their consumers: `App.tsx`, `pages/Auth.tsx`, `pages/OrganizationAccess.tsx`
(Cloud invites), `pages/OrganizationSettings.tsx`, `pages/OrgChart*.tsx`,
`pages/InstanceExperimentalSettings.tsx` (managed badges),
`pages/DesignGuide.tsx`, `components/SidebarAccountMenu*.tsx`,
`components/OrganizationSettingsSidebar*.tsx`,
`components/access/CompanySettingsNav.tsx`, `components/OnboardingWizard.tsx`,
`components/new-agent/{AgentBasicsDialog,NewAgentSetup}.tsx`,
`hooks/useSignOut.ts`, `lib/onboarding-route.ts`,
`lib/managed-sandbox-environment.ts`, `lib/adapter-test-environment.ts`,
Storybook stories that use Cloud fixtures.

### 5.4 Build, CI, tests and docs

- `Dockerfile` (`cloud` and `cloud-plugins` targets, `CLOUD_BUNDLED_PLUGINS`).
- `scripts/cloud-migrator-artifacts.mjs`, `scripts/cloud-source-verification.mjs`,
  `scripts/assert-cloud-image-sentry.mjs` and their tests;
  `.github/scripts/tests/cloud-readiness.test.mjs`,
  `.github/scripts/tests/post-merge-runner-routing.test.mjs` (Cloud entries),
  `.github/cloud-migrator-deploy/`.
- `tests/e2e/cloud-auth.spec.ts`; server tests listed in 5.1 and 5.2
  (`cloud-*.test.ts`, `company-*-cloud-floor.test.ts`,
  `instance-settings-cloud-defaults.test.ts`, `instance-settings-managed-overlay.test.ts`, ...).
- Docs: `doc/cloud-build-readiness.md`, `doc/cloud-ui-snippet.md` (delete);
  `doc/DEPLOYMENT-MODES.md`, `doc/DATABASE.md`, `doc/SPEC-implementation.md`,
  `doc/connections/{GITHUB,GMAIL,GOOGLE-WORKSPACE,CONNECTOR-PLAYBOOK,GLOSSARY,CHAT-CONNECTOR-UX,GITHUB-REVIEW-BOT}.md`,
  `doc/connection-intents.md`, `doc/public-mcp.md`,
  `doc/SECRETS-AWS-PROVIDER.md`, `doc/preview-release-artifacts.md`,
  `doc/RELEASE-AUTOMATION-SETUP.md`, `doc/execution-github-identity.md`
  (edit). Historical plans, logs and `releases/` notes stay unchanged.

## 6. Plan

Each phase is one or more PRs that leave the app working. Staging is out of
scope for now: verify each phase locally (typecheck, tests, build, and a local
instance), back up production before deploying, and deploy to production.

### Phase 0: Baseline and guardrails

- Back up the production database.
- Record existing connections that use `oauthStrategy = paperclip_cloud_connector`
  (expected: none working on Synware instances, since enrollment never
  completed) and any grants that depend on them.
- Add a CI check (for example `scripts/check-no-paperclip-cloud.mjs`) that
  fails on new references to `PAPERCLIP_CLOUD_`, `PAPERCLIP_ID_CONNECTOR_`,
  `PAPERCLIP_MANAGED_CONFIG`, `paperclip_cloud_connector`, `my.paperclip.app`
  and `x-paperclip-cloud-`, with an allowlist that shrinks every phase and is
  empty at the end.

**Done when:** backups exist, the inventory of affected rows is recorded and
the check runs in CI.

### Phase 1: Instance-owned GitHub App (replacement)

1. **Instance GitHub App registration (admin).** Reuse the manifest flow from
   `chat-github-registration.ts` to create a GitHub App owned by the Synware
   GitHub organization, with the permissions the current `github.code`
   profile uses (contents, pull requests, issues, actions read/write as today,
   metadata) and user-to-server tokens without expiration (matching current
   Cloud behaviour). Store client ID as config and client secret, private key
   and webhook secret as company secrets. Requires `PAPERCLIP_PUBLIC_URL`
   (HTTPS); production uses `https://agents.synware.cl`.
2. **New method in `github.json`**, for example `key: "instance-app"`,
   `auth: "oauth"`, `oauthStrategy: "instance_github_app"`. Authorization
   uses `https://github.com/login/oauth/authorize` with the instance app's
   client ID and a callback on the instance. Token exchange happens on the
   server. Credentials are written with `writeConnectionCredential`
   (user-scoped secret for "Just me", company secret for dedicated agent).
3. **Access snapshot.** After the token exchange, call the existing GitHub
   access refresh in `tool-access.ts` (`/user`, `/user/installations`,
   repositories per installation) to fill `providerTenant.github`. The
   resolver in `git-credentials.ts` then works unchanged.
4. **Refresh.** Reuse the generic OAuth refresh path for expiring tokens
   (non-expiring is the default).
5. **Webhooks.** Add a route such as `POST /api/github/app-webhook` that
   verifies `X-Hub-Signature-256` with the webhook secret, dedupes through
   `connection_event_deliveries` and feeds the same installation/repository
   handlers `github-connection-events.ts` uses today. Remove the dependency
   on the Cloud lease/ack loop.
6. **UI.** The GitHub connect flow offers "Connect GitHub" (instance app)
   without an enrollment step. Admins see a one-time "Register GitHub App"
   setup when the instance app is not configured.
7. **No PAT path, and resolver hardening (decided).**
   - Remove the `mcp-key` method from `github.json`, so the instance GitHub
     App is the only way to connect GitHub. Agents and the GitHub MCP tools
     use the same per-person OAuth token, so no capability is lost.
   - In `resolveManagedGitHubIdentitySelection`
     (`git-credentials.ts`), a GitHub connection counts as "configured" only
     when it has at least one grant that can provide a managed identity
     (`oauth.access_token` plus `providerTenant.github`). This protects
     legacy rows or connections created from a generic GitHub MCP URL: they no
     longer switch off the host-credential fallback or fail with "The managed
     GitHub identity is incomplete".
   - Once a person has an instance-app grant, the existing behaviour is kept:
     a missing, revoked or ambiguous identity fails visibly and never falls
     back to another person or to the host.
   - Operational rule: no `GH_TOKEN` on `srv-01` (see Rollout), so the
     server never acts with an ambient shared GitHub identity.

**Done when:** two different Paperclip users on a local instance (GitHub App registered with a temporary public URL or tunnel) each connect their own
GitHub account with "Just me", and an agent run instructed by each one clones
a private repository and pushes a commit to a disposable repository as that
person (see "Live acceptance" in `doc/execution-github-identity.md`).
Installation and repository changes on GitHub update the grant through the
webhook. No request reaches `my.paperclip.app`.

### Phase 2: Remove the Cloud connector broker

1. Delete the server files in 5.1 "Server core" and remove all consumer
   branches in `tool-access.ts`, `tool-gateway.ts`,
   `github-connection-events.ts` and `routes/tool-access.ts`, including the
   `/tools/oauth/cloud-connector/*` and `/tools/oauth/paperclip-id/callback`
   routes.
2. Remove `paperclip_cloud_connector` from the `oauthStrategy` type and
   validator and remove `connectorProfile`. Remove the Cloud methods from the
   eleven app definitions. For Gmail and Google Workspace, the existing
   `customer-*-oauth` methods become the only OAuth methods. For Asana,
   `mcp-own-oauth`. For GitHub, the Phase 1 method plus `mcp-key`.
3. UI: remove the enrollment step and the "sign-in is unavailable" state
   from `ConnectionSetupFlow.tsx`, delete `PaperclipCloudOAuthHandoff.tsx`
   and its route, delete `lib/oauthHandoff.ts` once no consumer needs it, and
   clean `AppDetail`, `AdvancedPanel`, `PasteConfigTab`, `Connections` and
   `SlackSetupPrompt`.
4. **Data migration.** For connections or grants whose stored OAuth strategy
   is `paperclip_cloud_connector`: set the grant status to
   `needs_reauthorization`, keep the connection, its policies and audit
   history, and do not delete secrets automatically (owner reconnects, as the
   connector playbook requires). Log one activity entry per affected
   connection.
5. Remove the Cloud connector env vars from `.env.example` and config
   parsing. On boot, if any of them is set, log a one-time warning that it is
   ignored. Document deleting `<instance>/secrets/paperclip-cloud-connector.json`.

**Done when:** the app builds and tests pass, the gallery shows only
self-hosted methods, existing Cloud-based connections (if any) show a
reconnect state, and the CI check no longer allows connector references.

### Phase 3: Remove the Cloud hosting runtime (server)

1. Delete `cloud-instance.ts`, `cloud-runtime-identity.ts` (service and
   middleware), `cloud-warm-standby.ts` (service and middleware),
   `cloud-control.ts`, `cloud-lifecycle-sync.ts`, `routes/cloud.ts`,
   `cloud-portfolio-error.ts` and `managed-config.ts`.
2. `index.ts` and `app.ts`: remove the Cloud DB contract, runtime identity
   restore, warm standby, managed-config parsing, the Cloud actor resolver for
   WebSocket upgrades, and the Cloud route/middleware mounts.
3. Authentication: remove `resolveCloudTenantActor`, the tenant write
   debounce and the `cloud_tenant` / `cloud_tenant_auth` actor sources from
   every union type and check listed in 5.2. Remove the Cloud header
   redactions only after the headers are no longer read anywhere.
4. `startup-refusals.ts`: remove the managed-cloud classification and keep
   the refusals themselves.
5. Instance settings: remove the managed overlay, `managedKeys` metadata and
   `PAPERCLIP_CLOUD_MANAGED_BY`. Keep the stored settings unchanged.
6. Environments and plugins: remove `managed-environments.ts`, the
   `plugins.autoInstall` path in `bundled-plugins.ts` and the Cloud install
   floor in `plugin-install-guard.ts` and `routes/plugins.ts`. Remove
   `executionMode` (general settings type and validator, the forced-
   Kubernetes branch in `heartbeat.ts`, `routes/environments.ts`,
   `routes/instance-settings.ts`, `index.ts` policy bootstrap) and
   `enableManagedSandboxOnly` (settings, `routes/agents.ts`,
   `routes/projects.ts`, `routes/environments.ts`,
   `execution-workspace-policy.ts`, `chat-github-management.ts`,
   `InstanceExperimentalSettings.tsx`, `OrganizationEnvironments.tsx`,
   `lib/managed-sandbox-environment.ts`). Leftover stored keys are handled in
   Phase 5.
7. Companies: remove the `cloud_managed` import floor, the
   `x-paperclip-cloud-async-import` header (keep `?async=1`) and tenant
   import job kinds.
8. Onboarding seed: delete the route, service, validator and schema export.
9. Health: remove the `cloud` block from `/api/health`.
10. Public MCP: remove the Cloud authority and `PAPERCLIP_CLOUD_API_ORIGIN`
    branch from MCP events.
11. Chat: read only `x-forwarded-host` / `x-forwarded-proto`; use the
    configured public URL instead of `runtimeCanonicalOrigin`.
12. OpenAPI: remove Cloud and Paperclip ID routes.

**Done when:** no server file imports a deleted module, `pnpm -r typecheck`,
`pnpm test:run` and `pnpm build` pass, and `/api/health` on a local instance has no
`cloud` field.

### Phase 4: Remove Cloud UI surfaces

1. Delete the files in 5.3 that exist only for Cloud (`CloudSignIn`,
   `CloudAccessGate`, `CloudManagedPageGate`, `useCloudInstance`,
   `useCloudInviteUrl`, `cloud-sign-in`, `cloudLinks`, `api/cloud`).
2. `Auth.tsx` always shows the instance sign-in. `OrganizationAccess.tsx`
   uses only the instance invite flow. Settings navigation, sidebar account
   menu, onboarding wizard, new-agent setup and org chart lose their Cloud
   branches. `InstanceExperimentalSettings` loses the "managed by Paperclip
   Cloud" badges. Remove the `cloud` query keys and the `cloud` field in
   `api/health.ts`.
3. Update Storybook stories and fixtures that render Cloud states.
4. Run `pnpm check:token-gates`.

**Done when:** UI typecheck, Vitest and token gates pass, and a manual pass on
a local instance (sign-in, invite a member, settings, apps gallery, new agent,
onboarding) shows no Cloud copy or links.

### Phase 5: Database cleanup

1. Migration that drops `company_onboarding_seeds`.
2. Migration that deletes the `instance_settings` row with
   `singleton_key = 'cloud-runtime-identity/v1'` and strips `executionMode`
   and `enableManagedSandboxOnly` from the stored general and experimental
   settings (the settings schemas are strict, so leftover keys would
   otherwise fail validation).
3. Keep `connection_event_deliveries` (reused by Phase 1 webhooks) and update
   its schema comment.
4. Update `doc/DATABASE.md`.

Follow `AGENTS.md` section 6 (`pnpm db:generate`, `pnpm -r typecheck`).

**Done when:** migrations apply on a copy of the production database and the
app starts.

### Phase 6: Build, CI, tests and docs

1. `Dockerfile`: remove the `cloud` and `cloud-plugins` targets. If any
   bundled sandbox plugin is still wanted in the image, keep it in the standard
   target explicitly.
2. Delete the Cloud scripts, tests and `.github/cloud-migrator-deploy/` from
   5.4. Remove the Cloud entries in remaining workflow tests.
3. Delete `tests/e2e/cloud-auth.spec.ts`.
4. Delete `doc/cloud-build-readiness.md` and `doc/cloud-ui-snippet.md`;
   rewrite the docs listed in 5.4. `doc/connections/GITHUB.md` describes the
   instance-owned GitHub App. `doc/DEPLOYMENT-MODES.md` drops the Cloud
   sign-in and warm-pool sections. `doc/SPEC-implementation.md` drops
   `cloud_tenant`.
5. Add to `AGENTS.md` and `README.md` that this is a Synware product that does
   not track upstream, and that Cloud must not be reintroduced.
6. Empty the Phase 0 allowlist.

**Done when:** the CI check passes with an empty allowlist and the full
verification from `AGENTS.md` section 7 passes.

## 7. Rollout on srv-01

1. Verify each phase locally against its "done when" checks.
2. Production: back up first. The GitHub replacement (Phase 1) must reach
   production before or in the same release as the broker removal (Phase 2).
3. After Phase 1 is live, each developer (Jesús, Carlos) connects GitHub with
   "Just me". Remove any shared organization GitHub credential and any host
   `GH_TOKEN` on `srv-01`.
4. Remove Cloud environment variables from the `srv-01` deployment
   definitions of production.

## 8. Risks

| Risk | Mitigation |
|---|---|
| GitHub identity breaks for running agents | Phase 1 before Phase 2; live acceptance with two users. |
| Hidden coupling in very large files (`tool-access.ts` ~18k lines, `chat-channels.ts` ~37k lines) | Typecheck after each deletion; CI reference check; keep phases small. |
| Removing `cloud_tenant` changes authorization branches | Remove from union types first so the compiler finds every branch; keep authorization tests and add a test that the header path is gone. |
| Public URL not reachable from GitHub | Confirm `https://agents.synware.cl` is reachable from GitHub before Phase 1; no PAT fallback is planned. |
| Existing data referencing Cloud strategies | Phase 2 data migration marks grants for reauthorization; no secret deletion. |
| Large diff with no upstream to compare against | Accepted (decision). Commit per phase with clear messages. |

## 9. Decisions and open items

Decided on 2026-11-28:

| # | Question | Decision |
|---|---|---|
| Q1 | Production public URL | `https://agents.synware.cl` |
| Q2 | GitHub App scope | One GitHub App per instance |
| Q7 | Staging | Out of scope for now |
| Q8 | Non-managed GitHub connections | Remove the `mcp-key` method; resolver counts a GitHub connection as configured only if it can provide a managed identity |
| Q3 | `executionMode: kubernetes`, `enableManagedSandboxOnly` | Remove (Cloud multi-tenancy only) |
| Q4 | Telemetry, feedback sharing, announcements | Out of scope |
| Q5 | Fine-grained PAT method | Not now |
| Q6 | GitHub issues for this work | Not needed; track by phase in this document |

Open items:

- Confirm `https://agents.synware.cl` is reachable from GitHub (webhooks and
  OAuth callback) before deploying Phase 1 to production.

## 10. Work breakdown

No GitHub issues are created for this project. Each phase is one branch and
one pull request series, in this order:

1. Phase 0: CI guard and inventory.
2. Phase 1: Instance GitHub App (registration, OAuth, access snapshot,
   webhooks, UI, resolver hardening).
3. Phase 2: Remove Cloud connector broker and migrate affected grants.
4. Phase 3: Remove Cloud hosting runtime, `cloud_tenant`, `executionMode`,
   `enableManagedSandboxOnly`, onboarding seed.
5. Phase 4: Remove Cloud UI surfaces.
6. Phase 5: Database cleanup migrations.
7. Phase 6: Build, CI, tests and docs.
