# Canvas implementation plan

**Editor, templates, imports, presentation links, exports and MCP tools implemented on `feature/canvas`**

A player should be able to lay out an opening hand, point out two cards that
work together, add a note explaining the play, and come back tomorrow to
edit the same layout. A deck guide author could use the same tools to show
which cards to bring in and take out for a matchup.

**Canvas** includes a personal gallery, stacked slides, card layouts,
annotations and presentation playback. The viewer supports the active
page and the full workspace. You can start with a blank canvas, an
existing deck or a card pool.

**Confirmed design decision** — Give every canvas object a stable ID from
the first release. Two placements of the same printing have distinct IDs.
Selections, group membership, arrow targets and MCP edits all refer
to those IDs, so sorting a hand keeps annotations on the intended copy.

**The editor defaults to** private ownership, a 16:9 page, a linked headline,
autosave and a desktop-first editor with a touch-friendly tool drawer.
Only the owner can edit. Read-only links can be fixed or live.

## Find and recover your work

Search the gallery by title and filter by Canvas or Presentation. The sharing
filter finds private canvases, fixed links or live links across all pages.
Shared tiles show the kind of link in the upper right.

Open **Version history** in the editor toolbar to preview the previous 25
saves, including edits made through MCP. You can step through the slides,
save a separate copy or restore the whole canvas as a new revision. Restoring
can update a live link or revoke it if the shared slide disappears. Fixed links
keep their published images. History retains layout and object IDs. Deleted
background files cannot be restored.

If a tab closes before autosave succeeds, open that canvas again in the
same browser and account. Choose **Restore draft**, **Save a copy** or
**Discard draft**. Closing the dialog leaves the draft in **Version history**.
Local drafts expire after seven days. The browser clears expired records when
you open a saved canvas. Clearing site data removes these drafts too.

## Start with a template

In the gallery, choose **Templates** to open an editable example. To use
your own cards, choose a regular deck and set **Template** in the import
preview. Limited decks and card pools use the normal import controls.

- **Sideboard guide** starts with equal quantities in **In** and **Out**.
  Keep these group names to see the balance update as you edit.
- **Keep or mulligan?** deals a six-card example and creates a second
  slide for the reveal. Edit the resource picks and explanation before sharing.
- **Deck breakdown** groups main deck cards by type.
- **Combo explanation** connects example cards with attached arrows.

These are starting layouts. The examples take cards from the deck in order
and leave out the maybeboard. You decide which plays to recommend.

## Start with a deck or card pool

Sign in and open `/canvas`. Choose **From deck** or **From card pool**,
then select an item from your own library. The filter searches loaded
items. **Load more** brings in older items. You can also choose **Create
canvas** directly on a deck, limited deck or pool you can view.

- **Deck** brings in the leader or leaders, base, main deck and sideboard.
  The preview lets you turn off the sideboard or include the maybeboard.
  **Copies** can show or hide quantity badges, or place each copy as a
  separate card. The same card on two boards stays separate.
- **Card pool** keeps physical copies separate, with leaders and bases in
  their own folders.
  Select an individual card and open **Details** to see its pool number.
- **Limited deck** places unused cards beside the build. **All unused cards**
  also controls the separate folder for extra leaders and bases. You can
  include trash, which starts hidden. Chosen leaders and bases count once
  even when they also appear in the pool.

Use **Group main deck by** or **Group by** to split cards into folders by
type, cost, aspect or rarity. **Type** separates ground and space units.
**Cost** combines costs of seven and above. Decks start with **None** and
pools start with **Aspect**. Sideboards, maybeboards, unused cards and
trash always keep their own folders.

Decks and limited decks follow Deck Image. Leaders stack above the base
on the left. On the right, smaller groups share a row when they fit and
larger ones wrap. The sideboard and other optional sections start below
the main deck. Typical rows fit eight cards, with more columns for dense
imports. All headings share one font size. Standalone card pools keep
their column layout.

**Sort by** orders cards within each folder once. Choose cost, name, type,
aspect, or the source-specific option of most copies or pool number.
**Group totals** controls the counts in folder headings. Creating a canvas
remembers these display choices in this browser separately for decks,
limited decks and pools. Cancelling leaves the previous defaults in place.
The choices to include optional boards and locations reset each time.

**Create canvas** saves the preview as a private, editable snapshot. The
source name becomes the title, shortened to 140 characters when needed.
The layout fits one Full HD page with up to 299 card objects plus the
headline. Changes stay independent in both directions. Deck notes and
descriptions stay out of the copy.

