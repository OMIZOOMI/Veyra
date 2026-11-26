import type { NavigationSuggestion, ScanReport } from "@crossexam/contracts";
import type { CheerioAPI } from "cheerio";
import { SCAN_LIMITS } from "./limits";

// Review only declared destinations; nothing here is a crawl candidate or network permission.
const menuSelector = 'nav, [role="navigation"], header, footer';
const hiddenSelector = '[hidden], [aria-hidden="true"], template, noscript, code, pre';
const menuControlSelector =
  '[role="button"], [aria-controls], [aria-haspopup], [aria-expanded], [onclick], [download]';
// Keep only short section-like IDs. Do not retain opaque identifiers or token-like hash text.
const anchorPattern = /^[a-zA-Z0-9_][a-zA-Z0-9_.:-]{0,63}$/;
function sectionId(value: string) {
  return (
    anchorPattern.test(value) &&
    !/[a-z0-9]{25,}/i.test(value) &&
    !/(?:^|[-_.:])(?:token|secret|credential|password|session|auth)(?:$|[-_.:])/i.test(value)
  );
}
const labelKey = (label: string) =>
  label
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

type Link = { label: string; destination: string };
type Menu = { kind: "menu" | "header" | "footer"; links: Link[] };
export type NavigationReview = { complete: boolean; menus: Menu[]; missingAnchors: Link[] };

function destinationFor(raw: string, base: URL, origin: string) {
  if (!raw.trim() || raw.length > 2048 || /[\p{Cc}\p{Cf}\\]/u.test(raw)) return;
  try {
    const url = new URL(raw, base);
    if (
      url.origin !== origin ||
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.href.split("#")[0]?.includes("?")
    )
      return;
    // Hash-router paths, text fragments, and opaque/long fragments aren't section IDs.
    const hasFragment = url.href.includes("#");
    const fragment = hasFragment ? decodeURIComponent(url.hash.slice(1)) : "";
    if (hasFragment && (!sectionId(fragment) || fragment.toLowerCase() === "top")) return;
    const destination = `${url.pathname}${fragment ? `#${fragment}` : ""}`;
    if (destination.length > SCAN_LIMITS.maxTextLength) return;
    return { destination, path: url.pathname, fragment };
  } catch {
    return;
  }
}

/** Bounded, static markup observations. No CSS visibility or JavaScript behavior is inferred. */
export function inspectNavigation(
  $: CheerioAPI,
  finalUrl: string,
  rawBase?: string,
): NavigationReview {
  const review: NavigationReview = { complete: true, menus: [], missingAnchors: [] };
  const page = new URL(finalUrl);
  let base: URL;
  try {
    base = new URL(rawBase ?? finalUrl, page);
    if (!["http:", "https:"].includes(base.protocol) || base.username || base.password)
      throw new Error("unsupported base");
  } catch {
    return { ...review, complete: false };
  }
  const anchors = new Set<string>();
  $("[id], a[name]").each((_i, node) => {
    // Treat any matching declaration as present; this does not establish rendered behavior.
    const element = $(node);
    const id = element.attr("id");
    const name = element.is("a") ? element.attr("name") : undefined;
    if (id && sectionId(id)) anchors.add(id);
    if (name && sectionId(name)) anchors.add(name);
  });
  const links = $("a[href]").toArray();
  const menus = new Map<object, Menu>();
  let retained = 0;
  // Bound expensive ancestor/label operations as well as retained records.
  if (links.length > SCAN_LIMITS.maxCandidates) review.complete = false;
  for (const node of links.slice(0, SCAN_LIMITS.maxCandidates)) {
    const element = $(node);
    if (element.closest(hiddenSelector).length || element.is(menuControlSelector)) continue;
    const raw = element.attr("href");
    if (!raw) continue;
    const target = destinationFor(raw, base, page.origin);
    if (!target) continue;
    const text = element.clone();
    text.find('svg, img, script, style, [hidden], [aria-hidden="true"], template').remove();
    const label = text
      .text()
      .replace(/[\p{Cc}\p{Cf}]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!label || label.length > 35 || !labelKey(label)) continue;
    if (
      target.destination === "/" &&
      (element.find("img, svg").length ||
        /\b(?:logo|brand|wordmark)\b/i.test(element.attr("class") ?? ""))
    )
      continue;
    const owner = element.closest(menuSelector);
    const container = owner.get(0);
    const missing = Boolean(
      target.fragment && target.path === page.pathname && !anchors.has(target.fragment),
    );
    if (!container && !missing) continue;
    if (retained >= SCAN_LIMITS.maxReferences) {
      review.complete = false;
      break;
    }
    retained++;
    const link = { label, destination: target.destination };
    if (container) {
      let menu = menus.get(container);
      if (!menu) {
        menu = {
          kind: owner.is("footer") ? "footer" : owner.is("header") ? "header" : "menu",
          links: [],
        };
        menus.set(container, menu);
      }
      menu.links.push(link);
    }
    if (missing) review.missingAnchors.push(link);
  }
  review.menus = [...menus.values()];
  return review;
}

