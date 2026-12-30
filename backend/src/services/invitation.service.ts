import crypto from 'node:crypto';
import { AuditAction, InvitationStatus, NotificationType, Prisma, RegistrationStatus, Role } from '@prisma/client';
import { getEnv } from '../config/env';
import { prisma } from '../lib/prisma';
import { AppError } from '../utils/appError';
import { createAuditLogTx } from './audit.service';
import { createNotificationTx } from './notification.service';

export interface CreateInvitationInput {
  email: string;
  expiresInHours?: number;
  expiresAt?: Date;
}

export interface ListInvitationsQuery {
  page: number;
  limit: number;
  status?: InvitationStatus;
}

const activeRegistrationStatuses: RegistrationStatus[] = [
  RegistrationStatus.CONFIRMED,
  RegistrationStatus.PENDING,
  RegistrationStatus.WAITLISTED,
];

const invitationInclude = {
  team: {
    select: {
      id: true,
      name: true,
      description: true,
      maxSize: true,
      captainId: true,
      captain: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
      _count: {
        select: {
          members: true,
        },
      },
    },
  },
  invitedBy: {
    select: {
      id: true,
      name: true,
      email: true,
    },
  },
  invitedPlayer: {
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
    },
  },
} as const;

type InvitationWithRelations = Prisma.TeamInvitationGetPayload<{
  include: typeof invitationInclude;
}>;

export function hashInvitationToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function buildInvitationShareLinks(token: string, teamName: string) {
  const env = getEnv();
  const shareUrl = `${env.frontendUrl}/invitations/token/${token}`;
  const whatsappText = `You are invited to join team "${teamName}" on PlayArena! View and respond to your invitation here: ${shareUrl}`;
  const whatsappShareUrl = `https://wa.me/?text=${encodeURIComponent(whatsappText)}`;

  return { shareUrl, whatsappShareUrl };
}

function formatInvitation(invitation: InvitationWithRelations, rawToken?: string) {
  const { token: _tokenHash, ...safeInvitation } = invitation;
  if (!rawToken) {
    return safeInvitation;
  }
  const links = buildInvitationShareLinks(rawToken, invitation.team.name);
  return {
    ...safeInvitation,
    token: rawToken,
    shareUrl: links.shareUrl,
    whatsappShareUrl: links.whatsappShareUrl,
  };
}

async function expireStaleInvitations(where: Prisma.TeamInvitationWhereInput): Promise<void> {
  await prisma.teamInvitation.updateMany({
    where: {
      ...where,
      status: InvitationStatus.PENDING,
      expiresAt: { lte: new Date() },
    },
    data: {
      status: InvitationStatus.EXPIRED,
    },
  });
}

async function markExpiredIfNeeded(invitationId: string): Promise<void> {
  await prisma.teamInvitation.updateMany({
    where: {
      id: invitationId,
      status: InvitationStatus.PENDING,
      expiresAt: { lte: new Date() },
    },
    data: {
      status: InvitationStatus.EXPIRED,
    },
  });
}

