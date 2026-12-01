import type { ScanReport } from "@crossexam/contracts";
import Link from "next/link";
import {
  compareEnvironments,
  type Difference,
  type EnvironmentComparison,
} from "../lib/environment-comparison";
import { evidenceLabel, pageLimitNotice } from "../lib/live-checks";
import { ComparisonForm } from "./comparison-form";
import { VeyraWordmark } from "./ui";

const problemGroups = [
  ["new", "New problems on staging", "No new problems verified."],
  ["fixed", "Fixed on staging", "No fixes verified against production."],
  ["unchanged", "Unchanged problems", "No matching problems were observed."],
  ["unverified", "Could not compare", "No unmatched problems with insufficient evidence."],
] as const;
const suggestionStates = {
  new: "Only on staging",
  fixed: "No longer observed on staging",
  unchanged: "Seen on both",
  unverified: "Could not compare",
};

function EvidenceLinks({
  report,
  ids,
  environment,
  href,
}: {
  report: ScanReport;
  ids: string[];
  environment: "staging" | "production";
  href: string;
}) {
  const label = environment === "staging" ? "Staging" : "Production";
  return (
    <div className="comparison-evidence">
      {ids.length ? (
        [...new Set(ids)].map((id) => (
          <Link
            key={id}
            prefetch={false}
            className="text-link"
            href={`${href}${href.includes("?") ? "&" : "?"}environment=${environment}&evidence=${encodeURIComponent(id)}`}
          >
            {label} · {evidenceLabel(report.evidence, id)}
          </Link>
        ))
      ) : (
        <span>{label}: no equivalent check recorded</span>
      )}
    </div>
  );
}

