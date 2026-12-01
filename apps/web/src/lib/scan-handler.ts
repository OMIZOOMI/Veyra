import { randomUUID } from "node:crypto";
import { DeterministicScanRunner, LocalScanRunner, navigationalUrl } from "@crossexam/scanner";
import { SCAN_LIMITS } from "@crossexam/scanner/limits";
import { localRuntime } from "./local-runtime";
import { saveComparison, saveReport } from "./report-store";

const stateKey = Symbol.for("crossexam.scan-admission");
type Admission = { active: boolean; starts: number[] };
const state = globalThis as typeof globalThis & { [stateKey]?: Admission };
state[stateKey] ??= { active: false, starts: [] };
const admission = state[stateKey];
const reply = (body: object, status = 200, retryAfter?: number) =>
  Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...(retryAfter === undefined ? {} : { "Retry-After": String(retryAfter) }),
    },
  });

const loopback = new Set(["127.0.0.1", "localhost", "[::1]"]);

function sameOrigin(request: Request, publicOrigin: string | undefined) {
  const { headers } = request;
  if (headers.get("sec-fetch-site") === "cross-site") return false;
  const host = headers.get("host");
  if (!host) return false;
  const origin = headers.get("origin");

  if (publicOrigin !== undefined) {
    const expected = URL.parse(publicOrigin);
    if (
      expected?.protocol !== "https:" ||
      expected.origin !== publicOrigin ||
      origin !== publicOrigin
    )
      return false;

    const forwardedHost = headers.get("x-forwarded-host");
    if (forwardedHost !== null && forwardedHost !== expected.host) return false;
    if (host === expected.host) return true;

    // Prefer the original Host. Only accept a proxy-supplied public authority
    // instead when the original authority is a local upstream address.
    const upstream = URL.parse(`http://${host}`);
    return (
      forwardedHost === expected.host &&
      upstream?.host === host &&
      (loopback.has(upstream.hostname) || upstream.hostname === "0.0.0.0")
    );
  }

  const ownUrl = new URL(request.url);
  // Next normalizes loopback request URLs to localhost. Validate the original Host
  // against a strict local allowlist, then compare the browser's exact Origin.
  const incoming = URL.parse(`${ownUrl.protocol}//${host}`);
  return (
    loopback.has(ownUrl.hostname) &&
    incoming?.host === host &&
    loopback.has(incoming.hostname) &&
    incoming.port === ownUrl.port &&
    origin === incoming.origin
  );
}

const scanStartsPerMinute = 6;
const comparisonPages = 3;
const comparisonTimeoutMs = Math.floor(SCAN_LIMITS.scanTimeoutMs / 2);

/** Both endpoints share the same single-process admission state. */
export function handleScan(request: Request) {
  return handleRequest(request, false);
}

export function handleComparison(request: Request) {
  return handleRequest(request, true);
}

