"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

export function useInvestigationSubmission(mode: "scan" | "comparison", previous?: string) {
  const [feedback, setFeedback] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const router = useRouter();
  useEffect(() => () => controller.current?.abort(), []);
  const failure =
    mode === "comparison"
      ? "The comparison could not be completed. Please try again."
      : "The investigation could not be completed. Please try again.";

  function reportError(message: string) {
    setInvalid(true);
    setFeedback(message);
  }
  function clearFeedback() {
    setInvalid(false);
    setFeedback(null);
  }
  function cancel() {
    controller.current?.abort();
  }
  async function submit(payload: Record<string, string>) {
    if (controller.current) return;
    clearFeedback();
    setPending(true);
    setFeedback(mode === "comparison" ? "Checking both websites…" : "Checking your website…");
    const active = new AbortController();
    controller.current = active;
    try {
      const response = await fetch(mode === "comparison" ? "/api/comparisons" : "/api/scans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: active.signal,
      });
      const result = await response.json();
      if (!response.ok || typeof result.id !== "string") {
        reportError(typeof result.message === "string" ? result.message : failure);
        return;
      }
      setFeedback(mode === "comparison" ? "Preparing your comparison…" : "Preparing your report…");
      const query = previous ? `?previous=${encodeURIComponent(previous)}` : "";
      const route = mode === "comparison" ? "compare" : "report";
      router.push(`/${route}/${encodeURIComponent(result.id)}${query}`);
    } catch {
      setFeedback(
        active.signal.aborted
          ? mode === "comparison"
            ? "Comparison cancelled."
            : "Investigation cancelled."
          : failure,
      );
    } finally {
      controller.current = null;
      setPending(false);
    }
  }
  return { feedback, pending, invalid, reportError, clearFeedback, cancel, submit };
}
