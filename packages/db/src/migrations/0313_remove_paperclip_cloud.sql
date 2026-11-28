-- Remove Paperclip Cloud.
--
-- 1. Connections brokered by Paperclip Cloud can no longer refresh their
--    credentials. Keep the connection, its policies, audit history and secrets,
--    and ask the owner to reconnect through the instance GitHub App or the
--    customer-owned OAuth method.
WITH "affected" AS (
	UPDATE "connection_grants" AS "grant_row"
	SET "status" = 'needs_reauthorization',
		"updated_at" = now()
	WHERE "grant_row"."status" = 'active'
		AND (
			"grant_row"."provider_tenant" -> 'oauth' ->> 'strategy' IN ('paperclip_cloud_connector', 'paperclip_id_connector')
			OR EXISTS (
				SELECT 1
				FROM "tool_connections" AS "connection"
				WHERE "connection"."id" = "grant_row"."connection_id"
					AND "connection"."config" -> 'oauth' ->> 'strategy' IN ('paperclip_cloud_connector', 'paperclip_id_connector')
			)
		)
	RETURNING "grant_row"."connection_id"
)
INSERT INTO "activity_log" ("actor_type", "actor_id", "action", "entity_type", "entity_id", "details")
SELECT DISTINCT
	'system',
	'system:paperclip-cloud-removal',
	'tool_connection.reauthorization_required',
	'tool_connection',
	"affected"."connection_id"::text,
	'{"reason":"paperclip_cloud_connector_removed"}'::jsonb
FROM "affected";--> statement-breakpoint
-- 2. Drop the Cloud runtime identity row and the settings that only existed for
--    Cloud multi-tenancy (the settings schemas are strict, so leftover keys
--    would otherwise fail validation).
DELETE FROM "instance_settings" WHERE "singleton_key" = 'cloud-runtime-identity/v1';--> statement-breakpoint
UPDATE "instance_settings"
SET "general" = "general" - 'executionMode',
	"experimental" = "experimental" - 'enableManagedSandboxOnly' - 'enableOwnerInstanceAdmin'
WHERE "general" ? 'executionMode'
	OR "experimental" ? 'enableManagedSandboxOnly'
	OR "experimental" ? 'enableOwnerInstanceAdmin';--> statement-breakpoint
-- 3. The onboarding seed table only held answers pushed by Paperclip Cloud.
DROP TABLE "company_onboarding_seeds" CASCADE;
