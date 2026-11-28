/** Remote GitHub MCP server used by the instance GitHub App connection. */
export const GITHUB_MCP_URL = "https://api.githubcopilot.com/mcp/";

/**
 * GitHub App permissions are configured on the App registration. GitHub returns
 * an empty OAuth scope string for user-to-server tokens.
 */
export const GITHUB_APP_OAUTH_SCOPES: readonly string[] = [];
