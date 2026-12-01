import { type ScanInput, ScanInputSchema } from "@crossexam/contracts";
import type { ScanOutcome, ScanRunner } from "@crossexam/engine";
import { parseLoopbackUrl } from "@crossexam/engine/local-url";
import { validateTargetUrl } from "@crossexam/engine/url-policy";
import { navigationalUrl } from "./crawl-policy";
import { investigate } from "./investigate";

export { navigationalUrl } from "./crawl-policy";

export class DeterministicScanRunner implements ScanRunner {
  run(input: ScanInput, signal?: AbortSignal): Promise<ScanOutcome> {
    return investigate(input, signal);
  }
}

export class LocalScanRunner implements ScanRunner {
  readonly targetUrl: string;

  constructor(selectedUrl: string) {
    const target = navigationalUrl(selectedUrl, undefined, parseLoopbackUrl);
    if (!target) throw new Error("Select a loopback HTTP page without a query string.");
    this.targetUrl = target;
  }

  run(input: ScanInput, signal?: AbortSignal): Promise<ScanOutcome> {
    return investigate(input, signal, this.targetUrl);
  }
}

/** Deliberately performs no DNS, HTTP, or browser operations. */
export class UnavailableScanRunner implements ScanRunner {
  async run(input: ScanInput, signal?: AbortSignal): Promise<ScanOutcome> {
    signal?.throwIfAborted();
    ScanInputSchema.parse(input);
    // Check the original input, not the schema’s trimmed output. Still no DNS or target I/O.
    if (!validateTargetUrl(input.targetUrl).ok) {
      return {
        status: "rejected",
        code: "TARGET_NOT_ALLOWED",
        message: "This destination cannot be scanned.",
      };
    }
    return {
      status: "unavailable",
      code: "SCANNER_NOT_IMPLEMENTED",
      message:
        "Live scanning is not connected. Browser egress isolation and collection are not implemented.",
    };
  }
}