The [source reader](../frontend/src/api/canvases/useCanvasSource.ts) uses
existing access-checked reads and the exact deck version requested. Limited
decks use numbered locations to distinguish unused cards from trash.
[Canvas imports](../shared/canvas/import.ts) resolve the default printing
from the merged catalog and generate fresh object IDs for every placement.

## Trying the editor

Open `/canvas/preview` to try Sabine’s opening hand without signing in.
Move the **Keep** group to see the arrow follow the A-wing.
Use **Reset example** to start over. Preview edits last until you leave or reload.
Signed-in players can choose **Save a copy** to keep a private canvas.

Sign in and open `/canvas`. Create a canvas and search for cards in the
**Add card** field at the top or tap **+ Add** on a phone. Select a card.
Use **Count** and **Hide** below it to adjust its quantity and badge
visibility. Hiding counts also hides the quantity controls. Choose
**Selection details → Count display → Visible** to bring them back.
On mixed selections, the quantity buttons affect only visible counts.
Choose **Variant** above the card to change its printing.
The **Show card counts** switch in **Objects** affects every card.

Drag a rectangle around several cards. Choose **Layout → Fan**, then **Group**.
Double-click the folder name in **Objects** to give the group a title.
Double-click a group or title on the canvas or in **Objects** to rename it.
Press Enter to confirm or Escape to cancel. The card total updates separately.
Double-click a grouped card or open its folder and select its row. The controls
share one strip to leave room for the header. Select **Arrow** and drag onto
a card. Sorting the group should keep the arrow on that exact copy.
Either end also attaches to headlines, titles, text, notes, group headers
and highlight outlines. Look for the green outline as you drag.

Right-click a selection to duplicate, lock, group, arrange or delete it.
Use **Ctrl/Cmd + C** and **Ctrl/Cmd + V** to copy objects across slides
or canvases, or right-click and choose **Paste here**. The Canvas clipboard
lasts 30 minutes in the same browser and account. Complete groups keep their
headers and layouts. Arrows stay attached to copied objects and release
any endpoint whose target was left behind. A linked headline becomes a
regular title with the original wording.

Drag objects near the center or edge of the page or another object to
snap to a pink alignment guide. Hold Alt while dragging to bypass snapping.
Press S or use **Workspace → Snap to guides** to toggle it in this browser.
Select an object or group and press L to lock or unlock it. Locked objects
stay out of box selections and Select All. Click a locked object and choose
**Unlock** in the bottom bar to edit it again.

Open **Workspace → Keyboard shortcuts** for the full list. V selects, H pans,
A draws an arrow, R draws a highlight, T adds text, N adds a note and 0 fits
the slide. Use the arrow keys to nudge a selection or hold Shift for ten pixels.

In **Objects**, drag a card onto a folder name to add it to the end of
that group. Hold it over a closed folder to expand it. Drop before or
after a card to choose a position. Drag the
folder itself to change its layer order. To take a card out of a group,
drop it on **Move out of group** above the list. Hold Ctrl or Cmd to pick
individual placements. On touchscreens, drag the grip or thumbnail.
With a row focused, press M, use the up and down arrows to choose
a destination, then Enter to drop or Escape to cancel.

Each folder shows its current layout. Click it to open the visual picker.
Row and Column show whole cards side by side or vertically. Grid wraps
rows. Spread overlaps cards horizontally, Fan curves the hand, Stack
overlaps vertically and Cascade steps diagonally. Ring places cards around
a center point. Free preserves manual positions. Select a group or several
cards to open **Layout** next to **Details**. Drag a box from empty space
or hold Shift, Ctrl or Cmd and click to pick individual cards within a
group. The temporary selection leaves your folders intact.

Use the **Sort cards** icon beside **Layout** to order the selected cards
by cost, aspect, name, type or count. The cards fill the selected positions
once. Autosave keeps the result. Later edits never trigger another sort.

Open **Workspace** to try different arrangements. The browser remembers
these choices separately from the canvas. **Reset** restores the defaults.

| Area               | Default     | Other options                        |
| ------------------ | ----------- | ------------------------------------ |
| Selection controls | Split       | Strip, Side panel                    |
| Add content        | Card search | Toolbar, Add menu                    |
| Objects            | Layers      | By type, Thumbnails, Compact         |

Select aspects in **Background**, then drag the selected icons or use the
left and right arrow keys to reorder them. Use **Grain** in that same
section to toggle texture on the active slide. The background continues beyond the fine
outline of the saved 16:9 frame. Roll the mouse wheel over the canvas to zoom
around the pointer. Hold the middle mouse button and drag to pan, even over
a card. Use **Fit to window** to return.

