import type { ReactNode } from 'react';
import { companionListing } from './links';

// Keep the web and offline copies of the policy in sync.
export function CompanionGuide({
  origin,
  section,
  firefox = false,
  stores,
}: {
  origin: string;
  firefox?: boolean;
  stores?: ReactNode;
  section?: 'help' | 'privacy' | 'contact';
}) {
  const browser = section ? 'Your browser' : firefox ? 'Firefox' : 'Chrome';
  const browserName = section ? 'your browser' : browser;
  return (
    <article className="container mx-auto max-w-4xl space-y-10 px-4 py-8 [&_a]:underline [&_a]:underline-offset-4">
      <header hidden={!!section} className="space-y-4">
        <h1>SWUBASE Companion</h1>
        <p>
          Pick a Star Wars: Unlimited deck on Karabast and review your games in SWUBASE. You can use
          the deck picker with recording turned off.
        </p>
        <nav aria-label="Companion" className="flex flex-wrap gap-x-6 gap-y-2 text-sm font-medium">
          <a href="#help">Getting started</a>
          <a href="#privacy">Privacy policy</a>
          <a href="#contact">Contact</a>
        </nav>
      </header>
      <section
        className="scroll-mt-6 space-y-4 [&_h3]:pt-2"
        id="help"
        hidden={!!section && section !== 'help'}
      >
        <h2>Getting started</h2>
        {stores}
        <ol className="list-decimal space-y-3 pl-6 leading-7 marker:font-semibold">
          <li>
            {section ? (
              <>
                After installing Companion on your computer, allow access to SWUBASE and Karabast.
                Sign in to SWUBASE in the same browser profile and check your name in the popup.
              </>
            ) : firefox ? (
              <>
                Allow Companion on SWUBASE and Karabast. Sign in to SWUBASE in the same Firefox
                profile. Check your name in the popup.
              </>
            ) : (
              <>
                <a href={companionListing} rel="noreferrer">
                  Get Companion from the Chrome Web Store
                </a>{' '}
                and sign in to SWUBASE in the same Chrome profile. Check your name in the popup.
              </>
            )}
          </li>
          <li>
            Open or reload{' '}
            <a href="https://karabast.net/" rel="noreferrer">
              Karabast
            </a>
            . <strong>Choosing a deck shares it with Karabast, even if private.</strong> The picker
            can suggest a recent deck. After you select one, your last choice loads automatically on
            future visits in this browser. To keep it off Karabast, sign out of SWUBASE or disable
            Companion before opening Karabast.
          </li>
          <li>
            Use <strong>Play on Karabast</strong> on a SWUBASE deck page to load that list in a new
            tab. Choose <strong>Join queue</strong> for Quick Match or <strong>Private Bo3</strong>{' '}
            for a private lobby. In the picker, choose <strong>Current</strong> or a saved version
            when available. Browse folders, favorites and tournament lists. Choose{' '}
            <strong>View list</strong> to inspect cards. In a lobby, choose{' '}
            <strong>Import deck</strong> when changes are available.
          </li>
          <li>
            From version 0.16.0, <strong>Save game results</strong> and{' '}
            <strong>Game recording</strong> start on. Turn off recording to keep results and card
            stats without replays, or turn off results to stop both. Choose your settings before
            joining a lobby. Keep the lobby and game in the same tab. Companion saves two-player
            games that reach round 2.
          </li>
          <li>
            Look above chat for the recording status or pin Companion to see REC in the toolbar.
            Save a private note or bookmark the current position. The game-over dialog shows your
            summary and lets you update your note. Today counts individual Karabast games since
            local midnight. This deck counts games across its versions, including previous days. A
            game reported by both Companion and your linked Karabast account counts once.
          </li>
          <li>
            After the game, choose <strong>Watch latest replay</strong> or open{' '}
            <a href={origin + '/statistics/history'}>History</a>. Step through positions with the
            arrow keys, jump to a bookmark or open your private note. For a linked deck, open{' '}
            <a href={origin + '/statistics/decks'}>Deck statistics</a> and select{' '}
            <strong>Card stats</strong>. The table uses Karabast’s card counts when available. If
            Karabast sends none, Companion supplies the counts, even with recording off. Expand{' '}
            <strong>Karabast recording statistics</strong> to review the actions Companion observed
            separately.
          </li>
        </ol>
        <h3>Play with teammates</h3>
        <p>
          In your team’s statistics, open History or a deck’s Match History tab and choose Replay to
          watch from the player’s perspective, including their hand and resources.
        </p>
        <p>
          If you belong to a SWUBASE team, Companion shows teammates in place of public lobbies. Use
          the popup to change teams or turn off <strong>Show online teammates</strong>. Choose{' '}
          <strong>Spectate</strong> beside a teammate to watch their live game. You can watch while
          appearing offline. Games in progress still opens the spectator list.
        </p>
        <p>
          Keep <strong>Appear online</strong> on to send and receive invitations. Choose a SWUBASE
          deck and invite a teammate for a private match. If they accept during a game, leave both
          tabs open until the match ends. Finish any Karabast prompts and mark yourself ready in the
          lobby. You can cancel before joining.
        </p>
        <h3>Updating Companion</h3>
        {(firefox || section) && (
          <p>
            Firefox updates installations from Mozilla Add-ons automatically. Temporary
            installations are removed when you restart Firefox.
          </p>
        )}
        {(!firefox || section) && (
          <p>
            Chrome updates Web Store installations automatically. If you loaded Companion from a
            ZIP, follow the update link in the popup. Finish your game and wait for pending uploads.
            Extract the new ZIP into the original folder, click Reload on Companion in{' '}
            <code>chrome://extensions</code> and refresh SWUBASE and Karabast. If you switch to the
            Store version, disable the unpacked copy first and check your settings again.
          </p>
        )}
        <h3>Missing deck or replay?</h3>
        <p>
          Check that the deck is accessible and Karabast supports the cards and format. The picker
          may leave an existing entry alone. Use Karabast’s controls if the form has changed.
        </p>
        <p>
          For a pending upload, restore the original account and choose{' '}
          <strong>Retry uploads</strong> or wait for an automatic retry. Reconnects, very long games
          and changes to Karabast can cause gaps. Partial games may have a replay without detailed
          statistics.
        </p>
      </section>
      <section
        className="scroll-mt-6 space-y-4 [&_h3]:pt-2"
        id="privacy"
        hidden={!!section && section !== 'privacy'}
      >
        <h2>SWUBASE Companion privacy policy</h2>
        <p>
          {section
            ? 'Updated 31 December 2026. This policy covers SWUBASE Companion for Chrome and Firefox.'
            : firefox
              ? 'Updated 31 December 2026. This policy covers the SWUBASE Companion Firefox extension.'
              : 'Updated 23 December 2026. This policy covers the SWUBASE Companion Chrome extension.'}{' '}
          The <a href={origin + '/privacy'}>website privacy policy</a> also applies when you visit
          SWUBASE.
        </p>
        <h3>Account and site access</h3>
        <p>
          Companion checks your existing SWUBASE sign-in to load your profile, decks and recordings.{' '}
          {browser} sends the session cookie to SWUBASE over HTTPS. Companion uses your account ID,
          name, display name and avatar URL. It does not read or store your password or copy your
          sign-in cookie.
        </p>
        <p>
          On SWUBASE, Companion enables the Play on Karabast button and checks the deck page and
          account when you click it. On Karabast, Companion detects supported deck forms and game
          connections. It reads the relevant page controls and game messages there. It does not
          request your browser history or monitor unrelated sites.
        </p>
        <h3>Decks and sharing</h3>
        <p>
          SWUBASE receives deck searches, selections and favorite changes. It returns accessible
          deck and folder details, tournament standings, player names and card lists. Selecting a
          deck or automatically loading your last selection fills in Karabast’s form with a SWUBASE
          link for public and unlisted decks or the exported list for private decks. Karabast
          receives the deck name, identifier, cards and quantities. Karabast can read this
          information even for a private deck. This works independently of game recording.
        </p>
        <h3>Optional team play</h3>
        <p>
          All four team controls start on for each team, independently of recording. Companion
          selects your first team until you choose another in the popup. It remembers your choices
          for each team in this browser. With the panel on, Companion requests the selected team’s
          roster, display names, avatars and availability. Appear online shares your online or
          in-game status with that team while Karabast is open. Share match details also sends your
          leader, base, format, game number and round when available. Turn off Appear online to stop
          sharing and receiving invitations.
        </p>
        <p>
          <strong>Let teammates spectate</strong> shares the lobby ID with SWUBASE during live games
          that allow spectators, including private games. A teammate who selects Spectate receives
          that ID to open Karabast’s spectator page. Karabast controls access. Turning this option
          off removes the shortcut. It won’t disconnect existing spectators.
        </p>
        <p>
          SWUBASE temporarily keeps a random tab identifier, presence and invitations in server
          memory. Invitations include both players, format and match length. Only the accepted guest
          receives the lobby ID to join as a player. Presence expires after 75 seconds without
          updates. Unanswered invitations expire after 90 seconds. Accepted invitations can wait up
          to 90 minutes for a match to finish. These features do not require a saved replay.
        </p>
        <h3>Version checks</h3>
        <p>
          {section && (
            <>
              Firefox updates signed installations through Mozilla Add-ons. Companion does not check
              for a separate Firefox download.{' '}
            </>
          )}
          {firefox && !section ? (
            'Firefox manages updates for signed installations. Companion does not check for a separate download.'
          ) : (
            <>
              When you open the popup of an unpacked {section ? 'Chrome ' : ''}installation,
              Companion checks SWUBASE for a new download. The check sends no account details,
              cookies or installed version. Chrome stores the release information locally for six
              hours and remembers which update you dismissed.
            </>
          )}
        </p>
        <h3>Game results and recordings</h3>
        <p>
          In version 0.16.0, both features start on for the first signed-in account in this browser.
          Previous opt-outs stay off. With only <strong>Save game results</strong> on, Companion
          sends the game and series identifiers, timing, format, round, result and both players’
          leaders and bases. It checks visible cards in your tab and sends totals for cards drawn,
          played and resourced. The totals include IDs of undrawn main-deck cards so you can see how
          often each card was in your deck. This applies even without a linked deck. Companion also
          sends a matching selected deck and list for verification. SWUBASE saves no replay, hand,
          actions, notes or bookmarks in this mode. Karabast can report stats separately through a
          linked account.
        </p>
        <p>
          With <strong>Game recording</strong> on, Companion processes incoming game updates and
          sends completed games to your SWUBASE account once it can confirm they reached round 2.
          These include game, lobby and series identifiers, timestamps, format, results, visible
          board positions, your deck and sideboard, hand, resources, mulligan, and observed actions
          and undo events. Opponent information includes public cards and visible counts. The saved
          replay excludes chat, player names, credentials, invite links and hidden opponent hand and
          resource card faces.
        </p>
        <p>
          If you save a note or mark a position, SWUBASE stores your text and bookmarks with your
          game. Only your account can read them. Notes are separate from Karabast chat and team
          results. Avoid putting sensitive information in notes.
        </p>
        <p>
          SWUBASE uses this information for your results, session totals, visual replays, card and
          round statistics, and to check recording quality and storage size. A linked game can save
          a version of your deck. Your notes, bookmarks and detailed recording statistics stay
          private. Team statistics for shared decks can show which cards you drew, played or
          resourced in a game.
        </p>
        <p>
          Current teammates can replay past and future games in team statistics while you both
          belong to that team and the deck stays linked. Team replays show your hand and resources,
          including the cards you chose at the start. Your opponent’s hidden cards stay hidden. This
          is separate from live spectating.
        </p>
        <p>
          Linked Karabast results can add played decks to a team automatically. Check
          <strong> Auto-add decks</strong> under the team’s Members tab. Turning it off keeps
          existing links. Teammates can also add public or unlisted decks to the team.
        </p>
        <h3>Providers and permitted use</h3>
        <p>
          SWUBASE and its hosting and storage providers process the data to operate the service.
          Compressed replays can be stored in a private Cloudflare R2 bucket. Administrators can see
          aggregate recording sizes, completion rates and storage queues. Image requests for cards,
          flags or avatars go to SWUBASE’s image host or your avatar provider, such as Google or
          GitHub. Those hosts receive normal request information such as your IP address. Companion
          uses no advertising or analytics SDK.
        </p>
        <p>
          {(!firefox || section) && (
            <>
              SWUBASE’s use and transfer of data received through Companion follow the{' '}
              <a href="https://developer.chrome.com/docs/webstore/program-policies/limited-use">
                Chrome Web Store User Data Policy, including Limited Use
              </a>
              .{' '}
            </>
          )}
          We use this data only to provide, secure and improve Companion’s features. We do not sell
          it, use it for advertising or use it for credit decisions.
        </p>
        <h3>Storage, controls and deletion</h3>
        <p>
          {browser} stores the recording account ID and preferences such as layout, last selected
          deck and version IDs, team choice and visibility, automatic loading choice and dismissed
          notices locally. The current deck, unfinished game and latest replay reference stay in
          browser session storage. Closing the tab or restarting {browserName} can discard
          unfinished games. Completed games awaiting upload, including notes and bookmarks, stay in
          the extension’s local IndexedDB across restarts. {browser} wakes Companion to retry them
          for the original account. Saving a game removes its queued copy. When you turn off
          recording or results, Companion asks before discarding unsent games. If {browserName}{' '}
          storage is unavailable, recording stops immediately and Companion finishes deletion before
          you can enable recording again. Uninstalling the extension also clears unsent games.
        </p>
        <p>
          Turn off Save game results in the popup to stop Companion saving results and replays.
          Remove the extension to clear its local settings. Neither action deletes saved games.
          SWUBASE keeps saved games, recordings and derived statistics until deletion. When the game
          result is deleted, replay access, notes, bookmarks and the associated recording statistics
          are removed. If a separate archived copy exists, its deletion is queued and retried on
          failure. A saved deck or deck version is separate from the game.
        </p>
      </section>
      <section
        className="scroll-mt-6 space-y-4 [&_h3]:pt-2"
        id="contact"
        hidden={!!section && section !== 'contact'}
      >
        <h2>Support and data requests</h2>
        <p>
          Email <a href="mailto:info@swubase.com">info@swubase.com</a> for help, access, corrections
          or deletion. For a game, include the account name and approximate date. Never send
          passwords, session cookies or private lobby links.
        </p>
      </section>

      <p className="text-sm text-muted-foreground">
        SWUBASE is an independent fan project. It is not affiliated with Karabast, Fantasy Flight
        Games or Lucasfilm.
      </p>
    </article>
  );
}
