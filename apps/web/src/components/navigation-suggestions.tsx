import type { ScanReport } from "@crossexam/contracts";
import {
  evidenceLabel,
  navigationDestinationLabel,
  pageLabel,
  plainNavigationSuggestion,
} from "../lib/live-checks";
import { prelaunchObservation } from "../lib/prelaunch-checks";
import { PrelaunchSuggestion } from "./prelaunch-suggestion";

export function NavigationSuggestions({
  report,
  onEvidence,
}: {
  report: ScanReport;
  onEvidence: (id: string) => void;
}) {
  const suggestions = report.navigationSuggestions;
  const prelaunch = report.prelaunchSuggestions;
  if (report.summary.source !== "live" || (suggestions === undefined && prelaunch === undefined))
    return null;
  const reviewedMetadata =
    prelaunch !== undefined &&
    report.evidence.some((item) => prelaunchObservation(report, item.id) !== null);
  const reviews = report.evidence.filter(
    (item) =>
      item.source === "live" &&
      item.provenance === "OBSERVED" &&
      item.code === "DOCUMENT_STRUCTURE" &&
      typeof item.data?.navigationReviewComplete === "boolean",
  );
  return (
    <section className="navigation-suggestions" aria-label="Worth checking">
      <h2>Worth checking</h2>
      <p>
        {prelaunch === undefined
          ? "These suggestions may be intentional. Veyra has not tested the links in a browser."
          : "Review what Veyra observed in the page source and response headers."}
      </p>
      {suggestions?.length || prelaunch?.length ? (
        <ul className="navigation-suggestion-list">
          {suggestions?.map((suggestion) => {
            const plain = plainNavigationSuggestion(suggestion);
            return (
              <li key={JSON.stringify([suggestion.rule, suggestion.destination])}>
                <h3>{plain.title}</h3>
                {suggestion.locations.map((location) => (
                  <p key={location.evidenceId}>
                    <strong>Page:</strong> {pageLabel(location.path)} ·{" "}
                    <strong>{location.labels.length === 1 ? "Link:" : "Links:"}</strong>{" "}
                    {location.labels.map((label) => `“${label}”`).join(", ")}
                  </p>
                ))}
                <p>
                  <strong>Destination:</strong> {navigationDestinationLabel(suggestion.destination)}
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
                      type="button"
                      key={evidenceId}
                      className="text-link"
                      onClick={() => onEvidence(evidenceId)}
                    >
                      See evidence for {pageLabel(path)} (
                      {evidenceLabel(report.evidence, evidenceId)})
                    </button>
                  ))}
                </div>
              </li>
            );
          })}
          {prelaunch?.map((suggestion) => (
            <PrelaunchSuggestion
              key={JSON.stringify([suggestion.rule, suggestion.locations[0]?.evidenceId])}
              report={report}
              suggestion={suggestion}
              onEvidence={onEvidence}
            />
          ))}
        </ul>
      ) : (
        <p>
          {prelaunch === undefined
            ? reviews.length
              ? "No suggestions were flagged on the links reviewed."
              : "Veyra could not review navigation on this scan."
            : reviews.length || reviewedMetadata
              ? "No suggestions were flagged on the pages reviewed."
              : "Veyra could not review the page source on this scan."}
        </p>
      )}
      {reviews.some((item) => item.data?.navigationReviewComplete === false) && (
        <p>Some links could not be reviewed within this scan.</p>
      )}
    </section>
  );
}
