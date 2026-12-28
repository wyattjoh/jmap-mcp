import type {
  EmailAddress,
  EmailFilter as EmailFilterCondition,
  Mailbox,
  ReadableEmail as Email,
  Session,
  SetError,
  Thread,
  WritableEmail,
} from "json-meta-client/rfc-types";

import {
  type Auth,
  createSafeClient,
  type JmapApi,
  type JmapClient,
} from "./safe_client.ts";

/**
 * Connection details for a JMAP server that takes a bearer token, such as an API
 * key or OAuth access token.
 */
export interface JmapConnectionConfig {
  readonly sessionUrl: string;
  readonly bearerToken: string;
  readonly accountId: string | undefined;
  readonly allowedApiOrigin?: string | undefined;
}

/**
 * Connects with HTTP Basic authentication, such as a password or app password.
 * The username must not contain a colon, and neither value may contain control
 * characters.
 */
export interface JmapBasicConnectionConfig {
  readonly sessionUrl: string;
  readonly username: string;
  readonly password: string;
  readonly bearerToken?: undefined;
  readonly accountId: string | undefined;
  readonly allowedApiOrigin?: string | undefined;
}

/**
 * Settings accepted by `connectJmap`, holding exactly one kind of credential.
 */
export type ConnectJmapInput =
  | (JmapConnectionConfig & {
    readonly username?: undefined;
    readonly password?: undefined;
  })
  | JmapBasicConnectionConfig;

/**
 * An authenticated JMAP connection with resolved account metadata.
 *
 * `client` holds the credential, so never log or serialize the connection. It
 * sends the credential to the session's upload and download URLs, even on another
 * https origin. From an https session URL, `client` makes no request to an http
 * URL. An http upload or download URL does not stop the connection, only its use.
 */
export interface JmapConnection {
  readonly client: JmapClient;
  readonly accountId: string;
  readonly isReadOnly: boolean;
  readonly capabilities: Session["capabilities"];
}

/**
 * Pagination and filtering for an email query.
 */
export interface SearchEmailsInput {
  readonly filter: EmailFilterCondition | undefined;
  readonly limit: number;
  readonly position: number;
}

/**
 * Pagination and hierarchy filtering for mailbox retrieval.
 */
export interface GetMailboxesInput {
  readonly parentId: string | undefined;
  readonly limit: number;
  readonly position: number;
}

/**
 * Email properties and IDs to retrieve.
 */
export interface GetEmailsInput {
  readonly ids: readonly string[];
  readonly properties: readonly (keyof Email)[] | undefined;
}

/**
 * Thread IDs to retrieve.
 */
export interface GetThreadsInput {
  readonly ids: readonly string[];
}

/**
 * Incremental email changes to retrieve.
 */
export interface GetEmailChangesInput {
  readonly sinceState: string;
  readonly maxChanges: number | undefined;
  readonly fetchEmails: boolean;
  readonly properties: readonly (keyof Email)[] | undefined;
}

/**
 * Incremental changes to a stable email query.
 */
export interface GetSearchUpdatesInput {
  readonly sinceQueryState: string;
  readonly filter: EmailFilterCondition | undefined;
  readonly maxChanges: number | undefined;
}

/**
 * Keyword changes for a set of emails.
 */
export interface MarkEmailsInput {
  readonly ids: readonly string[];
  readonly seen: boolean | undefined;
  readonly flagged: boolean | undefined;
}

/**
 * A destructive move to one mailbox.
 */
export interface MoveEmailsInput {
  readonly ids: readonly string[];
  readonly mailboxId: string;
}

/**
 * Additive and subtractive mailbox membership changes.
 */
export interface PatchEmailMailboxesInput {
  readonly ids: readonly string[];
  readonly addMailboxIds: readonly string[];
  readonly removeMailboxIds: readonly string[];
}

/**
 * Email IDs to permanently delete.
 */
export interface DeleteEmailsInput {
  readonly ids: readonly string[];
}

// A recipient's name may be left out, and is then not sent.
type Recipient =
  & Pick<EmailAddress, "email">
  & Partial<Pick<EmailAddress, "name">>;

