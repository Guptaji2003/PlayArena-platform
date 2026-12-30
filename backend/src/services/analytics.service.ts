import { MatchStatus, Prisma, RegistrationStatus, Role, TournamentStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { AppError } from '../utils/appError';
import { calculateLeaderboard } from './match.service';

export interface ParticipantStatistics {
  tournamentsParticipated: number;
  matchesPlayed: number;
  wins: number;
  draws: number;
  losses: number;
  points: number;
  scoresFor: number;
  scoresAgainst: number;
}

export interface TeamStatistics extends ParticipantStatistics {
  teamId: string;
  teamName: string;
  rankingHistory: Array<{ tournamentId: string; tournamentName: string; rank: number | null }>;
}

export interface MatchResultRow {
  participantAId: string | null;
  participantBId: string | null;
  participantAScore: number | null;
  participantBScore: number | null;
  isDraw: boolean;
  winnerRegistrationId: string | null;
  status: MatchStatus;
  fixture: { tournamentId: string; tournament: { leaderboardWinPoints: number; leaderboardDrawPoints: number; leaderboardLossPoints: number } };
}

function emptyParticipantStats(): ParticipantStatistics {
  return {
    tournamentsParticipated: 0,
    matchesPlayed: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    points: 0,
    scoresFor: 0,
    scoresAgainst: 0,
  };
}

function isParticipantMatch(match: MatchResultRow, registrationId: string): boolean {
  return match.participantAId === registrationId || match.participantBId === registrationId;
}

export function calculateParticipantStats(
  registrationIds: Set<string>,
  tournamentIds: Set<string>,
  matches: MatchResultRow[]
): ParticipantStatistics {
  const stats = emptyParticipantStats();
  stats.tournamentsParticipated = tournamentIds.size;

  for (const match of matches) {
    if (match.status !== MatchStatus.COMPLETED) continue;

    const isA = match.participantAId !== null && registrationIds.has(match.participantAId);
    const isB = match.participantBId !== null && registrationIds.has(match.participantBId);
    if (!isA && !isB) continue;

    stats.matchesPlayed += 1;
    const ownScore = isA ? match.participantAScore : match.participantBScore;
    const opponentScore = isA ? match.participantBScore : match.participantAScore;
    if (ownScore === null || opponentScore === null) continue;

    stats.scoresFor += ownScore;
    stats.scoresAgainst += opponentScore;

    const participantId = isA ? match.participantAId : match.participantBId;

    if (match.isDraw) {
      stats.draws += 1;
      stats.points += match.fixture.tournament.leaderboardDrawPoints;
    } else if (match.winnerRegistrationId !== null) {
      if (match.winnerRegistrationId === participantId) {
        stats.wins += 1;
        stats.points += match.fixture.tournament.leaderboardWinPoints;
      } else {
        stats.losses += 1;
        stats.points += match.fixture.tournament.leaderboardLossPoints;
      }
    } else if (ownScore > opponentScore) {
      stats.wins += 1;
      stats.points += match.fixture.tournament.leaderboardWinPoints;
    } else if (ownScore < opponentScore) {
      stats.losses += 1;
      stats.points += match.fixture.tournament.leaderboardLossPoints;
    } else {
      stats.draws += 1;
      stats.points += match.fixture.tournament.leaderboardDrawPoints;
    }
  }

  return stats;
}

export async function getPlayerStatistics(userId: string) {
  const registrations = await prisma.registration.findMany({
    where: {
      OR: [
        {
          playerId: userId,
          status: { in: [RegistrationStatus.CONFIRMED, RegistrationStatus.PENDING, RegistrationStatus.WAITLISTED] },
        },
        {
          status: RegistrationStatus.CONFIRMED,
          team: {
            OR: [
              { captainId: userId },
              { members: { some: { playerId: userId } } },
            ],
          },
        },
      ],
    },
    select: { id: true, tournamentId: true },
  });

  const registrationIds = new Set(registrations.map((registration) => registration.id));
  const tournamentIds = new Set(registrations.map((registration) => registration.tournamentId));

  if (registrationIds.size === 0) return emptyParticipantStats();

  const matches = await prisma.match.findMany({
    where: {
      status: MatchStatus.COMPLETED,
      OR: [
        { participantAId: { in: [...registrationIds] } },
        { participantBId: { in: [...registrationIds] } },
      ],
    },
    select: {
      participantAId: true,
      participantBId: true,
      participantAScore: true,
      participantBScore: true,
      isDraw: true,
      winnerRegistrationId: true,
      status: true,
      fixture: {
        select: {
          tournamentId: true,
          tournament: {
            select: {
              leaderboardWinPoints: true,
              leaderboardDrawPoints: true,
              leaderboardLossPoints: true,
            },
          },
        },
      },
    },
  }) as MatchResultRow[];

  return calculateParticipantStats(registrationIds, tournamentIds, matches);
}

export async function getTeamStatistics(teamId: string) {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: { id: true, name: true },
  });
  if (!team) throw new AppError(404, 'Team not found.', 'TEAM_NOT_FOUND');

  const registrations = await prisma.registration.findMany({
    where: {
      teamId,
      status: { in: [RegistrationStatus.CONFIRMED, RegistrationStatus.PENDING, RegistrationStatus.WAITLISTED] },
    },
    select: { id: true, tournamentId: true, tournament: { select: { id: true, name: true } } },
  });

  const registrationIds = new Set(registrations.map((registration) => registration.id));
  const tournamentIds = new Set(registrations.map((registration) => registration.tournamentId));

  if (registrationIds.size === 0) {
    return { teamId: team.id, teamName: team.name, ...emptyParticipantStats(), rankingHistory: [] } as TeamStatistics;
  }

  const matches = await prisma.match.findMany({
    where: {
      status: MatchStatus.COMPLETED,
      OR: [
        { participantAId: { in: [...registrationIds] } },
        { participantBId: { in: [...registrationIds] } },
      ],
    },
    select: {
      participantAId: true,
      participantBId: true,
      participantAScore: true,
      participantBScore: true,
      isDraw: true,
      winnerRegistrationId: true,
      status: true,
      fixture: {
        select: {
          tournamentId: true,
          tournament: {
            select: {
              leaderboardWinPoints: true,
              leaderboardDrawPoints: true,
              leaderboardLossPoints: true,
            },
          },
        },
      },
    },
  }) as MatchResultRow[];

  const stats = calculateParticipantStats(registrationIds, tournamentIds, matches);
  const leaderboardCache = new Map<string, Awaited<ReturnType<typeof calculateLeaderboard>>>();
  const rankingHistory = await Promise.all(
    registrations.map(async (registration) => {
      let entries = leaderboardCache.get(registration.tournament.id);
      if (!entries) {
        try {
          entries = await calculateLeaderboard(registration.tournament.id);
        } catch {
          entries = [];
        }
        leaderboardCache.set(registration.tournament.id, entries);
      }

      const matched = entries.find((entry) => entry.participantId === registration.id);
      return {
        tournamentId: registration.tournament.id,
        tournamentName: registration.tournament.name,
        rank: matched ? matched.rank : null,
      };
    })
  );

  return { teamId: team.id, teamName: team.name, ...stats, rankingHistory } as TeamStatistics;
}

