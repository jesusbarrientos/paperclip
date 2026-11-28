import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { instanceSettings, instanceUserRoles, type Db } from "@paperclipai/db";
import { badRequest, conflict, forbidden, unprocessable } from "../errors.js";
import { logActivity } from "./activity-log.js";
import { secretService } from "./secrets.js";

/**
 * Instance-owned GitHub App.
 *
 * Each Paperclip instance registers one GitHub App (manifest flow) and uses it
 * for per-person GitHub identity: users authorize the App directly
 * (user-to-server OAuth, callback on this instance) and GitHub delivers App
 * webhooks to this instance. There is no broker in between.
 *
 * Non-secret App metadata lives in a dedicated `instance_settings` row. The
 * client secret, private key and webhook secret are organization secrets
 * referenced by id.
 */

export const INSTANCE_GITHUB_APP_STRATEGY = "instance_github_app" as const;
export const INSTANCE_GITHUB_APP_SETTINGS_KEY = "github-app/v1";
export const INSTANCE_GITHUB_APP_OAUTH_CALLBACK_PATH = "/api/tools/oauth/github-app/callback";
export const INSTANCE_GITHUB_APP_MANIFEST_CALLBACK_PATH = "/api/github/app/manifest/callback";
export const INSTANCE_GITHUB_APP_WEBHOOK_PATH = "/api/github/app-webhook";

const REGISTRATION_TTL_MS = 30 * 60_000;
const GITHUB_OAUTH_ORIGIN = "https://github.com";

export function isInstanceGitHubAppStrategy(value: unknown): value is typeof INSTANCE_GITHUB_APP_STRATEGY {
  return value === INSTANCE_GITHUB_APP_STRATEGY;
}

export type InstanceGitHubAppRecord = {
  appId: string;
  slug: string;
  clientId: string;
  ownerLogin: string | null;
  htmlUrl: string | null;
  clientSecretSecretId: string;
  privateKeySecretId: string;
  webhookSecretSecretId: string;
  publicOrigin: string;
  registeredAt: string;
  registeredByUserId: string | null;
};

type PendingRegistration = {
  stateHash: string;
  userId: string;
  origin: string;
  expiresAt: string;
};

type StoredSettings = {
  app?: InstanceGitHubAppRecord;
  pendingRegistration?: PendingRegistration;
};

export type InstanceGitHubAppStatus = {
  configured: boolean;
  appSlug: string | null;
  appUrl: string | null;
  installationUrl: string | null;
  ownerLogin: string | null;
  registeredAt: string | null;
  publicOrigin: string | null;
  /** Why an admin cannot register yet, if anything blocks it. */
  registrationBlockedReason: string | null;
};

export type InstanceGitHubAppCredentials = {
  accessToken: string;
  refreshToken: string | null;
  tokenType: string;
  accessTokenExpiresAt: string | null;
  refreshTokenExpiresAt: string | null;
  scopes: string[];
  appSlug: string;
};

export class InstanceGitHubAppError extends Error {
  constructor(
    message: string,
    readonly code:
      | "INSTANCE_GITHUB_APP_NOT_CONFIGURED"
      | "REAUTHORIZATION_REQUIRED"
      | "GITHUB_OAUTH_FAILED"
      | "GITHUB_BAD_RESPONSE",
  ) {
    super(message);
    this.name = "InstanceGitHubAppError";
  }
}

const digest = (value: string) => createHash("sha256").update(value).digest("hex");

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/** Normalize a configured public URL to a trusted HTTPS origin, or explain why it is unusable. */
export function instanceGitHubAppOrigin(input: string | null | undefined): { origin: string } | { error: string } {
  if (!input?.trim()) {
    return { error: "Set PAPERCLIP_PUBLIC_URL to this instance's public HTTPS address before registering the GitHub App." };
  }
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return { error: "PAPERCLIP_PUBLIC_URL is not a valid URL." };
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    return { error: "GitHub needs a public HTTPS address (PAPERCLIP_PUBLIC_URL) for the App callback and webhook." };
  }
  return { origin: url.origin };
}

