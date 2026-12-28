import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { connectJmap } from "@wyattjoh/jmap";

import deno from "../deno.json" with { type: "json" };
import { parseJmapEnvironment } from "./config.ts";
import { registerEmailTools } from "./tools/email.ts";
import { registerEmailSubmissionTools } from "./tools/submission.ts";
import { formatError } from "./utils.ts";

// Some names are newer than some narrow --allow-env lists, so one that is not
// granted counts as unset instead of stopping an existing setup.
const readOptionalEnv = (variable: string): string | undefined =>
  Deno.permissions.querySync({ name: "env", variable }).state === "granted"
    ? Deno.env.get(variable)
    : undefined;

const getJMAPConfig = () =>
  parseJmapEnvironment({
    JMAP_SESSION_URL: Deno.env.get("JMAP_SESSION_URL"),
    JMAP_BEARER_TOKEN: Deno.env.get("JMAP_BEARER_TOKEN"),
    JMAP_USERNAME: readOptionalEnv("JMAP_USERNAME"),
    JMAP_PASSWORD: readOptionalEnv("JMAP_PASSWORD"),
    JMAP_ACCOUNT_ID: Deno.env.get("JMAP_ACCOUNT_ID"),
    JMAP_ALLOWED_API_ORIGIN: readOptionalEnv("JMAP_ALLOWED_API_ORIGIN"),
  });

// Names this server's settings where the client package names its own.
const describeConnectionError = (error: unknown): string => {
  const { code, apiOrigin } = (error ?? {}) as {
    code?: unknown;
    apiOrigin?: unknown;
  };
  if (code === "ERR_JMAP_API_ORIGIN_REFUSED") {
    return `JMAP session names an apiUrl at ${apiOrigin}, which is not the origin of JMAP_SESSION_URL; to allow it, set JMAP_ALLOWED_API_ORIGIN to that origin and list its host in --allow-net`;
  }
  if (code === "ERR_JMAP_INVALID_API_ORIGIN") {
    return "JMAP_ALLOWED_API_ORIGIN must be one http or https origin, such as https://api.example.com";
  }
  return formatError(error);
};

const createServer = async () => {
  const server = new McpServer({
    name: "jmap",
    version: deno.version,
  });

  const connection = await connectJmap(getJMAPConfig());

  if ("urn:ietf:params:jmap:mail" in connection.capabilities) {
    registerEmailTools(server, connection);
    console.warn("Registered urn:ietf:params:jmap:mail tools");

    if (
      "urn:ietf:params:jmap:submission" in connection.capabilities &&
      !connection.isReadOnly
    ) {
      registerEmailSubmissionTools(server, connection);
      console.warn("Registered urn:ietf:params:jmap:submission tools");
    } else {
      console.warn(
        "JMAP mail submission capabilities not supported or is read only, email submission tools will not be available",
      );
    }
  } else {
    throw new Error(
      "JMAP mail capabilities not supported but required for this server",
    );
  }

  return server;
};

const main = async () => {
  const transport = new StdioServerTransport();

  let server: McpServer;
  try {
    server = await createServer();
  } catch (error) {
    console.error("JMAP connection failed:", describeConnectionError(error));
    console.error(
      "Please check JMAP_SESSION_URL, and either JMAP_BEARER_TOKEN or both JMAP_USERNAME and JMAP_PASSWORD.",
    );
    Deno.exit(1);
  }

  await server.connect(transport);
  console.warn("JMAP MCP Server running on stdio");
};

if (import.meta.main) {
  main().catch((error) => {
    console.error("Fatal error in main():", error);
    Deno.exit(1);
  });
}
