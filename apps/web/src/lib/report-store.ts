import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { type ScanReport, ScanReportSchema } from "@crossexam/contracts";
import { localRuntime } from "./local-runtime";

// Reports are runtime data. Keep local reports out of Next's deployment trace.
const defaultDirectory = path.resolve(
  /* turbopackIgnore: true */ process.env.VEYRA_REPORT_DIR || ".crossexam/reports",
);
const idPattern = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/;
const maxBytes = 4 * 1024 * 1024;
const maxAge = 24 * 60 * 60 * 1000;
const maxReports = 20;

async function reportFiles(directory: string) {
  const names = await readdir(/* turbopackIgnore: true */ directory);
  const files = await Promise.all(
    names
      .filter((name) => name.endsWith(".json") && idPattern.test(name.slice(0, -5)))
      .map(async (name) => {
        try {
          const info = await stat(/* turbopackIgnore: true */ path.join(directory, name));
          return { name, modified: info.mtimeMs };
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
          return null;
        }
      }),
  );
  return files.filter((file) => file !== null).sort((a, b) => b.modified - a.modified);
}

/** Hosted reports expire. The explicit local process keeps a separate bounded history. */
export async function saveReport(input: ScanReport): Promise<string> {
  const local = localRuntime();
  const directory = local?.reportDirectory ?? defaultDirectory;
  const report = ScanReportSchema.parse(input);
  if (
    report.summary.source !== "live" ||
    !report.investigation ||
    !idPattern.test(report.summary.id) ||
    (local && report.summary.targetUrl !== local.targetUrl)
  )
    throw new Error("Invalid live report");
  const json = JSON.stringify(report);
  if (Buffer.byteLength(json) > maxBytes) throw new Error("Report size limit");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const filename = path.join(directory, `${report.summary.id}.json`);
  try {
    await writeFile(`${filename}.tmp`, json, { mode: 0o600, flag: "wx" });
    await rename(`${filename}.tmp`, filename);
  } finally {
    await unlink(`${filename}.tmp`).catch(() => {});
  }
  const files = await reportFiles(directory);
  for (const [index, file] of files.entries()) {
    if (index < maxReports && (local || Date.now() - file.modified <= maxAge)) continue;
    await unlink(/* turbopackIgnore: true */ path.join(directory, file.name)).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      },
    );
  }
  return report.summary.id;
}
export async function readReport(id: string): Promise<ScanReport | null> {
  if (!idPattern.test(id)) return null;
  const local = localRuntime();
  try {
    const filename = path.join(local?.reportDirectory ?? defaultDirectory, `${id}.json`);
    const info = await stat(filename);
    if (info.size > maxBytes || (!local && Date.now() - info.mtimeMs > maxAge)) return null;
    const report = ScanReportSchema.parse(JSON.parse(await readFile(filename, "utf8")));
    return report.summary.id === id &&
      report.summary.source === "live" &&
      report.investigation &&
      (!local || report.summary.targetUrl === local.targetUrl)
      ? report
      : null;
  } catch {
    return null;
  }
}

export async function localReportHistory(): Promise<ScanReport["summary"][]> {
  const local = localRuntime();
  if (!local) return [];
  const files = await reportFiles(local.reportDirectory);
  const history: ScanReport["summary"][] = [];
  for (const { name } of files.slice(0, maxReports)) {
    const report = await readReport(name.slice(0, -5));
    if (report) history.push(report.summary);
  }
  return history;
}
