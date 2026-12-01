import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { safeRequest } from "@crossexam/engine/security";
import { DeterministicScanRunner } from "@crossexam/scanner";
import { beforeEach, expect, it, vi } from "vitest";
import { compareEnvironments } from "./environment-comparison";
import * as local from "./local-runtime";
import { saveComparison } from "./report-store";
import { handleComparison, handleScan } from "./scan-handler";

vi.mock("@crossexam/engine/security", () => ({ safeRequest: vi.fn() }));
vi.mock("./report-store", () => ({
  saveReport: vi.fn(async (report) => report.summary.id),
  saveComparison: vi.fn(async () => randomUUID()),
}));

const productionUrl = "https://example.com/";
const stagingUrl = "https://staging.example.com/";
const publicOrigin = "https://veyra.onrender.com";
const body = { stagingUrl, productionUrl };
const request = (payload: unknown = body, headers: Record<string, string> = {}) =>
  new Request(`${publicOrigin}/api/comparisons`, {
    method: "POST",
    headers: {
      host: "veyra.onrender.com",
      origin: publicOrigin,
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(payload),
  });

let repaired: boolean;
let stageOnly: boolean;
let stageNoindex: boolean;
let incomplete: boolean;
let productionBroken: boolean;
const admission = () => Reflect.get(globalThis, Symbol.for("crossexam.scan-admission"));

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv("VEYRA_PUBLIC_ORIGIN", publicOrigin);
  admission().active = false;
  admission().starts = [];
  vi.mocked(saveComparison).mockClear();
  repaired = false;
  stageOnly = false;
  stageNoindex = true;
  incomplete = false;
  productionBroken = false;
  vi.mocked(safeRequest)
    .mockReset()
    .mockImplementation(async (input) => {
      const url = new URL(String(input));
      const stage = url.origin === new URL(stagingUrl).origin;
      const pricing = url.pathname === "/pricing";
      const broken = pricing && (stage ? !repaired : productionBroken);
      const metadata = /\.(xml|txt)$/.test(url.pathname);
      if (stage && incomplete && pricing)
        return { ok: false, reason: "REQUEST_TIMEOUT", stage: "connection", hop: 0, history: [] };
      const statusCode = metadata || broken ? 404 : 200;
      const title = stage && !repaired ? "Store" : pricing ? "Pricing" : "Store";
      const html = `<html lang="en"><head><title>${title}</title><meta name="description" content="Store"><meta name="viewport" content="width=device-width">${stage && stageNoindex ? '<meta name="robots" content="noindex">' : ""}${!stage || repaired ? '<meta property="og:image" content="/cover.png">' : ""}</head><body><h1>Store</h1>${pricing ? "" : `<nav><a href="/pricing">Pricing</a>${stage && !repaired ? '<a href="/pricing">Plans</a><a href="#missing">Missing</a>' : ""}</nav>${stage && stageOnly ? '<a href="/extra">Extra</a>' : ""}`}</body></html>`;
      return {
        ok: true,
        url: url.href,
        statusCode,
        headers: { "content-type": "text/html", "content-security-policy": "default-src 'self'" },
        body: Buffer.from(html),
        history: [{ url: url.href, address: "93.184.216.34", family: 4, statusCode }],
      };
    });
});

async function reports() {
  const runner = new DeterministicScanRunner();
  const production = await runner.run({ targetUrl: productionUrl, maxPages: 3, timeoutMs: 22500 });
  const staging = await runner.run({ targetUrl: stagingUrl, maxPages: 3, timeoutMs: 22500 });
  if (production.status !== "completed" || staging.status !== "completed")
    throw new Error("Fixture collection failed");
  return { production: production.report, staging: staging.report };
}

it("matches routes across hosts, finding a staging regression with evidence from both environments", async () => {
  const { production, staging } = await reports();
  const diff = compareEnvironments(production, staging);
  expect(diff.problems).toEqual([
    expect.objectContaining({
      state: "new",
      title: "Missing page: /pricing",
      paths: ["/pricing"],
      stagingEvidence: expect.any(Array),
      productionEvidence: expect.any(Array),
    }),
  ]);
  expect(diff.problems[0]?.productionEvidence).not.toHaveLength(0);
  expect(diff.coverage.find((row) => row.path === "/pricing")).toMatchObject({
    staging: "HTTP 404",
    production: "HTTP 200",
  });
  expect(diff.suggestions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ state: "new", title: "Check if intentional" }),
      expect.objectContaining({
        state: "new",
        title: "Different menu links lead to the same place",
      }),
      expect.objectContaining({ state: "new", title: expect.stringContaining("Share preview") }),
    ]),
  );
});

