import { Role, TournamentStatus } from '@prisma/client';
import { Request, Response } from 'express';
import { z } from 'zod';
import {
  getOrganizerAnalytics,
  getPlayerStatistics,
  getTeamStatistics,
  getTournamentReport,
} from '../services/analytics.service';
import { prisma } from '../lib/prisma';
import { AppError } from '../utils/appError';
import { asyncHandler } from '../utils/asyncHandler';
import { parseWithSchema, uuidParamSchema } from '../utils/validate';

export const playerStatisticsHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
  const statistics = await getPlayerStatistics(req.user.id);
  res.status(200).json({ success: true, data: { statistics } });
});

export const teamStatisticsHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
  const teamId = parseWithSchema(uuidParamSchema, req.params.teamId, 'Invalid team ID');
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    include: { members: { select: { playerId: true } } },
  });
  if (!team) throw new AppError(404, 'Team not found.', 'TEAM_NOT_FOUND');
  const requester = req.user;
  if (!requester) throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
  const isMember = team.captainId === requester.id || team.members.some((member) => member.playerId === requester.id);
  if (requester.role !== Role.ADMIN && !isMember) {
    throw new AppError(403, 'Only team members or administrators can view team statistics.', 'FORBIDDEN');
  }
  const statistics = await getTeamStatistics(teamId);
  res.status(200).json({ success: true, data: { statistics } });
});

export const tournamentReportHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
  const tournamentId = parseWithSchema(uuidParamSchema, req.params.tournamentId, 'Invalid tournament ID');
  const tournament = await prisma.tournament.findUnique({ where: { id: tournamentId }, select: { organizerId: true } });
  if (!tournament) throw new AppError(404, 'Tournament not found.', 'TOURNAMENT_NOT_FOUND');
  if (req.user.role !== Role.ADMIN && tournament.organizerId !== req.user.id) {
    throw new AppError(403, 'Only the tournament organizer or an administrator can view tournament reports.', 'FORBIDDEN');
  }
  const report = await getTournamentReport(tournamentId);
  res.status(200).json({ success: true, data: { report } });
});

const analyticsFilterSchema = z.object({
  sport: z.string().trim().optional(),
  status: z.nativeEnum(TournamentStatus).optional(),
  dateFrom: z.coerce.date().optional(),
  dateTo: z.coerce.date().optional(),
});

export const organizerAnalyticsHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
  const filters = parseWithSchema(analyticsFilterSchema, req.query, 'Invalid analytics filters');
  const analytics = await getOrganizerAnalytics(req.user.id, req.user.role, filters);
  res.status(200).json({ success: true, data: { analytics } });
});
