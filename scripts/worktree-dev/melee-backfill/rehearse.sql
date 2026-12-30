-- Local simulation only. The caller wraps this in a repeatable-read transaction
-- and always rolls back. Exercise the actual constraints and the rerun path.
CREATE TEMP VIEW identity_counts AS
SELECT (SELECT count(*) FROM melee_player) players,
       (SELECT count(*) FROM melee_appearance) appearances,
       (SELECT count(*) FROM melee_appearance_deck) links,
       (SELECT count(*) FROM melee_name_observation) observations,
       (SELECT count(*) FROM melee_connection) connections,
       (SELECT count(*) FROM tournament_deck) decks;
CREATE TEMP TABLE baseline AS SELECT * FROM identity_counts;
CREATE TEMP TABLE planned AS SELECT * FROM classified WHERE outcome='new';
CREATE TEMP TABLE journal (appearance_id uuid PRIMARY KEY, deck text UNIQUE NOT NULL);
CREATE FUNCTION pg_temp.simulate_batch(first_event boolean) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  added integer;
BEGIN
  CREATE TEMP TABLE batch ON COMMIT DROP AS
  SELECT gen_random_uuid() AS appearance_id, c.* FROM classified c
  WHERE c.outcome='new' AND (NOT first_event OR c.event=(SELECT min(event) FROM planned));
  SELECT count(*) INTO added FROM batch;
  INSERT INTO melee_player(melee_user_id)
  SELECT DISTINCT guid FROM batch ORDER BY guid ON CONFLICT(melee_user_id) DO NOTHING;
  INSERT INTO melee_appearance(id,tournament_id,melee_tournament_id,entrant_id,player_id,original_label,observed_at)
  SELECT b.appearance_id,b.tournament_id,b.event,b.entrant,p.id,b.label,b.observed
  FROM batch b JOIN melee_player p ON p.melee_user_id=b.guid;
  INSERT INTO melee_appearance_deck(tournament_id,deck_id,appearance_id,decklist_guid)
  SELECT tournament_id,deck_id,appearance_id,stored_deck FROM batch;
  INSERT INTO melee_name_observation(appearance_id,source,username,first_seen,last_seen)
  SELECT appearance_id,'details',username,observed,observed FROM batch;
  INSERT INTO journal SELECT appearance_id,deck FROM batch;
  DROP TABLE batch;
  RETURN added;
END $$;

SAVEPOINT before_import;
SELECT json_build_object('firstEvent',pg_temp.simulate_batch(true));
SELECT json_build_object('resumed',pg_temp.simulate_batch(false));
SELECT json_build_object('secondPass',pg_temp.simulate_batch(false));
SELECT json_build_object('after',summary) FROM outcome_summary;
-- Resolve the large classified view once before checking every journal entry.
CREATE TEMP TABLE reconciled AS SELECT deck,outcome FROM classified;
CREATE UNIQUE INDEX ON reconciled(deck);
ANALYZE planned;
ANALYZE journal;
ANALYZE reconciled;
DO $$
BEGIN
 IF (SELECT count(*) FROM planned)<>(SELECT count(*) FROM journal) OR EXISTS (
   SELECT 1 FROM planned b LEFT JOIN journal j USING(deck)
   LEFT JOIN reconciled c USING(deck)
   LEFT JOIN melee_appearance a ON a.id=j.appearance_id
   LEFT JOIN melee_name_observation n ON n.appearance_id=a.id AND n.source='details'
   WHERE j.appearance_id IS NULL OR c.outcome IS DISTINCT FROM 'identical' OR NOT b.direct
     OR n.username IS DISTINCT FROM b.username OR a.original_label IS DISTINCT FROM b.label
     OR n.first_seen IS DISTINCT FROM b.observed OR n.last_seen IS DISTINCT FROM b.observed
 ) OR EXISTS (
   SELECT 1 FROM identity_counts i,baseline b
   WHERE i.connections<>b.connections OR i.decks<>b.decks
     OR i.links-b.links<>(SELECT count(*) FROM journal)
     OR i.appearances-b.appearances<>(SELECT count(*) FROM journal)
     OR i.observations-b.observations<>(SELECT count(*) FROM journal)
 ) THEN RAISE EXCEPTION 'Rehearsal reconciliation failed'; END IF;
END $$;
ROLLBACK TO before_import;
DO $$ BEGIN
 IF EXISTS (SELECT * FROM identity_counts EXCEPT SELECT * FROM baseline)
 THEN RAISE EXCEPTION 'Incomplete rollback'; END IF;
END $$;
SELECT json_build_object('rolledBack',true);