it("distinguishes fixed and unchanged problems, without mistaking missing coverage for a fix", async () => {
  productionBroken = true;
  let pair = await reports();
  expect(compareEnvironments(pair.production, pair.staging).problems).toEqual([
    expect.objectContaining({ state: "unchanged" }),
  ]);
  repaired = true;
  pair = await reports();
  const fixed = compareEnvironments(pair.production, pair.staging);
  expect(fixed.problems).toEqual([expect.objectContaining({ state: "fixed" })]);
  incomplete = true;
  pair = await reports();
  const unknown = compareEnvironments(pair.production, pair.staging);
  expect(unknown.problems).toEqual([expect.objectContaining({ state: "unverified" })]);
  expect(unknown.coverage.find((row) => row.path === "/pricing")).toMatchObject({
    staging: "Could not collect",
    production: "HTTP 404",
  });
});

it("does not treat either unvisited routes or unavailable review coverage as healthy", async () => {
  repaired = true;
  stageOnly = true;
  const { production, staging } = await reports();
  const diff = compareEnvironments(production, staging);
  expect(diff.coverage.find((row) => row.path === "/extra")).toMatchObject({
    production: "Not checked",
  });
  expect(diff.suggestions).toEqual(
    expect.arrayContaining([expect.objectContaining({ paths: ["/extra"], state: "unverified" })]),
  );
});

it("collects both environments with a shared budget, saves once and supports a fresh comparison", async () => {
  expect((await handleComparison(request())).status).toBe(201);
  expect(vi.mocked(safeRequest).mock.calls.length).toBeLessThanOrEqual(10);
  expect(admission().starts).toHaveLength(2);
  const saved = vi.mocked(saveComparison).mock.calls[0]?.[0];
  expect(saved).toMatchObject({
    staging: { investigation: { limits: { maxPages: 3, scanTimeoutMs: 22500 } } },
    production: { investigation: { limits: { maxPages: 3, scanTimeoutMs: 22500 } } },
  });
  if (!saved) throw new Error("Comparison not saved");
  expect(
    compareEnvironments(saved.production, saved.staging).problems.some(
      (item) => item.state === "new",
    ),
  ).toBe(true);
  repaired = true;
  expect((await handleComparison(request())).status).toBe(201);
  const updated = vi.mocked(saveComparison).mock.calls[1]?.[0];
  if (!updated) throw new Error("Comparison not saved");
  expect(
    compareEnvironments(updated.production, updated.staging).problems.some(
      (item) => item.state === "new",
    ),
  ).toBe(false);
});

it.each(["stagingUrl", "productionUrl"] as const)(
  "rejects non-public addresses in %s before either collector starts",
  async (field) => {
    for (const url of ["http://localhost:3000/", "http://127.0.0.1/", "http://192.168.1.5/"]) {
      expect((await handleComparison(request({ ...body, [field]: url }))).status).toBe(400);
    }
    expect(safeRequest).not.toHaveBeenCalled();
    expect(saveComparison).not.toHaveBeenCalled();
  },
);

it("shares admission and rejects cross-origin and extra request fields", async () => {
  expect((await handleComparison(request(body, { origin: "https://other.example" }))).status).toBe(
    403,
  );
  expect((await handleComparison(request({ ...body, maxPages: 100 }))).status).toBe(403);
  admission().starts = Array(5).fill(Date.now());
  expect((await handleComparison(request())).status).toBe(429);
  admission().active = true;
  expect((await handleScan(request({ targetUrl: productionUrl }))).status).toBe(429);
  expect(safeRequest).not.toHaveBeenCalled();
});

