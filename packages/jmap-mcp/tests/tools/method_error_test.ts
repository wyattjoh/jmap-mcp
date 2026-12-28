import { assertEquals } from "@std/assert";
import { connectJmap } from "@wyattjoh/jmap";

import { startFakeServer } from "../../../jmap/tests/fake_server.ts";
import { registerEmailTools } from "../../src/tools/email.ts";
import { connectClient } from "./connect_client.ts";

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
  await using client = await connectClient((server) =>
    registerEmailTools(server, connection)
  );

  const result = await client.callTool({
    name: "search_emails",
    arguments: {},
  });

  assertEquals(result.content, [{
    type: "text",
    text:
      'Error searching emails: {"type":"invalidArguments","description":"bad filter"}',
  }]);
});