export async function createTeamInvitation(
  teamId: string,
  captainId: string,
  input: CreateInvitationInput
) {
  const normalizedEmail = input.email.trim().toLowerCase();

  let computedExpiresAt: Date;
  if (input.expiresAt) {
    if (input.expiresAt <= new Date()) {
      throw new AppError(
        400,
        'Invitation expiration date must be in the future.',
        'INVALID_EXPIRY'
      );
    }
    computedExpiresAt = input.expiresAt;
  } else {
    const hours = input.expiresInHours ?? 72;
    computedExpiresAt = new Date(Date.now() + hours * 60 * 60 * 1000);
  }

  // Expire any stale pending invitations for this team before transaction
  await expireStaleInvitations({ teamId });

  const { invitation, rawToken } = await prisma.$transaction(async (tx) => {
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

    if (team.captainId !== captainId) {
      throw new AppError(
        403,
        'Only the team captain can send team invitations.',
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

    const targetPlayer = await tx.user.findUnique({
      where: { email: normalizedEmail },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
      },
    });

    if (!targetPlayer) {
      throw new AppError(
        404,
        'No registered account found with that email address.',
        'PLAYER_NOT_FOUND'
      );
    }

    if (targetPlayer.id === captainId) {
      throw new AppError(
        400,
        'You cannot invite yourself to your own team.',
        'CANNOT_INVITE_SELF'
      );
    }

    if (targetPlayer.role !== Role.PLAYER) {
      throw new AppError(
        400,
        'Only accounts with the PLAYER role can be invited to a team.',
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
        'This player is already a member of the team.',
        'ALREADY_TEAM_MEMBER'
      );
    }

    const existingPending = await tx.teamInvitation.findFirst({
      where: {
        teamId,
        invitedPlayerId: targetPlayer.id,
        status: InvitationStatus.PENDING,
        expiresAt: { gt: new Date() },
      },
      select: { id: true },
    });

    if (existingPending) {
      throw new AppError(
        409,
        'A pending invitation already exists for this player on this team.',
        'DUPLICATE_PENDING_INVITATION'
      );
    }

    const rawToken = crypto.randomBytes(24).toString('hex');
    const tokenHash = hashInvitationToken(rawToken);

    const created = await tx.teamInvitation.create({
      data: {
        teamId,
        invitedById: captainId,
        invitedPlayerId: targetPlayer.id,
        token: tokenHash,
        status: InvitationStatus.PENDING,
        expiresAt: computedExpiresAt,
      },
      include: invitationInclude,
    });
    await createNotificationTx(tx, {
      userId: targetPlayer.id,
      type: NotificationType.TEAM_INVITATION_NEW,
      title: `Invitation to join ${team.name}`,
      message: `${team.name} invited you to join their team.`,
      relatedEntityId: created.id,
      dedupeKey: `team-invitation:new:${created.id}`,
    });
    await createAuditLogTx(tx, {
      actorId: captainId,
      action: AuditAction.TEAM_INVITATION_CREATED,
      entityType: 'TeamInvitation',
      entityId: created.id,
      details: { teamId, invitedPlayerId: targetPlayer.id },
    });
    return { invitation: created, rawToken };
  });

  return formatInvitation(invitation, rawToken);
}

export async function listTeamInvitations(
  teamId: string,
  requester: { id: string; role: Role },
  query: ListInvitationsQuery
) {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: { id: true, captainId: true },
  });

  if (!team) {
    throw new AppError(404, 'Team not found.', 'TEAM_NOT_FOUND');
  }

  if (requester.role !== Role.ADMIN && team.captainId !== requester.id) {
    throw new AppError(
      403,
      'Only the team captain can view sent invitations for this team.',
      'FORBIDDEN'
    );
  }

  await expireStaleInvitations({ teamId });

  const where: Prisma.TeamInvitationWhereInput = {
    teamId,
    ...(query.status ? { status: query.status } : {}),
  };

  const skip = (query.page - 1) * query.limit;

  const [invitations, total] = await Promise.all([
    prisma.teamInvitation.findMany({
      where,
      include: invitationInclude,
      orderBy: { createdAt: 'desc' },
      skip,
      take: query.limit,
    }),
    prisma.teamInvitation.count({ where }),
  ]);

  return {
    invitations: invitations.map((invitation) => formatInvitation(invitation)),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit) || 1,
    },
  };
}

export async function listReceivedInvitations(
  playerId: string,
  query: ListInvitationsQuery
) {
  await expireStaleInvitations({ invitedPlayerId: playerId });

  const where: Prisma.TeamInvitationWhereInput = {
    invitedPlayerId: playerId,
    ...(query.status ? { status: query.status } : {}),
  };

  const skip = (query.page - 1) * query.limit;

  const [invitations, total] = await Promise.all([
    prisma.teamInvitation.findMany({
      where,
      include: invitationInclude,
      orderBy: { createdAt: 'desc' },
      skip,
      take: query.limit,
    }),
    prisma.teamInvitation.count({ where }),
  ]);

  return {
    invitations: invitations.map((invitation) => formatInvitation(invitation)),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit) || 1,
    },
  };
}

export async function getInvitationById(
  invitationId: string,
  requester: { id: string; role: Role }
) {
  await markExpiredIfNeeded(invitationId);

  const invitation = await prisma.teamInvitation.findUnique({
    where: { id: invitationId },
    include: invitationInclude,
  });

  if (!invitation) {
    throw new AppError(404, 'Invitation not found.', 'INVITATION_NOT_FOUND');
  }

  const canView =
    requester.role === Role.ADMIN ||
    invitation.invitedPlayerId === requester.id ||
    invitation.team.captainId === requester.id;

  if (!canView) {
    throw new AppError(
      403,
      'You do not have permission to view this invitation.',
      'FORBIDDEN'
    );
  }

  return formatInvitation(invitation);
}

export async function getInvitationByToken(
  token: string,
  requester: { id: string; role: Role }
) {
  const tokenHash = hashInvitationToken(token);
  await expireStaleInvitations({ token: tokenHash });

  const invitation = await prisma.teamInvitation.findUnique({
    where: { token: tokenHash },
    include: invitationInclude,
  });

  if (!invitation) {
    throw new AppError(404, 'Invitation not found.', 'INVITATION_NOT_FOUND');
  }

  const canView =
    requester.role === Role.ADMIN ||
    invitation.invitedPlayerId === requester.id ||
    invitation.team.captainId === requester.id;

  if (!canView) {
    throw new AppError(
      403,
      'This invitation was issued for a different player account.',
      'FORBIDDEN'
    );
  }

  return formatInvitation(invitation);
}

