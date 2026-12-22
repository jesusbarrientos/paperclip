import { Router } from "express";
import type { Db } from "@paperclipai/db";
import { upsertUserAgentPreferencesSchema } from "@paperclipai/shared";
import { validate } from "../middleware/validate.js";
import { logActivity } from "../services/index.js";
import { userAgentPreferencesService } from "../services/user-agent-preferences.js";
import { organizationService } from "../services/organization.js";
import { assertBoard, assertOrgAccess, getActorInfo } from "./authz.js";

export function userAgentPreferencesRoutes(db: Db) {
  const router = Router();
  const svc = userAgentPreferencesService(db);

  router.get("/user-agent-preferences/me", async (req, res) => {
    assertBoard(req);
    assertOrgAccess(req);
    if (!req.actor.userId) {
      res.status(403).json({ error: "Board user context required" });
      return;
    }
    res.json(await svc.get(req.actor.userId));
  });

  router.put(
    "/user-agent-preferences/me",
    validate(upsertUserAgentPreferencesSchema),
    async (req, res) => {
      assertBoard(req);
      assertOrgAccess(req);
      const userId = req.actor.userId;
      if (!userId) {
        res.status(403).json({ error: "Board user context required" });
        return;
      }
      const result = await svc.upsert(userId, req.body.responseLanguage);
      const actor = getActorInfo(req);
      await logActivity(db, {
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        agentApiKeyId: actor.agentApiKeyId,
        action: "user_agent_preferences.updated",
        entityType: "company",
        entityId: await organizationService(db).requireId(),
        details: { userId, responseLanguage: result.responseLanguage },
      });
      res.json(result);
    },
  );

  return router;
}
