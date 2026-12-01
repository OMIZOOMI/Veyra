"use client";

import { type FormEvent, useState } from "react";
import { normalizeWebsiteAddress, websiteUrlError } from "../lib/scan-input";
import { useInvestigationSubmission } from "./use-investigation-submission";

type Targets = { stagingUrl: string; productionUrl: string };

export function ComparisonForm({
  localTarget,
  repeat,
}: {
  localTarget?: string;
  repeat?: Targets & { id: string };
}) {
  const [staging, setStaging] = useState(localTarget ?? repeat?.stagingUrl ?? "");
  const [production, setProduction] = useState(repeat?.productionUrl ?? "");
  const {
    feedback,
    invalid,
    pending,
    reportError,
    clearFeedback,
    cancel,
    submit: runComparison,
  } = useInvestigationSubmission("comparison", repeat?.id);
  const [invalidField, setInvalidField] = useState<"staging" | "production" | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const stagingUrl = localTarget ?? normalizeWebsiteAddress(staging);
    const productionUrl = normalizeWebsiteAddress(production);
    const stagingError = localTarget ? null : websiteUrlError(stagingUrl);
    const productionError = websiteUrlError(productionUrl);
    if (stagingError || productionError) {
      setInvalidField(stagingError ? "staging" : "production");
      reportError(stagingError ? `Staging: ${stagingError}` : `Production: ${productionError}`);
      return;
    }
    const candidate = new URL(stagingUrl);
    const baseline = new URL(productionUrl);
    if (candidate.origin === baseline.origin || candidate.pathname !== baseline.pathname) {
      setInvalidField("production");
      reportError(
        candidate.origin === baseline.origin
          ? "Choose two different website origins."
          : "Start both scans at the same page path.",
      );
      return;
    }
    setInvalidField(null);
    candidate.hash = "";
    baseline.hash = "";
    await runComparison({ stagingUrl: candidate.href, productionUrl: baseline.href });
  }

  function changed(setter: (value: string) => void, value: string) {
    setter(value);
    setInvalidField(null);
    clearFeedback();
  }

  return (
    <form className="comparison-form" onSubmit={submit} noValidate>
      {!repeat && (
        <div className="comparison-fields">
          <label htmlFor="staging-url">
            <strong>Staging URL</strong>
            <span>The version you want to release</span>
            <input
              id="staging-url"
              type="url"
              value={staging}
              onChange={(event) => changed(setStaging, event.target.value)}
              readOnly={localTarget !== undefined}
              disabled={pending}
              placeholder="staging.example.com"
              autoComplete="url"
              spellCheck={false}
              aria-invalid={invalid && invalidField === "staging"}
              aria-describedby="comparison-feedback"
              required
            />
          </label>
          <label htmlFor="production-url">
            <strong>Production URL</strong>
            <span>The current live website</span>
            <input
              id="production-url"
              type="url"
              value={production}
              onChange={(event) => changed(setProduction, event.target.value)}
              disabled={pending}
              placeholder="example.com"
              autoComplete="url"
              spellCheck={false}
              aria-invalid={invalid && invalidField === "production"}
              aria-describedby="comparison-feedback"
              required
            />
          </label>
        </div>
      )}
      <div className="comparison-form-actions">
        <button type="submit" className="button button-primary" disabled={pending}>
          {pending ? "Comparing…" : repeat ? "Compare again" : "Compare websites"}
        </button>
        {pending && (
          <button type="button" className="text-link" onClick={cancel}>
            Cancel
          </button>
        )}
      </div>
      <p
        id="comparison-feedback"
        role="status"
        className={invalid ? "comparison-error" : undefined}
      >
        {feedback}
      </p>
    </form>
  );
}
