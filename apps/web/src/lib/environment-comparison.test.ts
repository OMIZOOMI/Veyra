import { randomUUID } from "node:crypto";
import { safeRequest } from "@crossexam/engine/security";
import { DeterministicScanRunner } from "@crossexam/scanner";
import { beforeEach, expect, it, vi } from "vitest";
import { compareEnvironments } from "./environment-comparison";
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
  if (!first?.data || !second?.data) throw new Error("Expected both metadata observations");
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
