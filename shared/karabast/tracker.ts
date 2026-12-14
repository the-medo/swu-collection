export type GameRecord = { wins: number; losses: number; draws: number };
export type SessionTracker = { today: GameRecord; deck: GameRecord | null };
