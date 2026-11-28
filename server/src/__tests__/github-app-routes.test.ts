import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { githubAppRoutes } from "../routes/github-app.js";
import { errorHandler } from "../middleware/index.js";

function build(opts: { verified?: boolean; result?: string } = {}) {
  const verifyWebhook = vi.fn(async () => opts.verified ?? true);
  const completeRegistration = vi.fn(async () => "/apps/connect");
  const handleWebhook = vi.fn(async () => opts.result ?? "processed");
  const db = { select: () => ({ from: () => ({ limit: async () => [{ issuePrefix: "ACME" }] }) }) } as never;
  const app = express();
  app.use(express.json({ verify: (req, _res, buf) => { (req as { rawBody?: Buffer }).rawBody = buf; } }));
  app.use("/api", githubAppRoutes(db, {
    instanceGitHubApp: { verifyWebhook, completeRegistration } as never,
    githubEvents: { handleWebhook } as never,
  }));
  app.use(errorHandler);
  return { app, verifyWebhook, completeRegistration, handleWebhook };
}

const headers = { "x-github-delivery": "d-1", "x-github-event": "pull_request", "x-hub-signature-256": "sha256=x" };

describe("GitHub App public routes", () => {
  it("redirects the manifest callback to the stored return path with no caching", async () => {
    const { app, completeRegistration } = build();
    const res = await request(app).get("/api/github/app/manifest/callback?state=s&code=c");
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("/ACME/apps/connect");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(completeRegistration).toHaveBeenCalledWith("s", "c");
  });

  it("rejects an invalid signature without processing the event", async () => {
    const { app, handleWebhook } = build({ verified: false });
    const res = await request(app).post("/api/github/app-webhook").set(headers).send({ action: "closed" });
    expect(res.status).toBe(401);
    expect(handleWebhook).not.toHaveBeenCalled();
  });

  it("answers ping without touching connection events", async () => {
    const { app, handleWebhook } = build();
    const res = await request(app).post("/api/github/app-webhook").set({ ...headers, "x-github-event": "ping" }).send({});
    expect(res.status).toBe(202);
    expect(handleWebhook).not.toHaveBeenCalled();
  });

  it("acknowledges verified deliveries with the processing result", async () => {
    const { app, handleWebhook } = build({ result: "duplicate" });
    const res = await request(app).post("/api/github/app-webhook").set(headers).send({ action: "closed" });
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ status: "duplicate" });
    expect(handleWebhook).toHaveBeenCalledTimes(1);
  });

  it.each([
    { "x-github-delivery": "" },
    { "x-github-event": "Bad Event!" },
    { "x-github-delivery": "x".repeat(101) },
  ])("rejects malformed delivery headers %#", async (override) => {
    const { app, verifyWebhook } = build();
    const res = await request(app).post("/api/github/app-webhook").set({ ...headers, ...override }).send({});
    expect(res.status).toBe(400);
    expect(verifyWebhook).not.toHaveBeenCalled();
  });
});
