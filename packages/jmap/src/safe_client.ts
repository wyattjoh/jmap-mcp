import {
  isHttpError,
  isJmapError,
  isMethodCallError,
  isNetworkError,
  JsonMetaClient,
  NetworkError,
} from "json-meta-client";

type LibraryClient = JsonMetaClient<["mail", "submission"]>;

/**
 * The typed `Entity.method(args)` calls of the mail and submission
 * capabilities. Calls made in the same microtask share one JMAP request.
 */
export type JmapApi = LibraryClient["api"];

/**
 * The parts of the JMAP client that a connection exposes.
 *
 * It holds the credential, so never log or serialize it. Its errors carry no
 * request, response or credential: a JMAP method error rejects with the
 * server's plain `{ type, description, ... }` object, and any other failure
 * with an `Error`. For a non-2xx response its message holds the HTTP status and,
 * for problem details only, their type, detail and limit.
 *
 * Those problem details, method error objects, other error messages, and the
 * `notCreated`, `notUpdated` and `notDestroyed` values of the responses to
 * `set` methods are redacted. Each exact copy of the credential is replaced, and a string that
 * still holds it once percent-encoding, \\u escapes and HTML entities are
 * decoded, ignoring case and anything but letters and digits, is replaced whole.
 * A secret with fewer than 4 letters and digits is matched exactly only. This
 * does not find a truncated or otherwise transformed copy, and mail content is
 * not redacted.
 *
 * The session's upload and download URLs may be on another https origin, and the
 * credential is sent to them there.
 *
 * From an https session URL, it makes no request to an http URL, including the
 * session's upload and download URLs. A redirected API call or upload fails
 * without being followed. The session request and downloads follow up to 20
 * redirects, and one that leads to an http URL fails before that URL is
 * requested.
 *
 * It makes no request to a URL that holds a username or password, including one
 * that a redirect leads to. A redirect to another origin does not receive the
 * credential, and nor does any later step.
 */
export interface JmapClient {
  /** Batched method calls. */
  readonly api: JmapApi;
  /** Runs `fn` with an `api` that has a request batch of its own. */
  readonly isolated: <R>(fn: (api: JmapApi, cancel: () => void) => R) => R;
  /** Binary uploads and downloads. */
  readonly blob: Pick<LibraryClient["blob"], "upload" | "download">;
}

/**
 * The credential in the form the library takes it.
 */
export type Auth =
  | string
  | { readonly username: string; readonly password: string };

const secretsOf = (auth: Auth): readonly string[] => {
  if (typeof auth === "string") return [auth];
  const bytes = new TextEncoder().encode(`${auth.username}:${auth.password}`);
  const encoded = btoa(
    Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""),
  );
  // Longest first, so a password inside the encoded value cannot split it.
  return [encoded, auth.password].filter((secret) => secret !== "")
    .sort((a, b) => b.length - a.length);
};

const NAMED_ENTITY =
  /&(amp|AMP|lt|gt|quot|apos|nbsp|sol|bsol|plus|equals|colon|semi|comma|period|hyphen|dash|lowbar|excl|quest|num|dollar|percnt|ast|commat|lpar|rpar|lsqb|rsqb|lcub|rcub|verbar|Hat|grave|tilde);/g;

// The entities that can start another encoding. Every other one stands for a
// character that is dropped, so a space will do.
const STARTS_ENCODING: Readonly<Record<string, string>> = {
  amp: "&",
  AMP: "&",
  bsol: "\\",
  num: "#",
  percnt: "%",
};

const fromCodePoint = (match: string, digits: string, radix: number) => {
  const code = Number.parseInt(digits, radix);
  return code <= 0x10ffff ? String.fromCodePoint(code) : match;
};

const decodeOnce = (text: string): string =>
  text
    // A run of bytes is decoded together, and a bad byte does not spoil it.
    .replace(/(?:%[0-9a-f]{2})+/gi, (run) =>
      new TextDecoder().decode(
        Uint8Array.from(
          run.slice(1).split("%"),
          (byte) => Number.parseInt(byte, 16),
        ),
      ))
    .replace(
      /\\u([0-9a-f]{4})/gi,
      (match, hex) => fromCodePoint(match, hex, 16),
    )
    .replace(
      /&#x([0-9a-f]+);?/gi,
      (match, hex) => fromCodePoint(match, hex, 16),
    )
    .replace(/&#(\d+);?/g, (match, digits) => fromCodePoint(match, digits, 10))
    .replace(NAMED_ENTITY, (_, name) => STARTS_ENCODING[name] ?? " ");

// The letters and digits of a text, with its usual encodings undone. A secret
// and the text searched for it both pass through here. Decoding repeats for
// text encoded more than once, a few times only, as a server chooses the text.
const normalize = (text: string): string =>
  decodeOnce(decodeOnce(decodeOnce(text)))
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

// Replaces each exact copy of a secret. A text that still holds one in another
// form is replaced whole. A short normalized form would match ordinary words.
const createRedactor = (secrets: readonly string[]) => {
  const normalized = secrets.map(normalize).filter((form) => form.length >= 4);
  return (text: string): string => {
    const result = secrets.reduce(
      (result, secret) => result.replaceAll(secret, "[redacted]"),
      text,
    );
    const form = normalize(result);
    return normalized.some((secret) => form.includes(secret))
      ? "[redacted]"
      : result;
  };
};

const redactValue = (
  value: unknown,
  redact: (text: string) => string,
): unknown => {
  if (typeof value === "string") return redact(value);
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, redact));
  }
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map((
      [key, item],
    ) => [redact(key), redactValue(item, redact)]),
  );
};

