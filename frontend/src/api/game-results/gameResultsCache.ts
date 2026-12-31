const GAME_RESULTS_LAST_UPDATED_KEY = 'game-results-last-updated';

// A new scope forces a fresh read of historic results, including linked deck
// metadata and team replay access, even if the result timestamp did not change.
export function gameResultsStorageScope(userId: string, teamId?: string) {
  return JSON.stringify(['v2', userId, teamId ?? null]);
}

interface GameResultsCursor {
  from: string;
  updated: string;
  accessRevision?: string;
}
interface GameResultsLastUpdated {
  [scopeId: string]: GameResultsCursor | string;
}

// A wider start date must fetch the missing history, including ranges ending today.
export function gameResultsSyncStart(
  cursor: GameResultsCursor | string | undefined,
  from: string,
  accessRevision?: string,
) {
  return cursor &&
    typeof cursor !== 'string' &&
    cursor.accessRevision === accessRevision &&
    cursor.from <= from
    ? cursor.updated
    : from;
}

export function getGameResultsLastUpdatedFromStorage(): GameResultsLastUpdated {
  try {
    const stored = localStorage.getItem(GAME_RESULTS_LAST_UPDATED_KEY);
    return stored ? (JSON.parse(stored) as GameResultsLastUpdated) : {};
  } catch {
    return {};
  }
}

export function setGameResultsLastUpdatedInStorage(
  scopeId: string,
  from: string,
  datetime: string,
  accessRevision?: string,
): void {
  try {
    const current = getGameResultsLastUpdatedFromStorage();
    const previous = current[scopeId];
    const earliest =
      previous &&
      typeof previous !== 'string' &&
      previous.accessRevision === accessRevision &&
      previous.from < from
        ? previous.from
        : from;
    current[scopeId] = { from: earliest, updated: datetime, accessRevision };
    localStorage.setItem(GAME_RESULTS_LAST_UPDATED_KEY, JSON.stringify(current));
  } catch {
    // Ignore storage errors
  }
}

export function clearGameResultsLastUpdatedInStorage(scopeId: string): void {
  try {
    const current = getGameResultsLastUpdatedFromStorage();

    if (!(scopeId in current)) {
      return;
    }

    delete current[scopeId];

    if (Object.keys(current).length === 0) {
      localStorage.removeItem(GAME_RESULTS_LAST_UPDATED_KEY);
      return;
    }

    localStorage.setItem(GAME_RESULTS_LAST_UPDATED_KEY, JSON.stringify(current));
  } catch {
    // Ignore storage errors
  }
}
