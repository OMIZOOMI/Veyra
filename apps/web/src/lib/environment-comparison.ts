import {
  comparablePageTitle,
  type Evidence,
  type Finding,
  type ScanReport,
} from "@crossexam/contracts";
import { SCAN_LIMITS } from "@crossexam/scanner/limits";
import { findingKey, plainFinding, plainNavigationSuggestion } from "./live-checks";
import { prelaunchObservation } from "./prelaunch-checks";

export type EnvironmentComparison = {
  id: string;
  staging: ScanReport;
  production: ScanReport;
};

type State = "new" | "fixed" | "unchanged" | "unverified";
type Signal = {
  key: string;
  title: string;
  paths: string[];
  detail: string;
  evidenceIds: string[];
  // Return observations proving the check was repeated on equivalent routes.
  checkedOn: (other: ScanReport) => string[];
};
export type Difference = Omit<Signal, "evidenceIds" | "checkedOn"> & {
  state: State;
  observedOn: "staging" | "production" | "both";
  stagingEvidence: string[];
  productionEvidence: string[];
};

function observed(item: Evidence) {
  return item.source === "live" && item.provenance === "OBSERVED";
}

function pathOf(address: string) {
  return new URL(address).pathname;
}

function statusEvidence(report: ScanReport, path: string, finalPath = path) {
  return report.evidence.find(
    (item) =>
      observed(item) &&
      item.code === "HTTP_STATUS" &&
      pathOf(item.url) === path &&
      typeof item.data?.finalUrl === "string" &&
      URL.parse(item.data.finalUrl)?.pathname === finalPath,
  );
}

function successful(item: Evidence | undefined) {
  const status = item?.data?.statusCode;
  return typeof status === "number" && status >= 200 && status < 300;
}

function checkedDocument(report: ScanReport, path: string, code: Evidence["code"]) {
  // A redirect to another route is not proof that the requested page works.
  if (!successful(statusEvidence(report, path))) return undefined;
  return report.evidence.find(
    (item) => observed(item) && item.code === code && pathOf(item.url) === path,
  );
}

const metadataFields: Record<string, string> = {
  "Page title is missing": "title",
  "Meta description is missing": "description",
  "Document language is undeclared": "lang",
  "Viewport metadata is missing": "viewport",
  "Canonical reference is empty or unsupported": "canonicalStatus",
};

function counterpartFinding(report: ScanReport, finding: Finding, other: ScanReport) {
  const matched: string[] = [];
  for (const id of finding.evidenceIds) {
    const original = report.evidence.find((item) => item.id === id && observed(item));
    if (!original) return [];
    const path = pathOf(original.url);
    let counterpart: Evidence | undefined;
    switch (original.code) {
      case "HTTP_STATUS": {
        const finalUrl = original.data?.finalUrl;
        const finalPath = typeof finalUrl === "string" ? URL.parse(finalUrl)?.pathname : undefined;
        if (!finalPath) return [];
        counterpart = statusEvidence(other, path, finalPath);
        if (!successful(counterpart)) return [];
        if (finding.title === "HTML body exceeds 512 KiB") {
          const bytes = counterpart?.data?.responseBytes;
          const parsed = other.evidence.find(
            (item) =>
              observed(item) &&
              item.code === "DOCUMENT_METADATA" &&
              item.url === counterpart?.data?.finalUrl,
          );
          if (!parsed || typeof bytes !== "number" || bytes > SCAN_LIMITS.largeHtmlBytes) return [];
          matched.push(parsed.id);
        } else if (!finding.title.startsWith("Document returned HTTP ")) {
          return [];
        }
        break;
      }
      case "DOCUMENT_METADATA": {
        counterpart = checkedDocument(other, path, original.code);
        const field = metadataFields[finding.title];
        const value = field ? counterpart?.data?.[field] : null;
        if (
          typeof value !== "string" ||
          !value ||
          (field === "canonicalStatus" && !["valid-reference", "not-declared"].includes(value))
        )
          return [];
        break;
      }
      case "DOCUMENT_STRUCTURE":
        counterpart = checkedDocument(other, path, original.code);
        if (
          finding.title !== "Images omit the alt attribute" ||
          counterpart?.data?.imagesWithoutAlt !== 0
        )
          return [];
        break;
      case "RESOURCE_REFERENCES":
        counterpart = checkedDocument(other, path, original.code);
        if (
          finding.title !== "HTTPS HTML declares HTTP resources" ||
          !counterpart ||
          new URL(counterpart.url).protocol !== "https:" ||
          counterpart.data?.mixedContentCount !== 0
        )
          return [];
        break;
      case "RESPONSE_HEADERS":
        counterpart = other.evidence.find(
          (item) => observed(item) && item.code === original.code && pathOf(item.url) === path,
        );
        // The scanner applies its header finding only on the entry page.
        if (
          finding.title !== "No Content-Security-Policy response header" ||
          !other.pages.some((page) => page.depth === 0 && page.path === path) ||
          typeof counterpart?.data?.["content-security-policy"] !== "string" ||
          !counterpart.data["content-security-policy"]
        )
          return [];
        break;
      default:
        return [];
    }
    if (!counterpart) return [];
    matched.push(counterpart.id);
  }
  return matched;
}

