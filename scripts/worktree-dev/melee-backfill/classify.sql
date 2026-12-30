-- Shared staging for the worktree rehearsal and offline importer.
CREATE TEMP TABLE evidence (
  event text NOT NULL,
  deck text PRIMARY KEY,
  entrant integer NOT NULL,
  guid uuid NOT NULL,
  username text NOT NULL,
  observed timestamptz NOT NULL,
  direct boolean NOT NULL,
  line integer UNIQUE,
  UNIQUE(event, entrant),
  UNIQUE(event, guid)
);

-- Exactly one outcome per input row, even when the current targets are ambiguous.
CREATE TEMP VIEW classified AS
WITH scope AS MATERIALIZED (
  SELECT * FROM evidence
  WHERE nullif(current_setting('swubase.melee_event',true),'') IS NULL
     OR event=current_setting('swubase.melee_event',true)
), events AS (
  SELECT id, melee_id, count(*) OVER w AS copies, row_number() OVER w AS choice
  FROM tournament WHERE imported AND melee_id IN (SELECT event FROM scope)
  WINDOW w AS (PARTITION BY melee_id)
), decks AS (
  SELECT d.tournament_id, d.deck_id, d.melee_player_username AS label,
         d.melee_decklist_guid AS stored_deck,
         lower(d.melee_decklist_guid) AS deck, count(*) OVER w AS copies, row_number() OVER w AS choice
  FROM tournament_deck d JOIN tournament t ON t.id=d.tournament_id
  WHERE t.imported AND d.melee_decklist_guid IS NOT NULL
    AND lower(d.melee_decklist_guid) IN (SELECT deck FROM scope)
  WINDOW w AS (PARTITION BY lower(d.melee_decklist_guid))
)
SELECT s.*, t.id AS tournament_id, d.deck_id, d.stored_deck, d.label,
  CASE
    WHEN t.id IS NULL THEN 'missing-event'
    WHEN t.copies<>1 THEN 'ambiguous-event'
    WHEN q.status IN ('pending','running') THEN 'active-import'
    WHEN d.deck_id IS NULL THEN 'missing-deck'
    WHEN d.copies<>1 THEN 'duplicate-deck'
    WHEN d.tournament_id<>t.id THEN 'changed-event'
    WHEN nullif(btrim(d.label),'') IS NULL THEN 'missing-label'
    WHEN owner.id IS NOT NULL THEN 'conflict'
    WHEN a.id IS NOT NULL AND NOT a.conflicted AND a.melee_tournament_id=s.event
      AND a.entrant_id=s.entrant AND l.decklist_guid=d.stored_deck THEN
      CASE WHEN a.player_id IS NULL THEN 'unresolved-existing'
           WHEN a.player_id=p.id THEN 'identical'
           ELSE 'conflict' END
    WHEN l.deck_id IS NOT NULL OR entrant.id IS NOT NULL THEN 'conflict'
    WHEN NOT s.direct THEN 'review'
    ELSE 'new'
  END AS outcome
FROM scope s
LEFT JOIN events t ON t.melee_id=s.event AND t.choice=1
LEFT JOIN tournament_import q ON q.tournament_id=t.id
LEFT JOIN decks d ON d.deck=s.deck AND d.choice=1
LEFT JOIN melee_player p ON p.melee_user_id=s.guid
LEFT JOIN melee_appearance_deck l ON l.tournament_id=t.id AND l.deck_id=d.deck_id
LEFT JOIN melee_appearance a ON a.id=l.appearance_id
LEFT JOIN melee_appearance entrant ON entrant.tournament_id=t.id AND entrant.entrant_id=s.entrant
LEFT JOIN LATERAL (
  SELECT id FROM melee_appearance other
  WHERE other.tournament_id=t.id AND other.player_id=p.id AND other.id IS DISTINCT FROM a.id
  LIMIT 1
) owner ON true;

CREATE TEMP VIEW outcome_summary AS
SELECT json_build_object(
  'records',sum(n)::int, 'labelDifferences',sum(different)::int,
  'outcomes',json_object_agg(outcome,n)
) AS summary FROM (
 SELECT outcome, count(*) n, count(*) FILTER(
   WHERE outcome IN ('new','identical','unresolved-existing','review','conflict')
     AND lower(btrim(label))<>lower(username)
 ) different
 FROM classified GROUP BY outcome
) c;
