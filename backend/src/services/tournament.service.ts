import { AuditAction, NotificationType, Prisma, RegistrationStatus, RegistrationType, Role, TournamentStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { publicUserSelect } from './auth.service';
import { AppError } from '../utils/appError';
import { createAuditLogTx } from './audit.service';
import { createNotificationTx } from './notification.service';

export interface CreateTournamentInput {
  name: string;
  description: string;
  sport: string;
  format: string;
  registrationType: RegistrationType;
  maxParticipants: number;
  minTeamSize?: number | null;
  maxTeamSize?: number | null;
  leaderboardWinPoints?: number;
  leaderboardDrawPoints?: number;
  leaderboardLossPoints?: number;
  groupCount?: number | null;
  qualifiersPerGroup?: number | null;
  registrationStartDate: Date;
  registrationEndDate: Date;
  startDate: Date;
  endDate: Date;
  venue: string;
}

export type UpdateTournamentInput = Partial<CreateTournamentInput>;

export interface ListTournamentsQuery {
  page: number;
  limit: number;
  search?: string;
  sport?: string;
  status?: TournamentStatus;
  registrationType?: RegistrationType;
  location?: string;
  date?: Date;
  startDateFrom?: Date;
  startDateTo?: Date;
}

const activeRegistrationStatuses: RegistrationStatus[] = [
  RegistrationStatus.CONFIRMED,
];

export const PUBLIC_TOURNAMENT_STATUSES: TournamentStatus[] = [
  TournamentStatus.PUBLISHED,
  TournamentStatus.REGISTRATION_CLOSED,
  TournamentStatus.ONGOING,
  TournamentStatus.COMPLETED,
];

const tournamentInclude = {
  organizer: {
    select: {
      id: true,
      name: true,
    },
  },
  _count: {
    select: {
      registrations: {
        where: {
          status: {
            in: activeRegistrationStatuses,
          },
        },
      },
    },
  },
} as const;

export function validateTournamentDates(dates: {
  registrationStartDate: Date;
  registrationEndDate: Date;
  startDate: Date;
  endDate: Date;
}): void {
  const { registrationStartDate, registrationEndDate, startDate, endDate } = dates;

  if (registrationStartDate > registrationEndDate) {
    throw new AppError(
      400,
      'Registration start date must not be after registration end date.',
      'INVALID_DATES'
    );
  }

  if (startDate > endDate) {
    throw new AppError(
      400,
      'Tournament start date must not be after tournament end date.',
      'INVALID_DATES'
    );
  }

  if (registrationStartDate > startDate) {
    throw new AppError(
      400,
      'Registration start date must not be after tournament start date.',
      'INVALID_DATES'
    );
  }

  if (registrationEndDate > startDate) {
    throw new AppError(
      400,
      'Registration end date must not be after tournament start date.',
      'INVALID_DATES'
    );
  }
}

export function validateTeamSizeConfig(
  registrationType: RegistrationType,
  minTeamSize?: number | null,
  maxTeamSize?: number | null
): void {
  if (registrationType === RegistrationType.INDIVIDUAL) {
    if (minTeamSize !== undefined && minTeamSize !== null) {
      throw new AppError(
        400,
        'minTeamSize is only applicable to TEAM tournaments.',
        'INVALID_TEAM_SIZE_CONFIG'
      );
    }
    if (maxTeamSize !== undefined && maxTeamSize !== null) {
      throw new AppError(
        400,
        'maxTeamSize is only applicable to TEAM tournaments.',
        'INVALID_TEAM_SIZE_CONFIG'
      );
    }
    return;
  }

  if (
    minTeamSize !== undefined &&
    minTeamSize !== null &&
    maxTeamSize !== undefined &&
    maxTeamSize !== null &&
    minTeamSize > maxTeamSize
  ) {
    throw new AppError(
      400,
      'Minimum team size cannot exceed maximum team size.',
      'INVALID_TEAM_SIZE_CONFIG'
    );
  }
}

function formatTournament<T extends { _count: { registrations: number } }>(tournament: T) {
  const { _count, ...rest } = tournament;
  return {
    ...rest,
    activeRegistrationsCount: _count.registrations,
  };
}

export async function createTournament(organizerId: string, input: CreateTournamentInput) {
  validateTournamentDates({
    registrationStartDate: input.registrationStartDate,
    registrationEndDate: input.registrationEndDate,
    startDate: input.startDate,
    endDate: input.endDate,
  });

  validateTeamSizeConfig(
    input.registrationType,
    input.minTeamSize,
    input.maxTeamSize
  );

  if (
    input.groupCount !== undefined &&
    input.groupCount !== null &&
    input.qualifiersPerGroup !== undefined &&
    input.qualifiersPerGroup !== null &&
    input.groupCount * input.qualifiersPerGroup > input.maxParticipants
  ) {
    throw new AppError(
      400,
      'Total group qualifiers (groupCount * qualifiersPerGroup) cannot exceed maxParticipants.',
      'INVALID_GROUP_CONFIG'
    );
  }

  const tournament = await prisma.$transaction(async (tx) => {
    const created = await tx.tournament.create({
      data: {
        name: input.name.trim(),
        description: input.description.trim(),
        sport: input.sport.trim(),
        format: input.format.trim(),
        registrationType: input.registrationType,
        maxParticipants: input.maxParticipants,
        minTeamSize:
          input.registrationType === RegistrationType.TEAM
            ? (input.minTeamSize ?? null)
            : null,
        maxTeamSize:
          input.registrationType === RegistrationType.TEAM
            ? (input.maxTeamSize ?? null)
            : null,
        ...(input.leaderboardWinPoints !== undefined
          ? { leaderboardWinPoints: input.leaderboardWinPoints }
          : {}),
        ...(input.leaderboardDrawPoints !== undefined
          ? { leaderboardDrawPoints: input.leaderboardDrawPoints }
          : {}),
        ...(input.leaderboardLossPoints !== undefined
          ? { leaderboardLossPoints: input.leaderboardLossPoints }
          : {}),
        ...(input.groupCount !== undefined ? { groupCount: input.groupCount } : {}),
        ...(input.qualifiersPerGroup !== undefined
          ? { qualifiersPerGroup: input.qualifiersPerGroup }
          : {}),
        registrationStartDate: input.registrationStartDate,
        registrationEndDate: input.registrationEndDate,
        startDate: input.startDate,
        endDate: input.endDate,
        venue: input.venue.trim(),
        status: TournamentStatus.DRAFT,
        organizerId,
      },
      include: tournamentInclude,
    });

    await createAuditLogTx(tx, {
      actorId: organizerId,
      action: AuditAction.TOURNAMENT_CREATED,
      entityType: 'Tournament',
      entityId: created.id,
      details: { name: created.name, format: created.format, status: created.status },
    });

    return created;
  });
  return formatTournament(tournament);
}

function buildTournamentFilters(query: ListTournamentsQuery): Prisma.TournamentWhereInput {
  const where: Prisma.TournamentWhereInput = {};

  if (query.search) {
    where.OR = [
      { name: { contains: query.search, mode: 'insensitive' } },
      { description: { contains: query.search, mode: 'insensitive' } },
      { sport: { contains: query.search, mode: 'insensitive' } },
      { venue: { contains: query.search, mode: 'insensitive' } },
    ];
  }

  if (query.sport) {
    where.sport = { contains: query.sport, mode: 'insensitive' };
  }

  if (query.registrationType) {
    where.registrationType = query.registrationType;
  }

  if (query.location) {
    where.venue = { contains: query.location, mode: 'insensitive' };
  }

  if (query.date) {
    const startOfDay = new Date(query.date);
    startOfDay.setUTCHours(0, 0, 0, 0);
    const endOfDay = new Date(query.date);
    endOfDay.setUTCHours(23, 59, 59, 999);

    where.AND = [
      ...(Array.isArray(where.AND) ? where.AND : []),
      { startDate: { lte: endOfDay } },
      { endDate: { gte: startOfDay } },
    ];
  }

  if (query.startDateFrom || query.startDateTo) {
    where.startDate = {
      ...(query.startDateFrom ? { gte: query.startDateFrom } : {}),
      ...(query.startDateTo ? { lte: query.startDateTo } : {}),
    };
  }

  return where;
}

export async function listTournaments(
  query: ListTournamentsQuery,
  requester?: { id: string; role: Role }
) {
  const where = buildTournamentFilters(query);

  if (requester?.role === Role.ADMIN) {
    if (query.status) {
      where.status = query.status;
    }
  } else if (requester?.role === Role.ORGANIZER) {
    if (query.status && !PUBLIC_TOURNAMENT_STATUSES.includes(query.status)) {
      where.status = query.status;
      where.organizerId = requester.id;
    } else if (query.status) {
      where.status = query.status;
    } else {
      where.status = { in: PUBLIC_TOURNAMENT_STATUSES };
    }
  } else {
    if (query.status && !PUBLIC_TOURNAMENT_STATUSES.includes(query.status)) {
      throw new AppError(
        403,
        'Only publicly visible tournaments can be accessed by players and public users.',
        'FORBIDDEN'
      );
    }
    where.status = query.status ? query.status : { in: PUBLIC_TOURNAMENT_STATUSES };
  }

  const skip = (query.page - 1) * query.limit;

  const [rows, total] = await Promise.all([
    prisma.tournament.findMany({
      where,
      include: tournamentInclude,
      orderBy: { startDate: 'asc' },
      skip,
      take: query.limit,
    }),
    prisma.tournament.count({ where }),
  ]);

  return {
    tournaments: rows.map(formatTournament),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit) || 1,
    },
  };
}

