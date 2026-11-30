# Veyra V1.1 navigation demo

1. On a public HTTPS site you own and can edit, serve `before.html` at a URL such as `/navigation-demo.html`.
2. From the release worktree, run `pnpm start` to serve the validated build, then use the local Veyra UI to scan that public HTTPS URL. In **Worth checking**, show that **Product** and **Demo** both point to `#product`.
3. Replace the page at the **same URL** with `after.html`. Only the Demo link changes, to `#demo`.
4. In the original report, click **Scan again**. Under **Since your last scan**, show that one earlier suggestion was no longer observed.

Keep the URL the same to use the repeat-scan comparison. Opening the files directly from disk works for previewing the page. A scan requires a supported website address.