export async function getTournamentReport(tournamentId: string) {
  const tournament = await prisma.tournament.findUnique({
    where: { id: tournamentId },
    include: {
      registrations: {
        select: { id: true, status: true, playerId: true, teamId: true },
      },
      fixtures: {
        include: {
          rounds: {
            include: { matches: { select: { status: true, isBye: true } } },
          },
        },
      },
    },
  });
  if (!tournament) throw new AppError(404, 'Tournament not found.', 'TOURNAMENT_NOT_FOUND');

  const players = new Set(tournament.registrations.filter((registration) => registration.playerId).map((registration) => registration.playerId!));
  const teams = new Set(tournament.registrations.filter((registration) => registration.teamId).map((registration) => registration.teamId!));
  const allMatches = tournament.fixtures.flatMap((fixture) => fixture.rounds.flatMap((round) => round.matches));
  const playableMatches = allMatches.filter((match) => !match.isBye);

  let finalStandings: Awaited<ReturnType<typeof calculateLeaderboard>> = [];
  try {
    finalStandings = await calculateLeaderboard(tournamentId);
  } catch {
    finalStandings = [];
  }

  return {
    tournamentId: tournament.id,
    tournamentName: tournament.name,
    sport: tournament.sport,
    status: tournament.status,
    totalRegistrations: tournament.registrations.length,
    confirmedRegistrations: tournament.registrations.filter((registration) => registration.status === RegistrationStatus.CONFIRMED).length,
    participatingPlayers: players.size,
    participatingTeams: teams.size,
    completedMatches: playableMatches.filter((match) => match.status === MatchStatus.COMPLETED).length,
    scheduledMatches: playableMatches.filter((match) => match.status === MatchStatus.SCHEDULED || match.status === MatchStatus.LIVE).length,
    postponedMatches: playableMatches.filter((match) => match.status === MatchStatus.POSTPONED).length,
    cancelledMatches: playableMatches.filter((match) => match.status === MatchStatus.CANCELLED).length,
    byeMatches: allMatches.filter((match) => match.isBye).length,
    finalStandings,
  };
}

