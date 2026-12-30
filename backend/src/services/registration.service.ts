import { AuditAction, NotificationType, Prisma, RegistrationStatus, RegistrationType, Role, TournamentStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { AppError } from '../utils/appError';
import { createNotificationTx } from './notification.service';
import { createAuditLogTx } from './audit.service';

export interface RegisterTournamentInput {
  teamId?: string;
  registrationType?: RegistrationType;
}

export interface ListRegistrationsQuery {
  page: number;
  limit: number;
  status?: RegistrationStatus;
}

const activeRegistrationStatuses: RegistrationStatus[] = [
  RegistrationStatus.CONFIRMED,
];

const nonCancelledActiveStatuses: RegistrationStatus[] = [
  RegistrationStatus.CONFIRMED,
  RegistrationStatus.PENDING,
  RegistrationStatus.WAITLISTED,
];

const registrationInclude = {
  tournament: {
    select: {
      id: true,
      name: true,
      sport: true,
      format: true,
      registrationType: true,
      maxParticipants: true,
      registrationStartDate: true,
      registrationEndDate: true,
      startDate: true,
      endDate: true,
      venue: true,
      status: true,
      organizerId: true,
    },
  },
  player: {
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
    },
  },
  team: {
    select: {
      id: true,
      name: true,
      description: true,
      captainId: true,
      captain: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
      members: {
        include: {
          player: {
            select: {
              id: true,
              name: true,
              email: true,
            },
          },
        },
      },
    },
  },
} as const;

