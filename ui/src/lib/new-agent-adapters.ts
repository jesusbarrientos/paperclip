/** Creation policy shared by the picker and direct setup links. */
export function isNewAgentAdapterAllowed(
  type: string,
  { nativeRunnerEnabled }: { nativeRunnerEnabled: boolean },
) {
  if (type === "paperclip_runner") return nativeRunnerEnabled;
  return true;
}
