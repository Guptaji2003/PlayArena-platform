import { Request, Response } from 'express';
import { Role } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { generateTournamentSummary } from '../services/ai-summary.service';
import { AppError } from '../utils/appError';
import { asyncHandler } from '../utils/asyncHandler';
import { parseWithSchema, uuidParamSchema } from '../utils/validate';

export const tournamentSummaryHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
  const tournamentId = parseWithSchema(uuidParamSchema, req.params.tournamentId, 'Invalid tournament ID');
  const tournament = await prisma.tournament.findUnique({
    where: { id: tournamentId },
    select: { organizerId: true },
  });
  if (!tournament) throw new AppError(404, 'Tournament not found.', 'TOURNAMENT_NOT_FOUND');
  if (req.user.role !== Role.ADMIN && tournament.organizerId !== req.user.id) {
    throw new AppError(403, 'Only the tournament organizer or an administrator can request summaries.', 'FORBIDDEN');
  }

  const summary = await generateTournamentSummary(tournamentId);
  res.status(200).json({ success: true, data: { summary } });
});