const httpError = (
  message: string,
  status: number,
  body: unknown,
  redact: (text: string) => string,
): Error => {
  const problem = body as
    | {
      readonly type?: unknown;
      readonly detail?: unknown;
      readonly limit?: unknown;
    }
    | null
    | undefined;
  // Only problem details are shown: any other body can echo the request.
  if (typeof problem?.type !== "string") return new Error(message);
  const type = redact(problem.type);
  const detail = typeof problem.detail === "string"
    ? redact(problem.detail)
    : undefined;
  const limit = typeof problem.limit === "string"
    ? redact(problem.limit)
    : undefined;
  const text = [message, type, detail].filter((part) => part !== undefined)
    .join(": ");
  return Object.assign(
    new Error(limit === undefined ? text : `${text} (limit: ${limit})`),
    {
      type,
      status,
      ...(detail !== undefined && { detail }),
      ...(limit !== undefined && { limit }),
    },
  );
};

// Turns anything the library throws into a value that is safe to show. No
// original error is kept as a cause, because it can hold the request.
const createSanitizer = (auth: Auth) => {
  const redact = createRedactor(secretsOf(auth));

  const sanitize = (error: unknown): unknown => {
    if (isHttpError(error)) {
      return httpError(
        `JMAP request failed with HTTP status ${error.status}`,
        error.status,
        error.responseData,
        redact,
      );
    }
    if (isNetworkError(error)) {
      if (error.cause instanceof SyntaxError) return invalidJson();
      const reason = redact(stripUrls(failureText(error)));
      return new Error(`JMAP request failed: ${reason}`);
    }
    // A method error is the server's error object, as callers have always had.
    if (isJmapError(error)) return redactValue(error.cause, redact);
    // So is one without a string type, which the library does not recognize.
    // Its other method call errors can hold a whole response, or name a method
    // the server chose.
    if (isMethodCallError(error)) {
      if (error.message !== "Unknown error in method call") {
        return new Error("JMAP server sent an unexpected method response");
      }
      return isRecord(error.responseData)
        ? redactValue(error.responseData, redact)
        : new Error("JMAP method call failed");
    }
    if (error instanceof SyntaxError) return invalidJson();
    return new Error(redact(stripUrls(
      error instanceof Error ? error.message : "JMAP request failed",
    )));
  };

  const sessionError = (error: unknown): unknown => {
    if (!isHttpError(error)) return sanitize(error);
    const { status, responseData } = error;
    const message = status === 401 || status === 403
      ? `JMAP server refused the session request with HTTP status ${status}; check the credentials`
      : `JMAP session request failed with HTTP status ${status}`;
    return httpError(message, status, responseData, redact);
  };

  // A */set response names each entry it rejected with the server's own text.
  // Mail content is in other responses, which are left as they are.
  const redactRejected = <R extends { readonly methodResponses: unknown }>(
    { jmapResponse }: { readonly jmapResponse: R },
  ): R => ({
    ...jmapResponse,
    methodResponses: (jmapResponse.methodResponses as MethodResponse[]).map(
      (response) => {
        const [name, args, callId] = response;
        if (!name.endsWith("/set") || !isRecord(args)) return response;
        return [
          name,
          Object.fromEntries(
            Object.entries(args).map((
              [key, value],
            ) => [
              key,
              REJECTED.includes(key) ? redactValue(value, redact) : value,
            ]),
          ),
          callId,
        ];
      },
    ),
  });

  return { redact, redactRejected, sanitize, sessionError };
};

type MethodResponse = [string, unknown, string];

const REJECTED = ["notCreated", "notUpdated", "notDestroyed"];

// What failed, such as a missing --allow-net. Deno puts the detail of a
// connection failure in the cause of its "fetch failed" error.
const failureText = (error: Error): string => {
  const cause = error.cause instanceof Error ? error.cause : undefined;
  const reasons = [error, cause, cause?.cause].flatMap((reason) =>
    reason instanceof Error ? [reason.message] : []
  );
  return [...new Set(reasons)].join(": ");
};

