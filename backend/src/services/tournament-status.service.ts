import { MatchStatus, Prisma, TournamentStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';

export async function synchronizeTournamentStatuses(now = new Date()) {
  const tournaments = await prisma.tournament.findMany({
    where: {
      status: {
        in: [
          TournamentStatus.PUBLISHED,
          TournamentStatus.REGISTRATION_CLOSED,
          TournamentStatus.ONGOING,
        ],
      },
    },
    include: {
      fixtures: {
        include: {
          rounds: {
            include: { matches: { select: { status: true, isBye: true } } },
          },
        },
      },
    },
  });

  let updatedCount = 0;
  for (const tournament of tournaments) {
    let nextStatus: TournamentStatus | null = null;

    const playableMatches = tournament.fixtures
      .flatMap((fixture) => fixture.rounds)
      .flatMap((round) => round.matches)
      .filter((match) => !match.isBye);

    if (
      playableMatches.length > 0 &&
      playableMatches.every((match) => match.status === MatchStatus.COMPLETED)
    ) {
      nextStatus = TournamentStatus.COMPLETED;
    } else if (now > tournament.endDate) {
      nextStatus = TournamentStatus.COMPLETED;
    } else if (now >= tournament.startDate) {
      nextStatus = TournamentStatus.ONGOING;
    }

    if (!nextStatus || nextStatus === tournament.status) continue;

    if (nextStatus === TournamentStatus.COMPLETED && tournament.status === TournamentStatus.ONGOING) {
      const playableMatches = tournament.fixtures
        .flatMap((fixture) => fixture.rounds)
        .flatMap((round) => round.matches)
        .filter((match) => !match.isBye);

      if (playableMatches.length > 0 && now <= tournament.endDate && playableMatches.some((match) => match.status !== MatchStatus.COMPLETED)) {
        continue;
      }
    }

    await prisma.tournament.update({
      where: { id: tournament.id },
      data: { status: nextStatus },
    });
    updatedCount += 1;
  }

  return { updatedCount };
}

export async function synchronizeTournamentStatus(tournamentId: string, now = new Date()) {
  const tournament = await prisma.tournament.findUnique({
    where: { id: tournamentId },
    include: {
      fixtures: {
        include: {
          rounds: { include: { matches: { select: { status: true, isBye: true } } } },
        },
      },
    },
  });
  if (!tournament) return null;
  if (
    tournament.status === TournamentStatus.DRAFT ||
    tournament.status === TournamentStatus.CANCELLED ||
    tournament.status === TournamentStatus.COMPLETED
  ) {
    return tournament.status;
  }

  if (now > tournament.endDate) {
    await prisma.tournament.update({ where: { id: tournamentId }, data: { status: TournamentStatus.COMPLETED } });
    return TournamentStatus.COMPLETED;
  }

  if (now >= tournament.startDate && tournament.status !== TournamentStatus.ONGOING) {
    await prisma.tournament.update({ where: { id: tournamentId }, data: { status: TournamentStatus.ONGOING } });
    return TournamentStatus.ONGOING;
  }

  const playableMatches = tournament.fixtures
    .flatMap((fixture) => fixture.rounds)
    .flatMap((round) => round.matches)
    .filter((match) => !match.isBye);
  if (playableMatches.length > 0 && playableMatches.every((match) => match.status === MatchStatus.COMPLETED)) {
    await prisma.tournament.update({ where: { id: tournamentId }, data: { status: TournamentStatus.COMPLETED } });
    return TournamentStatus.COMPLETED;
  }

  return tournament.status;
}
