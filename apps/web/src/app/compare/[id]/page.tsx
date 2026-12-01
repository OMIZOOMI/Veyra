import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { EnvironmentComparisonView } from "../../../components/environment-comparison-view";
import { ReportView } from "../../../components/report-view";
import { localRuntime } from "../../../lib/local-runtime";
import { readComparison } from "../../../lib/report-store";
import "../comparison.css";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const getComparison = cache(readComparison);
type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    previous?: string | string[];
    environment?: string | string[];
    evidence?: string | string[];
  }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  if (!(await getComparison((await params).id))) notFound();
  return { title: "Environment comparison", robots: { index: false, follow: false } };
}

export default async function ComparisonPage({ params, searchParams }: Props) {
  const { id } = await params;
  const pair = await getComparison(id);
  if (!pair) notFound();
  const query = await searchParams;
  const prior =
    typeof query.previous === "string" && query.previous !== id
      ? await getComparison(query.previous)
      : null;
  const previous =
    prior &&
    prior.staging.summary.targetUrl === pair.staging.summary.targetUrl &&
    prior.production.summary.targetUrl === pair.production.summary.targetUrl &&
    Date.parse(prior.staging.summary.startedAt) < Date.parse(pair.staging.summary.startedAt)
      ? prior
      : undefined;
  const localTarget = localRuntime()?.targetUrl;
  if (query.environment === "staging" || query.environment === "production") {
    const report = pair[query.environment];
    const evidenceId =
      typeof query.evidence === "string" &&
      report.evidence.some((item) => item.id === query.evidence)
        ? query.evidence
        : undefined;
    return (
      <ReportView
        key={report.summary.id + (evidenceId ?? "")}
        report={report}
        localTarget={localTarget}
        comparisonContext={{
          href: `/compare/${id}${previous ? `?previous=${previous.id}` : ""}`,
          environment: query.environment,
          evidenceId,
        }}
      />
    );
  }
  return <EnvironmentComparisonView pair={pair} previous={previous} localTarget={localTarget} />;
}
