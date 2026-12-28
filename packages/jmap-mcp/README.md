# JMAP MCP Server

[![JSR](https://jsr.io/badges/@wyattjoh/jmap-mcp)](https://jsr.io/@wyattjoh/jmap-mcp)
[![JSR Score](https://jsr.io/badges/@wyattjoh/jmap-mcp/score)](https://jsr.io/@wyattjoh/jmap-mcp)
[![JMAP Client](https://jsr.io/badges/@wyattjoh/jmap)](https://jsr.io/@wyattjoh/jmap)
[![JSR Scope](https://jsr.io/badges/@wyattjoh)](https://jsr.io/@wyattjoh)

A Deno workspace containing a functional JMAP email client and a Model Context
Protocol (MCP) server built on top of it. The client package uses
[json-meta-client](https://github.com/htunnicliff/json-meta-client) for JMAP
protocol access; the MCP package adapts those typed operations into tools.

## Features

### Email Management Tools

- **Search Emails**: Search emails with text queries, sender/recipient filters,
  date ranges, and keywords. All filters are AND'd together.
- **Get Emails**: Retrieve specific emails by ID with configurable property
  selection
- **Get Threads**: Retrieve email threads (conversation chains)
- **Mark Emails**: Mark emails as read/unread, flagged/unflagged
- **Move Emails**: Move emails to one mailbox
- **Patch Email Mailboxes**: Add or remove selected mailbox memberships while
  preserving unspecified memberships
- **Delete Emails**: Delete emails permanently

### Mailbox Management

- **Get Mailboxes**: List all mailboxes/folders with hierarchy support. Use this
  to find mailbox IDs needed by other tools.

### Incremental Sync

- **Get Email Changes**: Get IDs of emails created, updated, or destroyed since
  a previous state (state-based delta tracking)
- **Get Search Updates**: Get additions/removals within a previous search query
  since its last queryState

### Email Composition

- **Send Email**: Compose and send new emails with support for plain text and
  HTML
- **Reply to Email**: Reply to existing emails with automatic header handling
  and reply-all support

### Key Capabilities

- Full JMAP RFC 8620/8621 compliance via json-meta-client
- Comprehensive input validation with Zod schemas
- Pagination support for all list operations
- State-based incremental sync for efficient polling
- Rich error handling and connection management
- Capability-based tool registration (read-only, submission)
- TypeScript support with strong typing

### Reusable JMAP Client

Standalone applications can import `@wyattjoh/jmap` without creating an MCP
server or transport:

```ts
import { connectJmap, searchEmails } from "jsr:@wyattjoh/jmap";

const connection = await connectJmap({
  sessionUrl: Deno.env.get("JMAP_SESSION_URL")!,
  bearerToken: Deno.env.get("JMAP_BEARER_TOKEN")!,
  accountId: Deno.env.get("JMAP_ACCOUNT_ID"),
});

const unread = await searchEmails(connection, {
  filter: { inMailbox: "inbox-id", notKeyword: "$seen" },
  limit: 50,
  position: 0,
});
```

See [`packages/jmap/README.md`](packages/jmap/README.md) for the client package.

## Installation

### Claude Code Plugin (Recommended)

Install via the plugin marketplace:

```shell
/plugin marketplace add wyattjoh/claude-code-marketplace
/plugin install jmap-mcp@wyattjoh-marketplace
```

Then configure the required environment variables in your MCP server settings.

### Prerequisites

- [Deno](https://deno.land/) v2 or later
- A JMAP-compliant email server (e.g., Cyrus IMAP, Stalwart Mail Server,
  FastMail)
- Valid JMAP authentication credentials

### Setup

Add the following to your agent of choice:

<!-- x-release-please-start-version -->

```json
{
  "mcpServers": {
    "jmap": {
      "type": "stdio",
      "command": "deno",
      "args": [
        "run",
        "--allow-net=api.fastmail.com",
        "--allow-env=JMAP_SESSION_URL,JMAP_BEARER_TOKEN,JMAP_ACCOUNT_ID,JMAP_MCP_DEBUG,JMAP_ALLOWED_API_ORIGIN",
        "jsr:@wyattjoh/jmap-mcp@0.7.0"
      ],
      "env": {
        "JMAP_SESSION_URL": "https://api.fastmail.com/jmap/session",
        "JMAP_BEARER_TOKEN": "YOUR_API_TOKEN"
      }
    }
  }
}
```

<!-- x-release-please-end -->

> Replace `api.fastmail.com` in `--allow-net` with your JMAP server's hostname
> if not using FastMail.

> **Deno permission note:** list each environment variable you set in
> `--allow-env`, along with the ones in the example. When run interactively,
> Deno prompts for missing permissions; when spawned by an MCP host, the process
> exits with an error instead. `JMAP_USERNAME` and `JMAP_PASSWORD` are the
> exception: if not listed they are treated as unset, as is
> `JMAP_ALLOWED_API_ORIGIN`. With `JMAP_ALLOWED_API_ORIGIN` set, list that host
> in `--allow-net` too.

### HTTP Basic Authentication

Servers that take a password or app password over JMAP, such as Stalwart, use
HTTP Basic authentication: set `JMAP_USERNAME` and `JMAP_PASSWORD`, and leave
`JMAP_BEARER_TOKEN` unset. API keys and OAuth tokens, including
[Stalwart API keys](https://stalw.art/docs/auth/authentication/api-key/), use
`JMAP_BEARER_TOKEN`. An
[app password](https://stalw.art/docs/auth/authentication/app-password/) is
preferable to your account password because you can revoke it separately.

<!-- x-release-please-start-version -->

```json
{
  "mcpServers": {
    "jmap": {
      "type": "stdio",
      "command": "deno",
      "args": [
        "run",
        "--allow-net=mail.example.com",
        "--allow-env=JMAP_SESSION_URL,JMAP_BEARER_TOKEN,JMAP_USERNAME,JMAP_PASSWORD,JMAP_ACCOUNT_ID,JMAP_MCP_DEBUG,JMAP_ALLOWED_API_ORIGIN",
        "jsr:@wyattjoh/jmap-mcp@0.7.0"
      ],
      "env": {
        "JMAP_SESSION_URL": "https://mail.example.com/.well-known/jmap",
        "JMAP_USERNAME": "you@example.com",
        "JMAP_PASSWORD": "your-app-password"
      }
    }
  }
}
```

<!-- x-release-please-end -->

## Usage

### Environment Variables

| Variable                  | Required | Description                                                     |
| ------------------------- | -------- | --------------------------------------------------------------- |
| `JMAP_SESSION_URL`        | Yes      | JMAP server session URL (usually ends with `/.well-known/jmap`) |
| `JMAP_BEARER_TOKEN`       | One of   | API key or OAuth token, sent as a bearer token                  |
| `JMAP_USERNAME`           | One of   | Username for HTTP Basic authentication; must not contain `:`    |
| `JMAP_PASSWORD`           | One of   | Password or app password for HTTP Basic authentication          |
| `JMAP_ACCOUNT_ID`         | No       | Account ID (auto-detected if not provided)                      |
| `JMAP_MCP_DEBUG`          | No       | Set to `true` to pretty-print tool responses                    |
| `JMAP_ALLOWED_API_ORIGIN` | No       | One other origin the session may name as its API URL            |

Set exactly one kind of credential: `JMAP_BEARER_TOKEN`, or both `JMAP_USERNAME`
and `JMAP_PASSWORD`. Any other combination stops the server before it sends a
request. Empty values count as unset, and credentials must not contain control
characters (whitespace around the bearer token is ignored). Neither the session
URL nor the API URL the session names may contain a username or password. A
session loaded over `https` that names an `http` API URL is refused, and the
credential is never sent from an `https` session to an `http` URL. From an
`https` session, a redirected API call or upload fails, and so does any redirect
to `http`, before that URL is requested. A redirect to a URL with a username or
password is always refused, and one to another origin does not receive the
credential. Upload and download URLs on another `https` origin receive the
credential.

An API URL on another origin (scheme, host and port) than the session URL is
refused. If your server's API is on another origin, set
`JMAP_ALLOWED_API_ORIGIN` to it, such as `https://api.example.com`: an `http` or
`https` URL with no login, path, query or fragment. It never allows `http` from
an `https` session.

### Available Tools

#### `get_mailboxes`

List mailboxes/folders with their IDs, names, and metadata. **Call this first**
to get mailbox IDs needed by `search_emails` (`inMailbox`) and `move_emails`
(`mailboxId`). Common names: Inbox, Drafts, Sent, Trash, Archive, Spam/Junk.

**Parameters:**

- `parentId` (optional): Filter by parent mailbox ID
- `limit` (optional): Max results (1-200, default: 100)
- `position` (optional): Starting position for pagination

#### `search_emails`

Search emails with filters. **All filters are AND'd together.** Returns only
email IDs — use `get_emails` to fetch content. Results include `queryState` for
incremental sync via `get_search_updates`.

**Parameters:**

- `query` (optional): Text search across all fields
- `body` (optional): Search in message body only
- `from` (optional): Filter by sender email address
- `to` (optional): Filter by recipient email address
- `subject` (optional): Filter by subject text
- `inMailbox` (optional): Mailbox ID to search within (get from `get_mailboxes`)
- `hasKeyword` (optional): Filter by keyword (e.g., `$seen`, `$flagged`)
- `notKeyword` (optional): Exclude by keyword (e.g., `$seen`, `$draft`)
- `allInThreadHaveKeyword` (optional): All emails in thread must have keyword
- `someInThreadHaveKeyword` (optional): At least one email in thread must have
  keyword
- `before` (optional): Only emails before date (ISO 8601 datetime)
- `after` (optional): Only emails after date (ISO 8601 datetime)
- `limit` (optional): Max results (1-100, default: 50)
- `position` (optional): Starting position for pagination (default: 0)

#### `get_emails`

Retrieve specific emails by their IDs. Use `properties` to request only what you
need — fetching all properties returns large payloads.

**Parameters:**

- `ids`: Array of email IDs (1-50 IDs)
- `properties` (optional): Specific properties to return. Recommended sets:
  - Summary: `["id", "subject", "from", "to", "receivedAt", "preview"]`
  - Full read:
    `["id", "subject", "from", "to", "cc", "receivedAt", "bodyValues", "textBody", "htmlBody"]`
  - **Note:** To get body content, include `bodyValues` AND
    `textBody`/`htmlBody`

#### `get_threads`

Get email threads by their IDs. Thread IDs come from `get_emails` responses
(`threadId` property). Returns email IDs per thread — use `get_emails` on those
IDs to fetch content.

**Parameters:**

- `ids`: Array of thread IDs (1-20 IDs)

#### `get_email_changes`

Get IDs of emails created, updated, or destroyed since a previous state. Use the
`state` string from a `get_emails` response.

**Parameters:**

- `sinceState`: State string from a previous `get_emails` response
- `maxChanges` (optional): Max changes to return (1-500)
- `fetchEmails` (optional): Auto-fetch full email details for changed IDs
  (default: false)
- `properties` (optional): Properties to fetch when `fetchEmails` is true

#### `get_search_updates`

Get changes within a previous search query since its `queryState`. Must use the
same filter parameters as the original `search_emails` call.

**Parameters:**

- `sinceQueryState`: `queryState` from a previous `search_emails` response
- All filter parameters from `search_emails` (must match original query)
- `maxChanges` (optional): Max changes to return (1-500)

#### `mark_emails`

Mark emails as read/unread or flagged/unflagged.

**Parameters:**

- `ids`: Array of email IDs (1-100 IDs)
- `seen` (optional): Mark as read (`true`) or unread (`false`)
- `flagged` (optional): Mark as flagged (`true`) or unflagged (`false`)

#### `move_emails`

Move emails to a different mailbox. Use `get_mailboxes` to find the target
mailbox ID.

**Parameters:**

- `ids`: Array of email IDs (1-100 IDs)
- `mailboxId`: Target mailbox ID (get from `get_mailboxes`)

#### `patch_email_mailboxes`

Add or remove selected mailbox memberships without replacing unspecified
memberships. This supports label-like workflows and compound categorization.

**Parameters:**

- `ids`: Array of email IDs (1-100 IDs)
- `addMailboxIds` (optional): Mailbox IDs to add
- `removeMailboxIds` (optional): Mailbox IDs to remove

At least one mailbox must be added or removed. A mailbox cannot appear in both
arrays.

#### `delete_emails`

Delete emails permanently (cannot be undone). Prefer moving to Trash via
`move_emails` for recoverable deletion.

**Parameters:**

- `ids`: Array of email IDs (1-100 IDs)

#### `send_email`

Send a new email. Requires either `textBody` or `htmlBody` (or both).

Sending and replying need a mailbox with the `drafts` role and a sending
identity. The message moves to the Sent mailbox when there is one. A result with
a `warning` was sent but may still be in Drafts: **do not send it again**.

**Parameters:**

- `to`: Array of recipients (`name` optional, `email` required)
- `cc` (optional): Array of CC recipients
- `bcc` (optional): Array of BCC recipients
- `subject`: Email subject
- `textBody` (optional): Plain text body
- `htmlBody` (optional): HTML body
- `identityId` (optional): JMAP identity ID to send from. If omitted, the first
  identity that is not a wildcard (`*@domain`) is used

#### `reply_to_email`

Reply to an existing email. Automatically sets To/CC, Re: subject prefix, and
threading headers (In-Reply-To, References).

**Parameters:**

- `emailId`: ID of email to reply to
- `replyAll` (optional): Also reply to the original recipients, leaving out your
  own address (default: false)
- `subject` (optional): Custom reply subject (defaults to `Re: <original>`)
- `textBody` (optional): Plain text body
- `htmlBody` (optional): HTML body
- `identityId` (optional): JMAP identity ID to send from. If omitted, the first
  identity that is not a wildcard (`*@domain`) is used

## JMAP Server Compatibility

This server should work with any JMAP-compliant email server, including:

- [Cyrus IMAP](https://www.cyrusimap.org/) 3.0+
- [Stalwart Mail Server](https://stalw.art/)
- [FastMail](https://www.fastmail.com/) (commercial)
- [Apache James](https://james.apache.org/) (with JMAP support)

## Development

### Running in Development

```bash
deno task watch     # Run with file watching
deno task start     # Run without watching
```

### Testing

```bash
deno task test      # Run all tests
deno task check     # Type-check both packages
deno task lint      # Lint workspace packages
deno task fmt       # Format code
deno task publish:check # Validate both JSR packages
```

## Architecture

The repository is a Deno workspace with two independently publishable packages:

- **`packages/jmap` / `@wyattjoh/jmap`**: Functional connection, retrieval,
  incremental sync, mutation, and submission operations
- **`packages/jmap-mcp` / `@wyattjoh/jmap-mcp`**: MCP schemas, tool adapters,
  capability registration, and stdio entrypoint

The MCP adapters call the client package directly. JMAP behavior belongs in the
client package; transport validation and user-facing tool contracts belong in
the MCP package.

## Security

- All input is validated using Zod schemas
- Environment variables are used for sensitive configuration
- Credentials are never logged. Exact and commonly encoded copies are redacted
  from server error text; truncated or otherwise transformed copies are not
- Follows JMAP security best practices

## Contributing

1. Fork the repository
2. Create a feature branch
3. Make changes following the functional programming style
4. Test your changes thoroughly
5. Submit a pull request

## License

MIT License - see [LICENSE](LICENSE) file for details.

## Related Projects

- [json-meta-client](https://github.com/htunnicliff/json-meta-client) - JMAP
  client library
- [Model Context Protocol](https://modelcontextprotocol.io/) - MCP specification
- [JMAP RFC 8620](https://datatracker.ietf.org/doc/html/rfc8620) - JMAP core
  protocol
- [JMAP RFC 8621](https://datatracker.ietf.org/doc/html/rfc8621) - JMAP for Mail
