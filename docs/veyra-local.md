# Veyra Local

Run the same Veyra website checks against your development site. The report
opens in a local browser tab and stays on your machine.

## Run from a GitHub archive or checkout

1. Extract the archive into a folder of your choice. Install Node.js 24 and pnpm
   11.19.0, then open a terminal in the extracted `veyra-local` folder.
2. Install the locked dependencies and build the app.

   ```sh
   pnpm install --frozen-lockfile
   pnpm build
   ```

3. Keep your development site running and start Veyra with its exact address.

   ```sh
   pnpm veyra:local --target http://localhost:3000/
   ```

4. Open [127.0.0.1:4173/local](http://127.0.0.1:4173/local) and click **Scan website**.
   Fix a reported problem on your site and click **Scan again** on the report.
   **Since your last scan** compares the two runs.

Use `--port 4174` if the Veyra UI port is taken. Use the exact address printed
by the launcher. To select another site or entry page, stop Veyra and launch it
again with the new target. Use `127.0.0.1` or `[::1]` for the target address if you
need to select the address family explicitly. The target hostname `localhost`
uses IPv4 loopback.

## Scope and history

- The UI listens only on IPv4 loopback. A run is locked to one HTTP loopback
  origin and selected entry path. Links and redirects may stay within that
  origin. Query strings, credentials, and action paths are excluded. HTTPS-only
  dev servers require an HTTP local endpoint for this release.
- Veyra collects up to eight pages using HTTP and HTML. It does not execute
  target JavaScript, sign in, click buttons, or follow links outside the
  selected origin. Run it against development data you own.
- The newest 20 scan or comparison records are kept in `~/.veyra/reports` across restarts. The
  workspace shows history for the selected address. Set `--data-dir` to use a
  separate folder and use **Download report** to keep individual reports.
  Report contents may include information from your development site.

## Compare your local staging site with production (V1.4)

From the local workspace, choose **Compare staging and production**. The
staging address is the exact local entry selected at launch. Enter the public
production URL at the same page path. Veyra collects both sites sequentially
and saves the paired report in your local history. Select **Compare again**
after fixing a problem. A second local origin cannot be selected as the
production baseline.

Both reports keep their own observed evidence and coverage. The comparison
has a total budget of six page attempts and 45 seconds. The normal single-site
workflow still allows eight pages.

## Prepare the release files

From a clean, committed release checkout, run `pnpm veyra:local:package`. It
exports a source archive and SHA-256 checksum to `artifacts/` using committed
files. The archive includes setup instructions. Dependency installation and
the production build run on the developer's machine.
