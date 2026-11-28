import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  INSTANCE_GITHUB_APP_MANIFEST_CALLBACK_PATH,
  INSTANCE_GITHUB_APP_OAUTH_CALLBACK_PATH,
  INSTANCE_GITHUB_APP_WEBHOOK_PATH,
  instanceGitHubAppManifest,
  instanceGitHubAppOrigin,
  isInstanceGitHubAppStrategy,
  verifyGitHubWebhookSignature,
} from "../services/instance-github-app.js";

describe("instance GitHub App helpers", () => {
  it("recognizes only the instance strategy", () => {
    expect(isInstanceGitHubAppStrategy("instance_github_app")).toBe(true);
    expect(isInstanceGitHubAppStrategy("paperclip_cloud_connector")).toBe(false);
    expect(isInstanceGitHubAppStrategy(undefined)).toBe(false);
  });

  it.each([
    ["https://paperclip.example/some/path?x=1", "https://paperclip.example"],
    ["  https://paperclip.example:8443  ", "https://paperclip.example:8443"],
  ])("normalizes %s to an HTTPS origin", (input, origin) => {
    expect(instanceGitHubAppOrigin(input)).toEqual({ origin });
  });

  it.each([undefined, "", "   ", "not a url", "http://paperclip.example", "https://user:pw@paperclip.example"])(
    "rejects an unusable public URL (%s)",
    (input) => {
      expect(instanceGitHubAppOrigin(input)).toHaveProperty("error");
    },
  );

  it("builds a private-app manifest whose URLs all live on the instance origin", () => {
    const manifest = instanceGitHubAppManifest({ name: "Paperclip", origin: "https://paperclip.example" });
    expect(manifest.public).toBe(false);
    expect(manifest.hook_attributes.url).toBe(`https://paperclip.example${INSTANCE_GITHUB_APP_WEBHOOK_PATH}`);
    expect(manifest.redirect_url).toBe(`https://paperclip.example${INSTANCE_GITHUB_APP_MANIFEST_CALLBACK_PATH}`);
    expect(manifest.callback_urls).toEqual([`https://paperclip.example${INSTANCE_GITHUB_APP_OAUTH_CALLBACK_PATH}`]);
    expect(manifest.default_permissions).toMatchObject({ contents: "write", pull_requests: "write" });
  });

  it("verifies webhook signatures in constant time and rejects malformed ones", () => {
    const body = Buffer.from(JSON.stringify({ zen: "Keep it logically awesome." }));
    const sign = (secret: string) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
    expect(verifyGitHubWebhookSignature("s3cret", body, sign("s3cret"))).toBe(true);
    expect(verifyGitHubWebhookSignature("s3cret", body, sign("other"))).toBe(false);
    expect(verifyGitHubWebhookSignature("s3cret", Buffer.from("tampered"), sign("s3cret"))).toBe(false);
    for (const bad of [undefined, null, "", "sha256=short", "md5=" + "a".repeat(64)]) {
      expect(verifyGitHubWebhookSignature("s3cret", body, bad)).toBe(false);
    }
  });
});
