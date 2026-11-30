import { ScanReportSchema } from "@crossexam/contracts";
import { expect, it } from "vitest";
import { prelaunchReport } from "../../../../tests/fixtures/prelaunch-report";
import { compareScans } from "./live-checks";

it("tracks V1.1 and V1.2 suggestions together while keeping the problem count separate", () => {
  const prior = ScanReportSchema.parse(prelaunchReport("review-before"));
  const after = ScanReportSchema.parse(prelaunchReport("review-after", true));
  expect(compareScans(prior, after)).toMatchObject({
    headline: "Still 1 problem flagged",
    suggestions:
      "6 earlier suggestions no longer observed · No suggestions flagged on the pages reviewed",
  });
});

it("does not claim a pre-launch suggestion disappeared when the relevant page was not read", () => {
  const prior = ScanReportSchema.parse(prelaunchReport("review-before"));
  const after = ScanReportSchema.parse(prelaunchReport("review-after", true));
  after.evidence = after.evidence.filter((item) => item.id !== "E-prelaunch-1");
  expect(compareScans(prior, after)?.suggestions).toBe(
    "4 earlier suggestions no longer observed · No suggestions flagged on the pages reviewed · Some earlier suggestions could not be checked again.",
  );
});

it("does not call a remaining duplicate title gone when the shared title's wording changes", () => {
  const before = prelaunchReport("review-before");
  const after = prelaunchReport("review-after", true);
  after.prelaunchSuggestions = before.prelaunchSuggestions.filter(
    (item) => item.rule === "DUPLICATE_PAGE_TITLE",
  );
  for (const item of after.evidence) {
    if (item.id.startsWith("E-prelaunch")) item.data = { ...item.data, title: "Renamed studio" };
  }
  expect(
    compareScans(ScanReportSchema.parse(before), ScanReportSchema.parse(after))?.suggestions,
  ).toBe("5 earlier suggestions no longer observed · 1 suggestion worth checking now");
});

it("validates advisory evidence references and rejects records from the wrong page", () => {
  const report = prelaunchReport("review-before");
  expect(ScanReportSchema.parse(report)).toHaveProperty(
    "prelaunchSuggestions",
    report.prelaunchSuggestions,
  );
  const locations = report.prelaunchSuggestions[0]?.locations;
  if (!locations?.[1]) throw new Error("Missing fixture location");
  locations[1].evidenceId = "E-prelaunch-0";
  expect(ScanReportSchema.safeParse(report).success).toBe(false);
});

it("can compare a new report with a saved V1.1 report without inventing a newly observed advisory", () => {
  const prior = ScanReportSchema.parse(prelaunchReport("review-before"));
  delete prior.prelaunchSuggestions;
  const after = prelaunchReport("review-after");
  after.summary.startedAt = "2026-10-01T11:00:00.000Z";
  expect(compareScans(prior, ScanReportSchema.parse(after))?.suggestions).toBe(
    "6 suggestions worth checking now",
  );
});

it("keeps duplicate title progress uncertain if a repeated scan truncated a matching title", () => {
  const prior = ScanReportSchema.parse(prelaunchReport("review-before"));
  const after = ScanReportSchema.parse(prelaunchReport("review-after", true));
  const metadata = after.evidence.find((item) => item.id === "E-prelaunch-1");
  if (!metadata?.data) throw new Error("Missing metadata fixture");
  metadata.data.title = "x".repeat(500);
  expect(compareScans(prior, after)?.suggestions).toBe(
    "5 earlier suggestions no longer observed · No suggestions flagged on the pages reviewed · Some earlier suggestions could not be checked again.",
  );
});
