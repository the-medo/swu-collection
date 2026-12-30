-- The digest and one-based JSONL line identify the evidence without copying names
-- or external IDs into the recovery journal. Keep tombstones across tournament clears.
CREATE TEMP VIEW checked AS
SELECT c.*, j.appearance_id, j.reverted_at IS NOT NULL AS reverted,
  coalesce(c.direct AND c.outcome='identical' AND j.reverted_at IS NULL
    AND a.id=j.appearance_id AND a.tournament_id=c.tournament_id
    AND a.original_label=c.label AND a.observed_at=c.observed
    AND l.decklist_guid=c.stored_deck AND n.first_seen=c.observed AND n.last_seen=c.observed
    -- Even an update which kept identical values transfers ownership to newer capture.
    AND a.xmin::text=j.applied_xid AND l.xmin::text=j.applied_xid AND n.xmin::text=j.applied_xid
    AND NOT EXISTS (SELECT FROM melee_appearance_match m WHERE m.appearance_id=a.id)
    AND NOT EXISTS (SELECT FROM melee_appearance_deck d WHERE d.appearance_id=a.id AND d.deck_id<>l.deck_id)
    AND NOT EXISTS (SELECT FROM melee_name_observation o WHERE o.appearance_id=a.id AND o.id<>n.id),
    false) AS recoverable
FROM classified c
LEFT JOIN melee_backfill_entry j
  ON j.digest=current_setting('swubase.melee_digest') AND j.line=c.line
LEFT JOIN melee_appearance a ON a.id=j.appearance_id
LEFT JOIN melee_appearance_deck l
  ON l.appearance_id=a.id AND l.deck_id=c.deck_id AND l.tournament_id=c.tournament_id
LEFT JOIN melee_name_observation n ON n.appearance_id=a.id AND n.source='details'
  AND n.username=c.username AND n.display_name IS NULL;
