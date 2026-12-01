import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readdir, rm, utimes } from "node:fs/promises";
import { createServer, type RequestListener } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";

async function listen(handler?: RequestListener) {
  const server = createServer(handler).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No loopback address");
  return { server, port: address.port, origin: `http://127.0.0.1:${address.port}` };
}

async function close(server: ReturnType<typeof createServer>) {
  const closed = once(server, "close");
  server.close();
  server.closeAllConnections();
  await closed;
}

async function stop(child?: ChildProcess) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit");
  child.kill();
  await exited;
}

test("hosted mode keeps the local workspace unavailable", async ({ request }) => {
  expect((await request.get("/local")).status()).toBe(404);
});

test("Veyra Local reports, rescans and retains history across restarts", async ({
  page,
  request,
}) => {
  test.skip(!process.env.E2E_PRODUCTION, "Build the production app before launching Veyra Local.");
  test.setTimeout(60000);
  let repaired = false;
  const visited: string[] = [];
  const fixture = await listen((incoming, response) => {
    const url = incoming.url ?? "";
    visited.push(url);
    response.setHeader("Content-Type", "text/html");
    response.setHeader("Content-Security-Policy", "default-src 'self'");
    response.setHeader("X-Content-Type-Options", "nosniff");
    if (url === "/")
      response.end(
        '<html lang="en"><title>Shop</title><meta name="description" content="Shop sample"><meta name="viewport" content="width=device-width"><meta property="og:image" content="/cover.png"><h1>Shop</h1><a href="/pricing">Pricing</a></html>',
      );
    else if (url === "/pricing" && repaired)
      response.end(
        '<html lang="en"><title>Pricing</title><meta name="description" content="Pricing sample"><meta name="viewport" content="width=device-width"><meta property="og:image" content="/cover.png"><h1>Pricing</h1></html>',
      );
    else response.writeHead(404).end();
  });
  const reserved = await listen();
  await close(reserved.server);
  const store = await mkdtemp(path.join(tmpdir(), "veyra-local-e2e-"));
  let child: ChildProcess | undefined;
  async function launch() {
    const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1" };
    delete (env as NodeJS.ProcessEnv).VEYRA_PUBLIC_ORIGIN;
    child = spawn(
      process.execPath,
      [
        "--import",
        "tsx",
        "apps/web/veyra-local.ts",
        "--target",
        `${fixture.origin}/`,
        "--port",
        String(reserved.port),
        "--data-dir",
        store,
      ],
      {
        env,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let output = "";
    child.stdout?.on("data", (data) => {
      output += String(data);
    });
    child.stderr?.on("data", (data) => {
      output += String(data);
    });
    await expect
      .poll(() => output, { timeout: 15000 })
      .toContain(`Veyra Local ready at ${reserved.origin}/local`);
  }
  try {
    await launch();
    await page.goto(`${reserved.origin}/local`);
    await expect(page.getByRole("heading", { name: "Veyra Local" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Website URL" })).toHaveValue(
      `${fixture.origin}/`,
    );
    const foreignOrigin = await request.post(`${reserved.origin}/api/scans`, {
      headers: { origin: fixture.origin, "sec-fetch-site": "same-site" },
      data: { targetUrl: `${fixture.origin}/` },
    });
    expect(foreignOrigin.status()).toBe(403);
    const wrongHost = await request.get(`${reserved.origin}/local`, {
      headers: { host: `localhost:${reserved.port}` },
    });
    expect(wrongHost.status()).toBe(403);
    const differentTarget = await request.post(`${reserved.origin}/api/scans`, {
      headers: { origin: reserved.origin },
      data: { targetUrl: `${fixture.origin}/pricing` },
    });
    expect(differentTarget.status()).toBe(400);
    expect(visited).toEqual([]);
    await page.getByRole("link", { name: "Compare staging and production" }).click();
    await expect(page.getByLabel("Staging URL")).toHaveValue(`${fixture.origin}/`);
    await expect(page.getByLabel("Staging URL")).not.toBeEditable();
    await page.getByLabel("Production URL").fill(`${fixture.origin}/`);
    await page.getByRole("button", { name: "Compare websites" }).click();
    await expect(page.getByRole("status")).toContainText("Production");
    expect(visited).toEqual([]);
    await page.getByRole("link", { name: "Veyra home" }).click();
    await page.getByRole("button", { name: "Scan website" }).click();
    const reportPattern = /\/report\/[a-f0-9-]{36}$/;
    await expect(page).toHaveURL(reportPattern);
    const first = new URL(page.url()).pathname;
    await expect(page.getByText("Missing page: /pricing", { exact: true })).toBeVisible();
    repaired = true;
    await page.getByRole("button", { name: "Scan again", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Since your last scan" })).toBeVisible();
    const second = new URL(page.url());
    const firstId = first.split("/").at(-1);
    expect(second.searchParams.get("previous")).toBe(firstId);
    const comparison = page.getByRole("region", { name: "Since your last scan" });
    await expect(comparison.getByText("1 problem fixed · No problems flagged now")).toBeVisible();
    await expect(comparison.getByText("/pricing now responds successfully.")).toBeVisible();
    expect((await readdir(store)).filter((name) => name.endsWith(".json"))).toHaveLength(2);
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    await utimes(path.join(store, `${firstId}.json`), twoDaysAgo, twoDaysAgo);
    await stop(child);
    await launch();
    await page.goto(`${reserved.origin}/local`);
    const history = page.getByRole("region", { name: "Scan history" });
    await expect(history.getByRole("link")).toHaveCount(2);
    await expect(history.getByRole("link").first()).toHaveAttribute("href", second.pathname);
    await expect(history.getByRole("link").last()).toHaveAttribute("href", first);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  } finally {
    await stop(child);
    await close(fixture.server);
    await rm(store, { recursive: true, force: true });
  }
});