function DifferenceList({
  items,
  pair,
  href,
  advisory = false,
}: {
  items: Difference[];
  pair: EnvironmentComparison;
  href: string;
  advisory?: boolean;
}) {
  return (
    <ul className="comparison-list">
      {items.map((item) => (
        <li key={item.key}>
          {advisory && <p className="comparison-state">{suggestionStates[item.state]}</p>}
          <h3>{item.title}</h3>
          <p className="comparison-path">{item.paths.join(", ")}</p>
          <p>
            <strong>
              {item.observedOn === "both"
                ? "Observed on both"
                : item.observedOn === "staging"
                  ? "Staging observed"
                  : "Production observed"}
              :
            </strong>{" "}
            {item.detail}
          </p>
          {item.state === "unverified" && (
            <p className="comparison-note">
              The matching check could not be verified on the other website.
            </p>
          )}
          <div className="comparison-evidence-pair">
            <EvidenceLinks
              report={pair.staging}
              ids={item.stagingEvidence}
              environment="staging"
              href={href}
            />
            <EvidenceLinks
              report={pair.production}
              ids={item.productionEvidence}
              environment="production"
              href={href}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

function EnvironmentSummary({
  report,
  label,
  href,
}: {
  report: ScanReport;
  label: string;
  href: string;
}) {
  const limited = report.summary.status === "partial" || Boolean(pageLimitNotice(report));
  return (
    <div className="comparison-environment">
      <p className="comparison-state">{label}</p>
      <h2>{new URL(report.summary.targetUrl).host}</h2>
      <p className="comparison-path">{report.summary.targetUrl}</p>
      {report.pages[0]?.finalUrl && report.pages[0].finalUrl !== report.summary.targetUrl && (
        <p className="comparison-note">Final entry: {report.pages[0].finalUrl}</p>
      )}
      <p>
        {report.pages.length} pages checked · {report.findings.length} problems
      </p>
      <time dateTime={report.summary.startedAt}>
        {report.summary.startedAt.slice(0, 10)} · {report.summary.startedAt.slice(11, 19)} UTC
      </time>
      {limited && (
        <p className="comparison-note">
          {pageLimitNotice(report) ?? "Partial scan. Some checks could not be completed."}
        </p>
      )}
      <Link href={href} prefetch={false} className="text-link">
        View {label.toLowerCase()} report
      </Link>
    </div>
  );
}

export function EnvironmentComparisonView({
  pair,
  previous,
  localTarget,
}: {
  pair: EnvironmentComparison;
  previous?: EnvironmentComparison;
  localTarget?: string;
}) {
  const { staging, production } = pair;
  const diff = compareEnvironments(production, staging);
  const href = `/compare/${pair.id}${previous ? `?previous=${previous.id}` : ""}`;
  const environmentHref = (environment: "staging" | "production") =>
    `${href}${href.includes("?") ? "&" : "?"}environment=${environment}`;
  const newCount = diff.problems.filter((item) => item.state === "new").length;
  const previousRegressions = previous
    ? new Set(
        compareEnvironments(previous.production, previous.staging)
          .problems.filter((item) => item.state === "new")
          .map((item) => item.key),
      )
    : undefined;
  const repaired =
    previous && previousRegressions
      ? compareEnvironments(previous.staging, staging).problems.filter(
          (item) => item.state === "fixed" && previousRegressions.has(item.key),
        )
      : [];
  return (
    <main id="main" className="veyra-report comparison-workspace">
      <nav className="comparison-nav" aria-label="Comparison navigation">
        <Link
          href={localTarget ? "/local" : "/"}
          className="comparison-brand"
          aria-label="Veyra home"
        >
          <VeyraWordmark />
        </Link>
        <Link href="/compare" className="text-link">
          New comparison
        </Link>
      </nav>
      <header className="comparison-heading">
        <p className="comparison-state">Staging versus production</p>
        <h1>
          {newCount === 0
            ? "No new problems verified"
            : `${newCount} new ${newCount === 1 ? "problem" : "problems"} on staging`}
        </h1>
        <p>
          Differences are based on the pages both websites returned. Limited coverage can leave some
          changes unverified.
        </p>
        <ComparisonForm
          key={pair.id}
          localTarget={localTarget}
          repeat={{
            id: pair.id,
            stagingUrl: staging.summary.targetUrl,
            productionUrl: production.summary.targetUrl,
          }}
        />
      </header>
      <div className="comparison-environments">
        <EnvironmentSummary report={staging} label="Staging" href={environmentHref("staging")} />
        <EnvironmentSummary
          report={production}
          label="Production"
          href={environmentHref("production")}
        />
      </div>
      {previous && (
        <section className="comparison-section" aria-labelledby="previous-comparison">
          <h2 id="previous-comparison">Since your last comparison</h2>
          <p>
            {repaired.length
              ? `${repaired.length} earlier staging ${repaired.length === 1 ? "problem verified as resolved" : "problems verified as resolved"}.`
              : "No earlier staging regressions could be verified as resolved."}
          </p>
          {repaired.length > 0 && (
            <ul className="comparison-list">
              {repaired.map((item) => (
                <li key={item.key}>
                  <h3>{item.title}</h3>
                  <p className="comparison-path">{item.paths.join(", ")}</p>
                  <EvidenceLinks
                    report={staging}
                    ids={item.stagingEvidence}
                    environment="staging"
                    href={href}
                  />
                </li>
              ))}
            </ul>
          )}
          <Link className="text-link" prefetch={false} href={`/compare/${previous.id}`}>
            View previous comparison
          </Link>
        </section>
      )}
      {problemGroups.map(([state, title, empty]) => {
        const items = diff.problems.filter((item) => item.state === state);
        if (state === "unverified" && items.length === 0) return null;
        return (
          <section key={state} className="comparison-section" aria-labelledby={`problems-${state}`}>
            <h2 id={`problems-${state}`}>{title}</h2>
            {items.length ? (
              <DifferenceList items={items} pair={pair} href={href} />
            ) : (
              <p className="comparison-note">{empty}</p>
            )}
          </section>
        );
      })}
      <section className="comparison-section" aria-labelledby="suggestion-differences">
        <h2 id="suggestion-differences">Worth checking differences</h2>
        <p>
          These navigation and pre-launch observations need judgment. Review intentional differences
          such as staging search visibility.
        </p>
        {diff.suggestions.length ? (
          <DifferenceList items={diff.suggestions} pair={pair} href={href} advisory />
        ) : (
          <p className="comparison-note">No suggestions were recorded on the pages reviewed.</p>
        )}
      </section>
      <section aria-labelledby="comparison-coverage" className="comparison-section">
        <h2 id="comparison-coverage">Coverage</h2>
        <p>
          Each website is checked independently. An address marked Not checked may exist. HTTP 404
          means the website returned a missing-page response.
        </p>
        <div className="comparison-coverage">
          <table>
            <thead>
              <tr>
                <th scope="col">Page path</th>
                <th scope="col">Staging</th>
                <th scope="col">Production</th>
              </tr>
            </thead>
            <tbody>
              {diff.coverage.map((row) => (
                <tr key={row.path}>
                  <th scope="row">{row.path}</th>
                  <td>{row.staging}</td>
                  <td>{row.production}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="comparison-note">
          Up to 3 pages per environment. Page source and HTTP responses only.
        </p>
      </section>
    </main>
  );
}