function problems(report: ScanReport): Signal[] {
  return report.findings.map((finding) => {
    const plain = plainFinding(report, finding);
    return {
      key: findingKey(finding),
      title: plain.title,
      detail: plain.result,
      paths: finding.affectedPaths,
      evidenceIds: finding.evidenceIds,
      checkedOn: (other) => counterpartFinding(report, finding, other),
    };
  });
}

function navigationSignals(report: ScanReport): Signal[] {
  return (report.navigationSuggestions ?? []).flatMap((suggestion) => {
    const plain = plainNavigationSuggestion(suggestion);
    const paths = suggestion.locations.map(({ path }) => path);
    return suggestion.locations.map((location) => ({
      key: JSON.stringify([suggestion.rule, suggestion.destination, location.path]),
      title: plain.title,
      detail: `${plain.result} Destination: ${suggestion.destination}. Links: ${location.labels.join(", ")}.`,
      paths: [location.path],
      evidenceIds: suggestion.locations.map(({ evidenceId }) => evidenceId),
      checkedOn: (other: ScanReport) => {
        if (other.navigationSuggestions === undefined) return [];
        const records = paths.map((path) => checkedDocument(other, path, "DOCUMENT_STRUCTURE"));
        return records.every((item) => item?.data?.navigationReviewComplete === true)
          ? records.flatMap((item) => (item ? [item.id] : []))
          : [];
      },
    }));
  });
}

