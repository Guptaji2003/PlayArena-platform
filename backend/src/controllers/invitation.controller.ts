import { Request, Response } from 'express';
import { InvitationStatus } from '@prisma/client';
import { z } from 'zod';
import {
  acceptInvitation,
  cancelInvitation,
  createTeamInvitation,
  getInvitationById,
  getInvitationByToken,
  listReceivedInvitations,
  listTeamInvitations,
  rejectInvitation,
} from '../services/invitation.service';
import { AppError } from '../utils/appError';
import { asyncHandler } from '../utils/asyncHandler';
import { parseWithSchema, uuidParamSchema } from '../utils/validate';

const createInvitationSchema = z.object({
  email: z
    .string({ required_error: 'Player email is required' })
    .trim()
    .email('Please provide a valid email address'),
  expiresInHours: z.coerce
    .number()
    .positive('expiresInHours must be greater than 0')
    .max(720, 'Expiration cannot exceed 30 days (720 hours)')
    .optional(),
  expiresAt: z.coerce.date().optional(),
});

const listInvitationsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.nativeEnum(InvitationStatus).optional(),
});

const tokenParamSchema = z
  .string()
  .trim()
  .min(16, 'Invalid invitation token')
  .max(128, 'Invalid invitation token');

export const createTeamInvitationHandler = asyncHandler(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
    }

    const teamId = parseWithSchema(uuidParamSchema, req.params.teamId, 'Invalid team ID');
    const input = parseWithSchema(createInvitationSchema, req.body);
    const invitation = await createTeamInvitation(teamId, req.user.id, input);

    res.status(201).json({
      success: true,
      message: 'Invitation sent successfully.',
      data: { invitation },
    });
  }
);

export const listTeamInvitationsHandler = asyncHandler(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
    }

    const teamId = parseWithSchema(uuidParamSchema, req.params.teamId, 'Invalid team ID');
    const query = parseWithSchema(
      listInvitationsQuerySchema,
      req.query,
      'Invalid query parameters'
    );
    const result = await listTeamInvitations(teamId, req.user, query);

    res.status(200).json({
      success: true,
      data: result,
    });
  }
);

export const listReceivedInvitationsHandler = asyncHandler(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
    }

    const query = parseWithSchema(
      listInvitationsQuerySchema,
      req.query,
      'Invalid query parameters'
    );
    const result = await listReceivedInvitations(req.user.id, query);

    res.status(200).json({
      success: true,
      data: result,
    });
  }
);

export const getInvitationHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
  }

  const invitationId = parseWithSchema(
    uuidParamSchema,
    req.params.invitationId,
    'Invalid invitation ID'
  );
  const invitation = await getInvitationById(invitationId, req.user);

  res.status(200).json({
    success: true,
    data: { invitation },
  });
});

export const getInvitationByTokenHandler = asyncHandler(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
    }

    const token = parseWithSchema(tokenParamSchema, req.params.token, 'Invalid invitation token');
    const invitation = await getInvitationByToken(token, req.user);

    res.status(200).json({
      success: true,
      data: { invitation },
    });
  }
);

export const acceptInvitationHandler = asyncHandler(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
    }

    const invitationId = parseWithSchema(
      uuidParamSchema,
      req.params.invitationId,
      'Invalid invitation ID'
    );
    const invitation = await acceptInvitation(invitationId, req.user.id);

    res.status(200).json({
      success: true,
      message: `You have joined ${invitation.team.name}.`,
      data: { invitation },
    });
  }
);

export const rejectInvitationHandler = asyncHandler(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
    }

    const invitationId = parseWithSchema(
      uuidParamSchema,
      req.params.invitationId,
      'Invalid invitation ID'
    );
    const invitation = await rejectInvitation(invitationId, req.user.id);

    res.status(200).json({
      success: true,
      message: 'Invitation rejected.',
      data: { invitation },
    });
  }
);

export const cancelInvitationHandler = asyncHandler(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
    }

    const invitationId = parseWithSchema(
      uuidParamSchema,
      req.params.invitationId,
      'Invalid invitation ID'
    );
    const invitation = await cancelInvitation(invitationId, req.user.id);

    res.status(200).json({
      success: true,
      message: 'Invitation cancelled.',
      data: { invitation },
    });
  }
);