function parseStoredSettings(value: unknown): StoredSettings {
  const raw = record(value);
  const app = record(raw.app);
  const pending = record(raw.pendingRegistration);
  const stored: StoredSettings = {};
  const appId = nonEmptyString(app.appId);
  const slug = nonEmptyString(app.slug);
  const clientId = nonEmptyString(app.clientId);
  const clientSecretSecretId = nonEmptyString(app.clientSecretSecretId);
  const privateKeySecretId = nonEmptyString(app.privateKeySecretId);
  const webhookSecretSecretId = nonEmptyString(app.webhookSecretSecretId);
  const publicOrigin = nonEmptyString(app.publicOrigin);
  if (appId && slug && clientId && clientSecretSecretId && privateKeySecretId && webhookSecretSecretId && publicOrigin) {
    stored.app = {
      appId,
      slug,
      clientId,
      ownerLogin: nonEmptyString(app.ownerLogin),
      htmlUrl: nonEmptyString(app.htmlUrl),
      clientSecretSecretId,
      privateKeySecretId,
      webhookSecretSecretId,
      publicOrigin,
      registeredAt: nonEmptyString(app.registeredAt) ?? new Date(0).toISOString(),
      registeredByUserId: nonEmptyString(app.registeredByUserId),
    };
  }
  const stateHash = nonEmptyString(pending.stateHash);
  const userId = nonEmptyString(pending.userId);
  const origin = nonEmptyString(pending.origin);
  const expiresAt = nonEmptyString(pending.expiresAt);
  if (stateHash && userId && origin && expiresAt) {
    stored.pendingRegistration = { stateHash, userId, origin, expiresAt };
  }
  return stored;
}

/**
 * Permissions match what agents need for per-person Git, `gh` and the GitHub
 * MCP server: read/write code, pull requests, issues and Actions.
 */
export function instanceGitHubAppManifest(input: { name: string; origin: string }) {
  return {
    name: input.name,
    url: input.origin,
    public: false,
    hook_attributes: {
      url: new URL(INSTANCE_GITHUB_APP_WEBHOOK_PATH, input.origin).toString(),
      active: true,
    },
    redirect_url: new URL(INSTANCE_GITHUB_APP_MANIFEST_CALLBACK_PATH, input.origin).toString(),
    callback_urls: [new URL(INSTANCE_GITHUB_APP_OAUTH_CALLBACK_PATH, input.origin).toString()],
    request_oauth_on_install: false,
    setup_on_update: false,
    default_permissions: {
      metadata: "read",
      contents: "write",
      pull_requests: "write",
      issues: "write",
      actions: "write",
    },
    default_events: ["pull_request"],
  };
}

function parseTokenResponse(value: Record<string, unknown>, now: Date, appSlug: string): InstanceGitHubAppCredentials {
  const error = nonEmptyString(value.error);
  if (error) {
    throw new InstanceGitHubAppError(
      error === "bad_refresh_token" || error === "bad_verification_code"
        ? "GitHub authorization must be repeated"
        : "GitHub rejected the authorization",
      error === "bad_refresh_token" ? "REAUTHORIZATION_REQUIRED" : "GITHUB_OAUTH_FAILED",
    );
  }
  const accessToken = nonEmptyString(value.access_token);
  if (!accessToken) throw new InstanceGitHubAppError("GitHub returned no access token", "GITHUB_BAD_RESPONSE");
  const expiresIn = typeof value.expires_in === "number" && value.expires_in > 0 ? value.expires_in : null;
  const refreshExpiresIn = typeof value.refresh_token_expires_in === "number" && value.refresh_token_expires_in > 0
    ? value.refresh_token_expires_in
    : null;
  const scope = typeof value.scope === "string" ? value.scope : "";
  return {
    accessToken,
    refreshToken: nonEmptyString(value.refresh_token),
    tokenType: nonEmptyString(value.token_type) ?? "bearer",
    accessTokenExpiresAt: expiresIn ? new Date(now.getTime() + expiresIn * 1000).toISOString() : null,
    refreshTokenExpiresAt: refreshExpiresIn ? new Date(now.getTime() + refreshExpiresIn * 1000).toISOString() : null,
    scopes: scope.split(/[,\s]+/).filter(Boolean),
    appSlug,
  };
}