export function navigationObservation(review: NavigationReview) {
  return {
    navigationReviewComplete: review.complete,
    menuLinks: review.menus.flatMap((menu, index) =>
      menu.links.map(
        ({ label, destination }) => `${menu.kind} ${index + 1}: ${label} → ${destination}`,
      ),
    ),
    missingAnchors: review.missingAnchors.map(
      ({ label, destination }) => `${label} → ${destination}`,
    ),
  };
}

type ReviewPage = { path: string; evidenceId: string; review: NavigationReview };
type Location = NavigationSuggestion["locations"][number];
const homeAlias = (destination: string, labels: string[]) =>
  destination === "/" && labels.some((label) => labelKey(label) === "home");

/** Aggregate repeated menus into one suggestion per rule and declared destination. */
export function navigationSuggestions(
  pages: ReviewPage[],
): NonNullable<ScanReport["navigationSuggestions"]> {
  const suggestions = new Map<string, NavigationSuggestion>();
  function add(
    rule: NavigationSuggestion["rule"],
    destination: string,
    page: ReviewPage,
    labels: string[],
  ) {
    const key = JSON.stringify([rule, destination]);
    const suggestion = suggestions.get(key) ?? {
      rule,
      destination,
      provenance: "DERIVED",
      locations: [],
    };
    let location: Location | undefined = suggestion.locations.find(
      (item) => item.path === page.path,
    );
    if (!location) {
      location = { path: page.path, evidenceId: page.evidenceId, labels: [] };
      suggestion.locations.push(location);
    }
    for (const label of labels)
      if (!location.labels.some((item) => labelKey(item) === labelKey(label)))
        location.labels.push(label);
    suggestions.set(key, suggestion);
  }
  type MenuMatch = { page: ReviewPage; labels: string[] };
  const pathMatches = new Map<string, MenuMatch[]>();
  const conflicts = new Set<string>();
  for (const page of pages) {
    for (const menu of page.review.menus) {
      const byDestination = new Map<string, Map<string, string>>();
      for (const link of menu.links) {
        const labels = byDestination.get(link.destination) ?? new Map();
        labels.set(labelKey(link.label), link.label);
        byDestination.set(link.destination, labels);
      }
      for (const [destination, names] of byDestination) {
        const labels = [...names.values()];
        if (menu.kind !== "footer" && labels.length > 1 && !homeAlias(destination, labels)) {
          conflicts.add(destination);
          add("NAV_DUPLICATE_DESTINATION", destination, page, labels);
        }
        if (!destination.includes("#")) {
          const matches = pathMatches.get(destination) ?? [];
          matches.push({ page, labels });
          pathMatches.set(destination, matches);
        }
      }
    }
    for (const { label, destination } of page.review.missingAnchors)
      add("MISSING_ANCHOR_TARGET", destination, page, [label]);
  }
  for (const [destination, matches] of pathMatches) {
    const labels = [
      ...new Map(
        matches.flatMap((match) => match.labels.map((label) => [labelKey(label), label] as const)),
      ).values(),
    ];
    // Avoid a second suggestion for a destination already explained by a same-menu conflict.
    if (
      matches.length < 2 ||
      labels.length < 2 ||
      conflicts.has(destination) ||
      homeAlias(destination, labels)
    )
      continue;
    for (const match of matches)
      add("NAV_INCONSISTENT_LABEL", destination, match.page, match.labels);
  }
  return [...suggestions.values()];
}
