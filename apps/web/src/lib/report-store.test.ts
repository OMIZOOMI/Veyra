import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { liveReportFixture } from "../../../../tests/fixtures/live-report";

let root: string;
let store: typeof import("./report-store");
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "crossexam-store-test-"));
  vi.stubEnv("VEYRA_REPORT_DIR", undefined);
  vi.resetModules();
  vi.spyOn(process, "cwd").mockReturnValue(root);
  store = await import("./report-store");
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});
it("reads and writes reports in the configured ephemeral directory", async () => {
  const directory = path.join(root, "ephemeral", "veyra-reports");
  vi.stubEnv("VEYRA_REPORT_DIR", directory);
  vi.resetModules();
  const configured = await import("./report-store");
  const id = randomUUID();
  await configured.saveReport(liveReportFixture(id));
  expect(await readdir(directory)).toEqual([`${id}.json`]);
  expect(await configured.readReport(id)).not.toBeNull();
  expect(await store.readReport(id)).toBeNull();
});
it("round-trips validated live reports and rejects path traversal, fixtures and wrong identity", async () => {
  const id = randomUUID();
  const report = liveReportFixture(id);
  expect(await store.saveReport(report)).toBe(id);
  expect(await store.readReport(id)).toEqual(report);
  expect(await store.readReport("../../.env")).toBeNull();
  await expect(
    store.saveReport({ ...report, summary: { ...report.summary, source: "fixture" } }),
  ).rejects.toThrow();
  const filename = path.join(root, ".crossexam/reports", `${id}.json`);
  const altered = JSON.parse(await readFile(filename, "utf8"));
  altered.summary.id = randomUUID();
  await writeFile(filename, JSON.stringify(altered));
  expect(await store.readReport(id)).toBeNull();
});
it("bounds retention and expires reports without exposing corrupt documents", async () => {
  for (let i = 0; i < 22; i++) await store.saveReport(liveReportFixture(randomUUID()));
  const directory = path.join(root, ".crossexam/reports");
  const files = await readdir(directory);
  expect(files).toHaveLength(20);
  const file = files[0];
  if (!file) throw new Error("Missing test file");
  await utimes(path.join(directory, file), new Date(0), new Date(0));
  expect(await store.readReport(file.replace(".json", ""))).toBeNull();
  await writeFile(path.join(directory, file), "not json");
  expect(await store.readReport(file.replace(".json", ""))).toBeNull();
});

it("keeps durable local history for the selected target in a separate directory", async () => {
  const hosted = liveReportFixture(randomUUID());
  await store.saveReport(hosted);
  const targetUrl = "http://127.0.0.1:3000/";
  const reportDirectory = path.join(root, "local");
  const runtime = await import("./local-runtime");
  const selection = { origin: "http://127.0.0.1:4173", reportDirectory, targetUrl };
  const setting = vi.spyOn(runtime, "localRuntime").mockReturnValue(selection);
  const first = liveReportFixture(randomUUID());
  first.summary.targetUrl = targetUrl;
  await store.saveReport(first);
  await utimes(path.join(reportDirectory, `${first.summary.id}.json`), new Date(0), new Date(0));
  await expect(store.saveReport(hosted)).rejects.toThrow("Invalid live report");
  expect(await store.readReport(hosted.summary.id)).toBeNull();
  expect(await store.localReportHistory()).toEqual([first.summary]);
  setting.mockReturnValue({ ...selection, targetUrl: "http://127.0.0.1:3001/" });
  expect(await store.readReport(first.summary.id)).toBeNull();
  expect(await store.localReportHistory()).toEqual([]);
  setting.mockReturnValue(undefined);
  expect(await store.readReport(hosted.summary.id)).not.toBeNull();
  expect(await store.readReport(first.summary.id)).toBeNull();
  expect(await store.localReportHistory()).toEqual([]);
});

it("saves the pair atomically in the same record budget, isolates local staging and rejects mismatched identity", async () => {
  const { environmentFixture } = await import("../../../../tests/fixtures/environment-comparison");
  const id = randomUUID();
  const pair = environmentFixture(id);
  expect(await store.saveComparison(pair)).toBe(id);
  expect(await store.readComparison(id)).toEqual(pair);
  expect(await store.readReport(id)).toBeNull();
  expect(await store.readComparison(pair.staging.summary.id)).toBeNull();
  expect(await store.readComparison("../../.env")).toBeNull();
  const directory = path.join(root, ".crossexam/reports");
  expect(await readdir(directory)).toEqual([`${id}.json`]);
  await utimes(path.join(directory, `${id}.json`), new Date(0), new Date(0));
  expect(await store.readComparison(id)).toBeNull();
  const runtime = await import("./local-runtime");
  const targetUrl = "http://127.0.0.1:3000/";
  const reportDirectory = path.join(root, "local");
  const selection = { origin: "http://127.0.0.1:4173", targetUrl, reportDirectory };
  const setting = vi.spyOn(runtime, "localRuntime").mockReturnValue(selection);
  await expect(store.saveComparison(pair)).rejects.toThrow("Invalid comparison");
  pair.staging.summary.targetUrl = targetUrl;
  await store.saveComparison(pair);
  await utimes(path.join(reportDirectory, `${id}.json`), new Date(0), new Date(0));
  expect(await store.readComparison(id)).not.toBeNull();
  expect(await store.localComparisonHistory()).toHaveLength(1);
  expect(await store.localReportHistory()).toEqual([]);
  setting.mockReturnValue({ ...selection, targetUrl: "http://127.0.0.1:3001/" });
  expect(await store.readComparison(id)).toBeNull();
  expect(await store.localComparisonHistory()).toEqual([]);
});
