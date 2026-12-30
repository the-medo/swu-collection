import { expect, test } from 'bun:test';
import { worktreeDatabase } from './inventory.ts';
import { simulation } from './rehearse.ts';
import type { EvidenceRow } from './validate.ts';

const databaseTest = test.skipIf(process.env.SWUBASE_MELEE_DB_TEST !== '1');
const guid = (i: number) => 'aa000000-bbbb-4444-8888-' + String(i).padStart(12, '0');
const observed = '2026-03-01T10:00:00.000Z';

// Shadow every table touched by the simulation in this single psql connection.
// Only pg_temp and pg_catalog are on the search path after the fixtures are built.
const seed = `
CREATE TEMP TABLE tournament AS SELECT id,melee_id,imported FROM public.tournament WITH NO DATA;
CREATE TEMP TABLE tournament_deck AS SELECT tournament_id,deck_id,melee_player_username,
  melee_decklist_guid FROM public.tournament_deck WITH NO DATA;
CREATE TEMP TABLE tournament_import (LIKE public.tournament_import INCLUDING ALL);
CREATE TEMP TABLE melee_player (LIKE public.melee_player INCLUDING ALL);
CREATE TEMP TABLE melee_appearance (LIKE public.melee_appearance INCLUDING ALL);
CREATE TEMP TABLE melee_appearance_deck (LIKE public.melee_appearance_deck INCLUDING ALL);
CREATE TEMP TABLE melee_name_observation (LIKE public.melee_name_observation INCLUDING ALL);
CREATE TEMP TABLE melee_connection (LIKE public.melee_connection INCLUDING ALL);
SET search_path=pg_temp,pg_catalog;
INSERT INTO melee_connection(user_id,melee_user_id,username,display_name)
 VALUES('existing','${guid(51)}','Original','Original');
INSERT INTO tournament SELECT gen_random_uuid(),i::text,true FROM generate_series(1,14) i;
INSERT INTO tournament_deck
 SELECT id,gen_random_uuid(),'New', '${guid(0).slice(0, -2)}'||lpad(melee_id,2,'0')
 FROM tournament WHERE melee_id<>'11';
INSERT INTO tournament SELECT gen_random_uuid(),'6',true;
INSERT INTO tournament_deck
 SELECT tournament_id,gen_random_uuid(),'Other',melee_decklist_guid
 FROM tournament_deck WHERE melee_decklist_guid='${guid(7)}';
UPDATE tournament_deck SET melee_player_username='Before rename' WHERE melee_decklist_guid='${guid(9)}';
UPDATE tournament_deck SET melee_player_username=' ' WHERE melee_decklist_guid='${guid(12)}';
UPDATE tournament_deck SET tournament_id=(SELECT id FROM tournament WHERE melee_id='1')
 WHERE melee_decklist_guid='${guid(13)}';
INSERT INTO tournament_import(tournament_id,status) SELECT id,'running' FROM tournament WHERE melee_id='5';
INSERT INTO melee_player(melee_user_id) VALUES('${guid(51)}'),('${guid(52)}');
INSERT INTO melee_appearance(tournament_id,melee_tournament_id,entrant_id,player_id,original_label,conflicted)
 SELECT t.id,melee_id,CASE WHEN melee_id='4' THEN 777 ELSE 123 END,
   CASE WHEN melee_id='2' THEN NULL ELSE p.id END,'Old',melee_id='14'
 FROM tournament t JOIN melee_player p
 ON p.melee_user_id=CASE WHEN melee_id='3' THEN '${guid(52)}' ELSE '${guid(51)}' END::uuid
 WHERE melee_id IN ('1','2','3','4','14');
INSERT INTO melee_appearance_deck(tournament_id,deck_id,appearance_id,decklist_guid)
 SELECT a.tournament_id,d.deck_id,a.id,d.melee_decklist_guid
 FROM melee_appearance a JOIN tournament_deck d USING (tournament_id)
 WHERE a.entrant_id=123 AND d.melee_decklist_guid<>'${guid(13)}';
`;

databaseTest(
  'classifies existing, ambiguous and active events, then rolls back only new direct links',
  () => {
    const rows: EvidenceRow[] = Array.from({ length: 15 }, (_, index) => {
      const n = index + 1;
      return {
        meleeTournamentId: String(n),
        decklistGuid: guid(n),
        entrantId: 123,
        meleeUserId: guid(51),
        username: 'New',
        observedAt: observed,
        accountObservedAt: observed,
        requiresReview: n === 8,
        source: n === 8 ? 'standings-username' : 'player-details',
        verifiedDecklistGuid: guid(n === 8 ? 1 : n),
        sourceGeneration: 'a'.repeat(64),
        parserVersion: 1,
      };
    });
    const result = worktreeDatabase().execute(
      seed +
        simulation(rows, true) +
        `
    SELECT json_object_agg(event,outcome) FROM classified;
    SELECT json_build_array((SELECT count(*) FROM melee_appearance),
      (SELECT count(*) FROM melee_appearance_deck), (SELECT count(*) FROM melee_name_observation),
      (SELECT count(*) FROM melee_appearance WHERE original_label='Old'),
      (SELECT count(*) FROM melee_connection WHERE user_id='existing'
        AND username='Original' AND melee_user_id='${guid(51)}'));`,
    );
    const [before, first, resume, rerun, after, rollback, byEvent, counts] = result
      .split('\n')
      .map(line => JSON.parse(line));
    expect(byEvent).toEqual({
      1: 'identical',
      2: 'unresolved-existing',
      3: 'conflict',
      4: 'conflict',
      5: 'active-import',
      6: 'ambiguous-event',
      7: 'duplicate-deck',
      8: 'review',
      9: 'new',
      10: 'new',
      11: 'missing-deck',
      12: 'missing-label',
      13: 'changed-event',
      14: 'conflict',
      15: 'missing-event',
    });
    expect(before.before.records).toBe(15);
    expect(before.before.labelDifferences).toBe(1);
    expect(after.after.labelDifferences).toBe(1);
    expect([first.firstEvent, resume.resumed, rerun.secondPass]).toEqual([1, 1, 0]);
    expect(after.after.outcomes).toMatchObject({ identical: 3, review: 1, conflict: 3 });
    expect(rollback.rolledBack).toBe(true);
    expect(counts).toEqual([5, 4, 0, 5, 1]);
  },
);
