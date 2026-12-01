# Veyra

**An independent, evidence-first QA engineer for your website.**

[**Try Live Demo →**](https://veyra-4mu5.onrender.com/)

![Veyra homepage with headline Your website says it works. Prove it.](docs/assets/veyra-home.png)

## What Veyra does

Veyra helps website owners and developers understand what needs attention, why it matters, and what to do next.

- **Problems** — Find broken links, missing pages, and observed redirect failures.
- **Worth checking** — Review navigation suggestions, duplicate page titles, missing share-preview fields, and indexing restrictions.
- **Evidence traceability** — Follow each finding back to the recorded page and supporting check.
- **Repeat scans** — See whether an observed problem has been fixed after making changes.
- **Environment comparison (V1.4)** — Check staging against production before a release and trace differences back to evidence on each website.

## Inside a report

![Veyra report showing a broken link, separate navigation suggestions and check results](docs/assets/veyra-report.png)

*The report explains what happened, which page to edit, and what to do next. The screenshot uses controlled example data.*

## How to use it

1. Paste a public website address — no `https://` needed.
2. Review **Problems** and **Worth checking** in plain English.
3. Make a change, then select **Scan again** to compare the results.

Select **Compare staging and production** to review a candidate deployment
against the live baseline. Enter two distinct website origins at the same page
path. Veyra checks up to three pages in each environment, reports new and
resolved problems alongside review-only suggestions, and marks unmatched
coverage explicitly. Select **Compare again** after making changes.

## Under the surface

![Interactive five-layer website investigation showcase](docs/assets/veyra-showcase.png)

The interactive showcase illustrates how evidence can explain a website problem. It uses example data, not a live browser investigation.

## Quick start

Requires Node.js 24 and pnpm 11.19.0.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [localhost:3000](http://localhost:3000).

## Veyra Local

Scan a development site before it goes live. Start the local workspace with its
address, then open the printed link to scan, review, and compare fixes on your machine.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm veyra:local --target http://localhost:3000/
```

[Local setup and GitHub archive guide](docs/veyra-local.md)

## Engineering highlights

| Area | Implementation |
| --- | --- |
| Frontend | Next.js, React, TypeScript |
| Scanner | Deterministic, read-only HTTP/HTML collection; up to 8 pages and 45 seconds |
| Comparison | Up to 3 pages per environment, 45 seconds combined; route-matched evidence |
| Reliability | URL, SSRF/egress and origin safeguards; bounded report storage |
| Quality | Vitest and Playwright, including desktop and mobile Chromium/WebKit |
| Deployment | Single-instance Node service on Render |

Veyra inspects returned page source and responses. Target JavaScript, browser interactions and AI analysis are not executed. See the [scanning boundaries](docs/SECURITY.md), [architecture](docs/ARCHITECTURE.md), and [deployment guide](docs/DEPLOY_RENDER.md).

---

Made by **Om Sawkare** · Evidence over assumption.