/**
 * Fields required to compose and submit a new email.
 */
export interface SendEmailInput {
  readonly to: readonly Recipient[];
  readonly cc: readonly Recipient[] | undefined;
  readonly bcc: readonly Recipient[] | undefined;
  readonly subject: string;
  readonly textBody: string | undefined;
  readonly htmlBody: string | undefined;
  readonly identityId: string | undefined;
}

/**
 * Fields required to reply to an existing email.
 */
export interface ReplyToEmailInput {
  readonly emailId: string;
  readonly replyAll: boolean;
  readonly subject: string | undefined;
  readonly textBody: string | undefined;
  readonly htmlBody: string | undefined;
  readonly identityId: string | undefined;
}

/**
 * Result of an email query.
 */
export interface SearchEmailsResult {
  readonly ids: readonly string[];
  readonly total: number | undefined;
  readonly position: number;
  readonly nextPosition: number;
  readonly hasMore: boolean;
  readonly queryState: string;
  readonly canCalculateChanges: boolean;
}

/**
 * Result of paginated mailbox retrieval.
 */
export interface GetMailboxesResult {
  readonly mailboxes: readonly Mailbox[];
  readonly total: number | undefined;
  readonly position: number;
  readonly hasMore: boolean;
}

/**
 * Result of email retrieval.
 */
export interface GetEmailsResult {
  readonly emails: readonly Email[];
  readonly notFound: readonly string[];
  readonly state: string;
}

/**
 * Result of thread retrieval.
 */
export interface GetThreadsResult {
  readonly threads: readonly Thread[];
  readonly notFound: readonly string[];
}

/**
 * Result of incremental email change retrieval.
 */
export interface GetEmailChangesResult {
  readonly oldState: string;
  readonly newState: string;
  readonly hasMoreChanges: boolean;
  readonly created: readonly string[];
  readonly updated: readonly string[];
  readonly destroyed: readonly string[];
  readonly emails: readonly Email[] | undefined;
}

/**
 * One email added to a prior query result.
 */
export interface AddedEmail {
  readonly id: string;
  readonly index: number;
}

/**
 * Result of incremental query change retrieval.
 */
export interface GetSearchUpdatesResult {
  readonly oldQueryState: string;
  readonly newQueryState: string;
  readonly added: readonly AddedEmail[];
  readonly removed: readonly string[];
  readonly total: number | undefined;
}

/**
 * Result of an email update operation.
 */
export interface UpdateEmailsResult {
  readonly updated:
    | Readonly<Record<string, Email | null | undefined>>
    | null;
  readonly notUpdated:
    | Readonly<Record<string, SetError | undefined>>
    | null;
}

/**
 * Result of permanent email deletion.
 */
export interface DeleteEmailsResult {
  readonly destroyed: readonly string[] | null;
  readonly notDestroyed:
    | Readonly<Record<string, SetError | undefined>>
    | null;
}

/**
 * Result of creating and submitting an email.
 */
export interface SendEmailResult {
  readonly emailId: string;
  readonly submissionId: string | undefined;
  readonly sent: boolean;
  /**
   * Present when the message was sent but could not be taken out of Drafts.
   * It must not be sent again.
   */
  readonly warning?: string | undefined;
}

/**
 * Result of creating and submitting a reply.
 */
export interface ReplyToEmailResult extends SendEmailResult {
  readonly replyAll: boolean;
}

const CONTROL_CHARACTER = /\p{Cc}/u;

const assertNoControlCharacters = (name: string, value: string): void => {
  if (CONTROL_CHARACTER.test(value)) {
    throw new Error(`JMAP ${name} must not contain control characters`);
  }
};

const CREDENTIAL_SHAPE =
  "Provide either a non-empty bearerToken, or a non-empty username and password";

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value !== "";

// The library refuses a blank token or username, with an error that holds it.
const isNonBlankString = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

