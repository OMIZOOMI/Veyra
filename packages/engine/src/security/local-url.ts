import { hasForbiddenUrlCharacters, type ParsedTarget, type TargetDecision } from "./url-policy";

type LocalTarget = Omit<ParsedTarget, "protocol" | "port"> & { protocol: "http:"; port: number };

/** Accept only literal loopback authorities before WHATWG repairs numeric aliases. */
export function parseLoopbackUrl(
  input: unknown,
): LocalTarget | Extract<TargetDecision, { ok: false }> {
  if (typeof input !== "string" || input.length > 2048 || hasForbiddenUrlCharacters(input))
    return { ok: false, reason: "INVALID_INPUT", stage: "input" };
  const authority =
    /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::([1-9]\d{0,4}))?(?=[/?#]|$)/i.exec(input);
  if (!authority) return { ok: false, reason: "LOCAL_HOSTNAME", stage: "input" };
  const port = Number(authority[2] ?? 80);
  if (port > 65535) return { ok: false, reason: "PORT_NOT_ALLOWED", stage: "input" };
  const url = URL.parse(input);
  if (!url || url.search) return { ok: false, reason: "INVALID_INPUT", stage: "input" };
  url.hash = "";
  return { ok: true, url: url.href, hostname: url.hostname, protocol: "http:", port };
}