export async function listOrganizerTournaments(
  organizerId: string,
  query: ListTournamentsQuery
) {
  const where = buildTournamentFilters(query);
  where.organizerId = organizerId;
  if (query.status) {
    where.status = query.status;
  }

  const skip = (query.page - 1) * query.limit;

  const [rows, total] = await Promise.all([
    prisma.tournament.findMany({
      where,
      include: tournamentInclude,
      orderBy: { createdAt: 'desc' },
      skip,
      take: query.limit,
    }),
    prisma.tournament.count({ where }),
  ]);

  return {
    tournaments: rows.map(formatTournament),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit) || 1,
    },
  };
}

export async function getTournamentById(
  tournamentId: string,
  requester?: { id: string; role: Role }
) {
  const tournament = await prisma.tournament.findUnique({
    where: { id: tournamentId },
    include: tournamentInclude,
  });

  if (!tournament) {
    throw new AppError(404, 'Tournament not found.', 'TOURNAMENT_NOT_FOUND');
  }

  const isOwnerOrAdmin =
    requester?.role === Role.ADMIN || requester?.id === tournament.organizerId;

  if (!PUBLIC_TOURNAMENT_STATUSES.includes(tournament.status) && !isOwnerOrAdmin) {
    throw new AppError(
      403,
      'You do not have permission to view this tournament.',
      'FORBIDDEN'
    );
  }

  return formatTournament(tournament);
}

