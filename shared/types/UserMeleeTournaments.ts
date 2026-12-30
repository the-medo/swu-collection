export type UserMeleeTournament = {
  meleeId: number;
  tournamentId: string | null;
  name: string;
  countryCode: string | null;
  type: string | null;
  typeName: string | null;
  date: string;
  format: string | null;
  formatId: number;
  attendance: number;
  placement: number | null;
  record: string | null;
  completed: boolean;
  topEight: boolean;
  dayTwo: boolean;
  major: boolean;
  dayTwoEligible: boolean;
  dayTwoCutoffKnown: boolean;
  deck: {
    id: string;
    name: string;
    leaderId: string | null;
    leaderId2: string | null;
    baseId: string | null;
    hasDecklist: boolean | null;
  } | null;
  meleeDecklistId: number | null;
  meleeDecklistName: string | null;
};

export type BestMajorFinish = {
  tournamentId: string;
  name: string;
  placement: number;
  attendance: number;
  date: string;
};

export type UserMeleeTournamentStats = {
  topEights: number;
  pqOpenTotal: number;
  dayTwos: number;
  majorTotal: number;
  unknownDayTwoCutoffs: number;
  bestMajorFinishes: BestMajorFinish[];
};

export type UserMeleeTournamentsResponse = {
  connected: boolean;
  lastRefreshedAt: string | null;
  nextRefreshAt: string | null;
  tournaments: UserMeleeTournament[];
  stats: UserMeleeTournamentStats;
};
