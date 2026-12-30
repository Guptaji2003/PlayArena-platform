export interface PointsRule {
  win: number;
  draw: number;
  loss: number;
}

export interface LeaderboardMatch {
  participantAId: string | null;
  participantBId: string | null;
  participantAScore: number | null;
  participantBScore: number | null;
  isDraw: boolean;
}

export interface PointsEntry {
  participantId: string;
  participantName: string;
  matchesPlayed: number;
  wins: number;
  draws: number;
  losses: number;
  points: number;
  scoresFor: number;
  scoresAgainst: number;
  scoreDifference: number;
}

export interface IPointsStrategy {
  readonly name: string;
  applyMatch(entryA: PointsEntry, entryB: PointsEntry, match: LeaderboardMatch): void;
  compare(
    entryA: PointsEntry,
    entryB: PointsEntry,
    matches: LeaderboardMatch[]
  ): number;
}

export class StandardPointsStrategy implements IPointsStrategy {
  readonly name = 'STANDARD_POINTS';

  constructor(private readonly rules: PointsRule) {}

  applyMatch(entryA: PointsEntry, entryB: PointsEntry, match: LeaderboardMatch): void {
    if (match.participantAScore === null || match.participantBScore === null) return;

    entryA.matchesPlayed += 1;
    entryB.matchesPlayed += 1;
    entryA.scoresFor += match.participantAScore;
    entryA.scoresAgainst += match.participantBScore;
    entryB.scoresFor += match.participantBScore;
    entryB.scoresAgainst += match.participantAScore;

    if (match.isDraw || match.participantAScore === match.participantBScore) {
      entryA.draws += 1;
      entryB.draws += 1;
      entryA.points += this.rules.draw;
      entryB.points += this.rules.draw;
    } else if (match.participantAScore > match.participantBScore) {
      entryA.wins += 1;
      entryB.losses += 1;
      entryA.points += this.rules.win;
      entryB.points += this.rules.loss;
    } else {
      entryB.wins += 1;
      entryA.losses += 1;
      entryB.points += this.rules.win;
      entryA.points += this.rules.loss;
    }

    entryA.scoreDifference = entryA.scoresFor - entryA.scoresAgainst;
    entryB.scoreDifference = entryB.scoresFor - entryB.scoresAgainst;
  }

  compare(entryA: PointsEntry, entryB: PointsEntry, matches: LeaderboardMatch[]): number {
    if (entryA.points !== entryB.points) return entryB.points - entryA.points;

    const headToHead = (participantId: string, opponentId: string): number => {
      let points = 0;
      for (const match of matches) {
        if (match.participantAScore === null || match.participantBScore === null) continue;
        if (match.participantAId === participantId && match.participantBId === opponentId) {
          if (match.isDraw || match.participantAScore === match.participantBScore) points += this.rules.draw;
          else if (match.participantAScore > match.participantBScore) points += this.rules.win;
        } else if (match.participantBId === participantId && match.participantAId === opponentId) {
          if (match.isDraw || match.participantAScore === match.participantBScore) points += this.rules.draw;
          else if (match.participantBScore > match.participantAScore) points += this.rules.win;
        }
      }
      return points;
    };

    const aHeadToHead = headToHead(entryA.participantId, entryB.participantId);
    const bHeadToHead = headToHead(entryB.participantId, entryA.participantId);
    if (aHeadToHead !== bHeadToHead) return bHeadToHead - aHeadToHead;

    if (entryA.scoreDifference !== entryB.scoreDifference) {
      return entryB.scoreDifference - entryA.scoreDifference;
    }
    if (entryA.scoresFor !== entryB.scoresFor) return entryB.scoresFor - entryA.scoresFor;
    return entryA.participantName.localeCompare(entryB.participantName);
  }
}

export function getPointsStrategy(win: number, draw: number, loss: number): IPointsStrategy {
  return new StandardPointsStrategy({ win, draw, loss });
}
