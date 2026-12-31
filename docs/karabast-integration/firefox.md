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
manual runs. Download the **firefox-companion** artifact or use the files in
`.swubase/firefox-store/`. Keep the two archives separate.

- `*-firefox.zip` contains the production add-on for Mozilla to sign.
- `*-firefox-source.zip` contains the human-readable source and build instructions
  for reviewers. Never upload this file as the extension.

For the first listing, deploy the API and guide, then submit both archives
through the [Mozilla Developer Hub](https://addons.mozilla.org/developers/).
Keep the ID `companion@swubase.com`. Select desktop Firefox. Review the
[data collection declarations](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/)
against the account, team and game features. Link the
[privacy policy](https://swubase.com/companion#privacy), disclose the recording
defaults and team visibility, and provide non-admin test access through
Mozilla’s private reviewer fields. Use Firefox screenshots. Once approved,
set the frontend build argument `VITE_COMPANION_FIREFOX_LISTING` to the public
`https://addons.mozilla.org/firefox/addon/<slug>/` URL and redeploy the site.
The website shows a testing notice in Firefox until this URL is set.

For later submissions, store the [Mozilla API credentials](https://addons.mozilla.org/developers/addon/api/key/)
as `AMO_JWT_ISSUER` and `AMO_JWT_SECRET` in the main-only `firefox-addons`
GitHub environment. Increase `extension/version.ts`, merge and deploy. Run
**Firefox Companion** on **main** with **Submit** checked. The workflow
checks the matching deployed app package and submits the Firefox build and
sources via [web-ext sign](https://extensionworkshop.com/documentation/develop/web-ext-command-reference/).
Check Mozilla for review and signing status. This job never submits to Google.
Chrome release tags do not submit Firefox builds.
