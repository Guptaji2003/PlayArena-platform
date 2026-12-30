import {
  AuditAction,
  MatchStatus,
  NotificationType,
  Prisma,
  RegistrationStatus,
  RegistrationType,
  Role,
  TournamentStatus,
} from '@prisma/client';
import { prisma } from '../lib/prisma';
import { AppError } from '../utils/appError';
import { createAuditLogTx } from './audit.service';
import { FixtureParticipant, GeneratedRound } from './fixture-generator';
import { FixtureFormat, getFixtureGenerator, normalizeFixtureFormat } from './fixture-strategies';
import { createNotificationTx } from './notification.service';

export interface GenerateFixturesOptions {
  format?: string;
  confirmOverwrite?: boolean;
  matchIntervalMinutes?: number;
  venues?: string[];
}

const fixtureInclude = {
  tournament: {
    select: {
      id: true,
      name: true,
      sport: true,
      format: true,
      registrationType: true,
      startDate: true,
      endDate: true,
      venue: true,
      status: true,
      organizerId: true,
    },
  },
  rounds: {
    orderBy: { roundNumber: 'asc' },
    include: {
      matches: {
        orderBy: { matchNumber: 'asc' },
        include: {
          participantA: {
            select: {
              id: true,
              playerId: true,
              teamId: true,
              player: { select: { id: true, name: true } },
              team: { select: { id: true, name: true, captainId: true } },
            },
          },
          participantB: {
            select: {
              id: true,
              playerId: true,
              teamId: true,
              player: { select: { id: true, name: true } },
              team: { select: { id: true, name: true, captainId: true } },
            },
          },
          winnerRegistration: {
            select: {
              id: true,
              playerId: true,
              teamId: true,
              player: { select: { id: true, name: true } },
              team: { select: { id: true, name: true, captainId: true } },
            },
          },
        },
      },
    },
  },
} as const;

const registrationParticipantInclude = {
  player: { select: { id: true, name: true } },
  team: {
    select: {
      id: true,
      name: true,
      captainId: true,
      members: { select: { playerId: true } },
    },
  },
} as const;

function assertOwnerOrAdmin(organizerId: string, requester: { id: string; role: Role }) {
  if (requester.role !== Role.ADMIN && requester.id !== organizerId) {
    throw new AppError(403, 'Only the tournament organizer or an administrator can manage fixtures.', 'FORBIDDEN');
  }
}

function getParticipantPlayerIds(
  reg: Prisma.RegistrationGetPayload<{ include: typeof registrationParticipantInclude }>
): string[] {
  if (reg.registrationType === RegistrationType.INDIVIDUAL) {
    return reg.playerId ? [reg.playerId] : [];
  }
  const ids = new Set<string>();
  if (reg.team) {
    ids.add(reg.team.captainId);
    for (const m of reg.team.members) {
      ids.add(m.playerId);
    }
  }
  return Array.from(ids);
}

function extractDateAndTimeParts(date: Date): { scheduledDate: Date; startTime: string } {
  const scheduledDate = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const hours = String(date.getUTCHours()).padStart(2, '0');
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');
  return { scheduledDate, startTime: `${hours}:${minutes}` };
}

const DEFAULT_MATCH_DURATION_MINUTES = 60;

export function intervalsOverlap(
  startA: number,
  endA: number,
  startB: number,
  endB: number
): boolean {
  return startA < endB && startB < endA;
}

interface ScheduledInterval {
  startMs: number;
  endMs: number;
}

interface ScheduledSlot {
  scheduledAt: Date;
  scheduledDate: Date;
  startTime: string;
  venue: string;
}

