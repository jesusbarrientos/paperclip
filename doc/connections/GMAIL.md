# Gmail connection

Paperclip connects to Google's hosted Gmail MCP server at
`https://gmailmcp.googleapis.com/mcp/v1`. Gmail authorization is separate from
sign-in to Paperclip: it lets a person's agents search and read mail and create
drafts, and requests only `gmail.readonly` and `gmail.compose`.

Gmail connects only through a **customer-owned OAuth client**. Paperclip stores the
client ID and secret, and the resulting access and refresh tokens, in the instance's
encrypted vault. There is no hosted broker.

> Google Workspace MCP is a Developer Preview. Enroll the required Workspace
> organization and test accounts in Google's Developer Preview Program before
> relying on the service. See [Google Workspace connections](./GOOGLE-WORKSPACE.md).

## Google Cloud setup

1. Create a Google Cloud project and enable the Gmail API and the Gmail MCP service
   (`gcloud services enable gmail.googleapis.com gmailmcp.googleapis.com`).
2. Configure the OAuth consent screen (branding and audience).
3. Add exactly these scopes: `https://www.googleapis.com/auth/gmail.readonly` and
   `https://www.googleapis.com/auth/gmail.compose`.
4. Create a **Web application** OAuth client. Add the instance's callback as an
   authorized redirect URI: `<instance origin>/api/tools/oauth/callback`
   (shown on the setup screen).
5. In Paperclip, open Connections → Gmail → customer-owned OAuth and paste the
   client ID and secret.

## Paperclip access defaults

A new Gmail connection defaults to read-only tools; draft creation is a separate,
explicit capability choice. Tools outside the selected capability stay disabled,
and sending mail is never exposed.

## Troubleshooting

- **`redirect_uri_mismatch`:** the redirect URI registered on the OAuth client must
  match the instance origin exactly (HTTPS, no trailing slash differences).
- **`access_denied` for a tester:** the account or Cloud project is not enrolled in
  Google's Developer Preview Program.
- **Connection needs reauthorization:** Google revoked or expired the refresh token;
  reconnect from Connections.

## References

- [Google Workspace MCP overview](https://developers.google.com/workspace/preview)
