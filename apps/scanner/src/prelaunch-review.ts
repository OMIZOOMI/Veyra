import {
  comparablePageTitle,
  type PrelaunchObservation,
  type PrelaunchSuggestion,
  type SharePreviewField,
} from "@crossexam/contracts";
import type { CheerioAPI } from "cheerio";
import { referenceUrl } from "./crawl-policy";

const previewFields = {
  "og:title": ["og:title", "twitter:title"],
  "og:description": ["og:description", "twitter:description"],
  "og:image": [
    "og:image",
    "og:image:url",
    "og:image:secure_url",
    "twitter:image",
    "twitter:image:src",
  ],
} satisfies Record<SharePreviewField, string[]>;

function hasNoindex(value: string) {
  return value
    .trim()
    .split(/\s+/)
    .some((directive) => /^(?:noindex|none)$/i.test(directive));
}

export function headerHasNoindex(value = "") {
  return value.split(",").some((part) => {
    const directive = part.trim();
    const scope = /^([\w-]+)\s*:\s*/.exec(directive);
    if (!scope) return hasNoindex(directive);
    const name = scope[1]?.toLowerCase();
    if (name?.startsWith("max-") || name === "unavailable_after") return false;
    return hasNoindex(directive.slice(scope[0].length));
  });
}

export function inspectPrelaunch(
  $: CheerioAPI,
  base: string,
  title: string,
): Pick<PrelaunchObservation, "sharePreviewMissing" | "metaNoindex"> {
  const present = new Set<string>();
  const recognizedTags = new Set(Object.values(previewFields).flat());
  const imageTags = new Set(previewFields["og:image"]);
  let metaNoindex = false;
  $("meta")
    .not("template meta, noscript meta")
    .each((_index, node) => {
      const element = $(node);
      const keys = [element.attr("property"), element.attr("name")].map((key) =>
        key?.trim().toLowerCase(),
      );
      const content = element.attr("content")?.trim();
      if (!content) return;
      if (keys[1] === "description") present.add("description");
      if (keys[1] === "robots" && content.split(",").some(hasNoindex)) metaNoindex = true;
      for (const key of keys) {
        if (!key || !recognizedTags.has(key)) continue;
        if (imageTags.has(key) && (!referenceUrl(content, base) || /^[?#]/.test(content))) continue;
        present.add(key);
      }
    });
  const sharePreviewMissing: SharePreviewField[] = [];
  if (!title && !previewFields["og:title"].some((tag) => present.has(tag)))
    sharePreviewMissing.push("og:title");
  if (
    !present.has("description") &&
    !previewFields["og:description"].some((tag) => present.has(tag))
  )
    sharePreviewMissing.push("og:description");
  if (!previewFields["og:image"].some((tag) => present.has(tag)))
    sharePreviewMissing.push("og:image");
  return { sharePreviewMissing, metaNoindex };
}

type Location = PrelaunchSuggestion["locations"][number];
type ReviewedPage = { location: Location; observation: PrelaunchObservation };

export function prelaunchSuggestions(pages: readonly ReviewedPage[]): PrelaunchSuggestion[] {
  const titleGroups = new Map<string, Location[]>();
  const suggestions: PrelaunchSuggestion[] = [];
  for (const { location, observation } of pages) {
    const title = comparablePageTitle(observation.title);
    if (title) titleGroups.set(title, [...(titleGroups.get(title) ?? []), location]);
    if (observation.sharePreviewMissing.length)
      suggestions.push({
        rule: "MISSING_SHARE_PREVIEW",
        provenance: "DERIVED",
        locations: [location],
      });
    if (observation.metaNoindex || observation.headerNoindex)
      suggestions.push({ rule: "NOINDEX", provenance: "DERIVED", locations: [location] });
  }
  const duplicates = [...titleGroups.values()]
    .filter((locations) => locations.length > 1)
    .map(
      (locations): PrelaunchSuggestion => ({
        rule: "DUPLICATE_PAGE_TITLE",
        provenance: "DERIVED",
        locations,
      }),
    );
  return [...duplicates, ...suggestions];
}
