import { AuditAction, InvitationStatus, Prisma, RegistrationStatus, Role } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { publicUserSelect } from './auth.service';
import { AppError } from '../utils/appError';
import { createAuditLogTx } from './audit.service';

export interface CreateTeamInput {
  name: string;
  description?: string;
  maxSize?: number;
}

export interface UpdateTeamInput {
  name?: string;
  description?: string | null;
  maxSize?: number;
}

export interface ListTeamsQuery {
  page: number;
  limit: number;
  search?: string;
}

export interface AddTeamMemberInput {
  playerId?: string;
  email?: string;
}

const activeRegistrationStatuses: RegistrationStatus[] = [
  RegistrationStatus.CONFIRMED,
  RegistrationStatus.PENDING,
  RegistrationStatus.WAITLISTED,
];

const teamDetailsInclude = {
  captain: {
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
    },
  },
  members: {
    orderBy: { createdAt: 'asc' as const },
    include: {
      player: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
        },
      },
    },
  },
  _count: {
    select: {
      members: true,
      registrations: {
        where: {
          status: { in: activeRegistrationStatuses },
        },
      },
    },
  },
} as const;

type TeamWithDetails = Prisma.TeamGetPayload<{
  include: typeof teamDetailsInclude;
}>;

function sanitizeTeamForRequester(
  team: TeamWithDetails,
  requester?: { id: string; role: Role }
) {
  const canSeeEmails = Boolean(
    requester &&
      (requester.role === Role.ADMIN ||
        team.captainId === requester.id ||
        team.members.some((member) => member.playerId === requester.id))
  );

  if (canSeeEmails) {
    return team;
  }

  const { email: _captainEmail, ...captainWithoutEmail } = team.captain;
  return {
    ...team,
    captain: captainWithoutEmail,
    members: team.members.map((member) => {
      const { email: _memberEmail, ...playerWithoutEmail } = member.player;
      return {
        ...member,
        player: playerWithoutEmail,
      };
    }),
  };
}

export async function createTeam(captainId: string, input: CreateTeamInput) {
  return prisma.$transaction(async (tx) => {
    const team = await tx.team.create({
      data: {
        name: input.name.trim(),
        description: input.description?.trim() || null,
        maxSize: input.maxSize ?? 15,
        captainId,
      },
    });

    await tx.teamMember.create({
      data: {
        teamId: team.id,
        playerId: captainId,
      },
    });

    await createAuditLogTx(tx, {
      actorId: captainId,
      action: AuditAction.TEAM_CREATED,
      entityType: 'Team',
      entityId: team.id,
      details: { name: team.name, maxSize: team.maxSize },
    });
    return tx.team.findUniqueOrThrow({
      where: { id: team.id },
      include: teamDetailsInclude,
    });
  });
}

export async function listTeams(
  query: ListTeamsQuery,
  requester?: { id: string; role: Role }
) {
  const where: Prisma.TeamWhereInput = {};

  if (query.search) {
    where.OR = [
      { name: { contains: query.search, mode: 'insensitive' } },
      { description: { contains: query.search, mode: 'insensitive' } },
    ];
  }

  const skip = (query.page - 1) * query.limit;

  const [teams, total] = await Promise.all([
    prisma.team.findMany({
      where,
      include: teamDetailsInclude,
      orderBy: { createdAt: 'desc' },
      skip,
      take: query.limit,
    }),
    prisma.team.count({ where }),
  ]);

  return {
    teams: teams.map((team) => sanitizeTeamForRequester(team, requester)),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit) || 1,
    },
  };
}

export async function listMyTeams(userId: string, query: ListTeamsQuery) {
  const where: Prisma.TeamWhereInput = {
    OR: [
      { captainId: userId },
      { members: { some: { playerId: userId } } },
    ],
  };

  if (query.search) {
    where.AND = [
      {
        OR: [
          { name: { contains: query.search, mode: 'insensitive' } },
          { description: { contains: query.search, mode: 'insensitive' } },
        ],
      },
    ];
  }

  const skip = (query.page - 1) * query.limit;

  const [teams, total] = await Promise.all([
    prisma.team.findMany({
      where,
      include: teamDetailsInclude,
      orderBy: { createdAt: 'desc' },
      skip,
      take: query.limit,
    }),
    prisma.team.count({ where }),
  ]);

  return {
    teams,
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit) || 1,
    },
  };
}

export async function getTeamById(
  teamId: string,
  requester?: { id: string; role: Role }
) {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    include: teamDetailsInclude,
  });

  if (!team) {
    throw new AppError(404, 'Team not found.', 'TEAM_NOT_FOUND');
  }

  return sanitizeTeamForRequester(team, requester);
}