function assertTournamentOwnerOrAdmin(
  organizerId: string,
  requester: { id: string; role: Role }
): void {
  if (requester.role !== Role.ADMIN && organizerId !== requester.id) {
    throw new AppError(
      403,
      'You do not have permission to modify this tournament.',
      'FORBIDDEN'
    );
  }
}

export async function updateTournament(
  tournamentId: string,
  requester: { id: string; role: Role },
  input: UpdateTournamentInput
) {
  const existing = await prisma.tournament.findUnique({
    where: { id: tournamentId },
    include: {
      _count: {
        select: {
          registrations: {
            where: { status: { in: activeRegistrationStatuses } },
          },
        },
      },
    },
  });

  if (!existing) {
    throw new AppError(404, 'Tournament not found.', 'TOURNAMENT_NOT_FOUND');
  }

  assertTournamentOwnerOrAdmin(existing.organizerId, requester);

  if (
    existing.status === TournamentStatus.CANCELLED ||
    existing.status === TournamentStatus.COMPLETED
  ) {
    throw new AppError(
      409,
      `Cannot edit a tournament with status ${existing.status}.`,
      'INVALID_TOURNAMENT_STATE'
    );
  }

  const activeRegistrations = existing._count.registrations;

  if (
    input.registrationType !== undefined &&
    input.registrationType !== existing.registrationType &&
    activeRegistrations > 0
  ) {
    throw new AppError(
      409,
      'Cannot change registration type when active registrations exist.',
      'ACTIVE_REGISTRATIONS_EXIST'
    );
  }

  if (
    input.maxParticipants !== undefined &&
    input.maxParticipants < activeRegistrations
  ) {
    throw new AppError(
      409,
      `Cannot reduce maxParticipants below current active registrations (${activeRegistrations}).`,
      'CAPACITY_BELOW_REGISTERED'
    );
  }

  validateTournamentDates({
    registrationStartDate: input.registrationStartDate ?? existing.registrationStartDate,
    registrationEndDate: input.registrationEndDate ?? existing.registrationEndDate,
    startDate: input.startDate ?? existing.startDate,
    endDate: input.endDate ?? existing.endDate,
  });

  const nextRegistrationType = input.registrationType ?? existing.registrationType;
  const nextMinTeamSize =
    nextRegistrationType === RegistrationType.INDIVIDUAL
      ? null
      : input.minTeamSize !== undefined
        ? input.minTeamSize
        : existing.minTeamSize;
  const nextMaxTeamSize =
    nextRegistrationType === RegistrationType.INDIVIDUAL
      ? null
      : input.maxTeamSize !== undefined
        ? input.maxTeamSize
        : existing.maxTeamSize;

  validateTeamSizeConfig(nextRegistrationType, nextMinTeamSize, nextMaxTeamSize);

  const nextMaxParticipants = input.maxParticipants ?? existing.maxParticipants;
  const nextGroupCount = input.groupCount !== undefined ? input.groupCount : existing.groupCount;
  const nextQualifiersPerGroup =
    input.qualifiersPerGroup !== undefined ? input.qualifiersPerGroup : existing.qualifiersPerGroup;
  if (
    nextGroupCount !== null &&
    nextQualifiersPerGroup !== null &&
    nextGroupCount * nextQualifiersPerGroup > nextMaxParticipants
  ) {
    throw new AppError(
      400,
      'Total group qualifiers (groupCount * qualifiersPerGroup) cannot exceed maxParticipants.',
      'INVALID_GROUP_CONFIG'
    );
  }

  const updated = await prisma.$transaction(async (tx) => {
    const saved = await tx.tournament.update({
      where: { id: tournamentId },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.description !== undefined ? { description: input.description.trim() } : {}),
        ...(input.sport !== undefined ? { sport: input.sport.trim() } : {}),
        ...(input.format !== undefined ? { format: input.format.trim() } : {}),
        ...(input.registrationType !== undefined
          ? { registrationType: input.registrationType }
          : {}),
        ...(input.maxParticipants !== undefined
          ? { maxParticipants: input.maxParticipants }
          : {}),
        ...(input.leaderboardWinPoints !== undefined
          ? { leaderboardWinPoints: input.leaderboardWinPoints }
          : {}),
        ...(input.leaderboardDrawPoints !== undefined
          ? { leaderboardDrawPoints: input.leaderboardDrawPoints }
          : {}),
        ...(input.groupCount !== undefined ? { groupCount: input.groupCount } : {}),
        ...(input.qualifiersPerGroup !== undefined
          ? { qualifiersPerGroup: input.qualifiersPerGroup }
          : {}),
        ...(input.leaderboardLossPoints !== undefined
          ? { leaderboardLossPoints: input.leaderboardLossPoints }
          : {}),
        ...(nextRegistrationType === RegistrationType.INDIVIDUAL
          ? { minTeamSize: null, maxTeamSize: null }
          : {
              ...(input.minTeamSize !== undefined ? { minTeamSize: input.minTeamSize } : {}),
              ...(input.maxTeamSize !== undefined ? { maxTeamSize: input.maxTeamSize } : {}),
            }),
        ...(input.registrationStartDate !== undefined
          ? { registrationStartDate: input.registrationStartDate }
          : {}),
        ...(input.registrationEndDate !== undefined
          ? { registrationEndDate: input.registrationEndDate }
          : {}),
        ...(input.startDate !== undefined ? { startDate: input.startDate } : {}),
        ...(input.endDate !== undefined ? { endDate: input.endDate } : {}),
        ...(input.venue !== undefined ? { venue: input.venue.trim() } : {}),
      },
      include: tournamentInclude,
    });

    await createAuditLogTx(tx, {
      actorId: requester.id,
      action: AuditAction.TOURNAMENT_UPDATED,
      entityType: 'Tournament',
      entityId: saved.id,
      details: { updatedFields: Object.keys(input) },
    });

    return saved;
  });

  return formatTournament(updated);
}