On narrow screens the editor uses the Add menu. Floating controls fall
back to the strip when there is too little space for the chosen layout.
On a touchscreen, pinch to zoom and slide two fingers to pan anywhere
on the canvas. Drag empty space with one finger to pan or drag an object
to move it. **Multi-select** lets you drag a selection box on empty space.
Tap the zoom percentage to fit the page again.

Choose **Color** or **Choose image** in **Background** to replace the current
gradient. Add tints and grain again if desired. Sign in to pick an image from
[Uploads](user-files.md) or upload a new one. The canvas shows a centered
16:9 crop. Anyone with the direct image link can see the full optimized picture.
**Reset background** returns to the default grain. In a presentation, use
**Apply to all slides** to copy the active background, including its tints and
grain, in a single undo step. Using an existing file on other slides or
canvases takes no extra space. Resetting a background or deleting a canvas
keeps the file in Uploads.

- Each 1920 × 1080 slide stores up to 300 objects, including its headline.
  A canvas supports up to 50 slides within the 500 KB layout limit.
  New backgrounds count toward the owner's upload quota.
  Layouts automatically scale down to fit. Undo keeps 50 edits. The editor
  autosaves after 700 ms of inactivity and flushes pending edits on navigation.
- A stale save offers **Reload latest** or **Save as copy**. Copies get new
  IDs. Existing unavailable printings can be retained when they still appear
  in an owned source document. If the source was deleted and a printing is
  unavailable, replace that printing before saving the copy.
- The [database test](../server/routes/canvases.db.test.ts) requires
  `SWUBASE_CANVAS_DB_TEST=1` and an isolated worktree database. The
  [browser test](../frontend/tests/canvas.browser.ts) requires the running
  worktree and captured email mode. The [import browser test](../frontend/tests/canvas.import.browser.ts)
  uses the same setup. Each test creates and removes its own fixtures.
- Run `bun --env-file=.env --env-file=.env.worktree frontend/tests/canvas.touch.browser.ts`
  from the repository root to check pinch zoom, panning and touch editing
  in the example canvas using Chromium's phone emulation.

### Slides and playback

New canvases start in **Classic canvas** mode. In **Info**, set **Type** to
**Presentation** to open **Slides** and enable **Play**. Switching back to
Classic shows just the first page. Other slides remain saved and reappear
when you return to Presentation. Older multi-page canvases open as presentations.

In **Slides**, choose **Add slide** to insert a blank slide with the current
background, or **Duplicate slide** to start with a copy of the active slide.
The frames stack vertically with a 64-unit gap. Select a thumbnail to fit
that slide, click a frame to work in place, or use Page Up and Page Down.
The sidebar shows the active slide's headline, background and objects.
Use the up and down arrows to reorder slides. The first is the gallery cover.
Undo and redo include slide changes and deletion.

Drag a selection into another frame to move it there. The center of the
selection determines the destination. Groups and arrows moved together
stay connected. An arrow left behind detaches from the moved target.
If a new slide overlaps something parked outside another slide, the editor
dims that object while its slide is inactive. Select its original slide
to edit it. **Everything** still shows the object at full opacity.

Choose **Play** to present from slide one. Tap
the right side, swipe left or press the right arrow or Space to advance.
Tap the left edge, swipe right or press the left arrow to go back. Home
and End jump to the first and last slides. The player also offers five-second
autoplay and full screen where available. Close or press Escape to return.
Playback shows only the contents inside each frame.

### Viewing and sharing

Drag, resize and annotate beyond any edge of the white frame. Objects
outside the page still save, including grouped cards and attached arrows.
Open **View** for a clean preview or **Share** to open the sharing controls.
Both start with **Page**, which clips the active slide to 1920 × 1080.
**Everything** includes the entire slide stack and expands to fit all visible
objects, group labels and arrows. Panning and zooming in the viewer only
change the view. Press Escape or close the viewer to return to editing.

Right-click the PNG in **Share** and choose the browser's **Copy image**
command. You can also use **Download PNG**, **Copy image** or the device's **Share image** action
where available. Large workspaces scale proportionally to fit a 4096-pixel
long edge and roughly four megapixels. The editor embeds card art and
grain from the same-origin asset endpoint before rasterizing the clean SVG.
If artwork is unavailable, the panel lists the affected assets and offers
**Retry artwork**. You can also share the image with placeholders.

Use **Export options** beside **Download PNG** to choose PNG or WebP
and set a pixel width. Height follows the selected area’s aspect ratio.
Each side can be up to 8,192 pixels and the image can contain up to
16,777,216 pixels. In Presentation mode, choose **PDF** to save every
slide in order, one Full HD image per page. The PDF excludes off-page
content regardless of the current view.

On a saved canvas, choose a version and select **Create link**. Anyone with
the link can view the resulting image, including signed-out visitors.