// A URL's path and query can hold a secret, so only its origin is kept. The
// host stays, which connection and --allow-net errors need.
const originOf = (url: string): string => {
  const parsed = URL.parse(url);
  return parsed === null || parsed.origin === "null" ? "[url]" : parsed.origin;
};

const stripUrls = (text: string): string =>
  text
    // Quoted whole, as it can be relative or too broken to find by its scheme.
    .replace(/Invalid URL: '.*'/gs, "Invalid URL: '[url]'")
    // A serialized URL has no spaces, but can end in the text's punctuation.
    .replace(
      /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi,
      (match) => {
        const [, url, rest] = /^(.*?)([)\]"'.,:;]*)$/.exec(match)!;
        return originOf(url!) + rest;
      },
    );

const invalidJson = (): Error =>
  new Error("JMAP server sent an invalid JSON response");

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// A relative apiUrl is relative to the configured session URL. The parse error
// from URL quotes its input, so it is replaced.
const resolveApiUrl = (apiUrl: string, sessionUrl: string): string => {
  const url = URL.parse(apiUrl, sessionUrl);
  if (url === null) throw new Error("JMAP session names an invalid apiUrl");
  if (hasLogin(url)) {
    throw new Error("JMAP session names an apiUrl with a username or password");
  }
  return url.href;
};

// `fetch` sends a login in a URL as a second Authorization header.
const hasLogin = ({ username, password }: URL): boolean =>
  username !== "" || password !== "";

// The library assumes this much of a session, and throws a TypeError without it.
type SessionBody = Record<string, unknown> & { apiUrl: string };

const parseSession = (body: string): SessionBody => {
  const session: unknown = JSON.parse(body);
  if (
    !isRecord(session) || !isRecord(session.capabilities) ||
    !isRecord(session.accounts) ||
    !Object.values(session.accounts).every(isRecord) ||
    typeof session.apiUrl !== "string"
  ) {
    throw new Error(
      "JMAP server did not return a session: expected capabilities, accounts and a string apiUrl",
    );
  }
  return session as SessionBody;
};

// Every session the library loads passes through here before it is used.
const sessionHook = (sessionUrl: string) => {
  const requestUrl = new Request(sessionUrl).url;

  return async (
    { httpRequest, httpResponse }: {
      httpRequest: Request;
      httpResponse: Response;
    },
  ): Promise<Response> => {
    if (
      !httpResponse.ok || httpRequest.method !== "GET" ||
      httpRequest.url !== requestUrl
    ) {
      return httpResponse;
    }
    const session = parseSession(await httpResponse.text());
    return Response.json(
      { ...session, apiUrl: resolveApiUrl(session.apiUrl, sessionUrl) },
      { status: httpResponse.status },
    );
  };
};

type Method = (args?: unknown, options?: unknown) => Promise<unknown>;

// The library's API is a pair of proxies, so wrap it with the same shape.
const guardApi = (
  api: JmapApi,
  rethrow: (error: unknown) => never,
): JmapApi => {
  // A proxy that answered to `then` would be treated as a promise.
  const proxy = <T>(get: (name: string) => T) =>
    new Proxy({}, {
      get: (_, name) =>
        typeof name !== "string" || ["then", "catch", "finally"].includes(name)
          ? undefined
          : get(name),
    });

  return proxy((entity) =>
    proxy((method) => (args?: unknown, options?: unknown) => {
      const target = api as unknown as Record<string, Record<string, Method>>;
      const call = target[entity]![method]!(args, options);
      // Keep what the library adds to the promise, such as resultRef.
      return Object.assign(call.catch(rethrow), call);
    })
  ) as JmapApi;
};

// The statuses and the limit of `fetch`.
const REDIRECT_STATUSES = [301, 302, 303, 307, 308];
const MAX_REDIRECTS = 20;

// The headers `fetch` drops when a redirect leaves the origin.
const CREDENTIAL_HEADERS = ["authorization", "proxy-authorization", "cookie"];

// A body that fails to close does not matter, as nothing reads it.
const closeBody = async (response: Response): Promise<void> => {
  await response.body?.cancel().catch(() => {});
};

// The checks a redirect must pass before its target is requested. The messages
// leave out the target, which the server chose.
const redirectTarget = (
  location: string,
  base: string,
  secure: boolean,
): URL => {
  const url = URL.parse(location, base);
  if (url === null || !["http:", "https:"].includes(url.protocol)) {
    throw new Error("JMAP server redirected to an invalid URL");
  }
  if (hasLogin(url)) {
    throw new Error(
      "JMAP server redirected to a URL with a username or password",
    );
  }
  if (secure && url.protocol === "http:") {
    throw new Error(
      "JMAP server redirected to an http URL; refusing to follow it from an https session",
    );
  }
  return url;
};