const bearerAuth = (bearerToken: unknown): Auth => {
  // Headers trims a header value, so a token with whitespace around it, as one
  // read from a file often has, has always worked. Drop it before validating,
  // so that the token redacted is the one sent.
  const token = typeof bearerToken === "string"
    ? bearerToken.replace(/^[\t\n\r ]+|[\t\n\r ]+$/g, "")
    : bearerToken;
  if (!isNonBlankString(token)) throw new Error(CREDENTIAL_SHAPE);
  assertNoControlCharacters("bearer token", token);
  return token;
};

const resolveAuth = (
  bearerToken: unknown,
  username: unknown,
  password: unknown,
): Auth => {
  if (username === undefined && password === undefined) {
    return bearerAuth(bearerToken);
  }
  // Untyped callers can pass shapes that the types rule out.
  if (
    bearerToken !== undefined || !isNonBlankString(username) ||
    !isNonEmptyString(password)
  ) {
    throw new Error(CREDENTIAL_SHAPE);
  }
  if (username.includes(":")) {
    throw new Error("JMAP username must not contain a colon");
  }
  assertNoControlCharacters("username", username);
  assertNoControlCharacters("password", password);
  return { username, password };
};

// Parse errors from URL quote their input, so replace them with fixed messages.
const parseUrl = (url: string, message: string): URL => {
  try {
    return new URL(url);
  } catch {
    throw new Error(message);
  }
};

const parseSessionUrl = (sessionUrl: string): URL => {
  const url = parseUrl(
    sessionUrl,
    "JMAP session URL is not a valid URL",
  );
  if (url.username !== "" || url.password !== "") {
    throw new Error("JMAP session URL must not contain a username or password");
  }
  return url;
};

// A code lets an adapter describe the refusal in its own settings' names.
const originError = (
  message: string,
  details: { readonly code: string; readonly apiOrigin?: string },
): Error => Object.assign(new Error(message), details);

const parseAllowedApiOrigin = (value: string | undefined) => {
  if (value === undefined) return undefined;
  const url = URL.parse(value);
  // Anything beyond an origin, even an empty query, shows up in href.
  if (
    url === null || !["http:", "https:"].includes(url.protocol) ||
    url.href !== `${url.origin}/`
  ) {
    throw originError(
      "JMAP allowedApiOrigin must be one http or https origin, such as https://api.example.com",
      { code: "ERR_JMAP_INVALID_API_ORIGIN" },
    );
  }
  return url.origin;
};

const assertTrustedOrigin = (
  sessionUrl: URL,
  apiUrl: string,
  allowedOrigin: string | undefined,
  redact: (text: string) => string,
): void => {
  const { origin } = new URL(apiUrl);
  if (origin === sessionUrl.origin || origin === allowedOrigin) return;
  // The server chose the host, so it could be an echo of the credential.
  const shown = redact(origin);
  throw originError(
    `JMAP session names an apiUrl at ${shown}, which is not the session URL's origin; to allow it, set allowedApiOrigin to that origin`,
    { code: "ERR_JMAP_API_ORIGIN_REFUSED", apiOrigin: shown },
  );
};

// The session's apiUrl is already absolute when it gets here.
const assertNoDowngrade = (sessionUrl: URL, apiUrl: string): void => {
  const api = new URL(apiUrl);
  if (sessionUrl.protocol === "https:" && api.protocol === "http:") {
    throw new Error(
      "JMAP session loaded over https names an http apiUrl; refusing to send credentials without TLS",
    );
  }
};

/**
 * Creates an authenticated JMAP connection and resolves its mail account.
 * Only the supplied credential is sent, in its own authentication scheme. A
 * session URL or API URL holding a username or password is rejected, as is a
 * session loaded over https that names an http API URL. A relative API URL is resolved against
 * the session URL.
 *
 * An API URL on another origin than the session URL is refused unless
 * `allowedApiOrigin` names that origin, and http from an https session is
 * refused either way. The refusal is an `Error` with `code`
 * `ERR_JMAP_API_ORIGIN_REFUSED` and the refused `apiOrigin`. An
 * `allowedApiOrigin` that is not one http or https origin is rejected before
 * any request, with `code` `ERR_JMAP_INVALID_API_ORIGIN`.
 *
 * @param config JMAP session URL, either a bearer token or a username and
 * password, and optionally an account override and another API origin.
 * @returns The connected client and resolved account capabilities.
 */
