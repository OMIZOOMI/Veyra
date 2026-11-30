import type { ScanReport, PrelaunchSuggestion as Suggestion } from "@crossexam/contracts";
import { evidenceLabel, pageLabel } from "../lib/live-checks";
import { prelaunchObservation } from "../lib/prelaunch-checks";

const shareFieldLabels = {
  "og:title": "a share title (og:title)",
  "og:description": "a share description (og:description)",
  "og:image": "a preview image (og:image)",
};

function guidance(report: ScanReport, suggestion: Suggestion) {
  const id = suggestion.locations[0]?.evidenceId;
  const observation = id ? prelaunchObservation(report, id) : null;
  if (!observation) return null;
  switch (suggestion.rule) {
    case "DUPLICATE_PAGE_TITLE":
      return {
        title: "Pages share the same title",
        result: `These pages use “${observation.title}” as their page title.`,
        next: "Give each page a distinct title that describes its content.",
      };
    case "MISSING_SHARE_PREVIEW":
      return {
        title: "Share preview is missing details",
        result: `The page has no usable value for ${observation.sharePreviewMissing.map((field) => shareFieldLabels[field]).join(", ")}.`,
        next: "Add the listed Open Graph tags to the page head, then check how the link looks when shared.",
      };
    case "NOINDEX": {
      const sources = [
        observation.metaNoindex ? "a robots meta tag" : "",
        observation.headerNoindex ? "an X-Robots-Tag response header" : "",
      ].filter(Boolean);
      return {
        title: "Check if intentional",
        result: `Veyra observed a noindex directive in ${sources.join(" and ")}. Affected search crawlers may leave this page out of search results.`,
        next: "Keep the directive where search visibility is intentionally disabled. Remove it if this page should appear in search results.",
      };
    }
  }
}

export function PrelaunchSuggestion({
  report,
  suggestion,
  onEvidence,
}: {
  report: ScanReport;
  suggestion: Suggestion;
  onEvidence: (id: string) => void;
}) {
  const plain = guidance(report, suggestion);
  if (!plain) return null;
  return (
    <li>
      <h3>{plain.title}</h3>
      <p>
        <strong>{suggestion.locations.length === 1 ? "Page:" : "Pages:"}</strong>{" "}
        {suggestion.locations.map(({ path }) => pageLabel(path)).join(", ")}
      </p>
      <p>
        <strong>What Veyra noticed:</strong> {plain.result}
      </p>
      <p>
        <strong>What to do:</strong> {plain.next}
      </p>
      <div className="navigation-suggestion-evidence">
        {suggestion.locations.map(({ evidenceId, path }) => (
          <button
            key={evidenceId}
            type="button"
            className="text-link"
            onClick={() => onEvidence(evidenceId)}
          >
            See evidence for {pageLabel(path)} ({evidenceLabel(report.evidence, evidenceId)})
          </button>
        ))}
      </div>
    </li>
  );
}
