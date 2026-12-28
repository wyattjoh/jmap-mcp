# `@wyattjoh/jmap`

Functional JMAP email client used by
[`@wyattjoh/jmap-mcp`](https://jsr.io/@wyattjoh/jmap-mcp) and standalone Deno
applications.

## Usage

```ts
import { connectJmap, getEmails, searchEmails } from "jsr:@wyattjoh/jmap";

const connection = await connectJmap({
  sessionUrl: Deno.env.get("JMAP_SESSION_URL")!,
  bearerToken: Deno.env.get("JMAP_BEARER_TOKEN")!,
  accountId: Deno.env.get("JMAP_ACCOUNT_ID"),
});

const search = await searchEmails(connection, {
  filter: { inMailbox: "inbox-mailbox-id", notKeyword: "$seen" },
  limit: 50,
  position: 0,
});

const emails = await getEmails(connection, {
  ids: search.ids,
  properties: [
    "id",
    "threadId",
    "from",
    "to",
    "subject",
    "receivedAt",
    "preview",
  ],
});
```

Pass `bearerToken` for API keys and OAuth tokens. For a password or app
password, pass `username` and `password` instead, which are sent with HTTP Basic
authentication:

```ts
const connection = await connectJmap({
  sessionUrl: "https://mail.example.com/.well-known/jmap",
  username: Deno.env.get("JMAP_USERNAME")!,
  password: Deno.env.get("JMAP_PASSWORD")!,
  accountId: undefined,
});
```

Each call takes exactly one kind of credential. The username must not contain a
colon, credentials must not contain control characters (trailing whitespace on a
bearer token is ignored), and the session URL must not contain a username or
password. A session loaded over `https` that names an `http` API URL is
rejected.

The package exposes typed functional operations for mailbox discovery, email and
thread retrieval, incremental changes, keyword and mailbox mutations, deletion,
sending, and replies. `patchEmailMailboxes` adds or removes memberships without
replacing unspecified mailboxes.

## Development

From the repository root:

```bash
deno task check
deno task test
deno task fmt
deno task lint
```
