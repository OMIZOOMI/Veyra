import { validateTargetUrl } from "@crossexam/engine/url-policy";

const bareDomain =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?(?=[/?#]|$)/i;

export function normalizeWebsiteAddress(input: string) {
  const trimmed = input.trim();
  return bareDomain.test(trimmed) ? `https://${trimmed}` : trimmed;
}

export function websiteUrlError(input: string) {
  const decision = validateTargetUrl(input);
  if (decision.ok)
    return URL.parse(decision.url)?.search
      ? "Remove the question mark and everything after it, then try again."
      : null;
  return ["INVALID_INPUT", "MALFORMED_URL", "INVALID_HOSTNAME"].includes(decision.reason)
    ? "Check the address and try again. For example, example.com."
    : "This destination cannot be scanned.";
}
