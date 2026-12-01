import { randomUUID } from "node:crypto";
import { ScanReportSchema } from "../../packages/contracts/src/index";
import { prelaunchReport } from "./prelaunch-report";

export function environmentFixture(id: string, repaired = false) {
  function environment(origin: string, fixed: boolean, date: string) {
    const report = prelaunchReport(randomUUID(), fixed);
    report.summary.startedAt = date;
    const aboutId = "E-about-status";
    report.evidence.push({
      id: aboutId,
      scanId: report.summary.id,
      source: "live",
      provenance: "OBSERVED",
      code: "HTTP_STATUS",
      kind: "network",
      url: "https://example.com/about",
      capturedAt: date,
      title: "HTTP 200 · /about",
      detail: "Controlled fixture response.",
      collector: "controlled-test-fixture",
      data: { statusCode: 200, finalUrl: "https://example.com/about" },
    });
    if (fixed) {
      const page = report.pages.find((item) => item.path === "/broken");
      const evidence = report.evidence.find((item) => item.id === "E-002");
      if (!page || !evidence) throw new Error("Fixture missing route");
      page.statusCode = 200;
      evidence.title = "HTTP 200 · /broken";
      if (evidence.data) evidence.data.statusCode = 200;
      report.findings = [];
      report.claims = [];
      report.verdicts = [];
    }
    report.summary.findingCount = report.findings.length;
    report.summary.evidenceCount = report.evidence.length;
    return ScanReportSchema.parse(
      JSON.parse(JSON.stringify(report).replaceAll("https://example.com", origin)),
    );
  }
  const date = repaired ? "2026-10-01T12:00:00.000Z" : "2026-10-01T11:00:00.000Z";
  return {
    id,
    staging: environment("https://staging.example.com", repaired, date),
    production: environment("https://example.com", true, date),
  };
}