export async function updateTeam(
  teamId: string,
  requesterId: string,
  input: UpdateTeamInput
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "teams" WHERE id = ${teamId} FOR UPDATE`;

    const existing = await tx.team.findUnique({
      where: { id: teamId },
      include: {
        _count: {
          select: { members: true },
        },
      },
    });

    if (!existing) {
      throw new AppError(404, 'Team not found.', 'TEAM_NOT_FOUND');
    }

    if (existing.captainId !== requesterId) {
      throw new AppError(403, 'Only the team captain can update this team.', 'FORBIDDEN');
    }

    if (input.maxSize !== undefined && input.maxSize < existing._count.members) {
      throw new AppError(
        409,
        `Cannot reduce maximum team size below current member count (${existing._count.members}).`,
        'TEAM_SIZE_BELOW_MEMBERS'
      );
    }

    const updated = await tx.team.update({
      where: { id: teamId },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.description !== undefined
          ? { description: input.description ? input.description.trim() : null }
          : {}),
        ...(input.maxSize !== undefined ? { maxSize: input.maxSize } : {}),
      },
      include: teamDetailsInclude,
    });

    await createAuditLogTx(tx, {
      actorId: requesterId,
      action: AuditAction.TEAM_UPDATED,
      entityType: 'Team',
      entityId: teamId,
      details: { updatedFields: Object.keys(input) },
    });

    return updated;
  });
}

export async function deleteTeam(teamId: string, requesterId: string) {
  const existing = await prisma.team.findUnique({
    where: { id: teamId },
    select: { id: true, captainId: true },
  });

  if (!existing) {
    throw new AppError(404, 'Team not found.', 'TEAM_NOT_FOUND');
  }

  if (existing.captainId !== requesterId) {
    throw new AppError(403, 'Only the team captain can delete this team.', 'FORBIDDEN');
  }

  const activeRegistration = await prisma.registration.findFirst({
    where: {
      teamId,
      status: { in: activeRegistrationStatuses },
    },
    select: { id: true, tournamentId: true },
  });

  if (activeRegistration) {
    throw new AppError(
      409,
      'Cannot delete a team with active tournament registrations. Cancel active registrations first.',
      'TEAM_HAS_ACTIVE_REGISTRATIONS'
    );
  }

  const anyRegistration = await prisma.registration.findFirst({
    where: { teamId },
    select: { id: true },
  });

  if (anyRegistration) {
    throw new AppError(
      409,
      'Cannot delete a team that has tournament registration history.',
      'TEAM_HAS_REGISTRATION_HISTORY'
    );
  }

  await prisma.team.delete({
    where: { id: teamId },
  });
}

export async function addTeamMember(
  teamId: string,
  requesterId: string,
  input: AddTeamMemberInput
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "teams" WHERE id = ${teamId} FOR UPDATE`;

    const team = await tx.team.findUnique({
      where: { id: teamId },
      include: {
        _count: {
          select: { members: true },
        },
      },
    });

    if (!team) {
      throw new AppError(404, 'Team not found.', 'TEAM_NOT_FOUND');
    }

    if (team.captainId !== requesterId) {
      throw new AppError(
        403,
        'Only the team captain can add members to this team.',
        'FORBIDDEN'
      );
    }

    if (team._count.members >= team.maxSize) {
      throw new AppError(
        409,
        `Team has reached its configured maximum size of ${team.maxSize} members.`,
        'TEAM_SIZE_LIMIT_REACHED'
      );
    }

    const targetPlayer = await tx.user.findFirst({
      where: input.playerId
        ? { id: input.playerId }
        : { email: input.email!.trim().toLowerCase() },
      select: publicUserSelect,
    });

    if (!targetPlayer) {
      throw new AppError(404, 'Target player account not found.', 'PLAYER_NOT_FOUND');
    }

    if (targetPlayer.role !== Role.PLAYER) {
      throw new AppError(
        400,
        'Only PLAYER accounts can be added as team members.',
        'INVALID_MEMBER_ROLE'
      );
    }

    const existingMembership = await tx.teamMember.findUnique({
      where: {
        teamId_playerId: {
          teamId,
          playerId: targetPlayer.id,
        },
      },
      select: { id: true },
    });

    if (existingMembership) {
      throw new AppError(
        409,
        'Player is already a member of this team.',
        'DUPLICATE_TEAM_MEMBER'
      );
    }

    const acceptedInvitation = await tx.teamInvitation.findFirst({
      where: {
        teamId,
        invitedPlayerId: targetPlayer.id,
        status: InvitationStatus.ACCEPTED,
      },
      select: { id: true },
    });

    if (!acceptedInvitation) {
      throw new AppError(
        403,
        'Player must accept a team invitation before being added to the roster.',
        'INVITATION_ACCEPTANCE_REQUIRED'
      );
    }

    // Ensure adding this member does not violate active tournament rules
    const teamActiveRegistrations = await tx.registration.findMany({
      where: {
        teamId,
        status: { in: activeRegistrationStatuses },
      },
      include: {
        tournament: {
          select: {
            id: true,
            name: true,
            maxTeamSize: true,
          },
        },
      },
    });

    if (teamActiveRegistrations.length > 0) {
      for (const reg of teamActiveRegistrations) {
        if (
          reg.tournament.maxTeamSize !== null &&
          team._count.members + 1 > reg.tournament.maxTeamSize
        ) {
          throw new AppError(
            409,
            `Adding this member would exceed the maximum team size (${reg.tournament.maxTeamSize}) for registered tournament "${reg.tournament.name}".`,
            'TOURNAMENT_TEAM_SIZE_EXCEEDED'
          );
        }
      }

      const tournamentIds = teamActiveRegistrations.map((r) => r.tournamentId);
      const conflictingRegistration = await tx.registration.findFirst({
        where: {
          tournamentId: { in: tournamentIds },
          status: { in: activeRegistrationStatuses },
          OR: [
            { playerId: targetPlayer.id },
            {
              team: {
                OR: [
                  { captainId: targetPlayer.id },
                  { members: { some: { playerId: targetPlayer.id } } },
                ],
              },
            },
          ],
        },
        select: { tournamentId: true },
      });

      if (conflictingRegistration) {
        throw new AppError(
          409,
          'This player already has a conflicting active registration in a tournament where this team is registered.',
          'TOURNAMENT_PARTICIPATION_CONFLICT'
        );
      }
    }

    await tx.teamMember.create({
      data: {
        teamId,
        playerId: targetPlayer.id,
      },
    });

    await createAuditLogTx(tx, {
      actorId: requesterId,
      action: AuditAction.TEAM_MEMBER_ADDED,
      entityType: 'Team',
      entityId: teamId,
      details: { playerId: targetPlayer.id },
    });

    return tx.team.findUniqueOrThrow({
      where: { id: teamId },
      include: teamDetailsInclude,
    });
  });
}

