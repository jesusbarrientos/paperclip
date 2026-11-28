import { Router, type Request } from "express";
import type { Db } from "@paperclipai/db";
import { badRequest } from "../errors.js";
import { logger } from "../middleware/logger.js";
import {
  instanceGitHubAppService,
  type InstanceGitHubAppService,
} from "../services/instance-github-app.js";
import {
  githubConnectionEventService,
  normalizeGitHubWebhook,
} from "../services/github-connection-events.js";
import { organizations } from "@paperclipai/db";

/**
 * Public, provider-authenticated endpoints for the instance GitHub App.
 *
 * - The manifest callback is validated by single-use registration state.
 * - The webhook is validated by `X-Hub-Signature-256` over the exact request
 *   bytes, using the webhook secret stored for this instance's App.
 *
 * Mounted before actor resolution on purpose: GitHub carries no Paperclip
 * session.
 */
export function githubAppRoutes(
  db: Db,
  options: {
    instanceGitHubApp?: InstanceGitHubAppService;
    githubEvents?: Pick<ReturnType<typeof githubConnectionEventService>, "handleWebhook">;
    now?: () => Date;
  } = {},
) {
  const router = Router();
  const app = options.instanceGitHubApp ?? instanceGitHubAppService(db);
  const events = options.githubEvents ?? githubConnectionEventService(db);
  const now = options.now ?? (() => new Date());

  router.get("/github/app/manifest/callback", async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.set("Referrer-Policy", "no-referrer");
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const returnPath = await app.completeRegistration(state, code);
    const [company] = await db.select({ issuePrefix: organizations.issuePrefix }).from(organizations).limit(1);
    res.redirect(303, `${company ? `/${encodeURIComponent(company.issuePrefix)}` : ""}${returnPath}`);
  });

  router.post("/github/app-webhook", async (req: Request, res) => {
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    const delivery = req.header("x-github-delivery")?.trim();
    const eventName = req.header("x-github-event")?.trim();
    if (!delivery || !eventName || delivery.length > 100 || !/^[a-z_]{1,60}$/.test(eventName)) {
      throw badRequest("Invalid GitHub webhook delivery");
    }
    const verified = await app.verifyWebhook(rawBody, req.header("x-hub-signature-256"));
    if (!verified) {
      logger.warn({ delivery }, "Rejected GitHub App webhook with an invalid signature");
      res.status(401).json({ error: "Invalid signature" });
      return;
    }
    if (eventName === "ping") {
      res.status(202).json({ status: "pong" });
      return;
    }
    const result = await events.handleWebhook(normalizeGitHubWebhook(delivery, eventName, req.body, now()));
    res.status(202).json({ status: result });
  });

  return router;
}
