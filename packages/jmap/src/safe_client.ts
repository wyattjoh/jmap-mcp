import {
  isHttpError,
  isJmapError,
  isMethodCallError,
  isNetworkError,
  JsonMetaClient,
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
 * for problem details only, their redacted detail or type.
 *
 * The session's upload and download URLs may be on another https origin, and the
 * credential is sent to them there.
 *
 * From an https session URL, it makes no request to an http URL, including the
 * session's upload and download URLs. A redirected API call or upload fails
 * without being followed. The session request and downloads follow redirects,
 * and a response that ends on an http URL is refused.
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
    | { readonly type?: unknown; readonly detail?: unknown }
    | null
    | undefined;
  // Only problem details are shown: any other body can echo the request.
  if (typeof problem?.type !== "string") return new Error(message);
  const type = redact(problem.type);
  const detail = typeof problem.detail === "string"
    ? redact(problem.detail)
    : undefined;
  return Object.assign(new Error(`${message}: ${detail ?? type}`), {
    type,
    status,
    ...(detail !== undefined && { detail }),
  });
};

// Turns anything the library throws into a value that is safe to show. No
// original error is kept as a cause, because it can hold the request.
const createSanitizer = (auth: Auth) => {
  const secrets = secretsOf(auth);
  const redact = (text: string): string =>
    secrets.reduce(
      (result, secret) => result.replaceAll(secret, "[redacted]"),
      text,
    );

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

  return { sanitize, sessionError };
};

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
  try {
    return new URL(apiUrl, sessionUrl).href;
  } catch {
    throw new Error("JMAP session names an invalid apiUrl");
  }
};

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
  sanitize: (error: unknown) => unknown,
): JmapApi => {
  const rethrow = (error: unknown): never => {
    throw sanitize(error);
  };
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

// From an https session URL, the credential and request bodies never go over
// plain http, and no response is accepted from it. `beforeFetch` sees
// every URL the session names, after any template is expanded, and the library
// sends nothing when it throws. `fetch` follows redirects after that, so a
// request with a body is not redirected at all, as a 307 would send it again,
// and a GET, which session discovery may redirect, must not end on http.
const tlsHooks = (sessionUrl: string) => {
  const secure = new URL(sessionUrl).protocol === "https:";

  const beforeFetch = ({ httpRequest }: { httpRequest: Request }): Request => {
    if (!secure) return httpRequest;
    if (new URL(httpRequest.url).protocol === "http:") {
      throw new Error(
        "refusing to send credentials to an http URL from an https session, without TLS",
      );
    }
    return httpRequest.method === "GET"
      ? httpRequest
      : new Request(httpRequest, { redirect: "manual" });
  };

  const afterFetch = async (
    { httpRequest, httpResponse }: {
      httpRequest: Request;
      httpResponse: Response;
    },
  ): Promise<Response> => {
    if (!secure) return httpResponse;
    const refuse = async (message: string): Promise<never> => {
      await httpResponse.body?.cancel();
      throw new Error(message);
    };
    const { status, url } = httpResponse;
    if (httpRequest.method !== "GET" && status >= 300 && status < 400) {
      return await refuse(
        "JMAP server redirected the request; a request with a body is not redirected from an https session",
      );
    }
    // Empty for a response that no fetch produced.
    if (url !== "" && new URL(url).protocol === "http:") {
      return await refuse(
        "JMAP server redirected to an http URL; refusing the response to an https session",
      );
    }
    return httpResponse;
  };

  return { beforeFetch, afterFetch };
};

/**
 * Builds the client a connection exposes, and loads its session. Every failure,
 * including this first load, is sanitized.
 */
export const createSafeClient = async (sessionUrl: string, auth: Auth) => {
  const { sanitize, sessionError } = createSanitizer(auth);
  const rethrow = (error: unknown): never => {
    throw sanitize(error);
  };

  let failed: unknown;
  try {
    const tls = tlsHooks(sessionUrl);
    const library = new JsonMetaClient({
      sessionUrl,
      auth,
      capabilities: ["mail", "submission"],
      // The default prints to the console.
      onWarning: () => {},
      hooks: {
        beforeFetch: [tls.beforeFetch],
        // The session is read only from a response that was not refused.
        afterFetch: [tls.afterFetch, sessionHook(sessionUrl)],
      },
    });
    const client: JmapClient = {
      api: guardApi(library.api, sanitize),
      isolated: (fn) =>
        library.isolated((api, cancel) => fn(guardApi(api, sanitize), cancel)),
      blob: {
        upload: (body, params) =>
          library.blob.upload(body, params).catch(rethrow),
        download: (params) => library.blob.download(params).catch(rethrow),
      },
    };
    const session = await library.session.catch((error: unknown) => {
      failed = sessionError(error);
      throw error;
    });
    return { client, session };
  } catch (error) {
    throw failed ?? sanitize(error);
  }
};
