import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ScanForm } from "../../components/scan-form";
import { localRuntime } from "../../lib/local-runtime";
import { localReportHistory } from "../../lib/report-store";
import "./workspace.css";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Veyra Local", robots: { index: false, follow: false } };

export default async function LocalWorkspace() {
  const local = localRuntime();
  if (!local) notFound();
  const history = await localReportHistory();
  const date = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "medium" });
  return (
    <main className="veyra-report local-workspace" id="main">
      <header id="scan">
        <h1>Veyra Local</h1>
        <p>Scan the site you selected when you launched Veyra Local.</p>
        <ScanForm localTarget={local.targetUrl} />
      </header>
      <section aria-labelledby="local-history">
        <h2 id="local-history">Scan history</h2>
        {history.length === 0 ? (
          <p>Your reports will appear here after your first scan.</p>
        ) : (
          <ul className="navigation-suggestion-list">
            {history.map(({ id, startedAt, pageCount, findingCount, status }) => (
              <li key={id}>
                <Link className="text-link" href={`/report/${id}`}>
                  <time dateTime={startedAt}>{date.format(new Date(startedAt))}</time>
                </Link>
                <p>
                  {pageCount} {pageCount === 1 ? "page" : "pages"} checked · {findingCount}{" "}
                  {findingCount === 1 ? "problem" : "problems"} flagged
                  {status === "partial" && " · Partial scan"}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
