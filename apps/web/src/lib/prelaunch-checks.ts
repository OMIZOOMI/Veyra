import {
  type Evidence,
  PrelaunchObservationSchema,
  type PrelaunchSuggestion,
  type ScanReport,
} from "@crossexam/contracts";

function readPrelaunchObservation(evidence: Evidence | undefined) {
  if (
    evidence?.source !== "live" ||
    evidence.provenance !== "OBSERVED" ||
    evidence.code !== "DOCUMENT_METADATA"
  )
    return null;
  const observation = PrelaunchObservationSchema.safeParse(evidence.data);
  return observation.success ? { ...observation.data, url: evidence.url } : null;
}

export function prelaunchObservation(report: ScanReport, evidenceId: string) {
  return readPrelaunchObservation(report.evidence.find((item) => item.id === evidenceId));
}

function observedUrls(report: ScanReport, suggestion: PrelaunchSuggestion) {
  return suggestion.locations.flatMap(({ evidenceId }) => {
    const observation = prelaunchObservation(report, evidenceId);
    return observation ? [observation.url] : [];
  });
}

function unmatched(source: ScanReport, target: ScanReport) {
  const targetSuggestions = (target.prelaunchSuggestions ?? []).map((suggestion) => ({
    rule: suggestion.rule,
    urls: new Set(observedUrls(target, suggestion)),
  }));
  return (source.prelaunchSuggestions ?? []).filter((suggestion) => {
    const urls = observedUrls(source, suggestion);
    const requiredOverlap = suggestion.rule === "DUPLICATE_PAGE_TITLE" ? 2 : 1;
    return !targetSuggestions.some(
      (candidate) =>
        candidate.rule === suggestion.rule &&
        urls.filter((url) => candidate.urls.has(url)).length >= requiredOverlap,
    );
  });
}

function reviewedAgain(source: ScanReport, target: ScanReport, suggestion: PrelaunchSuggestion) {
  return (
    target.prelaunchSuggestions !== undefined &&
    suggestion.locations.every(({ evidenceId }) => {
      const prior = prelaunchObservation(source, evidenceId);
      return (
        prior !== null &&
        target.evidence.some((item) => {
          if (item.url !== prior.url) return false;
          const fresh = readPrelaunchObservation(item);
          return (
            fresh !== null &&
            (suggestion.rule !== "DUPLICATE_PAGE_TITLE" || fresh.title.length < 500)
          );
        })
      );
    })
  );
}

export function comparePrelaunch(prior: ScanReport, report: ScanReport) {
  const absent = unmatched(prior, report);
  const noLongerObserved = absent.filter((item) => reviewedAgain(prior, report, item)).length;
  return {
    noLongerObserved,
    newlyObserved: unmatched(report, prior).filter((item) => reviewedAgain(report, prior, item))
      .length,
    unverified: absent.length - noLongerObserved,
  };
}