export async function registerForTournament(
  tournamentId: string,
  playerId: string,
  input: RegisterTournamentInput,
  idempotencyKey?: string
) {
  return prisma.$transaction(async (tx) => {
    // Lock tournament row to serialize concurrent capacity and duplicate checks
    await tx.$queryRaw`SELECT id FROM "tournaments" WHERE id = ${tournamentId} FOR UPDATE`;

    if (idempotencyKey) {
      const existing = await tx.registration.findUnique({
        where: { idempotencyKey },
        include: registrationInclude,
      });
      if (existing) {
        const isSameTournament = existing.tournamentId === tournamentId;
        const isSameOwner =
          existing.registrationType === RegistrationType.INDIVIDUAL
            ? existing.playerId === playerId && !input.teamId
            : existing.team?.captainId === playerId &&
              (!input.teamId || existing.teamId === input.teamId);
        const isSameType =
          input.registrationType === undefined ||
          input.registrationType === existing.registrationType;

        if (!isSameTournament || !isSameOwner || !isSameType) {
          throw new AppError(
            409,
            'Idempotency-Key has already been used for a different registration.',
            'IDEMPOTENCY_KEY_CONFLICT'
          );
        }
        return existing;
      }
    }

    const tournament = await tx.tournament.findUnique({
      where: { id: tournamentId },
    });

    if (!tournament) {
      throw new AppError(404, 'Tournament not found.', 'TOURNAMENT_NOT_FOUND');
    }

    if (tournament.status !== TournamentStatus.PUBLISHED) {
      throw new AppError(
        409,
        `Registrations are only accepted for PUBLISHED tournaments. Current status: ${tournament.status}.`,
        'TOURNAMENT_NOT_PUBLISHED'
      );
    }

    const now = new Date();
    if (now < tournament.registrationStartDate || now > tournament.registrationEndDate) {
      throw new AppError(
        400,
        'Tournament registration is not currently open within the registration window.',
        'REGISTRATION_WINDOW_CLOSED'
      );
    }

    if (
      input.registrationType !== undefined &&
      input.registrationType !== tournament.registrationType
    ) {
      throw new AppError(
        400,
        `Registration type must match tournament registration type (${tournament.registrationType}).`,
        'REGISTRATION_TYPE_MISMATCH'
      );
    }

    const activeCount = await tx.registration.count({
      where: {
        tournamentId,
        status: { in: activeRegistrationStatuses },
      },
    });

    if (tournament.registrationType === RegistrationType.INDIVIDUAL) {
      if (input.teamId) {
        throw new AppError(
          400,
          'Individual tournaments do not accept team registrations.',
          'REGISTRATION_TYPE_MISMATCH'
        );
      }

      const existingActive = await tx.registration.findFirst({
        where: {
          tournamentId,
          status: { in: nonCancelledActiveStatuses },
          OR: [
            { playerId },
            {
              team: {
                OR: [
                  { captainId: playerId },
                  { members: { some: { playerId } } },
                ],
              },
            },
          ],
        },
        select: { id: true },
      });

      if (existingActive) {
        throw new AppError(
          409,
          'You already have an active registration in this tournament.',
          'DUPLICATE_REGISTRATION'
        );
      }

      const status = activeCount >= tournament.maxParticipants
        ? RegistrationStatus.WAITLISTED
        : RegistrationStatus.CONFIRMED;

      const created = await tx.registration.create({
        data: {
          tournamentId,
          playerId,
          teamId: null,
          registrationType: RegistrationType.INDIVIDUAL,
          status,
          idempotencyKey,
        },
        include: registrationInclude,
      });
      await createNotificationTx(tx, {
        userId: playerId,
        type: status === RegistrationStatus.WAITLISTED
          ? NotificationType.REGISTRATION_STATUS_UPDATED
          : NotificationType.REGISTRATION_CONFIRMED,
        title: status === RegistrationStatus.WAITLISTED
          ? `Waitlisted for ${tournament.name}`
          : `Registered for ${tournament.name}`,
        message: status === RegistrationStatus.WAITLISTED
          ? `The tournament is full. Your registration for ${tournament.name} is waitlisted.`
          : `Your registration for ${tournament.name} is confirmed.`,
        relatedEntityId: tournamentId,
        dedupeKey: `registration-confirmed:${created.id}`,
      });
      await createAuditLogTx(tx, {
        actorId: playerId,
        action: AuditAction.REGISTRATION_CREATED,
        entityType: 'Registration',
        entityId: created.id,
        details: { tournamentId, registrationType: 'INDIVIDUAL' },
      });
      return created;
    }

    // TEAM registration
    if (!input.teamId) {
      throw new AppError(
        400,
        'teamId is required to register for a team tournament.',
        'TEAM_ID_REQUIRED'
      );
    }

    // Lock team row to serialize roster/captaincy updates and duplicate checks
    await tx.$queryRaw`SELECT id FROM "teams" WHERE id = ${input.teamId} FOR UPDATE`;

    const team = await tx.team.findUnique({
      where: { id: input.teamId },
      include: {
        captain: {
          select: { id: true, role: true },
        },
        members: {
          include: {
            player: {
              select: { id: true, role: true },
            },
          },
        },
      },
    });

    if (!team) {
      throw new AppError(404, 'Team not found.', 'TEAM_NOT_FOUND');
    }

    if (team.captainId !== playerId) {
      throw new AppError(
        403,
        'Only the team captain can register this team for a tournament.',
        'FORBIDDEN'
      );
    }

    if (team.captain.role !== Role.PLAYER) {
      throw new AppError(
        400,
        'Team captain must be a valid PLAYER account.',
        'INVALID_TEAM_CAPTAIN'
      );
    }

    const captainInRoster = team.members.some((m) => m.playerId === team.captainId);
    if (!captainInRoster) {
      throw new AppError(
        400,
        'Team captain must be an active member of the team roster.',
        'INVALID_TEAM_CAPTAIN'
      );
    }

    const ineligibleMember = team.members.find((m) => m.player.role !== Role.PLAYER);
    if (ineligibleMember) {
      throw new AppError(
        400,
        'All team members must have an eligible PLAYER account.',
        'INELIGIBLE_TEAM_MEMBER'
      );
    }

    const teamPlayerIds = Array.from(
      new Set([team.captainId, ...team.members.map((m) => m.playerId)])
    );

    const requiredMinTeamSize = tournament.minTeamSize ?? 1;
    if (teamPlayerIds.length < requiredMinTeamSize) {
      throw new AppError(
        400,
        `Team does not meet the minimum team size of ${requiredMinTeamSize} member(s) for this tournament (currently ${teamPlayerIds.length}).`,
        'TEAM_BELOW_MIN_SIZE'
      );
    }

    if (
      tournament.maxTeamSize !== null &&
      teamPlayerIds.length > tournament.maxTeamSize
    ) {
      throw new AppError(
        400,
        `Team exceeds the maximum team size of ${tournament.maxTeamSize} member(s) for this tournament (currently ${teamPlayerIds.length}).`,
        'TEAM_ABOVE_MAX_SIZE'
      );
    }

    const existingTeamRegistration = await tx.registration.findFirst({
      where: {
        tournamentId,
        teamId: team.id,
        status: { in: nonCancelledActiveStatuses },
      },
      select: { id: true },
    });

    if (existingTeamRegistration) {
      throw new AppError(
        409,
        'This team already has an active registration in this tournament.',
        'DUPLICATE_REGISTRATION'
      );
    }

    const conflictingMemberRegistration = await tx.registration.findFirst({
      where: {
        tournamentId,
        status: { in: nonCancelledActiveStatuses },
        OR: [
          { playerId: { in: teamPlayerIds } },
          {
            team: {
              OR: [
                { captainId: { in: teamPlayerIds } },
                { members: { some: { playerId: { in: teamPlayerIds } } } },
              ],
            },
          },
        ],
      },
      select: { id: true },
    });

    if (conflictingMemberRegistration) {
      throw new AppError(
        409,
        'One or more members of this team already have an active registration in this tournament.',
        'CONFLICTING_REGISTRATION'
      );
    }

    const status = activeCount >= tournament.maxParticipants
      ? RegistrationStatus.WAITLISTED
      : RegistrationStatus.CONFIRMED;

    const created = await tx.registration.create({
      data: {
        tournamentId,
        playerId: null,
        teamId: team.id,
        registrationType: RegistrationType.TEAM,
        status,
        idempotencyKey,
      },
      include: registrationInclude,
    });
    await createNotificationTx(tx, {
      userId: playerId,
      type: status === RegistrationStatus.WAITLISTED
        ? NotificationType.REGISTRATION_STATUS_UPDATED
        : NotificationType.REGISTRATION_CONFIRMED,
      title: status === RegistrationStatus.WAITLISTED
        ? `Team waitlisted for ${tournament.name}`
        : `Team registered for ${tournament.name}`,
      message: status === RegistrationStatus.WAITLISTED
        ? `The tournament is full. ${team.name} has been added to the waitlist for ${tournament.name}.`
        : `${team.name} is confirmed for ${tournament.name}.`,
      relatedEntityId: tournamentId,
      dedupeKey: `registration-confirmed:${created.id}`,
    });
    await createAuditLogTx(tx, {
      actorId: playerId,
      action: AuditAction.REGISTRATION_CREATED,
      entityType: 'Registration',
      entityId: created.id,
      details: { tournamentId, teamId: team.id, registrationType: 'TEAM' },
    });
    return created;
  });
}