- **Fixed version** keeps the original image. This is the default and applies
  to links created before live sharing.
- **Live** publishes future saves from the editor. **Page** follows one
  slide by ID, even after reordering. Deleting or hiding that slide revokes
  its live link. **Everything** includes future slides and off-page work.
  The editor batches rapid changes. Visible viewers check for updates every
  five seconds and refresh when their tab becomes active. If publishing fails,
  viewers keep the last published image. Use **Retry live update** or
  reopen the editor to catch up.
- **Slideshow · fixed** and **Slideshow · live** share all presentation
  frames as a playable show. Guests can use the same controls as **Play**.
  Off-page content stays private. Switching back to Classic revokes live
  slideshow links. Fixed shows keep the published slides.

When you publish a slideshow, the link controls show the current slide,
the percentage uploaded and when the server is processing slides. **Cancel**
stops the current attempt. If the link has already been published, it stays
active until you remove it. Choose **Retry** to try again. The open dialog
can reuse the rendered slides after an upload error if the draft is unchanged.
Cancelling a live update keeps the existing link. Choose **Retry live update**
to send the latest revision, or save a new edit to resume automatic updates.

Publishing a show requires the artwork to load and a transfer under 64 MB.
Each account has 100 MiB for published images across all links, including
every slideshow frame. Remove old links to free space. If an update would
exceed the limit, viewers keep the last published version. Custom background
uploads still count against the separate Uploads limit.

Each canvas has one active link. Use **Remove link** before changing its
scope or version. Deleting the canvas also revokes its link. People may
retain an image they already downloaded.

## What the player sees

### Gallery

- Put **Canvas** beside **Decks** in the signed-in navigation. The label opens
  `/canvas`. The usual **+** and the gallery’s **New canvas** button both create
  one private “Untitled canvas” and open `/canvas/$canvasId`. Focus the title
  for immediate renaming. Disable repeat clicks while creating. A refresh or
  browser Back must never create a second document.
- Show a responsive grid of thumbnail, title and last edit time. Order by
  creation time, newest first, with ID as the tie-breaker. Editing an older
  canvas updates its tile in place. Offer **Duplicate** and confirmed
  **Delete** from a separate tile menu. Duplicates are independent new canvases.
- Include first-use, loading, retry and missing-preview states. A failed
  thumbnail must never prevent opening the document. Keep the main sidebar
  in its usual state throughout the gallery.

### Editor

```text
Rail │ CanvasSidebar                  │ ← All canvases     Undo  Redo     Saved    −  Fit  +
     │ ▾ Info                         │    Add card [Search…]     H    T    ▢    ↗    ⬚
     │   Title     Round 3 vs control │  ┌─────────────────────────────────────────────┐
     │   Headline  Custom             │  │             Keep or mulligan?               │
     │             Keep or mulligan?  │  │                                             │
     │ ▾ Background                   │  │   Opening hand                              │
     │   [six aspect icons]           │  │  ╱Card╲ [Card] [Card] [Card] [Card] ╲Card╱  │
     │ ▾ Objects                      │  │      Size − +    ⇅   Layout ▾   Details     │
     │   ☑ Show card counts           │  │             [Keep for turn two]             │
     │   Find objects…                │  └─────────────────────────────────────────────┘
     │   ▾ Opening hand               │
     │     ▸ Luke Skywalker           │  6 cards selected    Group   Duplicate   Delete
```

Only the editor collapses the main navigation to its icon rail. Restore its
previous state on exit, including after direct entry or Back. Keep the
rail collapsed when moving between editors. Give the editor the remaining
viewport, without the page footer or a second page scrollbar. On small screens
open **CanvasSidebar** as a sheet, with the stage and selection actions still
reachable when it closes. Info, Background and Objects collapse independently.

| Control               | Behavior                                                                                                                                                                                                                                                                                      |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Info**              | Title names the document in the gallery. Headline has **Use title**, **Custom** and **Hidden** modes. Start linked. Editing the headline on the page switches to Custom. Relinking or hiding preserves the custom wording and position. Extra titles are independent text objects.            |
| **Background**        | Show all six aspect icons in one row. Selected aspects come first, in gradient order. One aspect adds a tint and two or more give an ordered diagonal gradient. Mirror the grain along both axes to fill the viewport. |
| **Content**           | Search and insert cards repeatedly without leaving the editor. Add titles, plain text, colored notes, arrows and outline highlights. Select a tool, then click or drag to place it. Offer an object list for keyboard selection, overlapping cards and stacking order.                        |
| **Selection actions** | Keep common actions next to the stage. Show card amounts, Flip, group header, sort or layout only when applicable. Editing controls never appear in the composition.                                                                                                                          |

