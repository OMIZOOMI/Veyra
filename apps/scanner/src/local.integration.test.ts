import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import { safeRequest } from "@crossexam/engine/security";
import { afterEach, expect, it } from "vitest";
import * as runners from "./runner";

const servers: ReturnType<typeof createServer>[] = [];
async function serve(handler: RequestListener) {
  const server = createServer(handler);
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Fixture address unavailable");
  return `http://127.0.0.1:${address.port}`;
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections();
        }),
    ),
  );
});

it.each(["127.0.0.1", "localhost"])(
  "collects real loopback HTML, keeping the selected Host (%s)",
  async (host) => {
    const hits: string[] = [];
    const origin = await serve((request, response) => {
      hits.push(`${request.method} ${request.headers.host}${request.url}`);
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      if (request.url === "/")
        response.end('<title>Local project</title><a href="/pricing">Pricing</a>');
      else if (request.url === "/pricing") response.end("<title>Pricing</title><h1>Pricing</h1>");
      else response.writeHead(404).end();
    });
    const target = `${origin.replace("127.0.0.1", host)}/`;
    const outcome = await new runners.LocalScanRunner(target).run({
      targetUrl: target,
      maxPages: 8,
      timeoutMs: 5000,
    });
    expect(outcome).toMatchObject({
      status: "completed",
      report: {
        summary: { targetUrl: target, source: "live" },
        pages: expect.arrayContaining([
          expect.objectContaining({ title: "Local project" }),
          expect.objectContaining({ title: "Pricing" }),
        ]),
        prelaunchSuggestions: expect.arrayContaining([
          expect.objectContaining({ rule: "MISSING_SHARE_PREVIEW" }),
        ]),
      },
    });
    expect(hits).toContain(`GET ${new URL(target).host}/pricing`);
    expect(hits.every((hit) => hit.startsWith(`GET ${new URL(target).host}/`))).toBe(true);
  },
);

it("never reaches another local service through links, redirects or a different scan target", async () => {
  let rejectedServiceHits = 0;
  const other = await serve((_request, response) => {
    rejectedServiceHits++;
    response.end("Different service");
  });
  const paths: string[] = [];
  const origin = await serve((request, response) => {
    paths.push(request.url ?? "");
    response.setHeader("Content-Type", "text/html");
    if (request.url === "/")
      response.end(
        `<title>Local</title><a href="/stay">Stay</a><a href="/leave">Leave</a><a href="${other}/">Another port</a><a href="/account">Account</a><a href="/query?key=value">Query</a>`,
      );
    else if (request.url === "/stay") response.writeHead(302, { Location: "/kept" }).end();
    else if (request.url === "/leave") response.writeHead(302, { Location: `${other}/` }).end();
    else if (request.url === "/kept") response.end("<title>Kept</title>");
    else response.writeHead(404).end();
  });
  const input = { targetUrl: `${origin}/`, maxPages: 8, timeoutMs: 5000 };
  const runner = new runners.LocalScanRunner(input.targetUrl);
  expect(await runner.run(input)).toMatchObject({ status: "completed" });
  expect(await runner.run({ ...input, targetUrl: `${other}/` })).toMatchObject({
    status: "rejected",
  });
  expect(await runner.run({ ...input, targetUrl: `${origin}/kept` })).toMatchObject({
    status: "rejected",
  });
  expect(paths).toContain("/kept");
  expect(paths).not.toContain("/account");
  expect(paths).not.toContain("/query?key=value");
  expect(rejectedServiceHits).toBe(0);
});

it.each([
  "localhost",
  "127.0.0.1",
  "[::1]",
  "192.168.1.1",
  "169.254.169.254",
  "metadata.google.internal",
])("keeps the hosted request gate closed for %s", async (host) => {
  expect(await safeRequest(`http://${host}/`)).toMatchObject({
    ok: false,
    stage: "input",
    history: [],
  });
  expect(
    await new runners.DeterministicScanRunner().run({
      targetUrl: `http://${host}/`,
      maxPages: 8,
      timeoutMs: 5000,
    }),
  ).toMatchObject({ status: "rejected" });
});