it("does not confirm a repaired HTTP problem if the corresponding route redirects elsewhere", async () => {
  const pair = await reports();
  const response = pair.production.evidence.find(
    (item) => item.code === "HTTP_STATUS" && item.url.endsWith("/pricing"),
  );
  if (!response?.data) throw new Error("Expected pricing observation");
  response.data.finalUrl = productionUrl;
  const diff = compareEnvironments(pair.production, pair.staging);
  expect(diff.problems).toEqual([expect.objectContaining({ state: "unverified" })]);
  expect(diff.coverage.find((row) => row.path === "/pricing")?.production).toBe("HTTP 200 → /");
});

it("shows duplicate titles by equivalent route pairs and only compares fully observed document metadata", async () => {
  repaired = true;
  const { production, staging } = await reports();
  const pages = staging.evidence.filter((item) => item.code === "DOCUMENT_METADATA");
  const first = pages[0];
  const second = pages[1];
  if (typeof first?.data?.title !== "string" || !second?.data)
    throw new Error("Expected both metadata observations");
  second.data.title = first.data.title;
  staging.prelaunchSuggestions?.push({
    rule: "DUPLICATE_PAGE_TITLE",
    provenance: "DERIVED",
    locations: [first, second].map((item) => ({
      path: new URL(item.url).pathname,
      evidenceId: item.id,
    })),
  });
  expect(compareEnvironments(production, staging).suggestions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        title: "Pages share the same title",
        state: "new",
        paths: ["/", "/pricing"],
      }),
    ]),
  );
  production.evidence = production.evidence.filter(
    (item) => !(item.code === "DOCUMENT_METADATA" && item.url.endsWith("/pricing")),
  );
  expect(compareEnvironments(production, staging).suggestions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ title: "Pages share the same title", state: "unverified" }),
    ]),
  );
});

it("reports a change in missing preview fields even if both environments have a preview advisory", async () => {
  repaired = true;
  const pair = await reports();
  for (const [report, missing] of [
    [pair.staging, ["og:image"]],
    [pair.production, ["og:description"]],
  ] as const) {
    const evidence = report.evidence.find((item) => item.code === "DOCUMENT_METADATA");
    if (!evidence?.data) throw new Error("Expected metadata observation");
    evidence.data.sharePreviewMissing = [...missing];
    report.prelaunchSuggestions?.push({
      rule: "MISSING_SHARE_PREVIEW",
      provenance: "DERIVED",
      locations: [{ path: "/", evidenceId: evidence.id }],
    });
  }
  const diff = compareEnvironments(pair.production, pair.staging);
  expect(diff.suggestions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ title: "Share preview is missing og:image", state: "new" }),
      expect.objectContaining({ title: "Share preview is missing og:description", state: "fixed" }),
    ]),
  );
});

it("rejects mismatched entry paths and identical origins without collecting either site", async () => {
  expect(
    (await handleComparison(request({ stagingUrl, productionUrl: `${productionUrl}pricing` })))
      .status,
  ).toBe(400);
  expect((await handleComparison(request({ stagingUrl, productionUrl: stagingUrl }))).status).toBe(
    400,
  );
  expect(safeRequest).not.toHaveBeenCalled();
});

it("does not start the second environment after cancellation and releases admission", async () => {
  const controller = new AbortController();
  vi.mocked(safeRequest).mockImplementationOnce(async () => {
    controller.abort();
    return { ok: false, reason: "ABORTED", stage: "connection", hop: 0, history: [] };
  });
  const response = await handleComparison(new Request(request(), { signal: controller.signal }));
  expect(response.status).toBe(422);
  expect(safeRequest).toHaveBeenCalledTimes(1);
  expect(saveComparison).not.toHaveBeenCalled();
  expect(admission().active).toBe(false);
});