### Interaction rules

1. **Select and transform.** Click a grouped card to select its group.
   Shift, Ctrl or Cmd with a click toggles individual cards. Drag from
   empty space to select just the objects the box touches. Hold any of
   those modifiers to extend the selection. Ctrl/Cmd+A selects all
   editable objects on the page. Escape cancels a gesture or clears selection.
   Dragging any selected object moves the set. Corner handles scale the entire
   selection about the opposite corner, preserving relative positions, type
   sizes and card proportions. Apply boundary limits once to the whole set.
   The middle handles on highlights, notes and text resize one axis at a
   time, following the object's rotation. Use **Size** to scale and open
   **Details** to nudge or change stacking order.
2. **Make edits reversible.** One gesture, layout, group change or completed
   text edit equals one undo step. Support undo/redo, duplicate, delete, zoom,
   pan and fit. Toolbar actions have keyboard equivalents. Scope shortcuts
   to the focused editor and leave text selection, composition, search inputs
   and dialogs alone. Touch users get a multi-select toggle.
3. **Show quantities.** Each placement has its own amount, starting at 1.
   Show it in the bottom-center Deck Image badge. Separate − / + controls
   stop at 1 on decrement. Hiding a badge keeps the value. Show/hide can
   apply to a selection. Allow repeated placements of the same card, including
   different printings or opposite leader faces.
4. **Flip leaders.** Offer Flip when the selected leader printing has a back.
   Respect each face’s orientation, keep the center and scale, and recalculate
   bounds. Preserve the amount, group and annotations. Disable Flip with an
   explanation when the back is missing.
5. **Arrange cards.** A temporary card selection and a saved card group get
   the same actions. Adjust the gap, spread or radius in the layout picker.
   Sort by cost, aspect, name, type or count. Keep the current slots and
   fill them in layout order, or reading order for freeform selections.
   Keep ties stable and unknown values last. Scale the layout to
   fit the page and leave room for nearby artwork. Mixed selections
   still move and resize together, with card-only tools disabled.
6. **Keep a group together.** Select two or more cards and choose Group.
   A single click selects the group, double-click or Enter selects a member,
   Escape returns to the group. Every Objects view nests the members in
   a folder named after the group. Each copy of a card on the canvas
   has its own entry, even within a folder. Moving cards updates both groups
   in a single undo step. A folder keeps its name and layout down to one card and disappears
   when empty. A header follows the group and can show the
   sum of its amounts, including hidden ones. Ungroup preserves placements
   and turns a visible header into text. Start with one level of grouping.
7. **Annotate.** Drag endpoints to draw or adjust arrows, and size a highlight
   over a card or area. Notes are visible on the page. A snapped arrow end
   follows its target through movement, rotation and resizing. Drag it away
   to detach. Hiding or deleting its target leaves the end at its last visible position.
   Undo restores the link.

## Existing SWUBase pieces to build on

| Source checked                                                                                                                                                                                                                                      | How to use it                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [LeftSidebar](../frontend/src/components/app/navigation/LeftSidebar/LeftSidebar.tsx), [Mobile More](../frontend/src/components/app/navigation/MobileNavigation/MobileMoreMenu.tsx), [root shell](../frontend/src/routes/__root.tsx)                 | Add an authenticated navigation entry with `SidebarMenuAction`, `Plus` and an accessible name. The groups also feed mobile. Extend `collapseReason` for the exact editor route. The immersive branch hides the whole sidebar.                                                                                           |
| [Albums](../frontend/src/components/app/user-albums/AlbumList.tsx) and [album routes](../server/routes/user-albums.ts)                                                                                                                              | Follow the responsive tiles, load-more UI and creation-time cursor. Keep every Canvas read owner-only.                                                                                                                                                                                                                  |
| [DeckImage](../frontend/src/components/app/decks/DeckContents/DeckImage/DeckImage.tsx), [aspect palette and ordering](../shared/lib/aspectLib.ts)                                                                                                   | Reuse the grain asset, dark fallback, 35% tint and black badge with white numerals. Extract small shared style constants. Deck Image derives two colors from a deck and treats Heroism/Villainy separately. Canvas gives all six aspects equal, evenly spaced stops in the chosen order. Preserve existing deck output. |
| [Battlefield editor](../frontend/src/components/app/battlefield/BattlefieldPage.tsx), [SVG scene](../frontend/src/components/app/battlefield/BattlefieldCanvas.tsx), [history](../frontend/src/components/app/battlefield/useBattlefieldHistory.ts) | Follow the SVG viewBox, pointer capture, temporary gesture preview, bounded undo and navigation guard. Keep Canvas independent of Battlefield’s fixed dimensions, catalog, credits and public profile slots.                                                                                                            |
| [CardSearchCommand](../frontend/src/components/app/global/CardSearchCommand/CardSearchCommand.tsx), [CardImage](../frontend/src/components/app/global/CardImage.tsx), [CardFan](../frontend/src/components/app/cards/CardHome/CardFan.tsx)          | Use `onSelectCard(cardId, variantId)`, the shared image URL helper and face metadata. CardFan provides a three-card visual reference. Calculate editable fan positions for any count.                                                                                                                                   |

