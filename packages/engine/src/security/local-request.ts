import { parseLoopbackUrl } from "./local-url";
import { executeBoundedRequest } from "./request-core";
import { requestLoopbackHop } from "./transport";
import type { RequestOptions } from "./types";

/** Each new request and redirect must retain the origin selected by the local launcher. */
export function createLoopbackRequest(selectedUrl: string) {
  const selected = parseLoopbackUrl(selectedUrl);
  if (!selected.ok) throw new Error("Expected a loopback HTTP target.");
  const origin = new URL(selected.url).origin;
  return (input: unknown, options: RequestOptions = {}) =>
    executeBoundedRequest(
      input,
      options,
      (candidate) => {
        const parsed = parseLoopbackUrl(candidate);
        if (parsed.ok && new URL(parsed.url).origin !== origin)
          return { ok: false, reason: "LOCAL_HOSTNAME", stage: "input" };
        return parsed;
      },
      (target, hopOptions) => requestLoopbackHop(target.url, hopOptions),
    );
}