export async function connectJmap(
  config: ConnectJmapInput,
): Promise<JmapConnection> {
  const {
    sessionUrl,
    bearerToken,
    username,
    password,
    accountId: requestedAccountId,
  } = config;
  const parsedSessionUrl = parseSessionUrl(sessionUrl);
  const allowedOrigin = parseAllowedApiOrigin(config.allowedApiOrigin);
  const { client, session, redact } = await createSafeClient(
    sessionUrl,
    resolveAuth(bearerToken, username, password),
  );
  assertNoDowngrade(parsedSessionUrl, session.apiUrl);
  assertTrustedOrigin(
    parsedSessionUrl,
    session.apiUrl,
    allowedOrigin,
    redact,
  );
  const accountId = requestedAccountId ??
    session.primaryAccounts?.["urn:ietf:params:jmap:mail"]!;
  const account = session.accounts[accountId];

  if (!account) {
    // An ID from the session is the server's text, so only the caller's is named.
    throw new Error(
      requestedAccountId === undefined
        ? "JMAP account not found: the session names no usable primary mail account"
        : `JMAP account not found: ${requestedAccountId}`,
    );
  }

  return {
    client,
    accountId,
    isReadOnly: account.isReadOnly,
    capabilities: session.capabilities,
  };
}

// The library batches calls made in the same microtask. Give each call its own
// request, so concurrent operations cannot share creation IDs or add up past
// the server's maxCallsInRequest.
const request = <R>(
  connection: JmapConnection,
  run: (api: JmapApi) => R,
): R => connection.client.isolated(run);

/**
 * Searches email IDs in newest-first order.
 *
 * @param connection Authenticated JMAP connection.
 * @param input Query filter and pagination.
 * @returns Matching IDs and incremental query state.
 */
export async function searchEmails(
  connection: JmapConnection,
  input: SearchEmailsInput,
): Promise<SearchEmailsResult> {
  const result = await request(connection, (api) =>
    api.Email.query({
      accountId: connection.accountId,
      ...(input.filter && { filter: input.filter }),
      limit: input.limit,
      position: input.position,
      calculateTotal: true,
      sort: [{ property: "receivedAt", isAscending: false }],
    }));

  return {
    ids: result.ids,
    total: result.total,
    position: result.position,
    nextPosition: result.position + result.ids.length,
    hasMore: result.position + result.ids.length < (result.total ?? 0),
    queryState: result.queryState,
    canCalculateChanges: result.canCalculateChanges,
  };
}

/**
 * Retrieves mailboxes in stable tree order.
 *
 * @param connection Authenticated JMAP connection.
 * @param input Parent filter and pagination.
 * @returns Mailboxes and pagination metadata.
 */
export async function getMailboxes(
  connection: JmapConnection,
  input: GetMailboxesInput,
): Promise<GetMailboxesResult> {
  const filter = input.parentId ? { parentId: input.parentId } : undefined;
  const queryResult = await request(connection, (api) =>
    api.Mailbox.query({
      accountId: connection.accountId,
      ...(filter && { filter }),
      limit: input.limit,
      position: input.position,
      calculateTotal: true,
      sort: [{ property: "sortOrder", isAscending: true }],
    }));
  const getResult = await request(connection, (api) =>
    api.Mailbox.get({
      accountId: connection.accountId,
      ids: queryResult.ids,
    }));

  return {
    mailboxes: getResult.list,
    total: queryResult.total,
    position: queryResult.position,
    hasMore:
      queryResult.position + queryResult.ids.length < (queryResult.total ?? 0),
  };
}

/**
 * Retrieves emails and automatically requests selected body values.
 *
 * @param connection Authenticated JMAP connection.
 * @param input Email IDs and properties.
 * @returns Emails, missing IDs, and current email state.
 */