## Phase 1 implementation sequence

### 1. Prove the document and rendering model

Build a fixture with a leader, six cards, an amount badge, a note and an arrow.
Render it at editing and thumbnail sizes. Test converting the scene to a bitmap
locally with real card art, grain and fonts. Check cross-origin access
and text measurement before committing to the renderer.

- Define strict Zod contracts in `shared/types/canvas.ts` and pure operations
  in `shared/canvas/`. A document holds `schemaVersion` and an ordered
  `pages` array with at least one page. A page has a stable ID, logical
  dimensions (1920 × 1080), background, headline, objects and groups.
  Normalize older 1600 × 900 documents on read by scaling coordinates and
  sizes by 1.2. Keep stable IDs and card-relative arrow anchors unchanged.
  Resolve a linked headline from the document title at render time.
- Assign a UUID at creation to each page, group and object. Keep it through
  moves, sorting, grouping, flips, printing changes, undo/redo and reloads.
  Array order controls stacking only. When duplicating, allocate fresh IDs
  once and use an old-to-new map to reconnect copied groups and arrows.
  Reject references outside the target page and stale edits to deleted IDs.
- Store centers and sizes in page units and rotation in degrees.
  Cards add `cardId`, `variantId`, `face`,
  `amount` and `showAmount`. Text, notes and highlights use bounded styles.
  Arrows have two points, optionally anchored by target ID and local offset.
  Compute anchors after transforming the targets to avoid moving them twice.
  Store a group’s ordered member IDs, optional header and layout settings.
  The optional `fitScale` records how much the layout reduced the cards so
  the group can return to its preferred size when space opens up. A manual
  resize establishes a new preferred size. Derive bounds from members.
  Persist computed card positions so
  later catalog changes cannot silently rearrange the page.
- Keep selection, focus, undo stacks, viewport and drag previews out of saved layouts.
  Validate unique IDs, same-page references, single group membership, finite
  geometry, positive sizes, text lengths, object count and request bytes.
  Accept plain text, known style values and catalog references only. Provide
  explicit version readers and refuse to overwrite unknown future versions.
- Make edits callable by ID, for example `arrangeCards(pageId, ids, layout)`.
  Resolve pointer input, selection and new IDs outside the operation. Given
  the same document, catalog data and inputs, a toolbar action, an
  importer and an MCP request should produce the same validated result.
- Implement `CanvasScene` as a read-only SVG renderer with a separate editing
  overlay. Compute geometry and text lines once for display, hit testing and
  output. Convert pointers through the inverse viewport transform. Verify
  that an object stays under the cursor after zoom and pan. Revisit SVG if
  realistic card counts or the bitmap test reveal a concrete issue.

**Exit check** — Verify both render sizes in the browser. Separately test
JSON round trips, layout and undo without a browser or database.

### 2. Save private canvases and protect edits

Follow [Battlefield storage](../server/db/schema/battlefield.ts) and its
[route guards](../server/routes/battlefields.ts). Add `server/db/schema/canvas.ts`
with a UUID primary key, text user FK with cascade on account deletion, title,
JSONB document, nonnegative revision, creation and update timestamps. Index
`(user_id, created_at DESC, id DESC)`. A bounded document can be saved in one
write. An operation log can wait until collaboration or
measured save costs justify it.

Mount `server/routes/canvases.ts` at `/api/canvases` in
[server/app.ts](../server/app.ts). The app handles ownership and writes in
`server/lib/canvases/`. The MCP service uses its own restricted database
role and shares the document, layout and printing checks in `shared/`.

