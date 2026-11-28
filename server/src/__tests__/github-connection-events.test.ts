import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  organizations,
  connectionEventDeliveries,
  connectionGrants,
  createDb,
  externalObjects,
  toolApplications,
  toolConnections,
} from "@paperclipai/db";
import { eq } from "drizzle-orm";
import { githubConnectionEventService, normalizeGitHubWebhook } from "../services/github-connection-events.js";
import { subscribeLiveEvents } from "../services/live-events.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

describeEmbeddedPostgres("GitHub connection event delivery", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-github-events-");
    db = createDb(tempDb.connectionString);
  }, 20_000);

  afterEach(async () => {
    await db.delete(activityLog);
    await db.delete(connectionEventDeliveries);
    await db.delete(externalObjects);
    await db.delete(connectionGrants);
    await db.delete(toolConnections);
    await db.delete(toolApplications);
    await db.delete(organizations);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  it("applies a normalized merged PR once, updates the snapshot, and acknowledges Cloud", async () => {
    const companyId = randomUUID();
    const userId = `github-owner-${randomUUID()}`;
    const applicationId = randomUUID();
    const connectionId = randomUUID();
    const grantId = randomUUID();
    await db.insert(organizations).values({ id: companyId, name: "Paperclip", issuePrefix: "GHE" });
    await db.insert(toolApplications).values({
      id: applicationId,
      applicationKey: `github-${randomUUID()}`,
      name: "GitHub",
      type: "mcp_server",
      status: "active",
    });
    await db.insert(toolConnections).values({
      id: connectionId,
      applicationId,
      name: "GitHub",
      uid: `github-${randomUUID()}`,
      transport: "mcp_remote",
      authKind: "oauth",
      credentialPolicy: "per_user",
      status: "active",
      enabled: true,
      config: { sourceTemplateKey: "github", oauth: { strategy: "instance_github_app" } },
      transportConfig: {},
    });
    await db.insert(connectionGrants).values({
      id: grantId,
      connectionId,
      kind: "user",
      subjectUserId: userId,
      status: "active",
      isDefault: false,
      providerTenant: {
        oauth: { strategy: "instance_github_app", accessTokenExpiresAt: null },
        github: {
          userId: "42",
          login: "octocat",
          installationCount: 1,
          repositoryCount: 3,
          repositorySelection: "selected",
          installationIds: ["101"],
          installationOwnerLogins: ["paperclipai"],
          repositories: [{ id: "203", fullName: "paperclipai/removed", installationId: "101" }],
          webhookHealth: "pending",
        },
      },
    });
    const externalObjectId = randomUUID();
    await db.insert(externalObjects).values({
      id: externalObjectId,
      providerKey: "github",
      objectType: "pull_request",
      externalId: "paperclipai/paperclip#pull/123",
      statusCategory: "open",
      statusTone: "info",
      data: { provider: "github", marker: "preserved" },
    });

    const deliveryId = "delivery_merged_123";
    const rawBody = {
      action: "closed",
      installation: { id: 101 },
      repository: { id: 99, full_name: "paperclipai/paperclip" },
      sender: { id: 7, login: "octocat" },
      pull_request: {
        number: 123,
        state: "closed",
        merged: true,
        merged_at: "2026-09-04T11:59:00.000Z",
        updated_at: "2026-09-04T11:59:01.000Z",
        html_url: "https://github.com/paperclipai/paperclip/pull/123",
        head: { ref: "feature", sha: "a".repeat(40) },
        base: { ref: "master", sha: "b".repeat(40) },
        body: "private pull request body",
        comments: [{ body: "private review comment" }],
        accessToken: "ghu_must_not_be_persisted",
        arbitraryNested: { credential: "also-must-not-be-persisted" },
      },
    };
    let currentTime = new Date("2026-09-04T12:00:05.000Z");
    const service = githubConnectionEventService(db, { now: () => currentTime });
    const webhook = () => normalizeGitHubWebhook(deliveryId, "pull_request", rawBody, new Date("2026-09-04T12:00:00.000Z"));

    await expect(service.handleWebhook(webhook())).resolves.toBe("processed");
    const [snapshot] = await db.select().from(externalObjects).where(eq(externalObjects.id, externalObjectId));
    expect(snapshot).toMatchObject({
      statusKey: "merged",
      statusLabel: "Merged",
      statusCategory: "succeeded",
      statusTone: "success",
      isTerminal: true,
      remoteVersion: "2026-09-04T11:59:01.000Z",
      data: expect.objectContaining({ marker: "preserved", merged: true, headRef: "feature", baseSha: "b".repeat(40) }),
    });
    const [grant] = await db.select().from(connectionGrants).where(eq(connectionGrants.id, grantId));
    expect(grant?.providerTenant?.github).toMatchObject({ webhookHealth: "healthy", lastWebhookAt: currentTime.toISOString() });
    const [receipt] = await db.select().from(connectionEventDeliveries).where(eq(
      connectionEventDeliveries.providerDeliveryId,
      deliveryId,
    ));
    expect(receipt).toMatchObject({
      status: "processed",
      attempts: 1,
      provider: "github",
      normalizedPayload: {
        repository: "paperclipai/paperclip",
        number: 123,
        state: "closed",
        merged: true,
        mergedAt: "2026-09-04T11:59:00.000Z",
        updatedAt: "2026-09-04T11:59:01.000Z",
        url: "https://github.com/paperclipai/paperclip/pull/123",
        headRef: "feature",
        headSha: "a".repeat(40),
        baseRef: "master",
        baseSha: "b".repeat(40),
      },
    });
    expect(JSON.stringify(receipt)).not.toMatch(/private pull request|private review|ghu_|also-must-not/);
    const [activity] = await db.select().from(activityLog).where(eq(activityLog.action, "tool_connection.webhook_processed"));
    expect(activity?.details).toEqual({
      provider: "github",
      event: "pull_request",
      action: "closed",
      deliveryId,
      installationId: "101",
      repositoryId: "99",
    });

    // GitHub redelivers on a slow or failed acknowledgement; a processed delivery is a no-op.
    currentTime = new Date(currentTime.getTime() + 6_000);
    await expect(service.handleWebhook(webhook())).resolves.toBe("duplicate");
    const [duplicateReceipt] = await db.select().from(connectionEventDeliveries).where(eq(
      connectionEventDeliveries.providerDeliveryId,
      deliveryId,
    ));
    expect(duplicateReceipt?.attempts).toBe(1);
  });

  it.each([false, true])("applies installation events once without discarding newer verified access (refreshed: %s)", async (refreshed) => {
    const companyId = randomUUID();
    const applicationId = randomUUID();
    const connectionId = randomUUID();
    const grantId = randomUUID();
    await db.insert(organizations).values({ id: companyId, name: "Paperclip", issuePrefix: "GHI" });
    await db.insert(toolApplications).values({
      id: applicationId,
      applicationKey: `github-${randomUUID()}`,
      name: "GitHub",
      type: "mcp_server",
      status: "active",
    });
    await db.insert(toolConnections).values({
      id: connectionId,
      applicationId,
      name: "GitHub",
      uid: `github-${randomUUID()}`,
      transport: "mcp_remote",
      authKind: "oauth",
      credentialPolicy: "per_user",
      status: "active",
      enabled: true,
      config: { sourceTemplateKey: "github", oauth: { strategy: "instance_github_app" } },
      transportConfig: {},
    });
    await db.insert(connectionGrants).values({
      id: grantId,
      connectionId,
      kind: "user",
      subjectUserId: `github-owner-${randomUUID()}`,
      status: "active",
      isDefault: false,
      providerTenant: {
        oauth: { strategy: "instance_github_app", accessTokenExpiresAt: null },
        github: {
          userId: "42",
          login: "octocat",
          installationCount: 1,
          repositoryCount: 3,
          repositorySelection: "selected",
          installationIds: ["101"],
          installationOwnerLogins: ["paperclipai"],
          repositories: [{ id: "203", fullName: "paperclipai/removed", installationId: "101" }],
          webhookHealth: "pending",
        },
      },
    });

    const deliveryId = "delivery_repository_change_101";
    const rawBody = {
      action: "added",
      installation: { id: 101 },
      repository_selection: "selected",
      repositories_added: [{ id: 201 }, { id: 202 }],
      repositories_removed: [{ id: 203 }],
    };
    if (refreshed) {
      const [latest] = await db.select().from(connectionGrants).where(eq(connectionGrants.id, grantId));
      await db.update(connectionGrants).set({ providerTenant: {
        ...latest!.providerTenant,
        github: { ...latest!.providerTenant!.github!, lastAccessRefreshAt: "2026-09-04T12:00:02.000Z" },
      } }).where(eq(connectionGrants.id, grantId));
    }
    let currentTime = new Date("2026-09-04T12:00:05.000Z");
    const service = githubConnectionEventService(db, { now: () => currentTime });
    const webhook = () => normalizeGitHubWebhook(
      deliveryId, "installation_repositories", rawBody, new Date("2026-09-04T12:00:00.000Z"),
    );

    const unsubscribe = subscribeLiveEvents(() => {
      throw new Error("fixture live subscriber failed");
    });
    await expect(service.handleWebhook(webhook())).resolves.toBe("processed");
    unsubscribe();
    let [grant] = await db.select().from(connectionGrants).where(eq(connectionGrants.id, grantId));
    expect(grant?.providerTenant?.github).toMatchObject({ repositoryCount: refreshed ? 3 : 4, webhookHealth: "healthy" });
    if (refreshed) {
      expect(grant?.providerTenant?.github?.repositories).toHaveLength(1);
    } else {
      expect(grant?.providerTenant?.github?.repositories).toBeUndefined();
    }

    currentTime = new Date(currentTime.getTime() + 6_000);
    await expect(service.handleWebhook(webhook())).resolves.toBe("duplicate");
    [grant] = await db.select().from(connectionGrants).where(eq(connectionGrants.id, grantId));
    expect(grant?.providerTenant?.github?.repositoryCount).toBe(refreshed ? 3 : 4);
    const [receipt] = await db.select().from(connectionEventDeliveries).where(eq(
      connectionEventDeliveries.providerDeliveryId,
      deliveryId,
    ));
    expect(receipt).toMatchObject({ status: "processed", attempts: 1 });
  });

  it("ignores deliveries for installations no grant is bound to", async () => {
    const service = githubConnectionEventService(db);
    const unbound = normalizeGitHubWebhook("delivery-unbound", "pull_request", {
      action: "opened",
      installation: { id: 999 },
      pull_request: { number: 1, state: "open" },
    }, new Date());
    await expect(service.handleWebhook(unbound)).resolves.toBe("ignored");
    const withoutInstallation = normalizeGitHubWebhook("delivery-none", "pull_request", { action: "opened" }, new Date());
    await expect(service.handleWebhook(withoutInstallation)).resolves.toBe("ignored");
    await expect(db.select().from(connectionEventDeliveries)).resolves.toHaveLength(0);
  });
});

describe("normalizeGitHubWebhook", () => {
  it("keeps only the bounded allowlist of installation and pull request fields", () => {
    const event = normalizeGitHubWebhook("d-1", "installation", {
      action: "deleted",
      installation: { id: 5, account: { id: 8, login: "paperclipai", secret: "nope" }, repository_selection: "all" },
      sender: { id: 1, login: "octocat" },
      token: "ghs_nope",
    }, new Date("2026-09-04T12:00:00.000Z"));
    expect(event).toMatchObject({
      id: "d-1",
      provider: "github",
      event: "installation",
      action: "deleted",
      installationId: "5",
      createdAt: "2026-09-04T12:00:00.000Z",
      payload: { accountId: "8", accountLogin: "paperclipai", repositorySelection: "all", senderLogin: "octocat" },
    });
    expect(JSON.stringify(event)).not.toMatch(/ghs_nope|secret/);
  });
});