export async function getEmails(
  connection: JmapConnection,
  input: GetEmailsInput,
): Promise<GetEmailsResult> {
  const properties = input.properties ? [...input.properties] : undefined;
  const wantsBody = !properties || properties.includes("bodyValues");
  const result = await request(connection, (api) =>
    api.Email.get(
      {
        accountId: connection.accountId,
        ids: [...input.ids],
        ...(properties && { properties }),
        fetchTextBodyValues: wantsBody &&
          (!properties || properties.includes("textBody")),
        fetchHTMLBodyValues: wantsBody &&
          (!properties || properties.includes("htmlBody")),
      },
    ));

  return {
    emails: result.list as readonly Email[],
    notFound: result.notFound,
    state: result.state,
  };
}

/**
 * Retrieves thread membership by thread ID.
 *
 * @param connection Authenticated JMAP connection.
 * @param input Thread IDs.
 * @returns Threads and missing IDs.
 */
export async function getThreads(
  connection: JmapConnection,
  input: GetThreadsInput,
): Promise<GetThreadsResult> {
  const result = await request(connection, (api) =>
    api.Thread.get({
      accountId: connection.accountId,
      ids: [...input.ids],
    }));

  return { threads: result.list, notFound: result.notFound };
}

/**
 * Retrieves email changes and optionally fetches changed email content.
 *
 * @param connection Authenticated JMAP connection.
 * @param input Incremental state and optional fetch settings.
 * @returns Change IDs, new state, and optionally fetched emails.
 */
export async function getEmailChanges(
  connection: JmapConnection,
  input: GetEmailChangesInput,
): Promise<GetEmailChangesResult> {
  const changes = await request(connection, (api) =>
    api.Email.changes({
      accountId: connection.accountId,
      sinceState: input.sinceState,
      ...(input.maxChanges !== undefined && { maxChanges: input.maxChanges }),
    }));
  const changedIds = [...changes.created, ...changes.updated];
  const fetched = input.fetchEmails && changedIds.length > 0
    ? await getEmails(connection, {
      ids: changedIds,
      properties: input.properties,
    })
    : undefined;

  return {
    oldState: changes.oldState,
    newState: changes.newState,
    hasMoreChanges: changes.hasMoreChanges,
    created: changes.created,
    updated: changes.updated,
    destroyed: changes.destroyed,
    emails: fetched?.emails,
  };
}

/**
 * Retrieves changes to a previous email query.
 *
 * @param connection Authenticated JMAP connection.
 * @param input Prior query state and its original filter.
 * @returns Added and removed IDs plus the new query state.
 */
export async function getSearchUpdates(
  connection: JmapConnection,
  input: GetSearchUpdatesInput,
): Promise<GetSearchUpdatesResult> {
  const result = await request(connection, (api) =>
    api.Email.queryChanges({
      accountId: connection.accountId,
      sinceQueryState: input.sinceQueryState,
      ...(input.filter && { filter: input.filter }),
      sort: [{ property: "receivedAt", isAscending: false }],
      ...(input.maxChanges !== undefined && { maxChanges: input.maxChanges }),
    }));

  return {
    oldQueryState: result.oldQueryState,
    newQueryState: result.newQueryState,
    added: result.added,
    removed: result.removed,
    total: result.total,
  };
}

const escapeJsonPointerSegment = (segment: string): string =>
  segment.replaceAll("~", "~0").replaceAll("/", "~1");

/**
 * Updates read and flagged keywords without replacing unrelated keywords.
 *
 * @param connection Authenticated JMAP connection.
 * @param input Email IDs and keyword values.
 * @returns Updated and rejected IDs.
 */
export async function markEmails(
  connection: JmapConnection,
  input: MarkEmailsInput,
): Promise<UpdateEmailsResult> {
  if (input.seen === undefined && input.flagged === undefined) {
    throw new Error("At least one keyword change must be provided");
  }

  const patch = {
    ...(input.seen !== undefined && {
      "keywords/$seen": input.seen ? true as const : null,
    }),
    ...(input.flagged !== undefined && {
      "keywords/$flagged": input.flagged ? true as const : null,
    }),
  };
  const update = Object.fromEntries(
    input.ids.map((id) => [id, patch]),
  );
  const result = await request(connection, (api) =>
    api.Email.set({
      accountId: connection.accountId,
      update,
    }));

  return {
    updated: result.updated as UpdateEmailsResult["updated"],
    notUpdated: result.notUpdated as UpdateEmailsResult["notUpdated"],
  };
}