export async function listTournamentRegistrations(
  tournamentId: string,
  requester: { id: string; role: Role },
  query: ListRegistrationsQuery
) {
  const tournament = await prisma.tournament.findUnique({
    where: { id: tournamentId },
    select: { id: true, organizerId: true },
  });

  if (!tournament) {
    throw new AppError(404, 'Tournament not found.', 'TOURNAMENT_NOT_FOUND');
  }

  if (requester.role !== Role.ADMIN && tournament.organizerId !== requester.id) {
    throw new AppError(
      403,
      'You do not have permission to view registrations for this tournament.',
      'FORBIDDEN'
    );
  }

  const where: Prisma.RegistrationWhereInput = {
    tournamentId,
    ...(query.status ? { status: query.status } : {}),
  };

  const skip = (query.page - 1) * query.limit;

  const [registrations, total] = await Promise.all([
    prisma.registration.findMany({
      where,
      include: registrationInclude,
      orderBy: { createdAt: 'desc' },
      skip,
      take: query.limit,
    }),
    prisma.registration.count({ where }),
  ]);

  return {
    registrations,
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit) || 1,
    },
  };
}

export async function listMyRegistrations(
  userId: string,
  query: ListRegistrationsQuery
) {
  const where: Prisma.RegistrationWhereInput = {
    ...(query.status ? { status: query.status } : {}),
    OR: [
      { playerId: userId },
      {
        team: {
          OR: [
            { captainId: userId },
            { members: { some: { playerId: userId } } },
          ],
        },
      },
    ],
  };

  const skip = (query.page - 1) * query.limit;

  const [registrations, total] = await Promise.all([
    prisma.registration.findMany({
      where,
      include: registrationInclude,
      orderBy: { createdAt: 'desc' },
      skip,
      take: query.limit,
    }),
    prisma.registration.count({ where }),
  ]);

  return {
    registrations,
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit) || 1,
    },
  };
}

export async function getRegistrationById(
  registrationId: string,
  requester: { id: string; role: Role }
) {
  const registration = await prisma.registration.findUnique({
    where: { id: registrationId },
    include: registrationInclude,
  });

  if (!registration) {
    throw new AppError(404, 'Registration not found.', 'REGISTRATION_NOT_FOUND');
  }

  const isAuthorized =
    requester.role === Role.ADMIN ||
    registration.tournament.organizerId === requester.id ||
    registration.playerId === requester.id ||
    registration.team?.captainId === requester.id ||
    Boolean(registration.team?.members.some((m) => m.player.id === requester.id));

  if (!isAuthorized) {
    throw new AppError(
      403,
      'You do not have permission to view this registration.',
      'FORBIDDEN'
    );
  }

  return registration;
}

