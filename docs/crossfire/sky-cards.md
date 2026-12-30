# Legacy of Skywalker previews

Crossfire 1.6.0 supports all 33 active SKY identities from the
[SWUBase standard gallery](https://swubase.com/cards/sets/sky?csCategory=all&csVariant=standard)
on December 30, 2026. The public merged catalog (`POST /api/cards`) yielded
two leaders, four bases, 22 units, four upgrades and one event. None had a
second implementation in the official catalog.

The [snapshot](../../play/cards/sky/catalog.json) pins the public IDs, collector
numbers, text and printed attributes. Both sides of the leaders and every other
front were checked against the standard images. The keyword lists reflect the
printed text, including Rose's Bolster 2. Conditional grants on Hux and Vader
remain conditional. Preview admission still depends on the active site catalog
and the selected [card bundle](card-releases.md). Removing or replacing a preview
does not rewrite an admitted deck, replay or saved position.

## Rules and preview decisions

Use the [official SKY preview](https://www.starwarsunlimited.com/articles/legacy-of-skywalker)
and the printed reminders alongside the [engine's rules baseline](engine-core.md).
The [v9 rules](https://cdn.svc.asmodee.net/production-payload-swu/media/SWH_Comp_Rules_v9_0.pdf)
predate the SKY mechanics. The presentation and timing decisions below should
be checked when SKY rules are published.

- **Purge** permanently removes the selected physical card. Osha can choose
  either discard. Purging creates no discard or defeat trigger. Crossfire keeps
  these already public cards in a read-only record per owner. The top card turns
  sideways behind discard. Its exposed bottom edge and count open the pile.
  Players, spectators and replay viewers can inspect either owner's pile.
  The source and removed cards have separate references in the game log.
- **Inherit** pays by purging a matching card from the ability controller's
  discard before resolving the benefit. Leia and Thrawn's Legionnaire say
  “another” and exclude the source copy. Other abilities may use the source
  if it has reached discard and qualifies. Grogu chooses one trait even if the
  same card qualifies for both. Shu Mai selects any number of Separatists,
  then readies a resource for each card.
- **Rey** uses the inherited card's explicit When Played or On Attack
  abilities with herself as the source. This preserves relevant self and
  defender references without playing the inherited card or granting its
  keywords. Tests cover the publisher's Kanan and Sol examples and nested
  Inherit through Luke. A skipped search and a search with no match reveal
  the same information to other viewers.
- **Bolster X** triggers only for another friendly entrant, including deployment,
  token creation and rescue. Defeating the giver pays for X Experience on
  that entrant. A departed giver cannot pay twice, and a returning entrant is
  a new copy. Ordinary When Defeated triggers still resolve.
- **Combat** uses Kylo's mandatory substitution for his leader action.
  Deployed Kylo and Kylo Ren's Lightsaber offer their respective controllers
  a choice at the damage step. Later damage uses surviving units' updated HP.
  Osha's defense ending follows the attack-ending timing in §§6.3 and 7.6.16,
  even if the attacker leaves before damage. Lethal combat still triggers the
  ability, though a departed Osha cannot gain Experience.
- **Rose** marks each opponent's next event this round. The event is paid for
  and played, then resolves without abilities. Multiple pending effects apply
  to the same next event. Unused effects expire at round end. Albrekh instead
  tracks the next copy by card ID through the current phase only.

## Coverage

The [card tests](../../play/testing/sky-cards.test.ts) exercise each definition
and provider-backed deck admission. The [mechanics tests](../../play/testing/sky-mechanics.test.ts)
check legal choices, visibility, projected deltas, recovery and all hashes in
the [1.6 journal](../../play/testing/fixtures/replay-compatibility/1.6.0.json).
Six [checkpoint continuations](../../play/testing/sky-continuations.ts) also run
against PostgreSQL and the archived engine. Browser gallery cases prefixed
`sky-` cover exact-copy selection, both piles, inspection and ability prompts.
The retained 1.5 catalog, saved journal and previous recovery cases remain
independent of this snapshot.