/**
 * Replaces each email's mailbox membership with one target mailbox.
 *
 * @param connection Authenticated JMAP connection.
 * @param input Email IDs and target mailbox.
 * @returns Updated and rejected IDs.
 */
export async function moveEmails(
  connection: JmapConnection,
  input: MoveEmailsInput,
): Promise<UpdateEmailsResult> {
  const update = Object.fromEntries(
    input.ids.map((
      id,
    ) => [id, { mailboxIds: { [input.mailboxId]: true as const } }]),
  );
  const result = await request(connection, (api) =>
    api.Email.set({
      accountId: connection.accountId,
      update,
    }));

  return {
    updated: result.updated as UpdateEmailsResult["updated"],
    notUpdated: result.notUpdated as UpdateEmailsResult["notUpdated"],
  };
}

/**
 * Adds and removes mailbox memberships without replacing unspecified mailboxes.
 *
 * @param connection Authenticated JMAP connection.
 * @param input Email IDs and mailbox membership changes.
 * @returns Updated and rejected IDs.
 */
export async function patchEmailMailboxes(
  connection: JmapConnection,
  input: PatchEmailMailboxesInput,
): Promise<UpdateEmailsResult> {
  if (
    input.addMailboxIds.length === 0 && input.removeMailboxIds.length === 0
  ) {
    throw new Error("At least one mailbox change must be provided");
  }

  const additions = new Set(input.addMailboxIds);
  const conflict = input.removeMailboxIds.find((id) => additions.has(id));
  if (conflict) {
    throw new Error(`Mailbox cannot be both added and removed: ${conflict}`);
  }

  const patch: Record<`mailboxIds/${string}`, true | null> = {
    ...Object.fromEntries(
      input.addMailboxIds.map((id) => [
        `mailboxIds/${escapeJsonPointerSegment(id)}`,
        true as const,
      ]),
    ),
    ...Object.fromEntries(
      input.removeMailboxIds.map((id) => [
        `mailboxIds/${escapeJsonPointerSegment(id)}`,
        null,
      ]),
    ),
  };
  const update = Object.fromEntries(
    input.ids.map((id) => [id, patch]),
  );
  const result = await request(connection, (api) =>
    api.Email.set({
      accountId: connection.accountId,
      update,
    }));

  return {
    updated: result.updated as UpdateEmailsResult["updated"],
    notUpdated: result.notUpdated as UpdateEmailsResult["notUpdated"],
  };
}

/**
 * Permanently deletes emails.
 *
 * @param connection Authenticated JMAP connection.
 * @param input Email IDs to delete.
 * @returns Deleted and rejected IDs.
 */
export async function deleteEmails(
  connection: JmapConnection,
  input: DeleteEmailsInput,
): Promise<DeleteEmailsResult> {
  const result = await request(connection, (api) =>
    api.Email.set({
      accountId: connection.accountId,
      destroy: [...input.ids],
    }));

  return {
    destroyed: result.destroyed as DeleteEmailsResult["destroyed"],
    notDestroyed: result.notDestroyed as DeleteEmailsResult["notDestroyed"],
  };
}

const createBodyValue = (value: string) => ({
  value,
  isTruncated: false as const,
  isEncodingProblem: false as const,
});

// Each body names its own value by part ID, as RFC 8621 section 4.6 requires.
const createBody = (
  textBody: string | undefined,
  htmlBody: string | undefined,
): Pick<WritableEmail, "textBody" | "htmlBody" | "bodyValues"> => ({
  ...(textBody && {
    textBody: [{ partId: "text", type: "text/plain" }],
  }),
  ...(htmlBody && {
    htmlBody: [{ partId: "html", type: "text/html" }],
  }),
  bodyValues: {
    ...(textBody && { text: createBodyValue(textBody) }),
    ...(htmlBody && { html: createBodyValue(htmlBody) }),
  },
});

// An identity for any address at a domain, which is not itself an address.
const isWildcard = (identity: { readonly email: string }): boolean =>
  identity.email.startsWith("*@");