async function promoteNextWaitlisted(tx: Prisma.TransactionClient, tournamentId: string): Promise<void> {
  const tournament = await tx.tournament.findUnique({
    where: { id: tournamentId },
    select: { id: true, name: true, maxParticipants: true },
  });
  if (!tournament) return;

  const confirmedCount = await tx.registration.count({
    where: { tournamentId, status: RegistrationStatus.CONFIRMED },
  });
  if (confirmedCount >= tournament.maxParticipants) return;

  const next = await tx.registration.findFirst({
    where: { tournamentId, status: RegistrationStatus.WAITLISTED },
    orderBy: { createdAt: 'asc' },
    include: registrationInclude,
  });
  if (!next) return;

  await tx.registration.update({
    where: { id: next.id },
    data: { status: RegistrationStatus.CONFIRMED },
  });

  const recipientId = next.playerId || next.team?.captainId;
  if (recipientId) {
    await createNotificationTx(tx, {
      userId: recipientId,
      type: NotificationType.REGISTRATION_STATUS_UPDATED,
      title: `Registration promoted for ${tournament.name}`,
      message: `You have been promoted from the waitlist and your registration is now confirmed.`,
      relatedEntityId: tournamentId,
      dedupeKey: `registration-promoted:${next.id}`,
    });
  }
}

async function lockTournamentAndReloadRegistration(
  tx: Prisma.TransactionClient,
  registrationId: string,
  tournamentId: string
) {
  await tx.$queryRaw`SELECT id FROM "tournaments" WHERE id = ${tournamentId} FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM "registrations" WHERE id = ${registrationId} FOR UPDATE`;

  const registration = await tx.registration.findUnique({
    where: { id: registrationId },
    include: { tournament: true, team: true, player: true },
  });
  if (!registration) {
    throw new AppError(404, 'Registration not found.', 'REGISTRATION_NOT_FOUND');
  }
  return registration;
}

export async function approveRegistration(
  registrationId: string,
  requester: { id: string; role: Role }
) {
  return prisma.$transaction(async (tx) => {
    const precheck = await tx.registration.findUnique({
      where: { id: registrationId },
      select: { id: true, tournamentId: true, tournament: { select: { organizerId: true } } },
    });
    if (!precheck) throw new AppError(404, 'Registration not found.', 'REGISTRATION_NOT_FOUND');
    if (requester.role !== Role.ADMIN && precheck.tournament.organizerId !== requester.id) {
      throw new AppError(403, 'Only the tournament organizer or an administrator can approve registrations.', 'FORBIDDEN');
    }

    const registration = await lockTournamentAndReloadRegistration(
      tx,
      registrationId,
      precheck.tournamentId
    );

    if (registration.status !== RegistrationStatus.PENDING) {
      throw new AppError(
        409,
        registration.status === RegistrationStatus.WAITLISTED
          ? 'Waitlisted registrations are promoted automatically in FIFO order.'
          : `Cannot approve registration with status ${registration.status}.`,
        'INVALID_REGISTRATION_STATUS'
      );
    }

    const confirmedCount = await tx.registration.count({
      where: { tournamentId: registration.tournamentId, status: RegistrationStatus.CONFIRMED },
    });
    if (confirmedCount >= registration.tournament.maxParticipants) {
      throw new AppError(409, 'Tournament capacity is full.', 'TOURNAMENT_CAPACITY_FULL');
    }

    const approved = await tx.registration.update({
      where: { id: registrationId },
      data: { status: RegistrationStatus.CONFIRMED },
      include: registrationInclude,
    });

    const recipientId = registration.playerId || registration.team?.captainId;
    if (recipientId) {
      await createNotificationTx(tx, {
        userId: recipientId,
        type: NotificationType.REGISTRATION_CONFIRMED,
        title: `Registration approved for ${registration.tournament.name}`,
        message: `Your registration for ${registration.tournament.name} is confirmed.`,
        relatedEntityId: registration.tournamentId,
        dedupeKey: `registration-approved:${registrationId}`,
      });
    }
    await createAuditLogTx(tx, {
      actorId: requester.id,
      action: AuditAction.REGISTRATION_APPROVED,
      entityType: 'Registration',
      entityId: registrationId,
      details: { status: RegistrationStatus.CONFIRMED, fromStatus: registration.status },
    });
    return approved;
  });
}