async function assertTeamRemovalKeepsTournamentEligibility(
  tx: Prisma.TransactionClient,
  teamId: string,
  nextMemberCount: number
) {
  const activeRegistrations = await tx.registration.findMany({
    where: {
      teamId,
      status: { in: activeRegistrationStatuses },
    },
    include: {
      tournament: {
        select: {
          id: true,
          name: true,
          minTeamSize: true,
        },
      },
    },
  });

  for (const reg of activeRegistrations) {
    if (
      reg.tournament.minTeamSize !== null &&
      nextMemberCount < reg.tournament.minTeamSize
    ) {
      throw new AppError(
        409,
        `Cannot reduce roster below ${reg.tournament.minTeamSize} members while actively registered in tournament "${reg.tournament.name}".`,
        'TOURNAMENT_MIN_TEAM_SIZE'
      );
    }
  }
}

export async function removeTeamMember(
  teamId: string,
  requesterId: string,
  memberIdentifier: string
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "teams" WHERE id = ${teamId} FOR UPDATE`;

    const team = await tx.team.findUnique({
      where: { id: teamId },
      include: {
        _count: {
          select: { members: true },
        },
      },
    });

    if (!team) {
      throw new AppError(404, 'Team not found.', 'TEAM_NOT_FOUND');
    }

    if (team.captainId !== requesterId) {
      throw new AppError(
        403,
        'Only the team captain can remove members from this team.',
        'FORBIDDEN'
      );
    }

    const membership = await tx.teamMember.findFirst({
      where: {
        teamId,
        OR: [{ playerId: memberIdentifier }, { id: memberIdentifier }],
      },
      select: { id: true, playerId: true },
    });

    if (!membership) {
      throw new AppError(404, 'Player is not a member of this team.', 'MEMBER_NOT_FOUND');
    }

    if (membership.playerId === team.captainId) {
      throw new AppError(
        400,
        'Cannot remove the team captain. Transfer captaincy to another member first.',
        'CAPTAIN_REMOVAL_FORBIDDEN'
      );
    }

    await assertTeamRemovalKeepsTournamentEligibility(
      tx,
      teamId,
      team._count.members - 1
    );

    await tx.teamMember.delete({
      where: { id: membership.id },
    });

    await createAuditLogTx(tx, {
      actorId: requesterId,
      action: AuditAction.TEAM_MEMBER_REMOVED,
      entityType: 'Team',
      entityId: teamId,
      details: { playerId: membership.playerId },
    });

    return tx.team.findUniqueOrThrow({
      where: { id: teamId },
      include: teamDetailsInclude,
    });
  });
}

export async function leaveTeam(
  teamId: string,
  playerId: string,
  newCaptainId?: string
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "teams" WHERE id = ${teamId} FOR UPDATE`;

    const team = await tx.team.findUnique({
      where: { id: teamId },
      include: {
        members: {
          select: { id: true, playerId: true },
        },
      },
    });

    if (!team) {
      throw new AppError(404, 'Team not found.', 'TEAM_NOT_FOUND');
    }

    const membership = team.members.find((m) => m.playerId === playerId);
    if (!membership) {
      throw new AppError(404, 'You are not a member of this team.', 'MEMBER_NOT_FOUND');
    }

    await assertTeamRemovalKeepsTournamentEligibility(
      tx,
      teamId,
      team.members.length - 1
    );

    if (team.captainId === playerId) {
      if (team.members.length <= 1) {
        throw new AppError(
          400,
          'You are the sole member and captain of this team. Delete the team instead of leaving.',
          'CAPTAIN_CANNOT_LEAVE_SOLE_MEMBER'
        );
      }

      if (!newCaptainId) {
        throw new AppError(
          400,
          'As team captain, you must transfer captaincy to another member before leaving.',
          'CAPTAIN_TRANSFER_REQUIRED'
        );
      }

      if (newCaptainId === playerId) {
        throw new AppError(
          400,
          'New captain must be a different team member.',
          'INVALID_OPERATION'
        );
      }

      const nextCaptainMembership = team.members.find((m) => m.playerId === newCaptainId);
      if (!nextCaptainMembership) {
        throw new AppError(
          404,
          'Selected new captain must be an existing member of the team.',
          'MEMBER_NOT_FOUND'
        );
      }

      const nextCaptainUser = await tx.user.findUnique({
        where: { id: newCaptainId },
        select: { id: true, role: true },
      });

      if (!nextCaptainUser || nextCaptainUser.role !== Role.PLAYER) {
        throw new AppError(
          400,
          'Team captain must have the PLAYER role.',
          'INVALID_MEMBER_ROLE'
        );
      }

      await tx.team.update({
        where: { id: teamId },
        data: { captainId: newCaptainId },
      });

      await createAuditLogTx(tx, {
        actorId: playerId,
        action: AuditAction.TEAM_CAPTAIN_CHANGED,
        entityType: 'Team',
        entityId: teamId,
        details: { previousCaptainId: playerId, newCaptainId },
      });
    }

    await tx.teamMember.delete({
      where: { id: membership.id },
    });

    await createAuditLogTx(tx, {
      actorId: playerId,
      action: AuditAction.TEAM_MEMBER_REMOVED,
      entityType: 'Team',
      entityId: teamId,
      details: { playerId, reason: 'LEFT_TEAM' },
    });

    return tx.team.findUniqueOrThrow({
      where: { id: teamId },
      include: teamDetailsInclude,
    });
  });
}

