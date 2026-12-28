import {
  isHttpError,
  isJmapError,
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
 * with an `Error`. The session's upload and download URLs are not checked
 * against the session URL.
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
  status: number,
  body: unknown,
  redact: (text: string) => string,
): Error => {
  const error = new Error(`JMAP request failed with HTTP status ${status}`);
  const problem = body as
    | { readonly type?: unknown; readonly detail?: unknown }
    | null
    | undefined;
  if (typeof problem?.type !== "string") return error;
  return Object.assign(error, {
    type: redact(problem.type),
    status,
    ...(typeof problem.detail === "string" && {
      detail: redact(problem.detail),
    }),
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

  return (error: unknown): unknown => {
    if (isHttpError(error)) {
      return httpError(error.status, error.responseData, redact);
    }
    if (isNetworkError(error)) {
      return new Error("JMAP request failed: could not complete the request");
    }
    // A method error is the server's error object, as callers have always had.
    if (isJmapError(error)) return redactValue(error.cause, redact);
    if (error instanceof SyntaxError) {
      return new Error("JMAP server sent an invalid JSON response");
    }
    return new Error(redact(
      error instanceof Error ? error.message : "JMAP request failed",
    ));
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

/**
 * Builds the client a connection exposes, and loads its session. Every failure,
 * including this first load, is sanitized.
 */
export const createSafeClient = async (sessionUrl: string, auth: Auth) => {
  const sanitize = createSanitizer(auth);
  const rethrow = (error: unknown): never => {
    throw sanitize(error);
  };

  try {
    const library = new JsonMetaClient({
      sessionUrl,
      auth,
      capabilities: ["mail", "submission"],
      // The default prints to the console.
      onWarning: () => {},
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
    return { client, session: await library.session };
  } catch (error) {
    throw sanitize(error);
  }
};
