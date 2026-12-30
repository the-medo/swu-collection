type Candidate = {
  id: string;
  name: string;
  leaderId: string | null;
  leaderId2: string | null;
  baseId: string | null;
  hasDecklist: boolean;
  username: string | null;
  placement: number | null;
  visibility: number;
  accountGuid?: string | null;
  conflicted?: boolean;
};

export function findTournamentParticipant<T extends Candidate>(
  candidates: T[],
  username: string,
  placement: number | null,
  accountGuid?: string,
) {
  const confirmed = candidates.filter(c => accountGuid && c.accountGuid === accountGuid);
  if (confirmed.length)
    return confirmed.length === 1 && !confirmed[0]!.conflicted ? confirmed[0] : undefined;
  // Only legacy rows without identity evidence can use the presentation fallback.
  // Do not discard contrary evidence to manufacture a unique name or placement.
  if (candidates.some(c => c.accountGuid || c.conflicted)) return undefined;
  const named = candidates.filter(
    candidate => candidate.username?.toLowerCase() === username.toLowerCase(),
  );
  const placed =
    placement !== null && placement > 0
      ? candidates.filter(candidate => candidate.placement === placement)
      : [];
  // Imported historical rows sometimes contain display names instead of usernames.
  // Include private candidates in the uniqueness check, but never expose their deck.
  const matching = named.length ? named : placed;
  return matching.length === 1 ? matching[0] : undefined;
}

export function findTournamentDeck(
  candidates: Candidate[],
  username: string,
  placement: number | null,
  accountGuid?: string,
) {
  const candidate = findTournamentParticipant(candidates, username, placement, accountGuid);
  if (!candidate || candidate.visibility < 1) return null;
  // Preserve existing direct links, but only use public cards for profile statistics.
  const isPublic = candidate.visibility === 1;
  return {
    id: candidate.id,
    name: candidate.name,
    leaderId: isPublic ? candidate.leaderId : null,
    leaderId2: isPublic ? candidate.leaderId2 : null,
    baseId: isPublic ? candidate.baseId : null,
    hasDecklist: isPublic ? candidate.hasDecklist : null,
  };
}