| Operation                               | Contract                                                                                                                |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `GET /`                                 | Filter owned summaries by title, type and link mode before cursor pagination by creation time and ID. |
| `GET /:id/versions` | List previous revisions, titles and save times for the owner. |
| `POST /:id/recover` | Resolve a previous revision or local draft against available backgrounds and printings. The editor saves through the regular revision check. |
| `POST /`                                | Create a blank document or save a validated local draft as a new copy. Return the new ID and revision.                  |
| `GET /:id`                              | Load the owned document for editing.                                                                                    |
| `PATCH /:id`                            | Save title and document together. Match owner, ID and expected revision atomically. Increment revision and update time. |
| `POST /:id/duplicate` and `DELETE /:id` | Copy the specified saved revision or delete it after confirmation. Reject stale actions.                                |
| `POST /:id/presentation`               | Publish rendered frames for a saved revision. Reuse unchanged frames only against a matching live link and revision. |
| `DELETE /:id/presentation`             | Request cancellation of an in-flight publish by attempt ID. The owner and canvas must match. |
| `POST /shared`                          | Read a rendered image or slide with its link token and optional position. |

For private documents and `GET/PUT/PATCH/DELETE /:id/share`, require a session,
`X-Requested-With: swubase` on writes, validated inputs
and private, no-store responses. Use 401 for anonymous, 404 for missing or
foreign, 409 for stale revisions and 413 for oversized requests. Exclude
private content from logs and analytics. Add guarded removal and an emptiness
assertion to [contributor sanitization](../scripts/remote-dev/sql/001-core-data.sql),
including a test against schema versions before and after the migration.

`PUT /:id/share` checks the saved revision and stores a re-encoded WebP
under a random token in `canvas_share`. `/canvas/view#<token>` sends that
token in the JSON body of `POST /shared`. Viewers receive only pixels and
the live revision if applicable. Supplying the current live revision returns
204 without transferring the image again. The owner's editor renders the
saved scope for `PATCH /:id/share`. The server verifies ownership, token,
live mode and revision before replacing stored pixels.
Create and save requests contain only background IDs. The server checks
ownership on every slide, including hidden slides. It resolves full image
URLs for editing and thumbnail URLs for gallery tiles. Private images from
older drafts stay private. New uploads use the file library.
`GET /backgrounds/:id` serves an owned upload for same-origin PNG rendering.
`GET /assets/:file` fetches the grain texture or a card image from the
fixed SWUBase image host and is available without signing in.

**Thumbnail strategy** — Derive a compact JSON preview on the server for
each tile in the current batch. Include the background, headline, a limited number
of card references and simplified shapes for remaining content. Omit note
bodies. Render visible tiles lazily with the scene renderer. This keeps the
gallery private and avoids public uploads, full-document downloads and stale
image files. If gallery profiling shows excessive card-art requests, evaluate
revision-keyed private raster thumbnails.

**Exit check** — With two accounts, prove that list, detail, copy, update
and delete cannot expose or alter the other account’s content. Two concurrent
writes against the same revision produce one success and one conflict. Editing
an older canvas preserves gallery order without duplicate tiles.

### 3. Connect the gallery and editor

- Add thin `frontend/src/routes/_authenticated/canvas/index.tsx` and
  `$canvasId.tsx` routes with page metadata. Let Vite generate the route tree.
  Put screens and the editor store in `frontend/src/components/app/canvas/`.
  Connect the shell, sidebar entry, gallery and create action first.
- Add typed hooks in `frontend/src/api/canvases/` following
  [Battlefield queries](../frontend/src/api/battlefield/useBattlefield.ts).
  Key lists and detail by account, include pagination inputs, check
  `response.ok` and use `createApiError`. Refresh summaries after mutations,
  evict deleted details and clear private state on account change.
- Use Query for saved snapshots and a per-editor TanStack Store for the
  working document. Render Info, Background, toolbar and zoom controls.
  Debounce committed edits, allow one save in flight and send the newest
  pending snapshot against the returned revision. Never replace newer local
  work with a late acknowledgement or background refetch.
- Show **Saving**, **Saved** or **Unsaved · Retry**. Flush pending edits on
  navigation and guard unsaved exits. On conflict, pause autosave, preserve
  the draft and offer **Save as copy** or **Reload latest** with explicit
  discard confirmation. Back up unsaved edits to the shared Dexie database
  under separate keys for each editor session. Store the base revision, title
  and layout for recovery. Exclude resolved image URLs and credentials.

**Exit check** — Create from both entry points. Rename, unlink the headline,
reorder three aspects, hide and restore the headline, then reopen. Check a
failed save, typing during a slow save, a conflict in another tab, account
switch, direct URL, refresh and Back. Confirm the editor restores the sidebar.

### 4. Add content, transforms and card layouts

1. Implement selection, move/resize previews, cancel, undo/redo and stacking
   against plain text, notes and highlight objects. Add inline editing and
   arrow endpoints. Test mixed selections at multiple zoom levels.
