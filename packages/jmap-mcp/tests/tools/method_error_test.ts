import { assertEquals } from "@std/assert";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { connectJmap } from "@wyattjoh/jmap";

import { startFakeServer } from "../../../jmap/tests/fake_server.ts";
import { registerEmailTools } from "../../src/tools/email.ts";

Deno.test("a JMAP method error is reported as its own JSON", async () => {
  await using jmap = startFakeServer({
    authorization: "Bearer dummy-token",
    api: ([call]) =>
      Response.json({
        methodResponses: [[
          "error",
          { type: "invalidArguments", description: "bad filter" },
          call![2],
        ]],
        sessionState: "state",
      }),
  });
  const connection = await connectJmap({
    sessionUrl: jmap.sessionUrl,
    bearerToken: "dummy-token",
    accountId: undefined,
  });
  const server = new McpServer({ name: "test", version: "0.0.1" });
  registerEmailTools(server, connection);
  const client = new Client({ name: "test-client", version: "0.0.1" });
  const [clientTransport, serverTransport] = InMemoryTransport
    .createLinkedPair();
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);

  const result = await client.callTool({
    name: "search_emails",
    arguments: {},
  });

  assertEquals(result.content, [{
    type: "text",
    text:
      'Error searching emails: {"type":"invalidArguments","description":"bad filter"}',
  }]);
  await client.close();
  await server.close();
});