// Without a requested identity, the first one with its own address is used.
const getIdentity = async (
  connection: JmapConnection,
  identityId: string | undefined,
) => {
  const result = await request(
    connection,
    (api) => api.Identity.get({ accountId: connection.accountId, ids: null }),
  );
  const identity = identityId
    ? result.list.find((candidate) => candidate.id === identityId)
    : result.list.find((candidate) => !isWildcard(candidate));
  if (!identity) {
    throw new Error(
      identityId
        ? `Identity not found: ${identityId}`
        : result.list.length > 0
        ? "No sending identity is available: wildcard addresses cannot be used as From"
        : "No sending identity is available",
    );
  }
  if (isWildcard(identity)) {
    throw new Error(
      "The requested identity is a wildcard address and cannot be used as From",
    );
  }
  return identity;
};

const getSubmissionMailboxes = async (connection: JmapConnection) => {
  const result = await request(connection, (api) =>
    api.Mailbox.get({
      accountId: connection.accountId,
      ids: null,
      properties: ["id", "role"],
    }));
  const idOf = (role: string) =>
    result.list.find((mailbox) => mailbox.role === role)?.id;
  const draftsId = idOf("drafts");
  if (!draftsId) throw new Error("No mailbox with the drafts role");
  return { draftsId, sentId: idOf("sent") };
};

// What is applied to the draft once the server has accepted the submission.
const sentPatch = (draftsId: string, sentId: string | undefined) => ({
  "keywords/$draft": null,
  ...(sentId && {
    [`mailboxIds/${escapeJsonPointerSegment(draftsId)}`]: null,
    [`mailboxIds/${escapeJsonPointerSegment(sentId)}`]: true,
  }),
});

const SENT_WARNING =
  "The message was sent, but it may still be in Drafts. Do not send it again.";

// Kept separate from the submission so that a failure can be reported. The
// message has gone by now, so this never throws.
const fileSentEmail = async (
  connection: JmapConnection,
  emailId: string,
  patch: ReturnType<typeof sentPatch>,
): Promise<string | undefined> => {
  try {
    const result = await request(connection, (api) =>
      api.Email.set({
        accountId: connection.accountId,
        update: { [emailId]: patch },
      }));
    return result.notUpdated?.[emailId] ? SENT_WARNING : undefined;
  } catch {
    return SENT_WARNING;
  }
};

// The parts of a draft that sending and replying fill in differently.
type DraftContent = Pick<
  WritableEmail,
  | "subject"
  | "to"
  | "cc"
  | "bcc"
  | "keywords"
  | "attachments"
  | "inReplyTo"
  | "references"
  | "textBody"
  | "htmlBody"
  | "bodyValues"
>;

async function submitDraft(
  connection: JmapConnection,
  creationId: string,
  submissionCreationId: string,
  compose: (sender: string) => DraftContent,
  identityId: string | undefined,
): Promise<SendEmailResult> {
  const identity = await getIdentity(connection, identityId);
  const { draftsId, sentId } = await getSubmissionMailboxes(connection);
  const emailResult = await request(connection, (api) =>
    api.Email.set({
      accountId: connection.accountId,
      create: {
        [creationId]: {
          ...compose(identity.email),
          mailboxIds: { [draftsId]: true },
          from: [{ name: identity.name || null, email: identity.email }],
        },
      },
    }));
  const created = emailResult.created?.[creationId];
  if (!created) throw new Error("Failed to create email draft");

  const submissionResult = await request(
    connection,
    (api) =>
      api.EmailSubmission.set({
        accountId: connection.accountId,
        create: {
          [submissionCreationId]: {
            emailId: created.id,
            identityId: identity.id,
          },
        },
      }),
  );
  const submission = submissionResult.created?.[submissionCreationId];

  const warning = submission &&
    await fileSentEmail(connection, created.id, sentPatch(draftsId, sentId));

  return {
    emailId: created.id,
    submissionId: submission?.id,
    sent: !!submission,
    ...(warning && { warning }),
  };
}