async function transitionTournamentStatus(
  tournamentId: string,
  requester: { id: string; role: Role },
  expectedStatus: TournamentStatus,
  nextStatus: TournamentStatus,
  auditAction: AuditAction,
  invalidTransitionMessage: (currentStatus: TournamentStatus) => string
) {
  const existing = await prisma.tournament.findUnique({
    where: { id: tournamentId },
  });

  if (!existing) {
    throw new AppError(404, 'Tournament not found.', 'TOURNAMENT_NOT_FOUND');
  }

  assertTournamentOwnerOrAdmin(existing.organizerId, requester);

  if (existing.status !== expectedStatus) {
    throw new AppError(
      409,
      invalidTransitionMessage(existing.status),
      'INVALID_STATUS_TRANSITION'
    );
  }

  const updated = await prisma.$transaction(async (tx) => {
    const saved = await tx.tournament.update({
      where: { id: tournamentId },
      data: { status: nextStatus },
      include: tournamentInclude,
    });

    await createAuditLogTx(tx, {
      actorId: requester.id,
      action: auditAction,
      entityType: 'Tournament',
      entityId: saved.id,
      details: { status: nextStatus },
    });

    return saved;
  });

  return formatTournament(updated);
}

export async function publishTournament(
  tournamentId: string,
  requester: { id: string; role: Role }
) {
  return transitionTournamentStatus(
    tournamentId,
    requester,
    TournamentStatus.DRAFT,
    TournamentStatus.PUBLISHED,
    AuditAction.TOURNAMENT_PUBLISHED,
    (status) =>
      `Cannot publish tournament from status ${status}. Only DRAFT tournaments can be published.`
  );
}