async function computeAutoSchedules(
  tx: Prisma.TransactionClient,
  params: {
    tournamentStart: Date;
    tournamentEnd: Date;
    defaultVenue: string;
    venues?: string[];
    matchIntervalMinutes?: number;
    rounds: GeneratedRound[];
    playerIdsByRegId: Map<string, string[]>;
    excludeFixtureId?: string;
  }
): Promise<Map<string, ScheduledSlot>> {
  const result = new Map<string, ScheduledSlot>();
  const venues =
    params.venues && params.venues.length > 0
      ? params.venues.map((v) => v.trim()).filter(Boolean)
      : [params.defaultVenue.trim()];

  const playableEntries: Array<{
    roundIndex: number;
    matchIndex: number;
    playerIds: string[];
  }> = [];

  params.rounds.forEach((round, roundIndex) => {
    round.matches.forEach((match, matchIndex) => {
      if (match.isBye) return;
      const pIds: string[] = [];
      if (match.participantAId) pIds.push(...(params.playerIdsByRegId.get(match.participantAId) ?? []));
      if (match.participantBId) pIds.push(...(params.playerIdsByRegId.get(match.participantBId) ?? []));
      playableEntries.push({ roundIndex, matchIndex, playerIds: pIds });
    });
  });

  if (playableEntries.length === 0) return result;

  const windowMs = params.tournamentEnd.getTime() - params.tournamentStart.getTime();
  const preferredMinutes = params.matchIntervalMinutes ?? DEFAULT_MATCH_DURATION_MINUTES;
  const playableByRound = new Map<number, number>();
  for (const item of playableEntries) {
    playableByRound.set(item.roundIndex, (playableByRound.get(item.roundIndex) ?? 0) + 1);
  }
  let slotsNeeded = 0;
  for (const count of playableByRound.values()) {
    slotsNeeded += Math.ceil(count / venues.length);
  }

  let stepMs = preferredMinutes * 60_000;
  if (slotsNeeded > 1) {
    if (windowMs < (slotsNeeded - 1) * 60_000) {
      throw new AppError(
        400,
        'Tournament startDate and endDate window is too short to schedule all matches without venue/time conflicts.',
        'INSUFFICIENT_TOURNAMENT_TIME_WINDOW'
      );
    }
    if ((slotsNeeded - 1) * stepMs > windowMs) {
      const maxMinutesStep = Math.floor(windowMs / ((slotsNeeded - 1) * 60_000));
      stepMs = Math.max(1, maxMinutesStep) * 60_000;
    }
  }

  const existingMatchDurationMs = DEFAULT_MATCH_DURATION_MINUTES * 60_000;
  const existingMatches = await tx.match.findMany({
    where: {
      ...(params.excludeFixtureId ? { fixtureId: { not: params.excludeFixtureId } } : {}),
      isBye: false,
      status: { not: MatchStatus.CANCELLED },
      scheduledAt: {
        gte: new Date(params.tournamentStart.getTime() - existingMatchDurationMs),
        lte: new Date(params.tournamentEnd.getTime() + stepMs),
      },
    },
    include: {
      participantA: { include: registrationParticipantInclude },
      participantB: { include: registrationParticipantInclude },
    },
  });

  const bookedVenues = new Map<string, ScheduledInterval[]>();
  const bookedPlayers = new Map<string, ScheduledInterval[]>();

  for (const em of existingMatches) {
    if (!em.scheduledAt || !em.venue) continue;
    const interval: ScheduledInterval = {
      startMs: em.scheduledAt.getTime(),
      endMs: em.scheduledAt.getTime() + existingMatchDurationMs,
    };
    const venueKey = em.venue.trim().toLowerCase();
    bookedVenues.set(venueKey, [...(bookedVenues.get(venueKey) ?? []), interval]);

    if (em.participantA) {
      for (const pid of getParticipantPlayerIds(em.participantA)) {
        bookedPlayers.set(pid, [...(bookedPlayers.get(pid) ?? []), interval]);
      }
    }
    if (em.participantB) {
      for (const pid of getParticipantPlayerIds(em.participantB)) {
        bookedPlayers.set(pid, [...(bookedPlayers.get(pid) ?? []), interval]);
      }
    }
  }

  let currentRoundIndex = 0;
  let roundStartCursorMs = params.tournamentStart.getTime();
  let maxScheduledInRoundMs = roundStartCursorMs;

  for (const item of playableEntries) {
    if (item.roundIndex > currentRoundIndex) {
      currentRoundIndex = item.roundIndex;
      roundStartCursorMs = Math.min(params.tournamentEnd.getTime(), maxScheduledInRoundMs + stepMs);
      maxScheduledInRoundMs = roundStartCursorMs;
    }

    let placed: ScheduledSlot | null = null;
    for (let candidateMs = roundStartCursorMs; candidateMs <= params.tournamentEnd.getTime(); candidateMs += stepMs) {
      const candidateEndMs = candidateMs + stepMs;
      const hasPlayerConflict = item.playerIds.some((pid) =>
        (bookedPlayers.get(pid) ?? []).some((booked) =>
          intervalsOverlap(candidateMs, candidateEndMs, booked.startMs, booked.endMs)
        )
      );
      if (hasPlayerConflict) continue;

      for (const venue of venues) {
        const venueKey = venue.toLowerCase();
        const venueConflict = (bookedVenues.get(venueKey) ?? []).some((booked) =>
          intervalsOverlap(candidateMs, candidateEndMs, booked.startMs, booked.endMs)
        );
        if (!venueConflict) {
          const newInterval = { startMs: candidateMs, endMs: candidateEndMs };
          bookedVenues.set(venueKey, [...(bookedVenues.get(venueKey) ?? []), newInterval]);
          for (const pid of item.playerIds) {
            bookedPlayers.set(pid, [...(bookedPlayers.get(pid) ?? []), newInterval]);
          }
          const scheduledAt = new Date(candidateMs);
          const { scheduledDate, startTime } = extractDateAndTimeParts(scheduledAt);
          placed = { scheduledAt, scheduledDate, startTime, venue };
          if (candidateMs > maxScheduledInRoundMs) maxScheduledInRoundMs = candidateMs;
          break;
        }
      }
      if (placed) break;
    }

    if (!placed) {
      throw new AppError(
        400,
        'Unable to auto-schedule all matches without venue or participant conflicts within the tournament dates.',
        'SCHEDULE_CONFLICT_UNRESOLVABLE'
      );
    }

    result.set(`${item.roundIndex}:${item.matchIndex}`, placed);
  }

  return result;
}

