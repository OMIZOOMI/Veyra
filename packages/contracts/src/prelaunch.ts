import { z } from "zod";

export const SharePreviewFieldSchema = z.enum(["og:title", "og:description", "og:image"]);
export type SharePreviewField = z.infer<typeof SharePreviewFieldSchema>;

export const PrelaunchObservationSchema = z.object({
  title: z.string().max(500),
  sharePreviewMissing: z.array(SharePreviewFieldSchema).max(3),
  metaNoindex: z.boolean(),
  headerNoindex: z.boolean(),
});
export type PrelaunchObservation = z.infer<typeof PrelaunchObservationSchema>;

export const PrelaunchSuggestionSchema = z.object({
  rule: z.enum(["DUPLICATE_PAGE_TITLE", "MISSING_SHARE_PREVIEW", "NOINDEX"]),
  provenance: z.literal("DERIVED"),
  locations: z
    .array(
      z.object({
        path: z.string().startsWith("/").max(2048),
        evidenceId: z.string().min(1),
      }),
    )
    .min(1)
    .max(8),
});
export type PrelaunchSuggestion = z.infer<typeof PrelaunchSuggestionSchema>;

export function comparablePageTitle(title: string): string | null {
  const normalized = title.trim().replace(/\s+/g, " ").toLowerCase();
  // Evidence at the display cap may be truncated.
  return normalized && title.length < 500 ? normalized : null;
}
