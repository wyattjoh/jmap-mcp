/**
 * A local JMAP server that records every request it receives.
 */
export interface RecordedRequest {
  readonly method: string;
  readonly path: string;
  readonly authorization: string | null;
}

export interface FakeServerOptions {
  /** The only Authorization header that is accepted. */
  readonly authorization: string;
  /** Response for any other Authorization header. */
  readonly unauthorized?: (() => Response) | undefined;
  /** Replaces the default response to an authorized API request. */
  readonly api?: ((methodCalls: MethodCall[]) => Response) | undefined;
  /** Replaces the error sent to an authorized download. */
  readonly download?: (() => Response) | undefined;
  /**
   * Replaces the session sent to an authorized request. A `Response` is sent as
   * it is, and any other value as JSON.
   */
  readonly session?: ((origin: string) => unknown) | undefined;
}

export type MethodCall = [string, Record<string, unknown>, string];

const MAIL = "urn:ietf:params:jmap:mail";

export const fakeSession = (
  apiUrl: string,
  blobOrigin = "https://mail.example.test",
) => ({
  apiUrl,
  uploadUrl: `${blobOrigin}/upload/{accountId}`,
  downloadUrl: `${blobOrigin}/download/{accountId}/{blobId}/{name}?type={type}`,
  capabilities: { "urn:ietf:params:jmap:core": {}, [MAIL]: {} },
  accounts: {
    "account-1": { isReadOnly: false, accountCapabilities: { [MAIL]: {} } },
    "account-2": { isReadOnly: true, accountCapabilities: { [MAIL]: {} } },
  },
  primaryAccounts: { [MAIL]: "account-1" },
});

export const startFakeServer = (options: FakeServerOptions) => {
  const requests: RecordedRequest[] = [];
  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen: () => {} },
    async (request) => {
      const { pathname, origin } = new URL(request.url);
      const authorization = request.headers.get("authorization");
      requests.push({
        method: request.method,
        path: pathname,
        authorization,
      });
      const body = request.method === "POST" && pathname === "/api"
        ? await request.json() as { methodCalls: MethodCall[] }
        : undefined;

      if (authorization !== options.authorization) {
        return options.unauthorized?.() ??
          new Response(null, { status: 401 });
      }
      if (options.download && pathname.startsWith("/download/")) {
        return options.download();
      }
      if (
        pathname.startsWith("/upload/") || pathname.startsWith("/download/")
      ) {
        return new Response(authorization, { status: 500 });
      }
      if (body !== undefined) {
        if (options.api) return options.api(body.methodCalls);
        const [method, , callId] = body.methodCalls[0]!;
        const result = { ids: [], list: [], position: 0, total: 0 };
        return Response.json({
          methodResponses: [[method, result, callId]],
          sessionState: "state",
        });
      }
      const session = options.session
        ? options.session(origin)
        : fakeSession(`${origin}/api`, origin);
      return session instanceof Response ? session : Response.json(session);
    },
  );

  return {
    sessionUrl: `http://127.0.0.1:${server.addr.port}/.well-known/jmap`,
    requests,
    [Symbol.asyncDispose]: () => server.shutdown(),
  };
};