export async function generateFixtures(
  tournamentId: string,
  requester: { id: string; role: Role },
  options: GenerateFixturesOptions = {}
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "tournaments" WHERE id = ${tournamentId} FOR UPDATE`;

    const tournament = await tx.tournament.findUnique({
      where: { id: tournamentId },
      include: {
        registrations: {
          where: { status: RegistrationStatus.CONFIRMED },
          include: registrationParticipantInclude,
          orderBy: { createdAt: 'asc' },
        },
        fixtures: true,
      },
    });

    if (!tournament) throw new AppError(404, 'Tournament not found.', 'TOURNAMENT_NOT_FOUND');
    assertOwnerOrAdmin(tournament.organizerId, requester);

    if (tournament.status !== TournamentStatus.REGISTRATION_CLOSED) {
      throw new AppError(409, 'Registration must be closed before fixture generation.', 'REGISTRATION_NOT_CLOSED');
    }

    const existingFixture = tournament.fixtures[0];
    if (existingFixture) {
      const startedOrScoredCount = await tx.match.count({
        where: {
          fixtureId: existingFixture.id,
          isBye: false,
          OR: [
            { status: { in: [MatchStatus.LIVE, MatchStatus.COMPLETED] } },
            { participantAScore: { not: null } },
            { participantBScore: { not: null } },
            { winnerRegistrationId: { not: null } },
            { resultRecordedAt: { not: null } },
          ],
        },
      });
      if (startedOrScoredCount > 0) {
        throw new AppError(
          409,
          'Fixtures cannot be regenerated after play has started or scores have been recorded.',
          'MATCH_PLAY_STARTED'
        );
      }
      if (existingFixture.status === 'PUBLISHED' && !options.confirmOverwrite) {
        throw new AppError(409, 'Published fixtures cannot be silently overwritten.', 'FIXTURES_PUBLISHED');
      }
    }

    const participants: FixtureParticipant[] = [];
    const playerIdsByRegId = new Map<string, string[]>();
    const seenEntityIds = new Set<string>();
    const seenPlayerIds = new Set<string>();

    for (const registration of tournament.registrations) {
      const identity = tournament.registrationType === 'INDIVIDUAL'
        ? registration.playerId
        : registration.teamId;
      if (!identity) continue;
      if (seenEntityIds.has(identity)) {
        throw new AppError(409, 'Duplicate participants cannot appear in fixtures.', 'DUPLICATE_PARTICIPANT');
      }
      seenEntityIds.add(identity);

      const pIds = getParticipantPlayerIds(registration);
      for (const pid of pIds) {
        if (seenPlayerIds.has(pid)) {
          throw new AppError(409, 'A player cannot participate in two different entries in the same tournament.', 'DUPLICATE_PARTICIPANT');
        }
        seenPlayerIds.add(pid);
      }
      playerIdsByRegId.set(registration.id, pIds);

      participants.push({
        id: registration.id,
        name: tournament.registrationType === 'INDIVIDUAL'
          ? registration.player?.name || 'Unknown player'
          : registration.team?.name || 'Unknown team',
      });
    }

    if (participants.length < 2) {
      throw new AppError(400, 'At least 2 confirmed participants are required to generate fixtures.', 'INSUFFICIENT_PARTICIPANTS');
    }

    let format: FixtureFormat;
    try {
      format = normalizeFixtureFormat(options.format || tournament.format);
    } catch (error) {
      throw new AppError(400, error instanceof Error ? error.message : 'Unsupported tournament format.', 'UNSUPPORTED_FORMAT');
    }

    if (format === 'GROUP_KNOCKOUT') {
      if (!tournament.groupCount || !tournament.qualifiersPerGroup) {
        throw new AppError(400, 'Group count and qualifiers per group are required.', 'INVALID_GROUP_CONFIG');
      }
      const smallestGroupSize = Math.floor(participants.length / tournament.groupCount);
      if (smallestGroupSize < 2) {
        throw new AppError(400, 'Each group must have at least 2 confirmed participants.', 'INVALID_GROUP_CONFIG');
      }
      if (tournament.qualifiersPerGroup > smallestGroupSize) {
        throw new AppError(400, 'Qualifiers per group cannot exceed the smallest group size.', 'INVALID_GROUP_CONFIG');
      }
    }

    const generator = getFixtureGenerator(format);
    let generated: GeneratedRound[];
    try {
      generated = generator.generate(participants, {
        groupCount: tournament.groupCount,
        qualifiersPerGroup: tournament.qualifiersPerGroup,
      });
    } catch (error) {
      throw new AppError(400, error instanceof Error ? error.message : 'Fixture generation failed.', 'FIXTURE_GENERATION_FAILED');
    }

    const scheduleMap = await computeAutoSchedules(tx, {
      tournamentStart: tournament.startDate,
      tournamentEnd: tournament.endDate,
      defaultVenue: tournament.venue,
      venues: options.venues,
      matchIntervalMinutes: options.matchIntervalMinutes,
      rounds: generated,
      playerIdsByRegId,
      excludeFixtureId: existingFixture?.id,
    });

    if (existingFixture) {
      await tx.fixture.delete({ where: { id: existingFixture.id } });
    }

    const fixture = await tx.fixture.create({
      data: {
        tournamentId,
        format,
        groupCount: format === 'GROUP_KNOCKOUT' ? tournament.groupCount : null,
        qualifiersPerGroup: format === 'GROUP_KNOCKOUT' ? tournament.qualifiersPerGroup : null,
        status: 'DRAFT',
        totalRounds: generated.length,
        participantCount: participants.length,
        generatedById: requester.id,
      },
    });

    const createdMatches = new Map<string, string>();

    for (let roundIndex = 0; roundIndex < generated.length; roundIndex += 1) {
      const round = generated[roundIndex];
      const createdRound = await tx.fixtureRound.create({
        data: {
          fixtureId: fixture.id,
          tournamentId,
          roundNumber: round.roundNumber,
          name: round.name,
          bracketType: round.bracketType || 'MAIN',
          groupName: round.groupName || null,
        },
      });

      for (let matchIndex = 0; matchIndex < round.matches.length; matchIndex += 1) {
        const match = round.matches[matchIndex];
        const slot = match.isBye ? null : scheduleMap.get(`${roundIndex}:${matchIndex}`) ?? null;
        // Enforce matches_bye_integrity_check: BYE puts sole participant in slot A and leaves B/schedule/venue NULL
        const participantAId = match.isBye ? (match.participantAId ?? match.participantBId) : match.participantAId;
        const participantBId = match.isBye ? null : match.participantBId;
        const participantAName = match.isBye ? (match.participantAName ?? match.participantBName) : match.participantAName;
        const participantBName = match.isBye ? null : match.participantBName;
        const winnerRegistrationId = match.isBye ? participantAId : null;

        const createdMatch = await tx.match.create({
          data: {
            fixtureId: fixture.id,
            roundId: createdRound.id,
            tournamentId,
            roundNumber: round.roundNumber,
            matchNumber: matchIndex + 1,
            participantAId,
            participantBId,
            participantAName,
            participantBName,
            scheduledDate: slot?.scheduledDate ?? null,
            startTime: slot?.startTime ?? null,
            scheduledAt: slot?.scheduledAt ?? null,
            venue: slot?.venue ?? null,
            status: match.isBye ? MatchStatus.BYE : MatchStatus.SCHEDULED,
            isBye: match.isBye,
            bracketType: round.bracketType || 'MAIN',
            groupName: round.groupName || null,
            winnerRegistrationId,
          },
        });
        createdMatches.set(`${roundIndex}:${matchIndex}`, createdMatch.id);
      }
    }

    // Wire bracket progression links using 'A' / 'B' slots (matching DB CHECK constraints)
    if (format === 'KNOCKOUT') {
      for (let roundIndex = 0; roundIndex < generated.length - 1; roundIndex += 1) {
        const round = generated[roundIndex];
        for (let matchIndex = 0; matchIndex < round.matches.length; matchIndex += 1) {
          const matchId = createdMatches.get(`${roundIndex}:${matchIndex}`)!;
          const nextMatchIndex = Math.floor(matchIndex / 2);
          const nextMatchId = createdMatches.get(`${roundIndex + 1}:${nextMatchIndex}`);
          if (nextMatchId) {
            const slot: 'A' | 'B' = matchIndex % 2 === 0 ? 'A' : 'B';
            await tx.match.update({
              where: { id: matchId },
              data: { nextMatchId, nextMatchSlot: slot },
            });

            if (round.matches[matchIndex].isBye) {
              const byeMatch = round.matches[matchIndex];
              const winnerId = byeMatch.participantAId ?? byeMatch.participantBId;
              const winnerName = byeMatch.participantAName ?? byeMatch.participantBName;
              await tx.match.update({
                where: { id: nextMatchId },
                data: slot === 'A'
                  ? { participantAId: winnerId, participantAName: winnerName }
                  : { participantBId: winnerId, participantBName: winnerName },
              });
            }
          }
        }
      }
    } else if (format === 'DOUBLE_ELIMINATION') {
      const winnerRoundIndices = generated
        .map((r, i) => (r.bracketType === 'WINNERS' ? i : -1))
        .filter((i) => i >= 0);
      const loserRoundIndices = generated
        .map((r, i) => (r.bracketType === 'LOSERS' ? i : -1))
        .filter((i) => i >= 0);
      const grandFinalIndex = generated.findIndex((r) => r.bracketType === 'GRAND_FINAL');
      const grandFinalMatchId = grandFinalIndex >= 0 ? createdMatches.get(`${grandFinalIndex}:0`) : undefined;

      // Wire Winners bracket internal links & Winners Final -> Grand Final slot A
      for (let wi = 0; wi < winnerRoundIndices.length; wi += 1) {
        const roundIndex = winnerRoundIndices[wi];
        const round = generated[roundIndex];
        const isWinnersFinal = wi === winnerRoundIndices.length - 1;

        for (let matchIndex = 0; matchIndex < round.matches.length; matchIndex += 1) {
          const matchId = createdMatches.get(`${roundIndex}:${matchIndex}`)!;
          let nextMatchId: string | undefined;
          let slot: 'A' | 'B' = 'A';

          if (isWinnersFinal) {
            nextMatchId = grandFinalMatchId;
            slot = 'A';
          } else {
            const nextWinnersRoundIdx = winnerRoundIndices[wi + 1];
            const nextMatchIndex = Math.floor(matchIndex / 2);
            nextMatchId = createdMatches.get(`${nextWinnersRoundIdx}:${nextMatchIndex}`);
            slot = matchIndex % 2 === 0 ? 'A' : 'B';
          }

          // Wire loser destination into Losers bracket (skip BYE matches which have no loser)
          let loserNextMatchId: string | undefined;
          let loserSlot: 'A' | 'B' = 'A';
          if (loserRoundIndices.length > 0 && !round.matches[matchIndex].isBye) {
            if (wi === 0) {
              const targetLoserIdx = loserRoundIndices[0];
              const targetMatchCount = generated[targetLoserIdx].matches.length;
              const loserMatchIdx = Math.min(targetMatchCount - 1, Math.floor(matchIndex / 2));
              loserNextMatchId = createdMatches.get(`${targetLoserIdx}:${loserMatchIdx}`);
              loserSlot = matchIndex % 2 === 0 ? 'A' : 'B';
            } else {
              const targetLoserPos = Math.min(loserRoundIndices.length - 1, wi * 2 - 1);
              const targetLoserIdx = loserRoundIndices[targetLoserPos];
              const targetMatchCount = generated[targetLoserIdx].matches.length;
              const loserMatchIdx = Math.min(targetMatchCount - 1, matchIndex);
              loserNextMatchId = createdMatches.get(`${targetLoserIdx}:${loserMatchIdx}`);
              loserSlot = 'B';
            }
          }

          await tx.match.update({
            where: { id: matchId },
            data: {
              ...(nextMatchId ? { nextMatchId, nextMatchSlot: slot } : {}),
              ...(loserNextMatchId ? { loserNextMatchId, loserNextMatchSlot: loserSlot } : {}),
            },
          });

          if (round.matches[matchIndex].isBye && nextMatchId) {
            const byeMatch = round.matches[matchIndex];
            const winnerId = byeMatch.participantAId ?? byeMatch.participantBId;
            const winnerName = byeMatch.participantAName ?? byeMatch.participantBName;
            await tx.match.update({
              where: { id: nextMatchId },
              data: slot === 'A'
                ? { participantAId: winnerId, participantAName: winnerName }
                : { participantBId: winnerId, participantBName: winnerName },
            });
          }
        }
      }

      // Wire Losers bracket sequential progression & Losers Final -> Grand Final slot B
      for (let li = 0; li < loserRoundIndices.length; li += 1) {
        const roundIndex = loserRoundIndices[li];
        const round = generated[roundIndex];
        const isLosersFinal = li === loserRoundIndices.length - 1;

        for (let matchIndex = 0; matchIndex < round.matches.length; matchIndex += 1) {
          const matchId = createdMatches.get(`${roundIndex}:${matchIndex}`)!;
          let nextMatchId: string | undefined;
          let slot: 'A' | 'B' = 'A';

          if (isLosersFinal) {
            nextMatchId = grandFinalMatchId;
            slot = 'B';
          } else {
            const nextLoserIdx = loserRoundIndices[li + 1];
            const nextCount = generated[nextLoserIdx].matches.length;
            const sameSize = nextCount === round.matches.length;
            const nextMatchIndex = sameSize ? matchIndex : Math.floor(matchIndex / 2);
            nextMatchId = createdMatches.get(`${nextLoserIdx}:${Math.min(nextCount - 1, nextMatchIndex)}`);
            slot = sameSize ? 'A' : (matchIndex % 2 === 0 ? 'A' : 'B');
          }

          if (nextMatchId) {
            await tx.match.update({
              where: { id: matchId },
              data: { nextMatchId, nextMatchSlot: slot },
            });
          }
        }
      }
    } else if (format === 'GROUP_KNOCKOUT') {
      const knockoutRoundIndices = generated
        .map((r, i) => (r.bracketType === 'WINNERS' ? i : -1))
        .filter((i) => i >= 0);

      for (let ki = 0; ki < knockoutRoundIndices.length - 1; ki += 1) {
        const roundIndex = knockoutRoundIndices[ki];
        const nextRoundIndex = knockoutRoundIndices[ki + 1];
        const round = generated[roundIndex];

        for (let matchIndex = 0; matchIndex < round.matches.length; matchIndex += 1) {
          const matchId = createdMatches.get(`${roundIndex}:${matchIndex}`)!;
          const nextMatchIndex = Math.floor(matchIndex / 2);
          const nextMatchId = createdMatches.get(`${nextRoundIndex}:${nextMatchIndex}`);
          if (nextMatchId) {
            await tx.match.update({
              where: { id: matchId },
              data: { nextMatchId, nextMatchSlot: matchIndex % 2 === 0 ? 'A' : 'B' },
            });
          }
        }
      }
    }

    await createAuditLogTx(tx, {
      actorId: requester.id,
      action: AuditAction.FIXTURE_GENERATED,
      entityType: 'Fixture',
      entityId: fixture.id,
      details: { format, roundCount: generated.length, participantCount: participants.length },
    });

    return tx.fixture.findUniqueOrThrow({ where: { id: fixture.id }, include: fixtureInclude });
  });
}

export async function listFixtures(tournamentId: string, requester?: { id: string; role: Role }) {
  const tournament = await prisma.tournament.findUnique({
    where: { id: tournamentId },
    select: { id: true, status: true, organizerId: true },
  });
  if (!tournament) throw new AppError(404, 'Tournament not found.', 'TOURNAMENT_NOT_FOUND');

  const isOwnerOrAdmin = requester?.role === Role.ADMIN || requester?.id === tournament.organizerId;
  if (tournament.status === TournamentStatus.DRAFT && !isOwnerOrAdmin) {
    throw new AppError(403, 'Fixtures are not available for this tournament.', 'FORBIDDEN');
  }

  return prisma.fixture.findMany({
    where: {
      tournamentId,
      ...(isOwnerOrAdmin ? {} : { status: 'PUBLISHED' }),
    },
    include: fixtureInclude,
    orderBy: { createdAt: 'desc' },
  });
}

export async function getFixture(tournamentId: string, fixtureId: string, requester?: { id: string; role: Role }) {
  const tournament = await prisma.tournament.findUnique({
    where: { id: tournamentId },
    select: { id: true, status: true, organizerId: true },
  });
  if (!tournament) throw new AppError(404, 'Tournament not found.', 'TOURNAMENT_NOT_FOUND');

  const fixture = await prisma.fixture.findUnique({
    where: { id: fixtureId },
    include: fixtureInclude,
  });
  if (!fixture || fixture.tournamentId !== tournamentId) {
    throw new AppError(404, 'Fixture not found.', 'FIXTURE_NOT_FOUND');
  }

  const isOwnerOrAdmin = requester?.role === Role.ADMIN || requester?.id === tournament.organizerId;
  if ((tournament.status === TournamentStatus.DRAFT || fixture.status === 'DRAFT') && !isOwnerOrAdmin) {
    throw new AppError(403, 'Fixtures for this tournament have not been published yet.', 'FORBIDDEN');
  }
  return fixture;
}

export async function publishFixtures(tournamentId: string, requester: { id: string; role: Role }) {
  return prisma.$transaction(async (tx) => {
    const tournament = await tx.tournament.findUnique({ where: { id: tournamentId } });
    if (!tournament) throw new AppError(404, 'Tournament not found.', 'TOURNAMENT_NOT_FOUND');
    assertOwnerOrAdmin(tournament.organizerId, requester);

    if (tournament.status === TournamentStatus.CANCELLED) {
      throw new AppError(409, 'Cannot publish fixtures for a cancelled tournament.', 'INVALID_TOURNAMENT_STATE');
    }

    const fixture = await tx.fixture.findUnique({ where: { tournamentId } });
    if (!fixture) throw new AppError(404, 'No fixtures have been generated.', 'FIXTURE_NOT_FOUND');
    if (fixture.status === 'PUBLISHED') {
      return tx.fixture.findUniqueOrThrow({ where: { id: fixture.id }, include: fixtureInclude });
    }

    const incomplete = await tx.match.count({
      where: {
        fixtureId: fixture.id,
        isBye: false,
        OR: [{ scheduledDate: null }, { startTime: null }, { venue: null }],
      },
    });
    if (incomplete > 0) {
      throw new AppError(400, 'Every playable match requires a date, time, and venue before publishing.', 'INCOMPLETE_SCHEDULE');
    }

    const published = await tx.fixture.update({
      where: { id: fixture.id },
      data: { status: 'PUBLISHED', publishedAt: new Date() },
      include: fixtureInclude,
    });

    const registrations = await tx.registration.findMany({
      where: { tournamentId, status: RegistrationStatus.CONFIRMED },
      select: { id: true, playerId: true, teamId: true, team: { select: { captainId: true } } },
    });

    await createAuditLogTx(tx, {
      actorId: requester.id,
      action: AuditAction.FIXTURE_PUBLISHED,
      entityType: 'Fixture',
      entityId: fixture.id,
    });

    for (const registration of registrations) {
      const recipientId = registration.playerId || registration.team?.captainId;
      if (recipientId) {
        await createNotificationTx(tx, {
          userId: recipientId,
          type: NotificationType.MATCH_SCHEDULED,
          title: `Schedule published: ${tournament.name}`,
          message: `The match schedule for ${tournament.name} has been published.`,
          relatedEntityId: fixture.id,
          dedupeKey: `fixture-published:${fixture.id}:${recipientId}`,
        });
      }
    }

    return published;
  });
}

export async function rescheduleMatch(
  matchId: string,
  requester: { id: string; role: Role },
  input: { scheduledDate: string; startTime: string; venue: string }
) {
  return prisma.$transaction(async (tx) => {
    const match = await tx.match.findUnique({
      where: { id: matchId },
      include: {
        fixture: { include: { tournament: true } },
        participantA: { include: registrationParticipantInclude },
        participantB: { include: registrationParticipantInclude },
      },
    });
    if (!match) throw new AppError(404, 'Match not found.', 'MATCH_NOT_FOUND');

    assertOwnerOrAdmin(match.fixture.tournament.organizerId, requester);
    if (match.isBye || match.status === MatchStatus.BYE) {
      throw new AppError(400, 'BYE matches cannot be rescheduled.', 'CANNOT_SCHEDULE_BYE');
    }
    if (match.status === MatchStatus.COMPLETED || match.status === MatchStatus.CANCELLED) {
      throw new AppError(409, `Cannot reschedule a match with status ${match.status}.`, 'INVALID_MATCH_STATUS');
    }

    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.startTime.trim())) {
      throw new AppError(400, 'Start time must use HH:mm format.', 'INVALID_START_TIME');
    }

    const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(input.scheduledDate.trim());
    if (!dateOnlyMatch) {
      throw new AppError(400, 'Invalid scheduled date.', 'INVALID_SCHEDULE');
    }
    const [hours, minutes] = input.startTime.trim().split(':').map(Number);
    const scheduledDate = new Date(Date.UTC(Number(dateOnlyMatch[1]), Number(dateOnlyMatch[2]) - 1, Number(dateOnlyMatch[3])));
    const scheduledAt = new Date(Date.UTC(Number(dateOnlyMatch[1]), Number(dateOnlyMatch[2]) - 1, Number(dateOnlyMatch[3]), hours, minutes, 0, 0));

    const tournament = match.fixture.tournament;
    if (
      scheduledDate < new Date(tournament.startDate.toISOString().slice(0, 10) + 'T00:00:00.000Z') ||
      scheduledDate > new Date(tournament.endDate.toISOString().slice(0, 10) + 'T23:59:59.999Z')
    ) {
      throw new AppError(400, 'Match date must fall within tournament dates.', 'INVALID_MATCH_DATE');
    }

    const trimmedVenue = input.venue.trim();
    const durationMs = DEFAULT_MATCH_DURATION_MINUTES * 60_000;
    const overlapWindowStart = new Date(scheduledAt.getTime() - durationMs);
    const overlapWindowEnd = new Date(scheduledAt.getTime() + durationMs);

    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${trimmedVenue.toLowerCase()}))`;

    const venueConflict = await tx.match.findFirst({
      where: {
        id: { not: matchId },
        isBye: false,
        status: { not: MatchStatus.CANCELLED },
        venue: { equals: trimmedVenue, mode: 'insensitive' },
        OR: [
          {
            scheduledAt: {
              gt: overlapWindowStart,
              lt: overlapWindowEnd,
            },
          },
          {
            scheduledAt: null,
            scheduledDate,
            startTime: input.startTime.trim(),
          },
        ],
      },
      select: { id: true },
    });
    if (venueConflict) {
      throw new AppError(409, 'The venue is already booked for an overlapping match interval.', 'VENUE_SCHEDULE_CONFLICT');
    }

    const participantRegIds = [match.participantAId, match.participantBId].filter((id): id is string => Boolean(id));
    const playerIds = new Set<string>();
    if (match.participantA) getParticipantPlayerIds(match.participantA).forEach((pid) => playerIds.add(pid));
    if (match.participantB) getParticipantPlayerIds(match.participantB).forEach((pid) => playerIds.add(pid));

    if (participantRegIds.length > 0 || playerIds.size > 0) {
      const pIdList = Array.from(playerIds);
      const participantConflict = await tx.match.findFirst({
        where: {
          id: { not: matchId },
          isBye: false,
          status: { not: MatchStatus.CANCELLED },
          AND: [
            {
              OR: [
                {
                  scheduledAt: {
                    gt: overlapWindowStart,
                    lt: overlapWindowEnd,
                  },
                },
                {
                  scheduledAt: null,
                  scheduledDate,
                  startTime: input.startTime.trim(),
                },
              ],
            },
            {
              OR: [
                ...(participantRegIds.length > 0
                  ? [{ participantAId: { in: participantRegIds } }, { participantBId: { in: participantRegIds } }]
                  : []),
                ...(pIdList.length > 0
                  ? [
                      {
                        participantA: {
                          OR: [
                            { playerId: { in: pIdList } },
                            { team: { OR: [{ captainId: { in: pIdList } }, { members: { some: { playerId: { in: pIdList } } } }] } },
                          ],
                        },
                      },
                      {
                        participantB: {
                          OR: [
                            { playerId: { in: pIdList } },
                            { team: { OR: [{ captainId: { in: pIdList } }, { members: { some: { playerId: { in: pIdList } } } }] } },
                          ],
                        },
                      },
                    ]
                  : []),
              ],
            },
          ],
        },
        select: { id: true },
      });
      if (participantConflict) {
        throw new AppError(409, 'A participant is already scheduled for an overlapping match interval.', 'PARTICIPANT_SCHEDULE_CONFLICT');
      }
    }

    const rescheduled = await tx.match.update({
      where: { id: matchId },
      data: {
        scheduledDate,
        startTime: input.startTime.trim(),
        scheduledAt,
        venue: trimmedVenue,
        status: MatchStatus.SCHEDULED,
      },
    });

    await createAuditLogTx(tx, {
      actorId: requester.id,
      action: AuditAction.MATCH_RESCHEDULED,
      entityType: 'Match',
      entityId: matchId,
      details: { scheduledDate: input.scheduledDate, startTime: input.startTime.trim(), venue: trimmedVenue },
    });

    for (const participantId of participantRegIds) {
      const registration = await tx.registration.findUnique({
        where: { id: participantId },
        select: { playerId: true, team: { select: { captainId: true } } },
      });
      const recipientId = registration?.playerId || registration?.team?.captainId;
      if (recipientId) {
        await createNotificationTx(tx, {
          userId: recipientId,
          type: NotificationType.MATCH_RESCHEDULED,
          title: 'Match rescheduled',
          message: `The match is now scheduled for ${input.scheduledDate} at ${input.startTime.trim()}, ${trimmedVenue}.`,
          relatedEntityId: matchId,
          dedupeKey: `match-rescheduled:${matchId}:${input.scheduledDate}:${input.startTime.trim()}`,
        });
      }
    }

    return rescheduled;
  });
}