2. Resolve printings via [useCardList](../frontend/src/api/lists/useCardList.ts)
   and the [merged provider](../server/lib/cards/cardListProvider.ts).
   Validate newly added references. Keep missing saved references as
   replaceable placeholders so unrelated edits still save. Add quantities,
   face controls and a visible preview-card warning. Pin the selected
   printing on insertion. Changing the printing on one placement must
   leave all other copies and Deck Image preferences untouched.
3. Extend the [preview migration](../server/lib/cards/previewCardMigration.ts)
   transaction to map affected card and printing IDs, including printing-only
   changes, using the existing variant mapping. Preserve placement IDs,
   repeated copies, groups and arrow links. Bump affected revisions, guard
   against concurrent saves and invalidate Canvas queries in the
   [admin mutation](../frontend/src/api/admin/previewCards.ts).
4. Implement grouping, headers, stable sort and arrangement as pure operations.
   For a fan, vary rotation symmetrically around the center and lift middle
   cards. Keep overlap and stacking deterministic. Handle a single card,
   even counts and mixed orientations. Sorting or laying out a selection
   never creates a permanent group on its own. Compute from the original
   selection each time so repeated layout changes do not accumulate drift.

#### End-to-end acceptance demo

- Add six cards with two placements of the same card. Set one to three copies,
  hide its badge and show it again. Verify the other placement is unchanged.
- Marquee them, sort by cost, fan them, group as “Opening hand” and add a
  note and arrow. Move and scale the set, undo once, then redo. Sort by
  aspect and verify the annotation still points to the intended card.
- Duplicate the group together with the arrow. Move the copy and confirm
  its arrow follows the copied card while the original stays connected.
  Undo, redo and reload. Check that both sets retain their respective IDs.
- Flip an ordinary leader and **Chancellor Palpatine — Playing Both Sides**.
  The latter stays horizontal on both faces in the [catalog](../server/db/json/card-list.json).
  Check a missing back, missing printing, null cost and a three-aspect card.
- Reload and compare with the saved composition. Check keyboard-only actions,
  narrow touch layout, both themes, unavailable images and a dense trial page
  with 100 placements. Confirm existing Deck Images and Battlefield still work.

## Canvas through MCP

See [Canvas authoring](mcp.md#canvas-authoring) for scopes and the
preview and save workflow. MCP edits use the same stable IDs as the editor.
Only the owner can authorize access. Agents can render proposed edits,
inspect contrast and overlaps, align selections, synchronize imported deck
or pool sections, reuse templates, pin and fork revisions, select existing
uploads and export images or PDFs. Link management requires publishing consent. Saving a live canvas
also requires explicit confirmation of the reviewed link.

## Implementation handoff

Read the [selection matrix](../.agents/skills/SELECTION-MATRIX.md) again for
each change.

- Product and design decisions use `swubase-task-discovery`,
  `swubase-product-discovery`, `swubase-architecture` and `swubase-documentation`.
- Storage and HTTP use `swubase-worktree-dev`, `swubase-database-migrations`,
  `swubase-development-data` and `swubase-backend-endpoints`. Read
  [migrations](migrations.md) before schema work.
- Gallery and editor use `swubase-frontend-routing`,
  `swubase-frontend-components`, `swubase-browser-storage` and `swubase-frontend-api`. Apply
  `swubase-auth-permissions` for protected layout or consent changes.
- Card handling and imports use `swubase-decks`, `swubase-card-catalog` and
  `swubase-preview-cards`. Read the [preview lifecycle](preview-cards/preview-card-docs.md)
  before changing saved references.
- For each code change, load `swubase-validation` and `swubase-change-review`.
  Run focused Bun tests for document validation, transforms, history, layouts,
  authorization, save races and preview migration. Include
  `bun test server/lib/cards/previewCardPayload.test.ts` for preview work.
  For schema changes, verify the isolated database target, run
  `bun run db-generate` and review the SQL, snapshot and journal together.
  Run `bunx drizzle-kit check --config=drizzle.config.ts` and `bun run db-migrate`.
  Exercise the API and sanitizer with isolated fixtures.
- Run focused frontend ESLint and `bun run --cwd frontend build`. Inspect
  generated routes, complete the editor demo, run `git diff --check` and
  obtain the independent read-only Claude Code review when available.
  Follow the [migration handoff](deployment.md#migration-handoff) at release.

Run the browser checks in an isolated worktree with email capture enabled.
The release check exercises the previous browser database version, recovery
after a failed save, cross-canvas paste, version restore, 20-slide PDF export
and a signed-out viewer on a mobile viewport.

```bash
for suite in canvas canvas.import canvas.touch canvas.release
do
  SWUBASE_CANVAS_BROWSER_TEST=1 bun --env-file=.env --env-file=.env.worktree "frontend/tests/$suite.browser.ts" || break
done
```
