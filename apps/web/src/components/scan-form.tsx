"use client";

import { ArrowRight, Globe2, Info } from "lucide-react";
import { type FormEvent, useState } from "react";
import { normalizeWebsiteAddress, websiteUrlError } from "../lib/scan-input";
import { useInvestigationSubmission } from "./use-investigation-submission";

export function ScanForm({
  repeat,
  localTarget,
}: {
  repeat?: { targetUrl: string; reportId: string };
  localTarget?: string;
} = {}) {
  const [url, setUrl] = useState(repeat?.targetUrl ?? "");
  const {
    feedback,
    pending,
    invalid,
    reportError,
    clearFeedback,
    cancel,
    submit: runScan,
  } = useInvestigationSubmission("scan", repeat?.reportId);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const targetUrl = localTarget ?? normalizeWebsiteAddress(repeat?.targetUrl ?? url);
    if (!localTarget) {
      const error = websiteUrlError(targetUrl);
      if (error) {
        reportError(error);
        return;
      }
    }
    await runScan({ targetUrl });
  }
  if (repeat) {
    return (
      <form className="report-rescan" onSubmit={submit}>
        <button type="submit" className="button button-primary" disabled={pending}>
          {pending ? "Scanning again…" : "Scan again"}
        </button>
        {feedback && <p role="status">{feedback}</p>}
        {pending && (
          <button type="button" className="text-link" onClick={cancel}>
            Cancel
          </button>
        )}
      </form>
    );
  }
  return (
    <div className="scan-form-wrap">
      <form className="scan-form" onSubmit={submit} noValidate>
        <label className="sr-only" htmlFor="target-url">
          Website URL
        </label>
        <Globe2 size={19} aria-hidden="true" />
        <input
          id="target-url"
          name="url"
          type="url"
          value={localTarget ?? url}
          readOnly={localTarget !== undefined}
          disabled={pending}
          onChange={(event) => {
            setUrl(event.target.value);
            clearFeedback();
          }}
          placeholder="your-website.com"
          autoComplete="url"
          spellCheck={false}
          aria-describedby={feedback ? "scan-feedback" : "scan-note"}
          aria-invalid={invalid}
          required
        />
        <button className="button button-primary" type="submit" disabled={pending}>
          {pending ? "Scanning…" : "Scan website"} <ArrowRight size={17} />
        </button>
      </form>
      {feedback ? (
        <div
          id="scan-feedback"
          className={`form-feedback ${invalid ? "invalid" : ""}`}
          role="status"
        >
          <Info size={16} />
          <span>{feedback}</span>
          {pending && (
            <button type="button" className="text-link" onClick={cancel}>
              Cancel
            </button>
          )}
        </div>
      ) : (
        <p id="scan-note" className="form-note">
          <span className="tiny-dot" />
          {localTarget
            ? "Checks up to 8 pages. Reports are saved on this machine."
            : "Checks up to 8 pages. Browser and AI analysis are unavailable."}
        </p>
      )}
    </div>
  );
}