export async function rejectRegistration(
  registrationId: string,
  requester: { id: string; role: Role }
) {
  return prisma.$transaction(async (tx) => {
    const precheck = await tx.registration.findUnique({
      where: { id: registrationId },
      select: { id: true, tournamentId: true, tournament: { select: { organizerId: true } } },
    });
    if (!precheck) throw new AppError(404, 'Registration not found.', 'REGISTRATION_NOT_FOUND');
    if (requester.role !== Role.ADMIN && precheck.tournament.organizerId !== requester.id) {
      throw new AppError(403, 'Only the tournament organizer or an administrator can reject registrations.', 'FORBIDDEN');
    }

    const registration = await lockTournamentAndReloadRegistration(
      tx,
      registrationId,
      precheck.tournamentId
    );

    if (registration.status !== RegistrationStatus.PENDING && registration.status !== RegistrationStatus.WAITLISTED) {
      throw new AppError(409, `Cannot reject registration with status ${registration.status}.`, 'INVALID_REGISTRATION_STATUS');
    }

    const rejected = await tx.registration.update({
      where: { id: registrationId },
      data: { status: RegistrationStatus.REJECTED },
      include: registrationInclude,
    });

    const recipientId = registration.playerId || registration.team?.captainId;
    if (recipientId) {
      await createNotificationTx(tx, {
        userId: recipientId,
        type: NotificationType.REGISTRATION_STATUS_UPDATED,
        title: `Registration rejected for ${registration.tournament.name}`,
        message: `Your registration for ${registration.tournament.name} was rejected.`,
        relatedEntityId: registration.tournamentId,
        dedupeKey: `registration-rejected:${registrationId}`,
      });
    }
    await createAuditLogTx(tx, {
      actorId: requester.id,
      action: AuditAction.REGISTRATION_REJECTED,
      entityType: 'Registration',
      entityId: registrationId,
      details: { status: RegistrationStatus.REJECTED, fromStatus: registration.status },
    });
    return rejected;
  });
}

export async function cancelRegistration(
  registrationId: string,
  requester: { id: string; role: Role },
  tournamentId?: string
) {
  return prisma.$transaction(async (tx) => {
    const precheck = await tx.registration.findUnique({
      where: { id: registrationId },
      include: {
        tournament: {
          select: { id: true, status: true, organizerId: true },
        },
        team: {
          select: { id: true, captainId: true },
        },
      },
    });

    if (!precheck) {
      throw new AppError(404, 'Registration not found.', 'REGISTRATION_NOT_FOUND');
    }

    if (tournamentId && precheck.tournamentId !== tournamentId) {
      throw new AppError(404, 'Registration not found in this tournament.', 'REGISTRATION_NOT_FOUND');
    }

    const isOwner =
      precheck.registrationType === RegistrationType.INDIVIDUAL
        ? precheck.playerId === requester.id
        : precheck.team?.captainId === requester.id;

    const isOrganizer = precheck.tournament.organizerId === requester.id;
    if (requester.role !== Role.ADMIN && !isOwner && !isOrganizer) {
      throw new AppError(
        403,
        precheck.registrationType === RegistrationType.TEAM
          ? 'Only the team captain can cancel a team registration.'
          : 'You do not have permission to cancel this registration.',
        'FORBIDDEN'
      );
    }

    const existing = await lockTournamentAndReloadRegistration(
      tx,
      registrationId,
      precheck.tournamentId
    );

    if (
      existing.status === RegistrationStatus.CANCELLED ||
      existing.status === RegistrationStatus.REJECTED
    ) {
      throw new AppError(
        409,
        `Registration is already ${existing.status}.`,
        'INVALID_REGISTRATION_STATE'
      );
    }

    if (
      existing.tournament.status === TournamentStatus.COMPLETED ||
      existing.tournament.status === TournamentStatus.CANCELLED
    ) {
      throw new AppError(
        409,
        `Cannot cancel registration for a ${existing.tournament.status} tournament.`,
        'INVALID_TOURNAMENT_STATE'
      );
    }

    const cancelled = await tx.registration.update({
      where: { id: registrationId },
      data: { status: RegistrationStatus.CANCELLED },
      include: registrationInclude,
    });
    const recipientId = existing.playerId || existing.team?.captainId;
    await createAuditLogTx(tx, {
      actorId: requester.id,
      action: AuditAction.REGISTRATION_CANCELLED,
      entityType: 'Registration',
      entityId: registrationId,
      details: { tournamentId: existing.tournamentId },
    });
    if (recipientId) {
      await createNotificationTx(tx, {
        userId: recipientId,
        type: NotificationType.REGISTRATION_CANCELLED,
        title: 'Registration cancelled',
        message: `A registration for ${existing.tournamentId} was cancelled.`,
        relatedEntityId: existing.tournamentId,
        dedupeKey: `registration-cancelled:${registrationId}`,
      });
    }
    if (existing.status === RegistrationStatus.CONFIRMED) {
      await promoteNextWaitlisted(tx, existing.tournamentId);
    }
    return cancelled;
  });
}

