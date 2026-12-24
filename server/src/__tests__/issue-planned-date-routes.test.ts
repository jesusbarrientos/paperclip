import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { organizations, companyMemberships, createDb, issues, principalPermissionGrants } from "@paperclipai/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { errorHandler } from "../middleware/index.js";
import { issueRoutes } from "../routes/issues.js";
import { ensureHumanRoleDefaultGrants } from "../services/principal-access-compatibility.js";
import { membershipUpsert } from "./helpers/reset-organization.js";

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres issue list route tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describeEmbeddedPostgres("issue planned date (calendar) routes", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-issue-planned-date-");
    db = createDb(tempDb.connectionString);
  }, 20_000);

  afterEach(async () => {
    await db.delete(issues);
    await db.delete(principalPermissionGrants);
    await db.delete(companyMemberships);
    await db.delete(organizations);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  function createApp() {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).actor = {
        type: "board",
        userId: "cloud-user-1",
        memberships: [{ membershipRole: "owner", status: "active" }],
        source: "session",
        isInstanceAdmin: false,
      };
      next();
    });
    app.use("/api", issueRoutes(db, {} as any));
    app.use(errorHandler);
    return app;
  }

  function uniqueIssuePrefix() {
    return `P${randomUUID().replace(/-/g, "").slice(0, 4).toUpperCase()}`;
  }

  async function seedCloudTenantMember() {
    await db.insert(companyMemberships).values({
      principalType: "user",
      principalId: "cloud-user-1",
      status: "active",
      membershipRole: "owner",
      updatedAt: new Date(),
    }).onConflictDoUpdate(membershipUpsert);
    await ensureHumanRoleDefaultGrants(db, {
      principalId: "cloud-user-1",
      membershipRole: "owner",
      grantedByUserId: null,
    });
  }

  async function seedOrg() {
    await db.insert(organizations).values({
      name: "Paperclip",
      issuePrefix: uniqueIssuePrefix(),
      requireBoardApprovalForNewAgents: false,
    });
    await seedCloudTenantMember();
  }

  it("persists plannedDate as a plain calendar day and returns it in the list", async () => {
    await seedOrg();
    await db.insert(issues).values({ title: "Reel script", status: "todo", priority: "medium", plannedDate: "2026-12-22" });

    const res = await request(createApp()).get("/api/issues").query({ limit: "20" });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].plannedDate).toBe("2026-12-22");
  });

  it("filters by an inclusive plannedFrom/plannedTo range and skips unscheduled issues", async () => {
    await seedOrg();
    await db.insert(issues).values([
      { title: "Before", status: "todo", priority: "medium", plannedDate: "2026-11-30" },
      { title: "First day", status: "todo", priority: "medium", plannedDate: "2026-12-01" },
      { title: "Last day", status: "todo", priority: "medium", plannedDate: "2026-12-31" },
      { title: "After", status: "todo", priority: "medium", plannedDate: "2027-01-01" },
      { title: "Unscheduled", status: "todo", priority: "medium" },
    ]);

    const res = await request(createApp())
      .get("/api/issues")
      .query({ plannedFrom: "2026-12-01", plannedTo: "2026-12-31", limit: "20" });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.map((issue: { title: string }) => issue.title).sort()).toEqual(["First day", "Last day"]);
  });

  it("supports a one-sided range", async () => {
    await seedOrg();
    await db.insert(issues).values([
      { title: "Early", status: "todo", priority: "medium", plannedDate: "2026-01-01" },
      { title: "Late", status: "todo", priority: "medium", plannedDate: "2026-12-01" },
    ]);

    const res = await request(createApp()).get("/api/issues").query({ plannedFrom: "2026-06-01", limit: "20" });

    expect(res.body.map((issue: { title: string }) => issue.title)).toEqual(["Late"]);
  });

  it.each([
    ["plannedFrom", "2026-13-01"],
    ["plannedTo", "tomorrow"],
    ["plannedFrom", "2026-02-30"],
  ])("returns 400 for a malformed %s (%s)", async (name, value) => {
    await seedOrg();

    const res = await request(createApp()).get("/api/issues").query({ [name]: value });

    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: `${name} must be a YYYY-MM-DD date when provided` });
  });

  it("sets, changes and clears plannedDate through PATCH /issues/:id", async () => {
    await seedOrg();
    const [issue] = await db
      .insert(issues)
      .values({ title: "Plan me", status: "todo", priority: "medium" })
      .returning();
    const app = createApp();

    const set = await request(app).patch(`/api/issues/${issue!.id}`).send({ plannedDate: "2026-12-24" });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect(set.body.plannedDate).toBe("2026-12-24");

    const moved = await request(app).patch(`/api/issues/${issue!.id}`).send({ plannedDate: "2027-01-05" });
    expect(moved.body.plannedDate).toBe("2027-01-05");

    const cleared = await request(app).patch(`/api/issues/${issue!.id}`).send({ plannedDate: null });
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
    expect(cleared.body.plannedDate).toBeNull();

    const [stored] = await db.select({ plannedDate: issues.plannedDate }).from(issues).where(eq(issues.id, issue!.id));
    expect(stored!.plannedDate).toBeNull();
  });

  it("rejects an impossible plannedDate on update", async () => {
    await seedOrg();
    const [issue] = await db
      .insert(issues)
      .values({ title: "Plan me", status: "todo", priority: "medium" })
      .returning();

    const res = await request(createApp()).patch(`/api/issues/${issue!.id}`).send({ plannedDate: "2026-02-30" });

    expect(res.status).toBe(400);
  });
});
