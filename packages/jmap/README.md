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
colon, credentials must not contain control characters (whitespace around a
bearer token is ignored), and neither the session URL nor the API URL the
session names may contain a username or password. A session loaded over `https`
that names an `http` API URL is rejected.

The package exposes typed functional operations for mailbox discovery, email and
thread retrieval, incremental changes, keyword and mailbox mutations, deletion,
sending, and replies. `patchEmailMailboxes` adds or removes memberships without
replacing unspecified mailboxes.

`sendEmail` and `replyToEmail` need a mailbox with the `drafts` role and a
sending identity. Without `identityId`, the first identity that is not a
wildcard (`*@domain`) is used. The sent message moves to the Sent mailbox when
there is one. A result with a `warning` was sent but may still be in Drafts, so
do not send it again. Reply-all leaves out your own address.

## Errors

Errors carry no request, response or credential. A JMAP method error rejects
with the server's plain `{ type, description, ... }` object. Every other failure
rejects with an `Error`. For a non-2xx response its message names the HTTP
status. A problem-details body also adds its `type`, `detail` and `limit` to the
message, with `type`, `status`, `detail` and `limit` properties. No other
response body is included. A session request answered with 401 or 403 says that
the server refused it. A network failure keeps the runtime's reason, such as a
missing `--allow-net` permission, with any URL in it cut to its origin.

The server's error text, including method errors and the `notCreated`,
`notUpdated` and `notDestroyed` values of `set` responses, is redacted. Exact
copies of the credential are replaced, and a string that still holds it once
percent-encoding, `\u` escapes and HTML entities are decoded, ignoring case and
anything but letters and digits, is replaced whole. A secret with fewer than 4
letters and digits is matched exactly only. Truncated or otherwise transformed
copies are not detected, and mail content is not redacted.

## Direct calls

`connection.client` exposes `api`, `isolated`, `blob.upload` and `blob.download`
from [json-meta-client](https://github.com/htunnicliff/json-meta-client), for
the mail and submission capabilities:

```ts
const mailboxes = await connection.client.api.Mailbox.get({
  accountId: connection.accountId,
  ids: null,
});
```

Calls made through `api` in the same microtask share one request. Use
`client.isolated` to give work a request of its own. The functions above always
do. The client holds the credential, so never log or serialize the connection.

An API URL on another origin than the session URL is refused. To allow one, pass
`allowedApiOrigin`, such as `"https://api.example.com"`, to `connectJmap` with
either kind of credential.

The upload and download URLs that the session names may be on another `https`
origin than the session URL. **The client sends your credential to them there.**

From an `https` session URL, the client makes no request to an `http` URL. An
`http` upload or download URL in the session therefore fails when it is used,
not when connecting. A redirected API call or upload fails without being
followed. The session request and downloads follow up to 20 redirects, and one
that leads to an `http` URL fails before that URL is requested.

From any session URL, a redirect to a URL that holds a username or password
fails in the same way. A redirect to another origin does not receive the
credential, and nor does any later step.

## Development

From the repository root:

```bash
deno task check
deno task test
deno task fmt
deno task lint
```
