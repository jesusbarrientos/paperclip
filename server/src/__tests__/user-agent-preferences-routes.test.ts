import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockSvc = vi.hoisted(() => ({ get: vi.fn(), upsert: vi.fn() }));
const mockLogActivity = vi.hoisted(() => vi.fn());

async function createApp(actor: Record<string, unknown>) {
  vi.doMock("../services/index.js", () => ({ logActivity: mockLogActivity }));
  vi.doMock("../services/user-agent-preferences.js", () => ({
    userAgentPreferencesService: () => mockSvc,
  }));
  vi.doMock("../services/organization.js", () => ({
    organizationService: () => ({ requireId: async () => "company-1" }),
  }));
  const [{ userAgentPreferencesRoutes }, { errorHandler }] = await Promise.all([
    import("../routes/user-agent-preferences.js"),
    import("../middleware/index.js"),
  ]);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.actor = actor as never;
    next();
  });
  app.use("/api", userAgentPreferencesRoutes({} as never));
  app.use(errorHandler);
  return app;
}

const member = {
  type: "board",
  userId: "user-1",
  source: "session",
  isInstanceAdmin: false,
  memberships: [{ membershipRole: "member", status: "active" }],
};

describe("user agent preferences routes", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mockSvc.get.mockResolvedValue({
      responseLanguage: null,
      instanceDefaultLanguage: "es",
      effectiveLanguage: "es",
    });
    mockSvc.upsert.mockResolvedValue({
      responseLanguage: "en",
      instanceDefaultLanguage: "es",
      effectiveLanguage: "en",
    });
  });

  it("returns the caller's preferences", async () => {
    const app = await createApp(member);
    const res = await request(app).get("/api/user-agent-preferences/me");
    expect(res.status).toBe(200);
    expect(res.body.effectiveLanguage).toBe("es");
    expect(mockSvc.get).toHaveBeenCalledWith("user-1");
  });

  it("saves a language and logs the change", async () => {
    const app = await createApp(member);
    const res = await request(app).put("/api/user-agent-preferences/me").send({ responseLanguage: "en" });
    expect(res.status).toBe(200);
    expect(mockSvc.upsert).toHaveBeenCalledWith("user-1", "en");
    expect(mockLogActivity).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: "user_agent_preferences.updated" }),
    );
  });

  it("clears the choice with null", async () => {
    const app = await createApp(member);
    const res = await request(app).put("/api/user-agent-preferences/me").send({ responseLanguage: null });
    expect(res.status).toBe(200);
    expect(mockSvc.upsert).toHaveBeenCalledWith("user-1", null);
  });

  it("rejects unknown languages", async () => {
    const app = await createApp(member);
    const res = await request(app).put("/api/user-agent-preferences/me").send({ responseLanguage: "klingon" });
    expect(res.status).toBe(400);
    expect(mockSvc.upsert).not.toHaveBeenCalled();
  });
});