export async function acceptInvitation(invitationId: string, playerId: string) {
  // Persist EXPIRED status before transaction if past expiration
  await markExpiredIfNeeded(invitationId);

  const accepted = await prisma.$transaction(async (tx) => {
    const invitation = await tx.teamInvitation.findUnique({
      where: { id: invitationId },
      select: {
        id: true,
        teamId: true,
        invitedPlayerId: true,
        status: true,
        expiresAt: true,
      },
    });

    if (!invitation) {
      throw new AppError(404, 'Invitation not found.', 'INVITATION_NOT_FOUND');
    }

    if (invitation.invitedPlayerId !== playerId) {
      throw new AppError(
        403,
        'Only the intended invited player can accept this invitation.',
        'FORBIDDEN'
      );
    }

    const player = await tx.user.findUnique({
      where: { id: playerId },
      select: { id: true, role: true },
    });

    if (!player || player.role !== Role.PLAYER) {
      throw new AppError(
        403,
        'Only PLAYER accounts can accept team invitations.',
        'FORBIDDEN'
      );
    }

    await tx.$queryRaw`SELECT id FROM "teams" WHERE id = ${invitation.teamId} FOR UPDATE`;

    const freshInvitation = await tx.teamInvitation.findUniqueOrThrow({
      where: { id: invitationId },
    });

    if (freshInvitation.status === InvitationStatus.EXPIRED || freshInvitation.expiresAt <= new Date()) {
      throw new AppError(
        409,
        'This invitation has expired and cannot be accepted.',
        'INVITATION_EXPIRED'
      );
    }

    if (freshInvitation.status !== InvitationStatus.PENDING) {
      throw new AppError(
        409,
        `Cannot accept invitation with status ${freshInvitation.status}.`,
        'INVALID_INVITATION_STATUS'
      );
    }

    const team = await tx.team.findUnique({
      where: { id: invitation.teamId },
      include: {
        _count: {
          select: { members: true },
        },
      },
    });

    if (!team) {
      throw new AppError(404, 'Team not found.', 'TEAM_NOT_FOUND');
    }

    if (team._count.members >= team.maxSize) {
      throw new AppError(
        409,
        `Team has already reached its maximum size of ${team.maxSize} members.`,
        'TEAM_SIZE_LIMIT_REACHED'
      );
    }

    const existingMembership = await tx.teamMember.findUnique({
      where: {
        teamId_playerId: {
          teamId: team.id,
          playerId,
        },
      },
      select: { id: true },
    });

    if (existingMembership) {
      throw new AppError(
        409,
        'You are already a member of this team.',
        'ALREADY_TEAM_MEMBER'
      );
    }

    // Validate active tournament registrations on this team
    const activeTeamRegs = await tx.registration.findMany({
      where: {
        teamId: team.id,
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

    for (const reg of activeTeamRegs) {
      if (
        reg.tournament.maxTeamSize !== null &&
        team._count.members + 1 > reg.tournament.maxTeamSize
      ) {
        throw new AppError(
          409,
          `Joining this team would exceed the maximum team size (${reg.tournament.maxTeamSize}) for registered tournament "${reg.tournament.name}".`,
          'TOURNAMENT_TEAM_SIZE_EXCEEDED'
        );
      }

      const conflictingReg = await tx.registration.findFirst({
        where: {
          tournamentId: reg.tournamentId,
          status: { in: activeRegistrationStatuses },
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

      if (conflictingReg) {
        throw new AppError(
          409,
          `You already have an active registration in tournament "${reg.tournament.name}".`,
          'TOURNAMENT_PARTICIPATION_CONFLICT'
        );
      }
    }

    await tx.teamMember.create({
      data: {
        teamId: team.id,
        playerId,
      },
    });

    const updated = await tx.teamInvitation.update({
      where: { id: invitationId },
      data: {
        status: InvitationStatus.ACCEPTED,
        respondedAt: new Date(),
      },
      include: invitationInclude,
    });
    await createNotificationTx(tx, {
      userId: updated.team.captainId,
      type: NotificationType.TEAM_INVITATION_ACCEPTED,
      title: 'Team invitation accepted',
      message: `${updated.invitedPlayer.name} accepted your invitation to join ${updated.team.name}.`,
      relatedEntityId: invitationId,
      dedupeKey: `team-invitation:accepted:${invitationId}`,
    });
    await createAuditLogTx(tx, {
      actorId: playerId,
      action: AuditAction.TEAM_INVITATION_ACCEPTED,
      entityType: 'TeamInvitation',
      entityId: invitationId,
      details: { teamId: team.id },
    });
    return updated;
  });

  return formatInvitation(accepted);
}

export async function rejectInvitation(invitationId: string, playerId: string) {
  await markExpiredIfNeeded(invitationId);

  const updated = await prisma.$transaction(async (tx) => {
    const precheck = await tx.teamInvitation.findUnique({
      where: { id: invitationId },
      select: { id: true, teamId: true, invitedPlayerId: true },
    });

    if (!precheck) {
      throw new AppError(404, 'Invitation not found.', 'INVITATION_NOT_FOUND');
    }

    if (precheck.invitedPlayerId !== playerId) {
      throw new AppError(
        403,
        'Only the intended invited player can reject this invitation.',
        'FORBIDDEN'
      );
    }

    await tx.$queryRaw`SELECT id FROM "teams" WHERE id = ${precheck.teamId} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "team_invitations" WHERE id = ${invitationId} FOR UPDATE`;

    const freshInvitation = await tx.teamInvitation.findUniqueOrThrow({
      where: { id: invitationId },
    });

    if (freshInvitation.status === InvitationStatus.EXPIRED || freshInvitation.expiresAt <= new Date()) {
      throw new AppError(
        409,
        'This invitation has already expired.',
        'INVITATION_EXPIRED'
      );
    }

    if (freshInvitation.status !== InvitationStatus.PENDING) {
      throw new AppError(
        409,
        `Cannot reject invitation with status ${freshInvitation.status}.`,
        'INVALID_INVITATION_STATUS'
      );
    }

    const updatedRows = await tx.teamInvitation.updateMany({
      where: { id: invitationId, status: InvitationStatus.PENDING },
      data: {
        status: InvitationStatus.REJECTED,
        respondedAt: new Date(),
      },
    });
    if (updatedRows.count === 0) {
      throw new AppError(
        409,
        'Invitation status has already changed and cannot be rejected.',
        'INVALID_INVITATION_STATUS'
      );
    }

    const rejected = await tx.teamInvitation.findUniqueOrThrow({
      where: { id: invitationId },
      include: invitationInclude,
    });

    await createNotificationTx(tx, {
      userId: rejected.team.captainId,
      type: NotificationType.TEAM_INVITATION_REJECTED,
      title: 'Team invitation rejected',
      message: `${rejected.invitedPlayer.name} rejected the invitation to join ${rejected.team.name}.`,
      relatedEntityId: invitationId,
      dedupeKey: `team-invitation:rejected:${invitationId}`,
    });

    await createAuditLogTx(tx, {
      actorId: playerId,
      action: AuditAction.TEAM_INVITATION_REJECTED,
      entityType: 'TeamInvitation',
      entityId: invitationId,
      details: { teamId: rejected.teamId },
    });

    return rejected;
  });

  return formatInvitation(updated);
}

export async function cancelInvitation(invitationId: string, requesterId: string) {
  await markExpiredIfNeeded(invitationId);

  const updated = await prisma.$transaction(async (tx) => {
    const precheck = await tx.teamInvitation.findUnique({
      where: { id: invitationId },
      include: {
        team: {
          select: { captainId: true },
        },
      },
    });

    if (!precheck) {
      throw new AppError(404, 'Invitation not found.', 'INVITATION_NOT_FOUND');
    }

    if (precheck.team.captainId !== requesterId) {
      throw new AppError(
        403,
        'Only the team captain can cancel sent invitations.',
        'FORBIDDEN'
      );
    }

    await tx.$queryRaw`SELECT id FROM "teams" WHERE id = ${precheck.teamId} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "team_invitations" WHERE id = ${invitationId} FOR UPDATE`;

    const freshInvitation = await tx.teamInvitation.findUniqueOrThrow({
      where: { id: invitationId },
    });

    if (freshInvitation.status === InvitationStatus.EXPIRED || freshInvitation.expiresAt <= new Date()) {
      throw new AppError(
        409,
        'This invitation has already expired.',
        'INVITATION_EXPIRED'
      );
    }

    if (freshInvitation.status !== InvitationStatus.PENDING) {
      throw new AppError(
        409,
        `Cannot cancel invitation with status ${freshInvitation.status}.`,
        'INVALID_INVITATION_STATUS'
      );
    }

    const updatedRows = await tx.teamInvitation.updateMany({
      where: { id: invitationId, status: InvitationStatus.PENDING },
      data: {
        status: InvitationStatus.CANCELLED,
        respondedAt: new Date(),
      },
    });
    if (updatedRows.count === 0) {
      throw new AppError(
        409,
        'Invitation status has already changed and cannot be cancelled.',
        'INVALID_INVITATION_STATUS'
      );
    }

    return tx.teamInvitation.findUniqueOrThrow({
      where: { id: invitationId },
      include: invitationInclude,
    });
  });

  return formatInvitation(updated);
}