function prelaunchSignals(report: ScanReport): Signal[] {
  return (report.prelaunchSuggestions ?? []).flatMap((suggestion) => {
    const locations = suggestion.locations;
    const duplicate = suggestion.rule === "DUPLICATE_PAGE_TITLE";
    const groups = duplicate
      ? locations.flatMap((location, index) =>
          locations.slice(index + 1).map((other) => [location, other]),
        )
      : locations.map((location) => [location]);
    return groups.flatMap((group) => {
      const paths = group.map(({ path }) => path).sort();
      const first = group[0];
      if (!first) return [];
      const observation = prelaunchObservation(report, first.evidenceId);
      if (!observation) return [];
      const fields =
        suggestion.rule === "MISSING_SHARE_PREVIEW"
          ? observation.sharePreviewMissing
          : [suggestion.rule];
      return fields.map((field) => ({
        key: JSON.stringify([field, paths]),
        title: duplicate
          ? "Pages share the same title"
          : suggestion.rule === "NOINDEX"
            ? "Check if intentional"
            : `Share preview is missing ${field}`,
        detail: duplicate
          ? `These pages share the title “${observation.title}”.`
          : suggestion.rule === "NOINDEX"
            ? "A noindex directive may keep this page out of search results. Check whether it is intentional."
            : "Review the missing social preview field before sharing the page.",
        paths,
        evidenceIds: group.map(({ evidenceId }) => evidenceId),
        checkedOn: (other: ScanReport) => {
          if (other.prelaunchSuggestions === undefined) return [];
          const records = paths.map((path) => checkedDocument(other, path, "DOCUMENT_METADATA"));
          const observations = records.map((item) => item && prelaunchObservation(other, item.id));
          if (observations.some((item) => !item)) return [];
          // Comparable duplicate-title pairs need both titles, and a missing-preview
          // or indexing difference needs an actual counterpart observation of absence.
          if (duplicate) {
            const titles = observations.map((item) => item && comparablePageTitle(item.title));
            if (titles.some((title) => !title) || new Set(titles).size !== titles.length) return [];
          } else if (suggestion.rule === "NOINDEX") {
            if (observations.some((item) => item?.metaNoindex || item?.headerNoindex)) return [];
          } else if (
            observations.some((item) =>
              item?.sharePreviewMissing.some((missing) => missing === field),
            )
          ) {
            return [];
          }
          return records.flatMap((item) => (item ? [item.id] : []));
        },
      }));
    });
  });
}

function compareSignals(
  production: ScanReport,
  staging: ScanReport,
  makeSignals: (report: ScanReport) => Signal[],
): Difference[] {
  const before = new Map(makeSignals(production).map((item) => [item.key, item]));
  const after = new Map(makeSignals(staging).map((item) => [item.key, item]));
  return [...new Set([...after.keys(), ...before.keys()])].flatMap((key) => {
    const onProduction = before.get(key);
    const onStaging = after.get(key);
    const signal = onStaging ?? onProduction;
    if (!signal) return [];
    const stagingEvidence = onStaging?.evidenceIds ?? signal.checkedOn(staging);
    const productionEvidence = onProduction?.evidenceIds ?? signal.checkedOn(production);
    const state =
      onStaging && onProduction
        ? "unchanged"
        : !stagingEvidence.length || !productionEvidence.length
          ? "unverified"
          : onStaging
            ? "new"
            : "fixed";
    return [
      {
        key,
        title: signal.title,
        paths: signal.paths,
        detail: signal.detail,
        state,
        observedOn: onStaging && onProduction ? "both" : onStaging ? "staging" : "production",
        stagingEvidence,
        productionEvidence,
      },
    ];
  });
}

function routeCoverage(report: ScanReport) {
  const covered = new Map<string, string>();
  for (const item of report.evidence) {
    if (!observed(item)) continue;
    const path = pathOf(item.url);
    if (item.code === "FETCH_FAILURE") {
      if (!covered.has(path)) covered.set(path, "Could not collect");
    } else if (item.code === "HTTP_STATUS" && typeof item.data?.statusCode === "number") {
      const final =
        typeof item.data.finalUrl === "string"
          ? (URL.parse(item.data.finalUrl)?.pathname ?? path)
          : path;
      covered.set(path, `HTTP ${item.data.statusCode}${final !== path ? ` → ${final}` : ""}`);
    }
  }
  return covered;
}

export function compareEnvironments(production: ScanReport, staging: ScanReport) {
  const before = routeCoverage(production);
  const after = routeCoverage(staging);
  return {
    problems: compareSignals(production, staging, problems),
    suggestions: compareSignals(production, staging, (report) => [
      ...navigationSignals(report),
      ...prelaunchSignals(report),
    ]),
    coverage: [...new Set([...before.keys(), ...after.keys()])].sort().map((path) => ({
      path,
      production: before.get(path) ?? "Not checked",
      staging: after.get(path) ?? "Not checked",
    })),
  };
}
