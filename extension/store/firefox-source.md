# Rebuilding SWUBASE Companion for Firefox

This archive contains the human-readable source of the submitted extension.
Use Linux x86-64, Python 3.12 and Bun 1.3.14. Run these commands from the
extracted directory with network access for the dependency installations.
No database, account, environment files, private dependencies or keys are needed.

~~~bash
bun ci
(cd frontend && bun ci)
NODE_ENV=production python3 extension/store/package.py --firefox --download-only
~~~

Compare the contents of the resulting `.swubase/firefox-store/*-firefox.zip`
with the submitted extension. ZIP timestamps and compression can differ when
the submission is repackaged. The build uses the same source as Chromium,
with the Firefox target selected by the final argument to `extension/build.ts`.
Bun bundles the scripts and public card data. Sharp renders the icons, and
React renders the offline help and privacy guide. The lockfiles include
other dependencies of the full website. Only the files on the allowlist in
`extension/store/package.py` are shipped in the extension.
