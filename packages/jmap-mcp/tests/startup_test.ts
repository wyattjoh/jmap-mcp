import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { fakeSession, startFakeServer } from "../../jmap/tests/fake_server.ts";

const NARROW = [
  "JMAP_SESSION_URL",
  "JMAP_BEARER_TOKEN",
  "JMAP_ACCOUNT_ID",
  "JMAP_MCP_DEBUG",
];
const FULL = [...NARROW, "JMAP_USERNAME", "JMAP_PASSWORD"];

// Runs the server until it reports that it is ready or exits.
const startServer = async (
  allowEnv: readonly string[],
  env: Record<string, string>,
) => {
  const inherited = Object.fromEntries(
    ["PATH", "HOME", "DENO_DIR", "XDG_CACHE_HOME"].flatMap((name) => {
      const value = Deno.env.get(name);
      return value === undefined ? [] : [[name, value]];
    }),
  );
  const child = new Deno.Command("deno", {
    args: [
      "run",
      "--no-prompt",
      "--allow-net=127.0.0.1",
      `--allow-env=${allowEnv.join(",")}`,
      new URL("../src/mod.ts", import.meta.url).href,
    ],
    clearEnv: true,
    env: { ...inherited, ...env },
    stdin: "piped",
    stdout: "null",
    stderr: "piped",
    signal: AbortSignal.timeout(60_000),
  }).spawn();

  let stderr = "";
  let ready = false;
  for await (
    const chunk of child.stderr.pipeThrough(new TextDecoderStream())
  ) {
    stderr += chunk;
    if (!ready && stderr.includes("running on stdio")) {
      ready = true;
      child.kill();
    }
  }
  await child.stdin.close().catch(() => {});
  const { code } = await child.status;
  return { ready, code, stderr };
};

Deno.test("a bearer setup starts with the narrow --allow-env list", async () => {
  await using server = startFakeServer({
    authorization: "Bearer dummy-token",
  });

  const result = await startServer(NARROW, {
    JMAP_SESSION_URL: server.sessionUrl,
    JMAP_BEARER_TOKEN: "dummy-token",
  });

  assert(result.ready, result.stderr);
  assertEquals(server.requests.map((r) => r.authorization), [
    "Bearer dummy-token",
  ]);
});

Deno.test("a Basic setup starts and sends only Basic", async () => {
  // base64("dummy-user:dummy-pass")
  const header = "Basic ZHVtbXktdXNlcjpkdW1teS1wYXNz";
  await using server = startFakeServer({ authorization: header });

  const result = await startServer(FULL, {
    JMAP_SESSION_URL: server.sessionUrl,
    JMAP_BEARER_TOKEN: "",
    JMAP_USERNAME: "dummy-user",
    JMAP_PASSWORD: "dummy-pass",
  });

  assert(result.ready, result.stderr);
  assertEquals(server.requests.map((r) => r.authorization), [header]);
});

Deno.test("mixed credentials stop startup before any request", async () => {
  await using server = startFakeServer({ authorization: "unused" });

  const result = await startServer(FULL, {
    JMAP_SESSION_URL: server.sessionUrl,
    JMAP_BEARER_TOKEN: "dummy-token",
    JMAP_PASSWORD: "dummy-pass",
  });

  assertEquals(result.code, 1);
  assertStringIncludes(result.stderr, "Conflicting credentials");
  assert(!result.stderr.includes("dummy-"));
  assertEquals(server.requests, []);
});

Deno.test("a refused session is reported on stderr without the token", async () => {
  await using server = startFakeServer({
    authorization: "something else",
    unauthorized: () => Response.json({ type: "denied" }, { status: 401 }),
  });

  const result = await startServer(NARROW, {
    JMAP_SESSION_URL: server.sessionUrl,
    JMAP_BEARER_TOKEN: "dummy-token",
  });

  assertEquals(result.code, 1);
  assertStringIncludes(
    result.stderr,
    "refused the session request with HTTP status 401",
  );
  assert(!result.stderr.includes("dummy-token"));
});

// The session is on one server, and names an apiUrl on another port.
const startSplitServer = () =>
  startFakeServer({
    authorization: "Bearer dummy-token",
    session: () => fakeSession("http://127.0.0.1:1/api"),
  });

Deno.test("another API origin stops startup and names the variable", async () => {
  await using server = startSplitServer();

  const result = await startServer(NARROW, {
    JMAP_SESSION_URL: server.sessionUrl,
    JMAP_BEARER_TOKEN: "dummy-token",
  });

  assertEquals(result.code, 1);
  assertStringIncludes(result.stderr, "http://127.0.0.1:1");
  assertStringIncludes(result.stderr, "set JMAP_ALLOWED_API_ORIGIN");
});

Deno.test("JMAP_ALLOWED_API_ORIGIN allows that origin", async () => {
  await using server = startSplitServer();

  const result = await startServer([...NARROW, "JMAP_ALLOWED_API_ORIGIN"], {
    JMAP_SESSION_URL: server.sessionUrl,
    JMAP_BEARER_TOKEN: "dummy-token",
    JMAP_ALLOWED_API_ORIGIN: "http://127.0.0.1:1",
  });

  assert(result.ready, result.stderr);
});

Deno.test("a bad JMAP_ALLOWED_API_ORIGIN is named but not quoted", async () => {
  await using server = startSplitServer();

  const result = await startServer([...NARROW, "JMAP_ALLOWED_API_ORIGIN"], {
    JMAP_SESSION_URL: server.sessionUrl,
    JMAP_BEARER_TOKEN: "dummy-token",
    JMAP_ALLOWED_API_ORIGIN: "http://127.0.0.1:1/dummy-path",
  });

  assertEquals(result.code, 1);
  assertStringIncludes(result.stderr, "JMAP_ALLOWED_API_ORIGIN must be");
  assert(!result.stderr.includes("dummy-path"));
  assertEquals(server.requests, []);
});