export async function closeTournamentRegistration(
  tournamentId: string,
  requester: { id: string; role: Role }
) {
  return transitionTournamentStatus(
    tournamentId,
    requester,
    TournamentStatus.PUBLISHED,
    TournamentStatus.REGISTRATION_CLOSED,
    AuditAction.TOURNAMENT_UPDATED,
    (status) =>
      `Cannot close registration from status ${status}. Only PUBLISHED tournaments can be closed.`
  );
}

export async function unpublishTournament(
  tournamentId: string,
  requester: { id: string; role: Role }
) {
  const updated = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "tournaments" WHERE id = ${tournamentId} FOR UPDATE`;

    const existing = await tx.tournament.findUnique({
      where: { id: tournamentId },
    });

    if (!existing) {
      throw new AppError(404, 'Tournament not found.', 'TOURNAMENT_NOT_FOUND');
    }

    assertTournamentOwnerOrAdmin(existing.organizerId, requester);

    if (existing.status !== TournamentStatus.PUBLISHED) {
      throw new AppError(
        409,
        `Cannot unpublish tournament from status ${existing.status}. Only PUBLISHED tournaments can be unpublished.`,
        'INVALID_STATUS_TRANSITION'
      );
    }

    const activeRegistrationsCount = await tx.registration.count({
      where: {
        tournamentId,
        status: {
          in: [
            RegistrationStatus.CONFIRMED,
            RegistrationStatus.PENDING,
            RegistrationStatus.WAITLISTED,
          ],
        },
      },
    });

    if (activeRegistrationsCount > 0) {
      throw new AppError(
        409,
        'Cannot unpublish a tournament that has existing registrations.',
        'ACTIVE_REGISTRATIONS_EXIST'
      );
    }

    const saved = await tx.tournament.update({
      where: { id: tournamentId },
      data: { status: TournamentStatus.DRAFT },
      include: tournamentInclude,
    });

    await createAuditLogTx(tx, {
      actorId: requester.id,
      action: AuditAction.TOURNAMENT_UNPUBLISHED,
      entityType: 'Tournament',
      entityId: saved.id,
      details: { status: TournamentStatus.DRAFT },
    });

    return saved;
  });

  return formatTournament(updated);
}

export async function cancelTournament(
  tournamentId: string,
  requester: { id: string; role: Role }
) {
  const updated = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "tournaments" WHERE id = ${tournamentId} FOR UPDATE`;

    const existing = await tx.tournament.findUnique({
      where: { id: tournamentId },
    });

    if (!existing) {
      throw new AppError(404, 'Tournament not found.', 'TOURNAMENT_NOT_FOUND');
    }

    assertTournamentOwnerOrAdmin(existing.organizerId, requester);

    if (
      existing.status === TournamentStatus.CANCELLED ||
      existing.status === TournamentStatus.COMPLETED
    ) {
      throw new AppError(
        409,
        `Cannot cancel tournament with status ${existing.status}.`,
        'INVALID_STATUS_TRANSITION'
      );
    }

    const registrations = await tx.registration.findMany({
      where: {
        tournamentId,
        status: {
          in: [
            RegistrationStatus.CONFIRMED,
            RegistrationStatus.PENDING,
            RegistrationStatus.WAITLISTED,
          ],
        },
      },
      select: { id: true, playerId: true, team: { select: { captainId: true } } },
    });

    if (registrations.length > 0) {
      await tx.registration.updateMany({
        where: {
          id: { in: registrations.map((r) => r.id) },
        },
        data: { status: RegistrationStatus.CANCELLED },
      });
    }

    const tournament = await tx.tournament.update({
      where: { id: tournamentId },
      data: { status: TournamentStatus.CANCELLED },
      include: tournamentInclude,
    });

    for (const registration of registrations) {
      const recipientId = registration.playerId || registration.team?.captainId;
      if (recipientId) {
        await createNotificationTx(tx, {
          userId: recipientId,
          type: NotificationType.TOURNAMENT_CANCELLED,
          title: `Tournament cancelled: ${existing.name}`,
          message: `${existing.name} has been cancelled.`,
          relatedEntityId: tournamentId,
          dedupeKey: `tournament-cancelled:${tournamentId}:${recipientId}`,
        });
      }
    }
    await createAuditLogTx(tx, {
      actorId: requester.id,
      action: AuditAction.TOURNAMENT_CANCELLED,
      entityType: 'Tournament',
      entityId: tournamentId,
      details: {
        status: TournamentStatus.CANCELLED,
        cancelledRegistrationsCount: registrations.length,
      },
    });
    return tournament;
  });

  return formatTournament(updated);
}

export { publicUserSelect };