export function verifyGitHubWebhookSignature(secret: string, rawBody: Buffer, signature: string | null | undefined): boolean {
  if (!signature || !/^sha256=[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = Buffer.from(`sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`);
  const received = Buffer.from(signature.toLowerCase());
  return expected.length === received.length && timingSafeEqual(expected, received);
}

export function instanceGitHubAppService(
  db: Db,
  options: {
    publicOrigin?: () => string | null;
    fetch?: typeof fetch;
    now?: () => Date;
  } = {},
) {
  const fetchImpl = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());
  const publicOrigin = options.publicOrigin ?? (() =>
    process.env.PAPERCLIP_PUBLIC_URL?.trim()
    || process.env.PAPERCLIP_AUTH_PUBLIC_BASE_URL?.trim()
    || null);

  async function readSettings(): Promise<StoredSettings> {
    const [row] = await db
      .select({ general: instanceSettings.general })
      .from(instanceSettings)
      .where(eq(instanceSettings.singletonKey, INSTANCE_GITHUB_APP_SETTINGS_KEY))
      .limit(1);
    return parseStoredSettings(row?.general);
  }

  async function writeSettings(next: StoredSettings, database: Db = db) {
    const at = now();
    await database
      .insert(instanceSettings)
      .values({
        singletonKey: INSTANCE_GITHUB_APP_SETTINGS_KEY,
        general: next as Record<string, unknown>,
        experimental: {},
        createdAt: at,
        updatedAt: at,
      })
      .onConflictDoUpdate({
        target: [instanceSettings.singletonKey],
        set: { general: next as Record<string, unknown>, updatedAt: at },
      });
  }

  async function getApp(): Promise<InstanceGitHubAppRecord | null> {
    return (await readSettings()).app ?? null;
  }

  async function resolveSecret(secretId: string, consumerId: string): Promise<string> {
    const value = await secretService(db).resolveSecretValue(secretId, "latest", {
      accessContext: {
        consumerType: "system",
        consumerId,
        actorType: "system",
      },
    });
    return value.trim();
  }

  async function requireApp(): Promise<InstanceGitHubAppRecord> {
    const app = await getApp();
    if (!app) {
      throw new InstanceGitHubAppError(
        "The GitHub App for this instance is not registered yet",
        "INSTANCE_GITHUB_APP_NOT_CONFIGURED",
      );
    }
    return app;
  }

  async function assertInstanceAdminUser(userId: string, database: Db = db) {
    const [role] = await database
      .select({ id: instanceUserRoles.id })
      .from(instanceUserRoles)
      .where(and(eq(instanceUserRoles.userId, userId), eq(instanceUserRoles.role, "instance_admin")))
      .limit(1);
    if (!role) throw forbidden("Only an instance admin can register the GitHub App");
  }

  async function tokenRequest(app: InstanceGitHubAppRecord, params: Record<string, string>) {
    const clientSecret = await resolveSecret(app.clientSecretSecretId, "instance-github-app");
    let response: Response;
    try {
      response = await fetchImpl(`${GITHUB_OAUTH_ORIGIN}/login/oauth/access_token`, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
        headers: {
          accept: "application/json",
          "content-type": "application/x-www-form-urlencoded",
          "user-agent": "Paperclip",
        },
        body: new URLSearchParams({ client_id: app.clientId, client_secret: clientSecret, ...params }).toString(),
      });
    } catch {
      throw new InstanceGitHubAppError("GitHub is temporarily unavailable", "GITHUB_OAUTH_FAILED");
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new InstanceGitHubAppError(`GitHub token request failed (HTTP ${response.status})`, "GITHUB_OAUTH_FAILED");
    }
    const body = record(await response.json().catch(() => null));
    return parseTokenResponse(body, now(), app.slug);
  }

  return {
    getApp,

    async status(): Promise<InstanceGitHubAppStatus> {
      const app = await getApp();
      const origin = instanceGitHubAppOrigin(publicOrigin());
      return {
        configured: Boolean(app),
        appSlug: app?.slug ?? null,
        appUrl: app ? (app.htmlUrl ?? `https://github.com/apps/${app.slug}`) : null,
        installationUrl: app ? `https://github.com/apps/${app.slug}/installations/new` : null,
        ownerLogin: app?.ownerLogin ?? null,
        registeredAt: app?.registeredAt ?? null,
        publicOrigin: "origin" in origin ? origin.origin : null,
        registrationBlockedReason: "error" in origin ? origin.error : null,
      };
    },

    /** Prepare a single-use GitHub App manifest registration (instance admins only). */
    async startRegistration(input: { userId: string; name: string; organization?: string | null }) {
      await assertInstanceAdminUser(input.userId);
      const origin = instanceGitHubAppOrigin(publicOrigin());
      if ("error" in origin) throw unprocessable(origin.error, { code: "github_app_public_url_required" });
      const name = input.name.trim();
      if (!name || name.length > 34) throw badRequest("Enter an App name with at most 34 characters");
      const organization = input.organization?.trim() || null;
      if (organization && !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(organization)) {
        throw badRequest("Enter a valid GitHub organization login");
      }
      const settings = await readSettings();
      if (settings.app) throw conflict("This instance already has a GitHub App");
      const state = randomBytes(32).toString("base64url");
      const expiresAt = new Date(now().getTime() + REGISTRATION_TTL_MS);
      await writeSettings({
        ...settings,
        pendingRegistration: {
          stateHash: digest(state),
          userId: input.userId,
          origin: origin.origin,
          expiresAt: expiresAt.toISOString(),
        },
      });
      await logActivity(db, {
        actorType: "user",
        actorId: input.userId,
        action: "instance_github_app.registration_started",
        entityType: "instance",
        entityId: INSTANCE_GITHUB_APP_SETTINGS_KEY,
        details: { organization, expiresAt: expiresAt.toISOString() },
      });
      const registrationUrl = new URL(
        organization
          ? `https://github.com/organizations/${encodeURIComponent(organization)}/settings/apps/new`
          : "https://github.com/settings/apps/new",
      );
      registrationUrl.searchParams.set("state", state);
      return {
        expiresAt: expiresAt.toISOString(),
        registrationUrl: registrationUrl.toString(),
        manifest: instanceGitHubAppManifest({ name, origin: origin.origin }),
      };
    },

    /** Exchange the manifest code for App credentials and store them. Returns the setup return path. */
    async completeRegistration(state: string, code: string): Promise<string> {
      if (!/^[A-Za-z0-9_-]{43}$/.test(state) || !/^[a-zA-Z0-9_-]{1,256}$/.test(code)) {
        throw badRequest("Invalid GitHub App registration return");
      }
      const settings = await readSettings();
      const pending = settings.pendingRegistration;
      if (
        !pending
        || pending.stateHash !== digest(state)
        || Date.parse(pending.expiresAt) <= now().getTime()
      ) {
        throw conflict("This GitHub App registration expired or was already used. Start the registration again.");
      }
      // Single use: clear the pending state before talking to GitHub.
      await writeSettings({ app: settings.app });
      if (settings.app) throw conflict("This instance already has a GitHub App");
      await assertInstanceAdminUser(pending.userId);
      let response: Response;
      try {
        response = await fetchImpl(`https://api.github.com/app-manifests/${encodeURIComponent(code)}/conversions`, {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(25_000),
          headers: {
            accept: "application/vnd.github+json",
            "x-github-api-version": "2022-11-28",
            "user-agent": "Paperclip",
          },
        });
      } catch {
        throw unprocessable("GitHub is temporarily unavailable. Start the registration again.");
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw unprocessable(`GitHub rejected the App registration (HTTP ${response.status}). Start the registration again.`);
      }
      const app = record(await response.json().catch(() => null));
      const appId = typeof app.id === "number" && Number.isSafeInteger(app.id) && app.id > 0 ? String(app.id) : null;
      const slug = nonEmptyString(app.slug);
      const clientId = nonEmptyString(app.client_id);
      const clientSecret = nonEmptyString(app.client_secret);
      const pem = nonEmptyString(app.pem);
      const webhookSecret = nonEmptyString(app.webhook_secret);
      if (!appId || !slug || !/^[a-z0-9-]+$/.test(slug) || !clientId || !clientSecret || !pem || !webhookSecret) {
        throw unprocessable("GitHub returned incomplete App credentials. Start the registration again.");
      }
      const owner = record(app.owner);
      const vault = secretService(db);
      const actor = { userId: pending.userId };
      const suffix = randomBytes(4).toString("hex");
      const create = (label: string, key: string, value: string) => vault.create({
        name: `GitHub App ${slug} ${label} ${suffix}`,
        key: `instance_github_app.${key}.${suffix}`,
        provider: "local_encrypted",
        value,
        description: `Instance GitHub App ${slug}: ${label}.`,
      }, actor);
      const [clientSecretRow, privateKeyRow, webhookSecretRow] = [
        await create("client secret", "client_secret", clientSecret),
        await create("private key", "private_key", pem),
        await create("webhook secret", "webhook_secret", webhookSecret),
      ];
      const registered: InstanceGitHubAppRecord = {
        appId,
        slug,
        clientId,
        ownerLogin: nonEmptyString(owner.login),
        htmlUrl: nonEmptyString(app.html_url),
        clientSecretSecretId: clientSecretRow.id,
        privateKeySecretId: privateKeyRow.id,
        webhookSecretSecretId: webhookSecretRow.id,
        publicOrigin: pending.origin,
        registeredAt: now().toISOString(),
        registeredByUserId: pending.userId,
      };
      await writeSettings({ app: registered });
      await logActivity(db, {
        actorType: "user",
        actorId: pending.userId,
        action: "instance_github_app.registered",
        entityType: "instance",
        entityId: INSTANCE_GITHUB_APP_SETTINGS_KEY,
        details: { appId, slug, ownerLogin: registered.ownerLogin },
      });
      return "/apps/connect?app=github";
    },

    /** Build the GitHub user-to-server authorization URL for one OAuth state. */
    async startAuthorization(input: { state: string; redirectUri: string }) {
      const app = await requireApp();
      const url = new URL(`${GITHUB_OAUTH_ORIGIN}/login/oauth/authorize`);
      url.searchParams.set("client_id", app.clientId);
      url.searchParams.set("redirect_uri", input.redirectUri);
      url.searchParams.set("state", input.state);
      return { authorizationUrl: url.toString(), appSlug: app.slug };
    },

    async exchangeCode(input: { code: string; redirectUri: string }): Promise<InstanceGitHubAppCredentials> {
      if (!/^[A-Za-z0-9_-]{1,256}$/.test(input.code)) {
        throw new InstanceGitHubAppError("GitHub returned an invalid authorization code", "GITHUB_BAD_RESPONSE");
      }
      return tokenRequest(await requireApp(), { code: input.code, redirect_uri: input.redirectUri });
    },

    async refresh(refreshToken: string): Promise<InstanceGitHubAppCredentials> {
      return tokenRequest(await requireApp(), { grant_type: "refresh_token", refresh_token: refreshToken });
    },

    async verifyWebhook(rawBody: Buffer | undefined, signature: string | null | undefined): Promise<boolean> {
      const app = await getApp();
      if (!app || !rawBody) return false;
      const secret = await resolveSecret(app.webhookSecretSecretId, "instance-github-app-webhook");
      return verifyGitHubWebhookSignature(secret, rawBody, signature);
    },
  };
}

export type InstanceGitHubAppService = ReturnType<typeof instanceGitHubAppService>;
