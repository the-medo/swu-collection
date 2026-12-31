# SWUBASE Companion for desktop Firefox

Companion shares its version, permissions, Karabast observer and recording
format with the Chromium build. Firefox uses the WebExtensions `browser`
API and a nonpersistent background page. The minimum version is Firefox 153
because earlier versions [could not set adopted stylesheets from the deck
picker content script](https://bugzilla.mozilla.org/show_bug.cgi?id=1751346).
Firefox partitions cookies in that frame. It requests session totals through
a dedicated background message, with the original account and Karabast tab
checks. Cookies never pass through the page.

## Test a local build

Use the exact isolated worktree frontend origin. From the repository root,
with dependencies installed, run the following.

~~~bash
source .env.worktree
bun extension/build.ts "$BETTER_AUTH_URL" .swubase/firefox-dev firefox
~~~

Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**
and select the generated `manifest.json`. Firefox also accepts a ZIP with that
file at the root. Use a separate profile. A temporary install lasts until
Firefox restarts. Allow the extension on SWUBASE and Karabast, then reload
both sites. Never use a production build to test against a development account.

1. With no account, check the sign-in prompt and offline privacy link. Sign in
   on the worktree and verify that the popup and `/companion` recognize it.
2. Select a deck in the lobby and check availability from a teammate’s account.
   Leave the lobby idle for 40 seconds, then send an invite from the teammate.
   Check it arrives immediately without reloading the lobby. Reload Karabast,
   check the roster again, and verify that sign-out ends access.
3. Play through round two with a consenting partner. Check that the summary
   shows the outcome, today’s score and a replay link. Repeat with recording
   disabled and results enabled. Verify both results have card counts and
   only the first has a replay. Check the original account before retrying
   uploads. Use the same [privacy checks](browser-extension.md) as Chromium.

## Build and publish

Run `bun run extension:firefox` with Bun 1.3.14 and Python 3.12 from a clean
checkout with both lockfiles installed. The [Firefox Companion workflow](https://github.com/the-medo/swu-collection/actions/workflows/firefox-companion.yml)
also builds, tests, lints and reproduces the package on pull requests and
manual package runs. Download the **firefox-companion** artifact or use the files in
`.swubase/firefox-store/`. Keep the two archives separate. The workflow also extracts the Firefox privacy and contact text from the packaged guide into `privacy.txt`.

- `*-firefox.zip` contains the production add-on for Mozilla to sign.
- `*-firefox-source.zip` contains the human-readable source and build instructions
  for reviewers. Never upload this file as the extension.


### Configure publishing

Use [Mozilla API credentials](https://addons.mozilla.org/developers/addon/api/key/)
for the publisher and a separate verified SWUBASE test account with email
sign-in, the ordinary user role and a sample deck. Use only sample data in
this account. Store these secrets in the main-only `firefox-addons` GitHub
environment. Never enter them in a workflow input or pull request.

- `AMO_JWT_ISSUER` and `AMO_JWT_SECRET` authenticate with Mozilla.
- `AMO_REVIEWER_EMAIL` and `AMO_REVIEWER_PASSWORD` are the test account's
  SWUBASE login. The job signs in and out to check the role before upload.
  Only Mozilla's private version review notes receive these details.

### Submit from main

Deploy the API and website first. In **Firefox Companion**, leave **build**
selected for a package-only run. For publication, choose **create** for the
first public listing or **update** for a new version of the same add-on. The
workflow compares the deployed Companion download to the build from main.
Neither action publishes to Google.

The [Mozilla API](https://mozilla.github.io/addons-server/topics/api/addons.html)
validates the listed package before submission. Creation uses
`.github/scripts/firefox-listing.md`, the manifest and the repository license.
Updates preserve the existing listing copy. Both operations upload the
reviewer source archive and publish the policy from the tested package.
The workflow finishes before Mozilla completes review and signing.

If a write fails, check [Developer Hub](https://addons.mozilla.org/developers/)
before retrying. Source and policy uploads are separate requests after
submission. If the version already exists, finish any missing attachment or
policy on that version. Do not submit a duplicate.

After approval, set the frontend build argument `VITE_COMPANION_FIREFOX_LISTING`
to the public Mozilla listing URL and redeploy the site. Until then, the
Companion page marks Firefox as awaiting review. Once configured, it offers
**Add to Firefox** on desktop Firefox 153 or later and prompts older versions
to update. Mobile and unsupported browsers show desktop store links without
an install button.

### Add listing screenshots

Run **Firefox Companion** on **main** with **screenshots** selected. This
uses only the Mozilla publishing credentials. It adds the four sample PNGs
from `extension/store/screenshots/` in order, captions each one, then checks
the listing for the captions and generated thumbnails. It skips the package
build and version submission.

After the first upload, record the returned preview IDs in order in
`firefox-screenshots.mjs`. With these IDs recorded, a rerun verifies the
gallery and fills in missing English captions after resizing completes.
If an image is missing, reordered or has an unexpected caption, inspect
the gallery in Developer Hub. The action never removes or replaces images.