/**
 * Creates and submits a new email. It is sent from the requested identity, or
 * from the first one that is not a wildcard address, and needs a mailbox with the
 * drafts role. Once submitted, it moves to the sent mailbox when there is one;
 * if that fails, the result carries a `warning`.
 *
 * @param connection Authenticated JMAP connection.
 * @param input Message recipients and content.
 * @returns Created email and submission identifiers.
 */
export function sendEmail(
  connection: JmapConnection,
  input: SendEmailInput,
): Promise<SendEmailResult> {
  if (!input.textBody && !input.htmlBody) {
    throw new Error("Either textBody or htmlBody must be provided");
  }

  return submitDraft(
    connection,
    "draft1",
    "submission1",
    () => ({
      subject: input.subject,
      to: [...input.to] as EmailAddress[],
      ...(input.cc && { cc: [...input.cc] as EmailAddress[] }),
      ...(input.bcc && { bcc: [...input.bcc] as EmailAddress[] }),
      keywords: { "$draft": true },
      ...createBody(input.textBody, input.htmlBody),
      attachments: [],
    }),
    input.identityId,
  );
}

// Reply-all leaves the sender out, but never leaves To empty by doing so: a
// reply to your own message goes to its original recipients, and failing that
// the plain reply address stands.
const replyRecipients = (
  original: Pick<Email, "from" | "to" | "cc" | "replyTo">,
  sender: string,
  replyAll: boolean,
) => {
  const plain = original.replyTo?.length
    ? original.replyTo
    : original.from ?? [];
  if (!replyAll) return { to: plain, cc: [] };

  const own = sender.toLowerCase();
  const isOwn = ({ email }: EmailAddress) => email.toLowerCase() === own;
  const others = (addresses: readonly EmailAddress[]) =>
    addresses.filter((address) => !isOwn(address));

  const direct = others(plain);
  const kept = direct.length > 0 || !original.from?.some(isOwn)
    ? direct
    : others(original.to ?? []);
  const to = kept.length > 0 ? kept : plain;
  const inTo = new Set(to.map(({ email }) => email.toLowerCase()));

  return {
    to,
    cc: others([...(original.to ?? []), ...(original.cc ?? [])]).filter((
      { email },
    ) => !inTo.has(email.toLowerCase())),
  };
};

/**
 * Creates and submits a threaded reply, using the identity and mailboxes as
 * `sendEmail` does.
 *
 * @param connection Authenticated JMAP connection.
 * @param input Original email, recipient behavior, and content.
 * @returns Created email and submission identifiers.
 */
export async function replyToEmail(
  connection: JmapConnection,
  input: ReplyToEmailInput,
): Promise<ReplyToEmailResult> {
  if (!input.textBody && !input.htmlBody) {
    throw new Error("Either textBody or htmlBody must be provided");
  }

  const originalResult = await request(connection, (api) =>
    api.Email.get({
      accountId: connection.accountId,
      ids: [input.emailId],
      properties: [
        "id",
        "subject",
        "from",
        "to",
        "cc",
        "replyTo",
        "messageId",
        "inReplyTo",
        "references",
      ],
    }));
  const original = originalResult.list[0];
  if (!original) throw new Error("Original email not found");

  const originalSubject = original.subject ?? "";
  const subject = input.subject ??
    (/^re:/i.test(originalSubject)
      ? originalSubject
      : `Re: ${originalSubject}`);
  // RFC 5322 section 3.6.4: a lone In-Reply-To stands in for missing References.
  const ancestors = original.references?.length
    ? original.references
    : original.inReplyTo?.length === 1
    ? original.inReplyTo
    : [];
  const threading = original.messageId?.length
    ? {
      inReplyTo: original.messageId,
      references: [...ancestors, ...original.messageId],
    }
    : {};
  const result = await submitDraft(
    connection,
    "reply1",
    "submission1",
    (sender) => ({
      subject,
      ...replyRecipients(original, sender, input.replyAll),
      keywords: { "$draft": true },
      attachments: [],
      ...threading,
      ...createBody(input.textBody, input.htmlBody),
    }),
    input.identityId,
  );

  return { ...result, replyAll: input.replyAll };
}

export type { Email, EmailAddress, Mailbox, Thread };