export async function transferTeamCaptain(
  teamId: string,
  requesterId: string,
  newCaptainId: string
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "teams" WHERE id = ${teamId} FOR UPDATE`;

    const team = await tx.team.findUnique({
      where: { id: teamId },
      select: { id: true, captainId: true },
    });

    if (!team) {
      throw new AppError(404, 'Team not found.', 'TEAM_NOT_FOUND');
    }

    if (team.captainId !== requesterId) {
      throw new AppError(
        403,
        'Only the current team captain can transfer captaincy.',
        'FORBIDDEN'
      );
    }

    if (newCaptainId === team.captainId) {
      throw new AppError(400, 'Selected player is already the team captain.', 'INVALID_OPERATION');
    }

    const membership = await tx.teamMember.findUnique({
      where: {
        teamId_playerId: {
          teamId,
          playerId: newCaptainId,
        },
      },
      include: {
        player: {
          select: { id: true, role: true },
        },
      },
    });

    if (!membership) {
      throw new AppError(
        404,
        'New captain must be an existing member of the team.',
        'MEMBER_NOT_FOUND'
      );
    }

    if (membership.player.role !== Role.PLAYER) {
      throw new AppError(400, 'Team captain must have the PLAYER role.', 'INVALID_MEMBER_ROLE');
    }

    const updated = await tx.team.update({
      where: { id: teamId },
      data: { captainId: newCaptainId },
      include: teamDetailsInclude,
    });

    await createAuditLogTx(tx, {
      actorId: requesterId,
      action: AuditAction.TEAM_CAPTAIN_CHANGED,
      entityType: 'Team',
      entityId: teamId,
      details: { previousCaptainId: requesterId, newCaptainId },
    });

    return updated;
  });
}
