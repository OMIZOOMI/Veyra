import { navigationReviewReport } from "./navigation-review-report";

export function prelaunchReport(id: string, fixed = false) {
  const report = navigationReviewReport(id, fixed);
  const paths = ["/", "/about"];
  const locations = paths.map((path, index) => {
    const evidenceId = `E-prelaunch-${index}`;
    report.evidence.push({
      id: evidenceId,
      scanId: id,
      source: "live",
      provenance: "OBSERVED",
      code: "DOCUMENT_METADATA",
      kind: "metadata",
      url: `https://example.com${path}`,
      capturedAt: report.summary.startedAt,
      title: "Pre-launch observation",
      detail: "Metadata from a controlled test document.",
      collector: "controlled-test-fixture",
      data: {
        title: fixed && index ? "About us" : "Studio",
        sharePreviewMissing: fixed || index ? [] : ["og:image"],
        metaNoindex: !fixed && index === 1,
        headerNoindex: false,
      },
    });
    return { path, evidenceId };
  });
  report.summary.evidenceCount = report.evidence.length;
  return {
    ...report,
    prelaunchSuggestions: fixed
      ? []
      : [
          { rule: "DUPLICATE_PAGE_TITLE" as const, provenance: "DERIVED" as const, locations },
          {
            rule: "MISSING_SHARE_PREVIEW" as const,
            provenance: "DERIVED" as const,
            locations: locations.slice(0, 1),
          },
          {
            rule: "NOINDEX" as const,
            provenance: "DERIVED" as const,
            locations: locations.slice(1),
          },
        ],
  };
}
