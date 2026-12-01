import type { Metadata } from "next";
import Link from "next/link";
import { ComparisonForm } from "../../components/comparison-form";
import { VeyraWordmark } from "../../components/ui";
import { localRuntime } from "../../lib/local-runtime";
import "./comparison.css";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Compare staging and production" };

export default function ComparePage() {
  const local = localRuntime();
  return (
    <main className="veyra-report comparison-workspace" id="main">
      <Link href={local ? "/local" : "/"} className="comparison-brand" aria-label="Veyra home">
        <VeyraWordmark />
      </Link>
      <header className="comparison-heading">
        <h1>Compare staging and production</h1>
        <p>
          See what changed before you ship. Check two versions of your website and follow the
          evidence behind each difference.
        </p>
      </header>
      <section aria-label="Website addresses">
        <ComparisonForm localTarget={local?.targetUrl} />
        <p className="comparison-note">
          Up to 3 pages per website, in a combined 45 seconds. Start at the same page path on each
          site. Only compare websites you own or have permission to check.
        </p>
        {local && (
          <p className="comparison-note">
            Staging is locked to your selected local development site. Production must be a public
            website.
          </p>
        )}
      </section>
    </main>
  );
}
