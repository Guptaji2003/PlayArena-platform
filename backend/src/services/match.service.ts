import { AuditAction, MatchStatus, NotificationType, Prisma, RegistrationStatus, Role, TournamentStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { AppError } from '../utils/appError';
import { createNotificationTx } from './notification.service';
import { createAuditLogTx } from './audit.service';
import { getPointsStrategy, LeaderboardMatch, PointsEntry } from './points-strategy';
import { normalizeFixtureFormat } from './fixture-strategies';
import { synchronizeTournamentStatus } from './tournament-status.service';

export interface MatchResultInput {
  participantAScore: number;
  participantBScore: number;
  isDraw?: boolean;
  tieBreakerWinnerId?: string;
  complete?: boolean;
  overrideCompleted?: boolean;
}

export interface LeaderboardEntry {
  rank: number;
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

function assertOwnerOrAdmin(organizerId: string, requester: { id: string; role: Role }) {
  if (requester.role !== Role.ADMIN && requester.id !== organizerId) {
    throw new AppError(403, 'Only the tournament organizer or an administrator can manage matches.', 'FORBIDDEN');
  }
}

function normalizeFormat(format: string): 'ROUND_ROBIN' | 'KNOCKOUT' | 'DOUBLE_ELIMINATION' | 'GROUP_KNOCKOUT' {
  try {
    return normalizeFixtureFormat(format);
  } catch (error) {
    throw new AppError(400, error instanceof Error ? error.message : 'Unsupported tournament format.', 'UNSUPPORTED_FORMAT');
  }
}

const matchInclude = {
  round: true,
  fixture: { include: { tournament: true } },
  participantA: {
    include: {
      player: { select: { id: true, name: true, email: true } },
      team: { select: { id: true, name: true } },
    },
  },
  participantB: {
    include: {
      player: { select: { id: true, name: true, email: true } },
      team: { select: { id: true, name: true } },
    },
  },
  winnerRegistration: true,
} as const;

function participantName(match: { participantAName: string | null; participantBName: string | null }, participantId: string, side: 'A' | 'B') {
  return side === 'A' ? match.participantAName : match.participantBName;
}

export async function listTournamentMatches(tournamentId: string, requester?: { id: string; role: Role }) {
  const tournament = await prisma.tournament.findUnique({
    where: { id: tournamentId },
    select: { id: true, status: true, organizerId: true },
  });
  if (!tournament) throw new AppError(404, 'Tournament not found.', 'TOURNAMENT_NOT_FOUND');

  const isOwnerOrAdmin = requester?.role === Role.ADMIN || requester?.id === tournament.organizerId;
  if (tournament.status === TournamentStatus.DRAFT && !isOwnerOrAdmin) {
    throw new AppError(403, 'Matches are not available for this tournament.', 'FORBIDDEN');
  }

  const fixture = await prisma.fixture.findUnique({
    where: { tournamentId },
    include: {
      rounds: {
        orderBy: { roundNumber: 'asc' },
        include: {
          matches: {
            orderBy: { matchNumber: 'asc' },
            include: matchInclude,
          },
        },
      },
    },
  });
  if (!fixture) throw new AppError(404, 'No fixtures have been generated.', 'FIXTURE_NOT_FOUND');
  if (fixture.status === 'DRAFT' && !isOwnerOrAdmin) {
    throw new AppError(403, 'Matches for this tournament have not been published yet.', 'FORBIDDEN');
  }
  return fixture;
}

export async function getMatch(matchId: string) {
  const match = await prisma.match.findUnique({ where: { id: matchId }, include: matchInclude });
  if (!match) throw new AppError(404, 'Match not found.', 'MATCH_NOT_FOUND');
  return match;
}

export async function updateMatchResult(matchId: string, requester: { id: string; role: Role }, input: MatchResultInput) {
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "matches" WHERE id = ${matchId} FOR UPDATE`;

    const match = await tx.match.findUnique({
      where: { id: matchId },
      include: { fixture: { include: { tournament: true } }, round: true },
    });
    if (!match) throw new AppError(404, 'Match not found.', 'MATCH_NOT_FOUND');

    assertOwnerOrAdmin(match.fixture.tournament.organizerId, requester);
    if (match.isBye) throw new AppError(409, 'BYE matches cannot receive results.', 'BYE_MATCH');
    if (!match.participantAId || !match.participantBId) {
      throw new AppError(409, 'Both participants must be valid before submitting a result.', 'INVALID_PARTICIPANTS');
    }
    if (match.status === MatchStatus.CANCELLED) {
      throw new AppError(409, 'Cancelled matches cannot receive results.', 'MATCH_CANCELLED');
    }

    if (!Number.isInteger(input.participantAScore) || !Number.isInteger(input.participantBScore) ||
        input.participantAScore < 0 || input.participantBScore < 0) {
      throw new AppError(400, 'Scores must be non-negative integers.', 'INVALID_SCORE');
    }

    const format = normalizeFormat(match.fixture.format);
    const scoresEqual = input.participantAScore === input.participantBScore;
    let winnerId: string | null = null;

    if (scoresEqual) {
      if (format === 'KNOCKOUT') {
        if (!input.tieBreakerWinnerId) {
          throw new AppError(400, 'A tie-break winner is required for knockout matches.', 'TIE_BREAK_REQUIRED');
        }
        if (![match.participantAId, match.participantBId].includes(input.tieBreakerWinnerId)) {
          throw new AppError(400, 'Tie-break winner must be one of the match participants.', 'INVALID_WINNER');
        }
        winnerId = input.tieBreakerWinnerId;
      } else {
        if (input.isDraw === false) {
          throw new AppError(400, 'Equal scores must be recorded as a draw.', 'INVALID_DRAW');
        }
      }
    } else {
      winnerId = input.participantAScore > input.participantBScore
        ? match.participantAId
        : match.participantBId;
    }

    if (match.status === MatchStatus.COMPLETED && !input.overrideCompleted) {
      const unchanged = match.participantAScore === input.participantAScore &&
        match.participantBScore === input.participantBScore &&
        match.winnerRegistrationId === winnerId;
      if (unchanged) {
        return tx.match.findUnique({ where: { id: matchId }, include: matchInclude });
      }
      throw new AppError(409, 'Completed matches require explicit organizer override.', 'COMPLETED_MATCH_MODIFICATION');
    }

    const complete = input.complete !== false;
    const status = complete ? MatchStatus.COMPLETED : MatchStatus.LIVE;

    const updated = await tx.match.update({
      where: { id: matchId },
      data: {
        participantAScore: input.participantAScore,
        participantBScore: input.participantBScore,
        isDraw: format === 'ROUND_ROBIN' && scoresEqual,
        winnerRegistrationId: winnerId,
        status,
        resultRecordedAt: complete ? new Date() : null,
      },
      include: matchInclude,
    });

    for (const participantId of [match.participantAId, match.participantBId]) {
      const registration = await tx.registration.findUnique({
        where: { id: participantId },
        select: { playerId: true, team: { select: { captainId: true } } },
      });
      const recipientId = registration?.playerId || registration?.team?.captainId;
      if (recipientId) {
        await createNotificationTx(tx, {
          userId: recipientId,
          type: complete ? NotificationType.MATCH_COMPLETED : NotificationType.MATCH_RESULT_UPDATED,
          title: complete ? 'Match completed' : 'Match result updated',
          message: `Result: ${input.participantAScore}-${input.participantBScore} for match ${match.matchNumber}.`,
          relatedEntityId: matchId,
          dedupeKey: complete
            ? `match-completed:${matchId}:${input.participantAScore}-${input.participantBScore}`
            : `match-result:${matchId}:${input.participantAScore}-${input.participantBScore}`,
        });
      }
    }

    if (complete && (format === 'KNOCKOUT' || format === 'DOUBLE_ELIMINATION' || format === 'GROUP_KNOCKOUT') && winnerId && match.nextMatchId) {
      await tx.match.update({
        where: { id: match.nextMatchId },
        data: match.nextMatchSlot === 'A' || match.nextMatchSlot === '1'
          ? { participantAId: winnerId, participantAName: winnerId === match.participantAId ? match.participantAName : match.participantBName }
          : { participantBId: winnerId, participantBName: winnerId === match.participantAId ? match.participantAName : match.participantBName },
      });
    }

    if (complete && format === 'GROUP_KNOCKOUT') {
      const fixture = await tx.fixture.findUnique({
        where: { id: match.fixtureId },
        include: {
          tournament: true,
          rounds: {
            include: { matches: true },
            orderBy: { roundNumber: 'asc' },
          },
        },
      });
      if (fixture?.groupCount && fixture.qualifiersPerGroup) {
        const groupRounds = fixture.rounds.filter((round) => Boolean(round.groupName));
        const groupMatches = groupRounds.flatMap((round) => round.matches);
        const allComplete = groupMatches.every((groupMatch) =>
          groupMatch.isBye || groupMatch.status === MatchStatus.COMPLETED
        );

        if (allComplete && groupMatches.some((groupMatch) => !groupMatch.isBye)) {
          const standings = new Map<string, Array<{ id: string; name: string; points: number; difference: number; for: number }>>();

          for (const groupMatch of groupMatches) {
            if (groupMatch.isBye || !groupMatch.groupName || !groupMatch.participantAId || !groupMatch.participantBId) continue;
            if (!standings.has(groupMatch.groupName)) standings.set(groupMatch.groupName, []);
            const group = standings.get(groupMatch.groupName)!;

            for (const [participantId, name] of [
              [groupMatch.participantAId, groupMatch.participantAName || 'Participant A'],
              [groupMatch.participantBId, groupMatch.participantBName || 'Participant B'],
            ] as Array<[string, string]>) {
              if (!group.some((entry) => entry.id === participantId)) {
                group.push({ id: participantId, name, points: 0, difference: 0, for: 0 });
              }
            }

            const scoreA = groupMatch.participantAScore ?? 0;
            const scoreB = groupMatch.participantBScore ?? 0;
            const entryA = group.find((entry) => entry.id === groupMatch.participantAId)!;
            const entryB = group.find((entry) => entry.id === groupMatch.participantBId)!;
            entryA.for += scoreA;
            entryB.for += scoreB;
            entryA.difference += scoreA - scoreB;
            entryB.difference += scoreB - scoreA;
            if (groupMatch.isDraw) {
              entryA.points += fixture.tournament?.leaderboardDrawPoints ?? 1;
              entryB.points += fixture.tournament?.leaderboardDrawPoints ?? 1;
            } else if (scoreA > scoreB) {
              entryA.points += fixture.tournament?.leaderboardWinPoints ?? 3;
            } else if (scoreB > scoreA) {
              entryB.points += fixture.tournament?.leaderboardWinPoints ?? 3;
            }
          }

          const qualified: Array<{ id: string; name: string }> = [];
          for (const groupName of [...standings.keys()].sort()) {
            const ranked = standings.get(groupName)!;
            ranked.sort((a, b) => b.points - a.points || b.difference - a.difference || b.for - a.for || a.name.localeCompare(b.name));
            qualified.push(...ranked.slice(0, fixture.qualifiersPerGroup).map((entry) => ({ id: entry.id, name: entry.name })));
          }

          const knockoutRound = fixture.rounds.find((round) => round.bracketType === 'WINNERS');
          if (knockoutRound) {
            const matches = [...knockoutRound.matches].sort((a, b) => a.matchNumber - b.matchNumber);
            for (let index = 0; index < matches.length; index += 1) {
              const a = qualified[index];
              const b = qualified[qualified.length - 1 - index];
              await tx.match.update({
                where: { id: matches[index].id },
                data: {
                  participantAId: a?.id || null,
                  participantAName: a?.name || null,
                  participantBId: b?.id || null,
                  participantBName: b?.name || null,
                },
              });
            }
          }
        }
      }
    }

    if (complete && format === 'DOUBLE_ELIMINATION' && winnerId && match.loserNextMatchId) {
      const loserId = winnerId === match.participantAId ? match.participantBId : match.participantAId;
      if (loserId) {
        await tx.match.update({
          where: { id: match.loserNextMatchId },
          data: match.loserNextMatchSlot === 'A' || match.loserNextMatchSlot === '1'
            ? { participantAId: loserId, participantAName: loserId === match.participantAId ? match.participantAName : match.participantBName }
            : { participantBId: loserId, participantBName: loserId === match.participantAId ? match.participantAName : match.participantBName },
        });
      }
    }

    await createAuditLogTx(tx, {
      actorId: requester.id,
      action: complete ? AuditAction.MATCH_COMPLETED : AuditAction.MATCH_RESULT_UPDATED,
      entityType: 'Match',
      entityId: matchId,
      details: { participantAScore: input.participantAScore, participantBScore: input.participantBScore, winnerRegistrationId: winnerId, complete },
    });
    return updated;
  });

  if (result) {
    await synchronizeTournamentStatus(result.fixture.tournamentId).catch(() => undefined);
  }
  return result;
}

export async function updateMatchStatus(matchId: string, requester: { id: string; role: Role }, status: MatchStatus) {
  return prisma.$transaction(async (tx) => {
    const match = await tx.match.findUnique({
      where: { id: matchId },
      include: { fixture: { include: { tournament: true } } },
    });
    if (!match) throw new AppError(404, 'Match not found.', 'MATCH_NOT_FOUND');
    assertOwnerOrAdmin(match.fixture.tournament.organizerId, requester);

    if (match.isBye) throw new AppError(409, 'BYE matches cannot change status.', 'BYE_MATCH');
    if (match.status === MatchStatus.COMPLETED && status !== MatchStatus.COMPLETED) {
      throw new AppError(409, 'A completed match cannot change status without updating the result.', 'COMPLETED_MATCH_MODIFICATION');
    }

    if (status === MatchStatus.COMPLETED) {
      throw new AppError(400, 'Use the match result API to complete a match.', 'RESULT_REQUIRED');
    }

    if (status === MatchStatus.CANCELLED) {
      const cancelled = await tx.match.update({
        where: { id: matchId },
        data: {
          status,
          winnerRegistrationId: null,
          participantAScore: null,
          participantBScore: null,
          isDraw: false,
          resultRecordedAt: null,
        },
        include: matchInclude,
      });
      for (const participantId of [match.participantAId, match.participantBId]) {
        if (!participantId) continue;
        const registration = await tx.registration.findUnique({
          where: { id: participantId },
          select: { playerId: true, team: { select: { captainId: true } } },
        });
        const recipientId = registration?.playerId || registration?.team?.captainId;
        if (recipientId) {
          await createNotificationTx(tx, {
            userId: recipientId,
            type: NotificationType.MATCH_CANCELLED,
            title: 'Match cancelled',
            message: `Match ${match.matchNumber} has been cancelled.`,
            relatedEntityId: matchId,
            dedupeKey: `match-cancelled:${matchId}`,
          });
        }
      }
      await createAuditLogTx(tx, {
        actorId: requester.id,
        action: AuditAction.MATCH_STATUS_UPDATED,
        entityType: 'Match',
        entityId: matchId,
        details: { status: MatchStatus.CANCELLED },
      });
      return cancelled;
    }

    if (status === MatchStatus.POSTPONED) {
      const postponed = await tx.match.update({ where: { id: matchId }, data: { status }, include: matchInclude });
      for (const participantId of [match.participantAId, match.participantBId]) {
        if (!participantId) continue;
        const registration = await tx.registration.findUnique({
          where: { id: participantId },
          select: { playerId: true, team: { select: { captainId: true } } },
        });
        const recipientId = registration?.playerId || registration?.team?.captainId;
        if (recipientId) {
          await createNotificationTx(tx, {
            userId: recipientId,
            type: NotificationType.MATCH_POSTPONED,
            title: 'Match postponed',
            message: `Match ${match.matchNumber} has been postponed.`,
            relatedEntityId: matchId,
            dedupeKey: `match-postponed:${matchId}`,
          });
        }
      }
      await createAuditLogTx(tx, {
        actorId: requester.id,
        action: AuditAction.MATCH_STATUS_UPDATED,
        entityType: 'Match',
        entityId: matchId,
        details: { status: MatchStatus.POSTPONED },
      });
      return postponed;
    }

    const controllableStatuses: MatchStatus[] = [
      MatchStatus.SCHEDULED,
      MatchStatus.LIVE,
      MatchStatus.POSTPONED,
      MatchStatus.CANCELLED,
    ];
    if (!controllableStatuses.includes(status)) {
      throw new AppError(400, 'Invalid match status.', 'INVALID_MATCH_STATUS');
    }

    return tx.match.update({ where: { id: matchId }, data: { status }, include: matchInclude });
  });
}

export async function calculateLeaderboard(tournamentId: string): Promise<LeaderboardEntry[]> {
  const tournament = await prisma.tournament.findUnique({
    where: { id: tournamentId },
    include: {
      fixtures: {
        include: {
          rounds: {
            include: {
              matches: {
                where: { status: MatchStatus.COMPLETED, isBye: false },
                select: {
                  participantAId: true,
                  participantBId: true,
                  participantAScore: true,
                  participantBScore: true,
                  isDraw: true,
                  participantAName: true,
                  participantBName: true,
                },
              },
            },
          },
        },
      },
      registrations: {
        where: { status: RegistrationStatus.CONFIRMED },
        include: {
          player: { select: { id: true, name: true } },
          team: { select: { id: true, name: true } },
        },
      },
    },
  });
  if (!tournament) throw new AppError(404, 'Tournament not found.', 'TOURNAMENT_NOT_FOUND');

  const fixture = tournament.fixtures[0];
  if (!fixture) return [];
  if (normalizeFormat(fixture.format) !== 'ROUND_ROBIN') {
    throw new AppError(400, 'Leaderboard is available only for round robin tournaments.', 'LEADERBOARD_NOT_SUPPORTED');
  }

  const participantNames = new Map<string, string>();
  for (const registration of tournament.registrations) {
    const name = tournament.registrationType === 'INDIVIDUAL'
      ? registration.player?.name
      : registration.team?.name;
    if (name) participantNames.set(registration.id, name);
  }

  const pointsStrategy = getPointsStrategy(
    tournament.leaderboardWinPoints,
    tournament.leaderboardDrawPoints,
    tournament.leaderboardLossPoints
  );
  const entries = new Map<string, LeaderboardEntry>();
  for (const participantId of participantNames.keys()) {
    entries.set(participantId, {
      rank: 0,
      participantId,
      participantName: participantNames.get(participantId)!,
      matchesPlayed: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      points: 0,
      scoresFor: 0,
      scoresAgainst: 0,
      scoreDifference: 0,
    });
  }

  const completedMatches = fixture.rounds.flatMap((round) => round.matches);
  for (const match of completedMatches) {
    if (!match.participantAId || !match.participantBId || match.participantAScore === null || match.participantBScore === null) continue;
    const a = entries.get(match.participantAId);
    const b = entries.get(match.participantBId);
    if (!a || !b) continue;

    pointsStrategy.applyMatch(
      a,
      b,
      {
        participantAId: match.participantAId,
        participantBId: match.participantBId,
        participantAScore: match.participantAScore,
        participantBScore: match.participantBScore,
        isDraw: match.isDraw,
      }
    );
  }

  const strategyMatches: LeaderboardMatch[] = completedMatches
    .filter((match) => match.participantAId && match.participantBId)
    .map((match) => ({
      participantAId: match.participantAId,
      participantBId: match.participantBId,
      participantAScore: match.participantAScore,
      participantBScore: match.participantBScore,
      isDraw: match.isDraw,
    }));

  const sorted = [...entries.values()].map((entry) => ({
    ...entry,
    scoreDifference: entry.scoresFor - entry.scoresAgainst,
  }));

  sorted.sort((a, b) => pointsStrategy.compare(a as PointsEntry, b as PointsEntry, strategyMatches));

  return sorted.map((entry, index) => ({ ...entry, rank: index + 1 }));
}
