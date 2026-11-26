import { inspectHtml } from "../../apps/scanner/src/documents";
import {
  navigationObservation,
  navigationSuggestions,
} from "../../apps/scanner/src/navigation-review";
import { ScanReportSchema } from "../../packages/contracts/src/index";
import { liveReportFixture } from "./live-report";

/** Test-only report built from actual static review rules plus the existing controlled 404. */
export function navigationReviewReport(id: string, fixed = false) {
  const report = liveReportFixture(id);
  if (fixed) report.summary.startedAt = "2026-10-01T11:00:00.000Z";
  const aboutUrl = "https://example.com/about";
  report.pages.push({
    id: "P-3",
    path: "/about",
    title: "About us",
    statusCode: 200,
    durationMs: 400,
    linksTo: [],
    finalUrl: aboutUrl,
    requestedUrl: aboutUrl,
  });
  const html = [
    [
      "/",
      `<nav><a href="#showcase">Product</a><a href="${fixed ? "/demo" : "#showcase"}">Demo</a><a href="/about">Projects</a></nav><div id="showcase"></div><a href="#pricing">Pricing</a>${fixed ? '<section id="pricing"></section>' : ""}`,
    ],
    ["/about", `<footer><a href="/about">${fixed ? "Projects" : "Portfolio"}</a></footer>`],
  ] as const;
  const reviewed = html.map(([path, document]) => {
    const url = `https://example.com${path}`;
    const review = inspectHtml(Buffer.from(document), "text/html", url).navigationReview;
    const evidenceId = `E-${String(report.evidence.length + 1).padStart(3, "0")}`;
    report.evidence.push({
      id: evidenceId,
      code: "DOCUMENT_STRUCTURE",
      kind: "navigation",
      url,
      capturedAt: report.summary.startedAt,
      title: `Navigation and structure · ${path}`,
      detail: "Returned HTML from a controlled test document.",
      provenance: "OBSERVED",
      source: "live",
      scanId: id,
      collector: "controlled-test-fixture",
      data: { internalLinkCount: path === "/" ? 4 : 1, ...navigationObservation(review) },
    });
    return { path, evidenceId, review };
  });
  report.navigationSuggestions = navigationSuggestions(reviewed);
  report.summary.pageCount = report.pages.length;
  report.summary.evidenceCount = report.evidence.length;
  return ScanReportSchema.parse(report);
}
