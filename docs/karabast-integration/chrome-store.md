# SWUBASE Companion for the Chrome Web Store

**Release candidate.** Submit updates to the existing
[SWUBASE Companion listing](https://chromewebstore.google.com/detail/swubase-companion/illaakngjonkbkgaomjmflcpefckfclh).
Keep the [unlisted ZIP](browser-extension.md#unlisted-production-test) for manual testing.
Deploy the results endpoint and deck export changes before releasing 0.16.0.
Before submission, deploy the guide at `/companion` and check its help, privacy
and contact anchors while signed out. Verify the policy link from `/privacy`.
The download page stays unlisted. Use a non-admin reviewer account. Never
share an administrator account. Complete the launch checks below.
The publisher owns the declarations and the decision to release. This guide
contains no passwords. The text blocks are ready to copy into the dashboard.

## Prepare the listing

Use one [dashboard item](https://chrome.google.com/webstore/devconsole) for testing and
later public distribution. Choose **Extension**, **English**, **Games**. Use
SWUBASE as the publisher name if authorized. The package supplies the name
**SWUBASE Companion** and the summary below.

~~~text
Choose SWUBASE decks on Karabast and record Star Wars: Unlimited games for replays and deck statistics.
~~~

### Detailed description

~~~text
Play Star Wars: Unlimited on Karabast with the decks in your SWUBASE account. Choose a list before you queue, then come back to SWUBASE to see how it played.

Choose your deck
• Search by deck, leader or base. Browse recent decks, folders and favorites.
• Inspect the main deck and sideboard with card images and copy counts.
• Explore available tournament brackets and top-cut lists from the current Premier meta. Favorite a list or play it directly.
• Use Play on Karabast on a SWUBASE deck page to open a new tab with that list ready. Choose Current or a saved version in the picker.
• Use Join queue for Quick Match or Private Bo3 to start a private best-of-three lobby. Change decks in the lobby when deck changes are available.

Play with your team
• Show your SWUBASE teammates on Karabast and invite one to a private match, even while they’re playing.
• Spectate teammates who share their live games when Karabast allows spectators.
• Team sharing starts on. Teammates can see your status and match details and watch eligible private games. Before opening Karabast, use the popup to change teams or turn off the roster, online status, match details or spectating.
• Accept during a match to join your teammate’s private lobby after the match ends.

Review your games
• Results and replays start on for two-player games reaching round 2. Turn off Game recording to save results and card totals without a replay. Turn off Save game results to stop both.
• Check recording status above chat. Save a private note or bookmark a position during play.
• Review the game summary in the end-game dialog. See today’s results and your all-time record with this deck.
• Open History in SWUBASE to step through the Crossfire board, read your note, jump to a bookmark or round and replay with recorded timing.
• See card and round statistics for complete recordings linked to your deck, including observed plays, resources and base health.

How it works
Sign in to SWUBASE in the same Chrome profile and open or reload karabast.net. Companion uses your SWUBASE profile and deck library. Choosing a deck shares its name, ID, cards and quantities with Karabast, even for private decks. Your last choice loads automatically on future visits. Deck selection works with recording off.

With recording off and results on, Companion counts cards drawn, played and resourced in your tab. It includes undrawn main-deck card IDs even without a linked deck. It sends those totals, the matchup, game and series IDs, round, format, timing, outcome and any matching deck selection and list for verification. Karabast can still send linked account stats independently. With recording on, Companion reads incoming game updates on Karabast and sends completed games to SWUBASE only when it can confirm they reached round 2. These include the visible board, your deck, hand, resources, actions, timing, result and any private notes and bookmarks you save. Saved replays exclude chat and hidden opponent cards. Delete the saved game in SWUBASE to remove replay access and queue deletion of any archived copy. Team statistics can include results and counts of cards drawn, played or resourced. Current teammates can replay past and future games listed there, including your hand and resources. Notes and bookmarks stay private. Linked Karabast results can add played decks automatically. Check Auto-add decks under Team → Members. Teammates can also link public or unlisted decks.

Replays show observed positions. Reconnects or changes to Karabast can leave gaps. Karabast account and format restrictions apply. Screenshots use sample data.

SWUBASE Companion is an independent fan project with no affiliation to Karabast, Fantasy Flight Games or Lucasfilm.
~~~

### Homepage

~~~text
https://swubase.com/companion
~~~

### Support URL

~~~text
https://swubase.com/companion#help
~~~

### Privacy policy URL

~~~text
https://swubase.com/companion#privacy
~~~

Use the verified swubase.com property for the official site when available.
Confirm **info@swubase.com** is monitored and handles support and deletion requests.
Leave optional video and analytics fields empty.

### Store images

Use the packaged icon, then screenshots 01–04 in order. Upload the small and
marquee tiles separately. See [listing fields](https://developer.chrome.com/docs/webstore/cws-dashboard-listing)
and [image rules](https://developer.chrome.com/docs/webstore/images).

| File | Size | What it shows |
| --- | --- | --- |
| icon-128.png | 128 × 128 | Manifest icon with transparent margins |
| 01-companion.png | 1280 × 800 | Signed-in popup with team settings, recent results and a saved replay |
| 02-karabast.png | 1280 × 800 | Karabast with teammates, deck selection, Join queue and Private Bo3 |
| 03-decks.png | 1280 × 800 | Gallery with recent decks, favorites and folders |
| 04-replay.png | 1280 × 800 | Private Crossfire playback on SWUBASE |
| small-440x280.png | 440 × 280 | Small promotional tile |
| marquee-1400x560.png | 1400 × 560 | Marquee promotional tile |

The screenshots show Companion on Karabast and the SWUBASE replay
player with a sample account, deck and game. For the home screen, use a
clean browser profile, select a sample deck on Quick Match and capture
the selector in context without joining a queue. For updates, run
`bun run extension:preview` and use the [sample picker](browser-extension.md#deck-picker).
Recapture changed views using disposable profiles and sample games. Check
image rights, labels, legibility, version, lack of identifying data and
the absence of private URLs. Store final PNGs in `extension/store`.

## Privacy practices

### Single purpose

~~~text
Connect a player’s SWUBASE deck to their Karabast games so they can play that list and optionally review its results, recorded positions and deck statistics in SWUBASE.
~~~

### Storage permission

~~~text
Local extension storage remembers the result and replay switches, recording account ID and per-account deck and version choice, automatic loading preference, team choice, visibility, layout and dismissed notices. Unpacked versions also cache release details for six hours and remember dismissed versions. Session storage keeps a temporary team tab ID, selected deck, in-progress recording and latest replay reference across page reloads and service worker restarts. Completed games awaiting upload are stored in extension IndexedDB for the recording account until saved or discarded. Recording can be turned off in the popup. If local deletion fails, Companion retains a cleanup marker to prevent future uploads of discarded games.
~~~

### Alarms permission

~~~text
Chrome wakes the extension worker to retry pending game uploads after a network interruption, browser restart or SWUBASE deployment. The worker verifies the original recording account before retrying. It clears the alarm when the queue is empty.
~~~

### Host permissions and content scripts

~~~text
https://swubase.com/* lets Companion use the existing signed-in session to get the profile, decks, tournament lists and favorites, update favorites, retrieve personal game totals and save completed games, private notes and bookmarks over HTTPS. Team play uses a secure WebSocket to SWUBASE with HTTPS fallback for presence, invitations and lobby IDs for accepted matches and spectating when enabled. Unpacked copies check the latest release on popup open without cookies, account details or installed version. Chrome handles Store updates and manages the session cookie. A content script on this origin enables Play on Karabast after in-app navigation. It handles a click on the deck page and opens a new Karabast tab for that deck.

Content scripts on https://karabast.net/* and https://www.karabast.net/* integrate a deck picker into supported forms and insert the selected deck. They position an extension page above chat and inside the end-game dialog for status, private notes, bookmarks and game summaries. When enabled, team controls display teammates and invites, create a private lobby and join the accepted lobby. For SWUBASE team members all four settings start on. The spectator setting shares the lobby ID for live games that allow spectators, including private games. Spectate opens Karabast’s spectator page. With results, recording or online presence enabled, a packaged main-world script observes inbound game updates on the game WebSocket or polling connection. It must load at document start to see the connection. It extracts structured observations for enabled replays and statistics. Online presence uses a separate projection of game status and optional leader, base, format, game and round. It does not send raw network traffic, chat or credentials to SWUBASE.
~~~

### Remote code

Select **No**. If an explanation is requested, use the following.

~~~text
All executable extension code ships in the Manifest V3 package. Companion fetches data and images over HTTPS. It does not load external scripts, evaluate server-provided code or download executable modules.
~~~

### Data usage and certification

Review the [dashboard categories](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy)
against the final deployment. Proposed answers for this build follow.

| Category | Selection and reason |
| --- | --- |
| Personally identifiable information | Yes. Account ID, name, handle, team membership and avatar URL. Tournament lists can include player names. |
| User activity | Yes. Team invitations, online status, deck selections, favorites, visible game actions, timing, bookmarks and results. |
| Website content | Yes. Deck lists, tournament data, supported form contents, private note text and structured game observations. |
| Authentication information | Declare session-based sign-in conservatively. Chrome attaches an existing cookie to SWUBASE requests. Companion never reads the cookie value, passwords or tokens. |
| Location | Review IP handling by the production API, image providers and access logs. Declare IP addresses under Location if collected. No location permission or GPS lookup. |
| Web history | No browsing history is requested or logged by Companion. It checks the SWUBASE deck page when launching and the current Karabast connection to identify supported games. Verify production logs do not retain browsing activity. |
| Personal communications | Invitations and accepted lobby IDs pass between teammates. Private notes are visible only to the recording account. Game messages may contain chat in transit. It is filtered locally and excluded from recordings. Confirm against the final data flow. |
| Health, financial and payment data | No. Base health refers to game points. |

Check the certifications only after the publisher confirms there is no
sale or transfer outside permitted uses, no unrelated use and no credit
or lending use. Verify providers including private Cloudflare R2
replay storage, support access, log and backup retention,
and removal procedures against the public policy. Restrict human access
to allowed cases. Check [Limited Use](https://developer.chrome.com/docs/webstore/program-policies/limited-use)
and [disclosure requirements](https://developer.chrome.com/docs/webstore/program-policies/disclosure-requirements).
Any change to data use requires another disclosure review.

## Reviewer access

Provide a separate, verified, ordinary SWUBASE account. Give it a playable
Premier deck, a favorite and one complete, consented recording linked to that
deck in History. Avoid staff roles, real player data and payment information.
Verify sign-in from a fresh Chrome profile without access to the owner's inbox.
Enter credentials only in the dashboard’s private
[test instructions](https://developer.chrome.com/docs/webstore/cws-dashboard-test-instructions)
fields. Keep them valid during review and rotate them afterward. Adjust the
steps to match the live test account before submitting.

### Instructions for reviewers

~~~text
1. Open SWUBASE Companion. Click Sign in to SWUBASE and use the supplied test account in the same Chrome profile. Reopen the popup. Save game results and Game recording are on by default. An existing opt-out stays off.
2. If the account belongs to a team, inspect the four sharing switches in the popup first. Open https://karabast.net/ and go to Quick Match. Open the deck picker. Review the sharing notice, choose a deck, open View list, close the list and click Select deck. Reload to see the selection restored. No need to join a queue.
3. In My decks, open the test deck and click Play on Karabast. Check the preselection in the new tab. If versions are available, switch between Current and a saved version.
4. In the popup, open History. Choose the saved replay. Step forward, seek and jump to a round. Open Statistics, the linked deck and Card stats. This works without an opponent.
5. To test capture, check Game recording is on before a new two-player game. Look above chat for Recording. Save a note and bookmark a position. Reach round 2 and play to completion with a consenting partner in the same tab. Check the summary and totals in the end-game dialog. Open the saved replay, review your note and jump to the bookmark. Karabast may require its own login for private lobbies. Reopen Companion and click Watch latest replay. Turn recording off when finished.
~~~

## Release an update from GitHub

1. Bump `extension/version.ts` in the release PR. Merge to `main` and wait for
   the app deployment. Complete the live checks below. Update the description,
   images, privacy disclosures and reviewer instructions in the
   [Developer Dashboard](https://chrome.google.com/webstore/devconsole) as needed.
   The API submits the current draft with the ZIP. Avoid concurrent edits or
   uploads. For 0.16.0, notify players about access to existing team replays
   before deploying the server changes.
2. Open [Release Companion](https://github.com/the-medo/swu-collection/actions/workflows/release-companion.yml)
   and select **Run workflow** on **main**. Leave **Submit** unchecked for a
   read-only check. It tests and packages the extension, matches its SHA-256
   to the deployed ZIP and checks the published version and review state.
3. To release, run again with **Submit** checked. Alternatively, tag the
   deployed commit on `main` with `companion-v` and its exact manifest version.
   **Creating this tag on GitHub submits for review automatically.** Use one
   method per release. For example, to submit 0.16.0 from the current main tip
   after verifying its deployment, run the following.

~~~bash
git fetch origin main
git tag companion-v0.16.0 origin/main
git push origin refs/tags/companion-v0.16.0
~~~

Both methods use [automatic publication after Google approval](https://developer.chrome.com/docs/webstore/api/reference/rest/v2/publishers.items/publish).
The Actions summary reports the submission state. Check the dashboard for the
final decision. For deferred publication, use the manual dashboard upload below.
On a checksum mismatch, check the deployed commit and production Bun version.
If upload or review submission fails, inspect the dashboard for an existing
draft, pending review or warnings before retrying. The workflow never cancels a
review or retries a write. The API can report asynchronous upload success
without returning the draft version, so keep manual uploads separate.

### Publisher configuration

The `chrome-web-store` GitHub environment allows the branch `main` and tags
matching `companion-v*`. Set the environment secret `CWS_PUBLISHER_ID` from **Publisher →
Settings**. Set the variables `CWS_SERVICE_ACCOUNT` (the email linked under **Account** in the
[store dashboard](https://developer.chrome.com/docs/webstore/service-accounts))
and `CWS_IDENTITY_PROVIDER` (the full Google Workload Identity provider name).
Keep the Chrome Web Store API, IAM Credentials API and Security Token Service enabled.

The dedicated Google service account has no project roles or private keys.
Its Workload Identity User binding trusts the GitHub repository ID in the
dedicated pool. The provider also checks the owner ID, environment, event,
ref and workflow path. The tag workflow calls `release-companion.yml` from
`main`. Keep that trust condition in sync if renaming the repository,
workflow, branch or environment. Pull requests only run the build and tests.

## Launch checks

1. **Publisher.** Complete [registration and the one-time fee](https://developer.chrome.com/docs/webstore/register),
   [account setup](https://developer.chrome.com/docs/webstore/set-up-account), two-step verification,
   contact verification and the publisher's [trader declaration](https://developer.chrome.com/docs/webstore/program-policies/trader-verification-faq).
   Confirm use of the SWUBASE mark, card art, game names and Karabast integration is permitted.
2. **Deploy.** Confirm the API, history, statistics, Crossfire player and public
   help/privacy page are deployed. This candidate needs no new migration.
   Open the three URLs above while signed out. Confirm real policy text is visible.
   Check the API responses below on the actual production origin. A successful
   HTML fallback indicates the recordings API is missing.
3. **Live check.** Load the unpacked contents of the exact production ZIP in
   a fresh profile. Verify signed-out behavior, first selection disclosure,
   automatic reload, native fallback, results without a replay and no Companion upload with both switches off. Play
   a consenting game with recording on. Compare result, hand, actions,
   sideboard and playback with the game. Check History and deck statistics.
   Verify a second account cannot read the replay. Test deletion on a separate
   disposable game. Keep the reviewer example available.
4. **Distribution.** Suggested first release is **Unlisted**. Anyone with
   the link can install. Use **Private** with trusted testers for restricted
   access. Both go through [review](https://developer.chrome.com/docs/webstore/review-process).
   Confirm countries and payment disclosures with the publisher. Use free
   distribution if all advertised functionality is free. See
   [distribution settings](https://developer.chrome.com/docs/webstore/cws-dashboard-distribution).
5. **Manual upload.** Use only the inner extension ZIP. Review the listing preview,
   disclosures and private test account. Choose deferred publication to
   control launch after [submission](https://developer.chrome.com/docs/webstore/publish).
   Save the assigned item ID and monitor publisher email for decisions.
6. **Expand.** Review direct R2 uploads, fallback copies, upload
   size, partial games and failed retries. Complete the [private R2 rollout](browser-extension.md#private-r2-rollout-before-general-release)
   and verify archive deletion before public distribution. For updates, bump
   the version in `extension/version.ts`, rebuild, recapture affected images and
   submit a new package to the existing item.

### Signed-out production check

Expect HTTP 401 and JSON from each endpoint. Check the content type as well as status.

~~~bash
curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' https://swubase.com/api/karabast-recordings/account
curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' 'https://swubase.com/api/karabast-recordings/decks?paged=1'
~~~

### Build from a checkout

From the repository root with Python 3, Bun and project dependencies installed,
run the following. The commands leave the local unpacked extension untouched.

~~~bash
bun run extension:check
bun test extension/testing/updates.test.ts
bun run extension:store
~~~

For a byte-for-byte comparison with the deployed ZIP, pass
`--build-bun /path/to/bun` to `bun run extension:store` using the version
pinned by Release Companion (1.3.14 for the current deployment). The guide uses a recent Bun
with `Bun.markdown` on PATH. Record the commit, manifest version and
SHA-256 of the ZIP. Recheck the deployed download before submission.

The upload ZIP and the larger operator kit are written to `.swubase/chrome-store/`.
Open the kit’s `index.html` after extraction. Only the smaller ZIP, with
`manifest.json` at its root, goes to the store. Keep development builds,
test credentials, raw game data and worktree configuration out of the submission.
