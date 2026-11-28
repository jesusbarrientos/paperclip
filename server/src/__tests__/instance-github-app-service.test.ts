import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDb, instanceSettings, instanceUserRoles } from "@paperclipai/db";
import { instanceGitHubAppService } from "../services/instance-github-app.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { createHmac } from "node:crypto";

const support = await getEmbeddedPostgresTestSupport();
const describeDb = support.supported ? describe : describe.skip;

describeDb("instance GitHub App service", () => {
  let db!: ReturnType<typeof createDb>;
  let temp: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const admin = "admin-user";
  const clock = () => new Date("2026-11-28T12:00:00.000Z");
  const conversion = {
    id: 4242, slug: "paperclip-test", client_id: "Iv1.abc", client_secret: "client-secret",
    pem: "-----BEGIN RSA PRIVATE KEY-----\nx\n-----END RSA PRIVATE KEY-----", webhook_secret: "whsec",
    html_url: "https://github.com/apps/paperclip-test", owner: { login: "acme" },
  };

  beforeAll(async () => {
    temp = await startEmbeddedPostgresTestDatabase("paperclip-github-app-");
    db = createDb(temp.connectionString);
  }, 30_000);
  afterAll(async () => { await temp?.cleanup(); });
  beforeEach(async () => {
    await db.delete(instanceSettings);
    await db.delete(instanceUserRoles);
    await db.insert(instanceUserRoles).values({ userId: admin, role: "instance_admin" });
  });

  const make = (fetchImpl?: typeof fetch, origin: string | null = "https://paperclip.example") =>
    instanceGitHubAppService(db, { publicOrigin: () => origin, fetch: fetchImpl, now: clock });

  it("reports an unconfigured app and why registration is blocked without HTTPS", async () => {
    const status = await make(undefined, "http://localhost:3100").status();
    expect(status).toMatchObject({ configured: false, appSlug: null, publicOrigin: null });
    expect(status.registrationBlockedReason).toMatch(/HTTPS/);
  });

  it("only lets instance admins start registration and requires a public HTTPS URL", async () => {
    await expect(make().startRegistration({ userId: "someone", name: "Paperclip" })).rejects.toThrow(/instance admin/);
    await expect(make(undefined, null).startRegistration({ userId: admin, name: "Paperclip" })).rejects.toThrow(/PAPERCLIP_PUBLIC_URL/);
    await expect(make().startRegistration({ userId: admin, name: "x".repeat(35) })).rejects.toThrow(/34/);
    await expect(make().startRegistration({ userId: admin, name: "P", organization: "bad org!" })).rejects.toThrow(/organization/);
  });

  it("registers once through the manifest flow and vaults the credentials", async () => {
    const fetchMock = vi.fn(async () => Response.json(conversion, { status: 201 }));
    const svc = make(fetchMock as unknown as typeof fetch);
    const start = await svc.startRegistration({ userId: admin, name: "Paperclip", organization: "acme" });
    expect(start.registrationUrl).toContain("/organizations/acme/settings/apps/new");
    const state = new URL(start.registrationUrl).searchParams.get("state")!;

    await expect(svc.completeRegistration("A".repeat(43), "code1")).rejects.toThrow(/expired or was already used/);
    const returnPath = await svc.completeRegistration(state, "code1");
    expect(returnPath).toBe("/apps/connect?app=github");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // The state is single use.
    await expect(svc.completeRegistration(state, "code1")).rejects.toThrow(/expired or was already used/);

    const app = await svc.getApp();
    expect(app).toMatchObject({ appId: "4242", slug: "paperclip-test", clientId: "Iv1.abc", ownerLogin: "acme" });
    expect(JSON.stringify(app)).not.toMatch(/client-secret|BEGIN RSA|whsec/);
    await expect(svc.startRegistration({ userId: admin, name: "Again" })).rejects.toThrow(/already has/);
    const auth = await svc.startAuthorization({ state: "st", redirectUri: "https://paperclip.example/cb" });
    expect(auth.authorizationUrl).toContain("client_id=Iv1.abc");

    const body = Buffer.from("{}");
    const sig = `sha256=${createHmac("sha256", "whsec").update(body).digest("hex")}`;
    await expect(svc.verifyWebhook(body, sig)).resolves.toBe(true);
    await expect(svc.verifyWebhook(body, "sha256=" + "0".repeat(64))).resolves.toBe(false);
    await expect(svc.verifyWebhook(undefined, sig)).resolves.toBe(false);
  });

  it("rejects incomplete credentials and GitHub failures, consuming the state", async () => {
    for (const response of [() => Response.json({ id: 1 }), () => new Response("no", { status: 404 })]) {
      const svc = make((async () => response()) as unknown as typeof fetch);
      const start = await svc.startRegistration({ userId: admin, name: "Paperclip" });
      const state = new URL(start.registrationUrl).searchParams.get("state")!;
      await expect(svc.completeRegistration(state, "code")).rejects.toThrow();
      await expect(svc.getApp()).resolves.toBeNull();
    }
  });

  it("exchanges and refreshes user tokens and maps GitHub errors", async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (String(url).includes("app-manifests")) return Response.json(conversion, { status: 201 });
      calls.push(String(init.body));
      return Response.json(calls.length === 1
        ? { access_token: "ghu_1", refresh_token: "ghr_1", expires_in: 28800, refresh_token_expires_in: 15811200, scope: "" }
        : { error: "bad_refresh_token" });
    });
    const svc = make(fetchMock as unknown as typeof fetch);
    await expect(svc.exchangeCode({ code: "abc", redirectUri: "https://x/cb" })).rejects.toThrow(/not registered/);
    const start = await svc.startRegistration({ userId: admin, name: "Paperclip" });
    await svc.completeRegistration(new URL(start.registrationUrl).searchParams.get("state")!, "code");

    const credentials = await svc.exchangeCode({ code: "abc", redirectUri: "https://x/cb" });
    expect(credentials).toMatchObject({ accessToken: "ghu_1", refreshToken: "ghr_1", appSlug: "paperclip-test" });
    expect(credentials.accessTokenExpiresAt).toBe("2026-11-28T20:00:00.000Z");
    expect(calls[0]).toContain("client_secret=client-secret");
    await expect(svc.refresh("ghr_1")).rejects.toMatchObject({ code: "REAUTHORIZATION_REQUIRED" });
    await expect(svc.exchangeCode({ code: "bad code!", redirectUri: "https://x/cb" })).rejects.toThrow(/invalid authorization code/);
  });
});