it("enforces an equal page budget and never collects the two environments concurrently", async () => {
  const visits: string[] = [];
  let active = 0;
  let peak = 0;
  vi.mocked(safeRequest).mockImplementation(async (input) => {
    const url = String(input);
    visits.push(url);
    active++;
    peak = Math.max(active, peak);
    await new Promise<void>((resolve) => setImmediate(resolve));
    active--;
    const metadata = /\.(txt|xml)$/.test(new URL(url).pathname);
    const statusCode = metadata ? 404 : 200;
    return {
      ok: true,
      url,
      statusCode,
      headers: { "content-type": "text/html" },
      body: Buffer.from(
        '<html><title>Test site</title><a href="/one">One</a><a href="/two">Two</a><a href="/three">Three</a><a href="/four">Four</a></html>',
      ),
      history: [{ url, address: "93.184.216.34", family: 4, statusCode }],
    };
  });
  const response = await handleComparison(request());
  expect(response.status).toBe(201);
  expect(peak).toBe(1);
  expect(visits).toHaveLength(10);
  expect(
    visits.slice(0, 5).every((url) => new URL(url).origin === new URL(stagingUrl).origin),
  ).toBe(true);
  expect(
    visits.slice(5).every((url) => new URL(url).origin === new URL(productionUrl).origin),
  ).toBe(true);
});

it("uses a real selected loopback staging fixture and the public collector only for the production baseline", async () => {
  vi.stubEnv("VEYRA_PUBLIC_ORIGIN", undefined);
  const visited: string[] = [];
  let repairedLocal = false;
  const fixture = createServer((incoming, response) => {
    visited.push(incoming.url ?? "/");
    response.setHeader("Content-Type", "text/html");
    response.setHeader("Content-Security-Policy", "default-src 'self'");
    const url = incoming.url ?? "/";
    const status = url === "/" || (url === "/pricing" && repairedLocal) ? 200 : 404;
    response
      .writeHead(status)
      .end(
        '<html lang="en"><title>Shop</title><meta name="description" content="Shop"><meta name="viewport" content="width=device-width"><meta property="og:image" content="/cover.png"><a href="/pricing">Pricing</a></html>',
      );
  });
  fixture.listen(0, "127.0.0.1");
  await once(fixture, "listening");
  const address = fixture.address();
  if (!address || typeof address === "string") throw new Error("No local address");
  const targetUrl = `http://127.0.0.1:${address.port}/`;
  const origin = "http://127.0.0.1:4173";
  const runtime = vi
    .spyOn(local, "localRuntime")
    .mockReturnValue({ origin, targetUrl, reportDirectory: "/unused" });
  const localRequest = (payload: unknown) =>
    new Request(`${origin}/api/comparisons`, {
      method: "POST",
      headers: { host: "127.0.0.1:4173", origin, "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
  try {
    expect(
      (await handleComparison(localRequest({ stagingUrl: productionUrl, productionUrl }))).status,
    ).toBe(400);
    expect(
      (await handleComparison(localRequest({ stagingUrl: targetUrl, productionUrl: targetUrl })))
        .status,
    ).toBe(400);
    expect(visited).toEqual([]);
    expect(safeRequest).not.toHaveBeenCalled();
    expect(
      (await handleComparison(localRequest({ stagingUrl: targetUrl, productionUrl }))).status,
    ).toBe(201);
    const before = vi.mocked(saveComparison).mock.calls[0]?.[0];
    if (!before) throw new Error("Expected saved comparison");
    expect(compareEnvironments(before.production, before.staging).problems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ title: "Missing page: /pricing", state: "new" }),
      ]),
    );
    expect(visited).toContain("/pricing");
    expect(
      vi
        .mocked(safeRequest)
        .mock.calls.every(([url]) => new URL(String(url)).origin === new URL(productionUrl).origin),
    ).toBe(true);
    repairedLocal = true;
    expect(
      (await handleComparison(localRequest({ stagingUrl: targetUrl, productionUrl }))).status,
    ).toBe(201);
    const after = vi.mocked(saveComparison).mock.calls[1]?.[0];
    if (!after) throw new Error("Expected repaired comparison");
    expect(
      compareEnvironments(after.production, after.staging).problems.filter(
        (item) => item.state === "new",
      ),
    ).toEqual([]);
    expect(compareEnvironments(before.staging, after.staging).problems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ title: "Missing page: /pricing", state: "fixed" }),
      ]),
    );
  } finally {
    runtime.mockRestore();
    fixture.closeAllConnections();
    await new Promise<void>((resolve) => fixture.close(() => resolve()));
  }
});