export async function getOrganizerAnalytics(organizerId: string, requesterRole: Role, filters: { sport?: string; status?: TournamentStatus; dateFrom?: Date; dateTo?: Date }) {
  if (requesterRole !== Role.ORGANIZER && requesterRole !== Role.ADMIN) {
    throw new AppError(403, 'Organizer analytics are restricted to organizers and administrators.', 'FORBIDDEN');
  }

  const where: Prisma.TournamentWhereInput = requesterRole === Role.ADMIN ? {} : { organizerId };
  if (filters.sport) where.sport = { contains: filters.sport, mode: 'insensitive' };
  if (filters.status) where.status = filters.status;
  if (filters.dateFrom || filters.dateTo) {
    where.startDate = {
      ...(filters.dateFrom ? { gte: filters.dateFrom } : {}),
      ...(filters.dateTo ? { lte: filters.dateTo } : {}),
    };
  }

  const tournaments = await prisma.tournament.findMany({
    where,
    select: {
      id: true,
      name: true,
      sport: true,
      status: true,
      startDate: true,
      endDate: true,
      registrations: { select: { id: true, status: true, playerId: true, teamId: true } },
      fixtures: { select: { id: true, rounds: { select: { matches: { select: { status: true, isBye: true } } } } } },
    },
    orderBy: { startDate: 'desc' },
  });

  return tournaments.map((tournament) => {
    const matches = tournament.fixtures.flatMap((fixture) => fixture.rounds.flatMap((round) => round.matches));
    const playable = matches.filter((match) => !match.isBye);
    return {
      tournamentId: tournament.id,
      name: tournament.name,
      sport: tournament.sport,
      status: tournament.status,
      startDate: tournament.startDate,
      endDate: tournament.endDate,
      registrations: tournament.registrations.length,
      confirmedRegistrations: tournament.registrations.filter((registration) => registration.status === RegistrationStatus.CONFIRMED).length,
      completedMatches: playable.filter((match) => match.status === MatchStatus.COMPLETED).length,
      scheduledMatches: playable.filter((match) => match.status === MatchStatus.SCHEDULED || match.status === MatchStatus.LIVE).length,
      cancelledMatches: playable.filter((match) => match.status === MatchStatus.CANCELLED).length,
    };
  });
}
