import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const directory = path.join(root, "artifacts");
const name = "veyra-local-v1.3.0.tar.gz";
const archive = path.join(directory, name);
mkdirSync(directory, { recursive: true });
execFileSync(
  "git",
  [
    "archive",
    "--format=tar.gz",
    "--prefix=veyra-local/",
    "-o",
    archive,
    "HEAD",
    ".gitignore",
    ".nvmrc",
    "README.md",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "tsconfig.base.json",
    "tsconfig.json",
    "biome.json",
    "vitest.config.ts",
    "playwright.config.ts",
    "browser-security.config.ts",
    "apps",
    "packages",
    "scripts",
    "tests",
    "docs/assets",
    "docs/veyra-local.md",
    "docs/ARCHITECTURE.md",
    "docs/SECURITY.md",
    "docs/DEPLOY_RENDER.md",
  ],
  { cwd: root, stdio: "inherit" },
);
const sha256 = createHash("sha256").update(readFileSync(archive)).digest("hex");
writeFileSync(`${archive}.sha256`, `${sha256}  ${name}\n`);
process.stdout.write(`Built ${archive} and its SHA-256 checksum.\n`);