it("compares the existing HTML checks using matched successful source and response evidence", async () => {
  vi.mocked(safeRequest).mockImplementation(async (input) => {
    const url = new URL(String(input));
    const stage = url.origin === new URL(stagingUrl).origin;
    const statusCode = /\.(txt|xml)$/.test(url.pathname) ? 404 : 200;
    const body = stage
      ? `<html><link rel="canonical" href=""><img src="/image.png"><img src="http://example.com/image.png">${"x".repeat(513 * 1024)}</html>`
      : '<html lang="en"><title>Shop</title><meta name="description" content="Shop"><meta name="viewport" content="width=device-width"><img src="/image.png" alt=""><meta property="og:image" content="/cover.png"></html>';
    const headers: Record<string, string> = { "content-type": "text/html" };
    if (!stage) headers["content-security-policy"] = "default-src 'self'";
    return {
      ok: true,
      url: url.href,
      statusCode,
      headers,
      body: Buffer.from(body),
      history: [{ url: url.href, address: "93.184.216.34", family: 4, statusCode }],
    };
  });
  const { production, staging } = await reports();
  const diff = compareEnvironments(production, staging);
  expect(diff.problems.map((item) => item.title)).toEqual(
    expect.arrayContaining([
      "Page title is missing",
      "The page has no short description",
      "Document language is undeclared",
      "Viewport metadata is missing",
      "Canonical reference is empty or unsupported",
      "Images omit the alt attribute",
      "HTTPS HTML declares HTTP resources",
      "HTML body exceeds 512 KiB",
      "The page didn’t send browser loading rules",
    ]),
  );
  expect(
    diff.problems.every((item) => item.state === "new" && item.productionEvidence.length > 0),
  ).toBe(true);
  // A successful response without a parseable HTML document cannot establish the markup checks.
  production.evidence = production.evidence.filter((item) =>
    ["HTTP_STATUS", "RESPONSE_HEADERS"].includes(item.code ?? ""),
  );
  const partial = compareEnvironments(production, staging);
  expect(partial.problems.find((item) => item.title === "Page title is missing")?.state).toBe(
    "unverified",
  );
});

it("does not persist a comparison when collection cannot finish on both environments", async () => {
  const collect = vi.mocked(safeRequest).getMockImplementation();
  if (!collect) throw new Error("Missing fixture collector");
  vi.mocked(safeRequest).mockImplementation(async (input, options) => {
    if (new URL(String(input)).origin === new URL(productionUrl).origin)
      return { ok: false, reason: "DNS_RESOLUTION_FAILED", stage: "dns", hop: 0, history: [] };
    return collect(input, options);
  });
  expect((await handleComparison(request())).status).toBe(422);
  expect(admission().active).toBe(false);
  expect(saveComparison).not.toHaveBeenCalled();
});

it("does not confirm a change in HTML size when the counterpart returned a non-HTML document", async () => {
  vi.mocked(safeRequest).mockImplementation(async (input) => {
    const url = new URL(String(input));
    const stage = url.origin === new URL(stagingUrl).origin;
    const statusCode = /\.(txt|xml)$/.test(url.pathname) ? 404 : 200;
    return {
      ok: true,
      url: url.href,
      statusCode,
      headers: {
        "content-type": stage ? "text/html" : "text/plain",
        "content-security-policy": "default-src 'self'",
      },
      body: Buffer.from("x".repeat(513 * 1024)),
      history: [{ url: url.href, address: "93.184.216.34", family: 4, statusCode }],
    };
  });
  const { production, staging } = await reports();
  expect(
    compareEnvironments(production, staging).problems.find(
      (item) => item.title === "HTML body exceeds 512 KiB",
    )?.state,
  ).toBe("unverified");
});

it("declines a comparison when both scans resolve to the same final environment", async () => {
  const collect = vi.mocked(safeRequest).getMockImplementation();
  if (!collect) throw new Error("Missing fixture collector");
  vi.mocked(safeRequest).mockImplementation(async (input, options) => {
    const result = await collect(input, options);
    return result.ok && String(input) === stagingUrl ? { ...result, url: productionUrl } : result;
  });
  const response = await handleComparison(request());
  expect(response.status).toBe(422);
  expect(await response.json()).toMatchObject({ message: expect.stringContaining("same website") });
  expect(saveComparison).not.toHaveBeenCalled();
  expect(admission().active).toBe(false);
});