async function handleRequest(request: Request, compare: boolean): Promise<Response> {
  const publicOrigin = process.env.VEYRA_PUBLIC_ORIGIN;
  if (!sameOrigin(request, publicOrigin))
    return reply({ message: "This request is not allowed." }, 403);
  const local = localRuntime();
  if (local && request.headers.get("origin") !== local.origin)
    return reply({ message: "This request is not allowed." }, 403);
  const invalidBody = (message: string, localStatus = 400) =>
    reply({ message }, publicOrigin === undefined ? localStatus : 403);
  if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json")
    return invalidBody("Use a JSON request.", 415);
  const reader = request.body?.getReader();
  if (!reader) return invalidBody("Enter a website URL.");
  let body: unknown;
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    void reader.cancel().catch(() => {});
  }, 5000);
  try {
    let size = 0;
    const chunks: Uint8Array[] = [];
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.length;
      if (size > 4096) {
        await reader.cancel();
        return invalidBody("Request is too large.", 413);
      }
      chunks.push(next.value);
    }
    if (timedOut && (compare || publicOrigin !== undefined))
      return invalidBody("The request took too long. Please try again.");
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return invalidBody("Enter a valid website URL.");
  } finally {
    clearTimeout(timeout);
    reader.releaseLock();
  }
  if (!body || typeof body !== "object") return invalidBody("Enter a valid website URL.");
  let targets: string[];
  if (compare) {
    if (
      !("stagingUrl" in body) ||
      typeof body.stagingUrl !== "string" ||
      !("productionUrl" in body) ||
      typeof body.productionUrl !== "string" ||
      Object.keys(body).some((key) => key !== "stagingUrl" && key !== "productionUrl")
    )
      return invalidBody("Enter staging and production website addresses.");
    // Both fields are checked before either collection starts. Explicit Local
    // may use its selected staging entry only; production is always public.
    const staging = local
      ? body.stagingUrl === local.targetUrl
        ? local.targetUrl
        : null
      : navigationalUrl(body.stagingUrl);
    const production = navigationalUrl(body.productionUrl);
    if (!staging)
      return reply(
        {
          message: local
            ? "Use the staging site selected when you started Veyra Local."
            : "Staging: enter an allowed public website address without a query string.",
        },
        400,
      );
    if (!production)
      return reply(
        { message: "Production: enter an allowed public website address without a query string." },
        400,
      );
    if (new URL(staging).origin === new URL(production).origin)
      return reply({ message: "Choose two different website origins." }, 400);
    if (new URL(staging).pathname !== new URL(production).pathname)
      return reply({ message: "Start both scans at the same page path." }, 400);
    targets = [staging, production];
  } else {
    if (
      !("targetUrl" in body) ||
      typeof body.targetUrl !== "string" ||
      Object.keys(body).some((key) => key !== "targetUrl")
    )
      return invalidBody("Enter a valid website URL.");
    if (local && body.targetUrl !== local.targetUrl)
      return invalidBody("Scan the site selected when you started Veyra Local.");
    targets = [body.targetUrl];
  }
  const now = Date.now();
  admission.starts = admission.starts.filter((start) => now - start < 60000);
  if (admission.active)
    return reply(
      { message: "Another scan is running right now. Please wait a few seconds and try again." },
      429,
    );
  if (admission.starts.length + targets.length > scanStartsPerMinute) {
    const releaseIndex = admission.starts.length + targets.length - scanStartsPerMinute - 1;
    const releaseAt = [...admission.starts].sort((a, b) => a - b)[releaseIndex] ?? now;
    const seconds = Math.ceil((60000 - (now - releaseAt)) / 1000);
    return reply(
      {
        message: `Too many scans in the last minute. Please wait about ${seconds} ${seconds === 1 ? "second" : "seconds"} and try again.`,
      },
      429,
      seconds,
    );
  }
  admission.active = true;
  admission.starts.push(...targets.map(() => now));
  try {
    const signal = compare
      ? AbortSignal.any([request.signal, AbortSignal.timeout(SCAN_LIMITS.scanTimeoutMs)])
      : request.signal;
    const reports = [];
    for (const [index, targetUrl] of targets.entries()) {
      if (signal.aborted) return reply({ message: "Scan cancelled or time limit reached." }, 422);
      const runner =
        local && index === 0 ? new LocalScanRunner(local.targetUrl) : new DeterministicScanRunner();
      const outcome = await runner.run(
        {
          targetUrl,
          maxPages: compare ? comparisonPages : SCAN_LIMITS.maxPages,
          timeoutMs: compare ? comparisonTimeoutMs : SCAN_LIMITS.scanTimeoutMs,
        },
        signal,
      );
      if (request.signal.aborted) return reply({ message: "Scan cancelled." }, 422);
      if (outcome.status !== "completed")
        return reply(
          {
            message: compare
              ? `${index === 0 ? "Staging" : "Production"}: ${outcome.message}`
              : outcome.message,
          },
          outcome.status === "rejected" ? 400 : 422,
        );
      reports.push(outcome.report);
    }
    const staging = reports[0];
    if (!staging) throw new Error("Missing scan result");
    if (!compare) return reply({ id: await saveReport(staging) }, 201);
    if (signal.aborted)
      return reply({ message: "Comparison reached its time limit. Please try again." }, 422);
    const production = reports[1];
    if (!production) throw new Error("Missing production result");
    if (staging.investigation?.finalOrigin === production.investigation?.finalOrigin)
      return reply(
        {
          message:
            "Both scans ended on the same website. Choose separate staging and production sites.",
        },
        422,
      );
    const id = await saveComparison({ id: randomUUID(), staging, production });
    return reply({ id }, 201);
  } catch {
    return reply({ message: "The investigation could not be saved. Please try again." }, 500);
  } finally {
    admission.active = false;
  }
}