// The request `fetch` would send next, except that `fetch` does not send the
// body of a streamed upload again. It is built from the previous one, so a
// credential dropped at one step stays dropped for the rest of the chain.
const redirectedRequest = async (
  request: Request,
  status: number,
  url: URL,
): Promise<Request> => {
  const headers = new Headers(request.headers);
  if (url.origin !== new URL(request.url).origin) {
    for (const name of CREDENTIAL_HEADERS) headers.delete(name);
  }
  const init = { headers, redirect: "manual", signal: request.signal } as const;
  if (request.method === "GET" || (status !== 307 && status !== 308)) {
    headers.delete("content-type");
    return new Request(url, init);
  }
  // Read whole, as a stream would be sent without its length.
  const body = await request.arrayBuffer();
  return new Request(url, { ...init, method: request.method, body });
};

// No request is made to a URL that holds a login.
// From an https session URL, the credential and request bodies never go over
// plain http, and no response is accepted from it. `beforeFetch` sees
// every URL the session names, after any template is expanded, and the library
// sends nothing when it throws. It also stops `fetch` from following redirects,
// so that `afterFetch` can check each step before requesting it. From an https
// session, a request with a body is not redirected at all, as a 307 would send
// it again.
const requestHooks = (sessionUrl: string) => {
  const secure = new URL(sessionUrl).protocol === "https:";

  const beforeFetch = ({ httpRequest }: { httpRequest: Request }): Request => {
    const url = new URL(httpRequest.url);
    if (hasLogin(url)) {
      throw new Error(
        "refusing to send a request to a URL with a username or password",
      );
    }
    if (secure && url.protocol === "http:") {
      throw new Error(
        "refusing to send credentials to an http URL from an https session, without TLS",
      );
    }
    return new Request(httpRequest, { redirect: "manual" });
  };

  const afterFetch = async (
    { httpRequest, httpResponse }: {
      httpRequest: Request;
      httpResponse: Response;
    },
  ): Promise<Response> => {
    let request = httpRequest;
    let response = httpResponse;
    for (let followed = 0;; followed++) {
      const { status } = response;
      if (
        secure && request.method !== "GET" && status >= 300 && status < 400
      ) {
        await closeBody(response);
        throw new Error(
          "JMAP server redirected the request; a request with a body is not redirected from an https session",
        );
      }
      const location = response.headers.get("location");
      if (!REDIRECT_STATUSES.includes(status) || location === null) {
        return response;
      }
      await closeBody(response);
      if (followed === MAX_REDIRECTS) {
        throw new Error(
          `JMAP server redirected more than ${MAX_REDIRECTS} times`,
        );
      }
      const url = redirectTarget(location, request.url, secure);
      request = await redirectedRequest(request, status, url);
      try {
        // A copy, as the body may have to be sent again.
        response = await fetch(request.clone());
      } catch (error) {
        // As the library does for the first request, so it is sanitized alike.
        throw new NetworkError(
          error instanceof Error ? error.message : "Error when fetching",
          { cause: error, request },
        );
      }
    }
  };

  return { beforeFetch, afterFetch };
};

/**
 * Builds the client a connection exposes, and loads its session. Every failure,
 * including this first load, is sanitized. `redact` removes the credential from
 * text that a caller puts in an error of its own.
 */
export const createSafeClient = async (sessionUrl: string, auth: Auth) => {
  const { redact, redactRejected, sanitize, sessionError } = createSanitizer(
    auth,
  );
  const rethrow = (error: unknown): never => {
    throw sanitize(error);
  };

  let library: LibraryClient;
  try {
    const requests = requestHooks(sessionUrl);
    library = new JsonMetaClient({
      sessionUrl,
      auth,
      capabilities: ["mail", "submission"],
      // The default prints to the console.
      onWarning: () => {},
      hooks: {
        beforeFetch: [requests.beforeFetch],
        // The session is read only from the response that ends any redirects.
        afterFetch: [requests.afterFetch, sessionHook(sessionUrl)],
        afterJmapResponse: [redactRejected],
      },
    });
  } catch (error) {
    throw sanitize(error);
  }
  const session = await library.session.catch((error: unknown) => {
    throw sessionError(error);
  });
  const client: JmapClient = {
    api: guardApi(library.api, rethrow),
    isolated: (fn) =>
      library.isolated((api, cancel) => fn(guardApi(api, rethrow), cancel)),
    blob: {
      upload: (body, params) =>
        library.blob.upload(body, params).catch(rethrow),
      download: (params) => library.blob.download(params).catch(rethrow),
    },
  };
  return { client, session, redact };
};
