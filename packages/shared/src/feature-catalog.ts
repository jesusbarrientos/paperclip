import { z } from "zod";
import { instanceExperimentalSettingsSchema } from "./validators/instance.js";

type ExperimentalSettings = z.infer<typeof instanceExperimentalSettingsSchema>;

/**
 * The boolean flag keys of the experimental settings schema. Non-flag keys
 * (activation timestamps, numeric tuning values) are excluded.
 */
export type InstanceFeatureKey = {
  [K in keyof ExperimentalSettings]: ExperimentalSettings[K] extends boolean ? K : never;
}[keyof ExperimentalSettings];

function isBooleanSchema(schema: z.ZodTypeAny): boolean {
  let current: z.ZodTypeAny = schema;
  for (;;) {
    if (current instanceof z.ZodDefault) {
      current = current._def.innerType as z.ZodTypeAny;
    } else if (current instanceof z.ZodOptional || current instanceof z.ZodNullable) {
      current = current.unwrap() as z.ZodTypeAny;
    } else {
      break;
    }
  }
  return current instanceof z.ZodBoolean;
}

export const INSTANCE_FEATURE_KEYS = Object.entries(instanceExperimentalSettingsSchema.shape)
  .filter(([, fieldSchema]) => isBooleanSchema(fieldSchema as z.ZodTypeAny))
  .map(([key]) => key)
  .sort() as InstanceFeatureKey[];
