import { once } from "node:events";
import { lstat, mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { LocalScanRunner } from "@crossexam/scanner";
import next from "next";
import { setLocalRuntime } from "./src/lib/local-runtime";

const hostname = "127.0.0.1";
const usage =
  "Usage: pnpm veyra:local --target http://localhost:3000/ [--port 4173] [--data-dir /path/to/reports]";

async function main() {
  const { values } = parseArgs({
    options: {
      target: { type: "string" },
      port: { type: "string", default: "4173" },
      "data-dir": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    process.stdout.write(`${usage}\n`);
    return;
  }
  if (process.env.VEYRA_PUBLIC_ORIGIN !== undefined)
    throw new Error("Remove VEYRA_PUBLIC_ORIGIN from the local launcher environment.");
  if (!values.target) throw new Error(usage);
  const port = Number(values.port);
  if (!/^[1-9]\d{0,4}$/.test(values.port) || port > 65535)
    throw new Error("Choose a valid Veyra UI port (1–65535).");
  const { targetUrl } = new LocalScanRunner(values.target);
  if (Number(new URL(targetUrl).port || 80) === port)
    throw new Error("Use a different port for Veyra Local and your development site.");

  const reportDirectory = path.resolve(
    values["data-dir"] ?? path.join(homedir(), ".veyra", "reports"),
  );
  await mkdir(reportDirectory, { recursive: true, mode: 0o700 });
  const directory = await lstat(reportDirectory);
  if (
    !directory.isDirectory() ||
    (process.getuid && (directory.uid !== process.getuid() || directory.mode & 0o077))
  )
    throw new Error("Use a report folder owned by your user with permissions set to 0700.");

  const address = new URL(`http://${hostname}:${port}`);
  const { host, origin } = address;
  process.env.NEXT_TELEMETRY_DISABLED = "1";
  const app = next({
    dev: false,
    dir: fileURLToPath(new URL(".", import.meta.url)),
    hostname,
    port,
  });
  await app.prepare();
  setLocalRuntime({ origin, targetUrl, reportDirectory });
  const handle = app.getRequestHandler();
  const server = createServer((request, response) => {
    const site = request.headers["sec-fetch-site"];
    if (
      request.socket.remoteAddress !== hostname ||
      request.headers.host !== host ||
      (request.headers.origin !== undefined && request.headers.origin !== origin) ||
      (site !== undefined && site !== "same-origin" && site !== "none") ||
      request.headers.forwarded !== undefined ||
      Object.keys(request.headers).some((name) => name.startsWith("x-forwarded-")) ||
      !request.url?.startsWith("/") ||
      request.url.startsWith("//")
    ) {
      response.writeHead(403, { "Cache-Control": "no-store" }).end("This request is not allowed.");
      return;
    }
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Robots-Tag", "noindex");
    response.setHeader(
      "Content-Security-Policy",
      "frame-ancestors 'none'; base-uri 'none'; form-action 'self'; connect-src 'self'; object-src 'none'",
    );
    if (request.url === "/") {
      response.writeHead(307, { Location: "/local", "Cache-Control": "no-store" }).end();
      return;
    }
    void handle(request, response).catch(() => {
      if (response.headersSent) response.destroy();
      else response.writeHead(500).end("Veyra Local could not handle this request.");
    });
  });
  server.listen(port, hostname);
  await once(server, "listening");
  process.stdout.write(`Veyra Local ready at ${origin}/local\n`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Startup failed.";
  process.stderr.write(`Veyra Local could not start. ${message}\n`);
  process.exitCode = 1;
});
