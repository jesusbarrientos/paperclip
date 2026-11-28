import type { Environment } from "@paperclipai/shared";

/**
 * True iff the environment row is one Paperclip created and owns itself (the
 * default Local environment is stamped `metadata.managedByPaperclip`). Such
 * rows render locked instead of letting an edit fail at the API.
 */
export function isBuiltInEnvironment(
  environment: Pick<Environment, "metadata"> | null | undefined,
): boolean {
  return environment?.metadata?.managedByPaperclip === true;
}

/**
 * Display label for an environment in selectors and lists. Built-in rows
 * render their name alone: the raw driver key is infrastructure vocabulary we
 * don't surface next to the default environment. User-created rows keep the
 * driver suffix so mixed lists (ssh vs sandbox) stay tellable apart.
 */
export function environmentDisplayLabel(
  environment: Pick<Environment, "name" | "driver" | "metadata">,
): string {
  if (isBuiltInEnvironment(environment)) return environment.name;
  return `${environment.name} · ${environment.driver}`;
}
