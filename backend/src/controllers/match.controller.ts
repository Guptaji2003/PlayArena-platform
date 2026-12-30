import { MatchStatus } from '@prisma/client';
import { Request, Response } from 'express';
import { z } from 'zod';
import {
  calculateLeaderboard,
  getMatch,
  listTournamentMatches,
  updateMatchResult,
  updateMatchStatus,
} from '../services/match.service';
import { AppError } from '../utils/appError';
import { asyncHandler } from '../utils/asyncHandler';
import { parseWithSchema, uuidParamSchema } from '../utils/validate';

const resultSchema = z.object({
  participantAScore: z.coerce.number().int('Score must be an integer').min(0, 'Score cannot be negative').optional(),
  teamAScore: z.coerce.number().int('Score must be an integer').min(0, 'Score cannot be negative').optional(),
  participantBScore: z.coerce.number().int('Score must be an integer').min(0, 'Score cannot be negative').optional(),
  teamBScore: z.coerce.number().int('Score must be an integer').min(0, 'Score cannot be negative').optional(),
  isDraw: z.boolean().optional(),
  tieBreakerWinnerId: z.string().uuid('Invalid tie-break winner ID').optional(),
  complete: z.boolean().optional().default(true),
  overrideCompleted: z.boolean().optional().default(false),
  status: z.enum(['SCHEDULED', 'LIVE', 'COMPLETED', 'POSTPONED', 'CANCELLED']).optional(),
});

const statusSchema = z.object({
  status: z.nativeEnum(MatchStatus),
});

export const listTournamentMatchesHandler = asyncHandler(async (req: Request, res: Response) => {
  const tournamentId = parseWithSchema(uuidParamSchema, req.params.tournamentId, 'Invalid tournament ID');
  const fixture = await listTournamentMatches(tournamentId, req.user);
  res.status(200).json({ success: true, data: { fixture } });
});

export const getMatchHandler = asyncHandler(async (req: Request, res: Response) => {
  const matchId = parseWithSchema(uuidParamSchema, req.params.matchId, 'Invalid match ID');
  const match = await getMatch(matchId, req.user);
  res.status(200).json({ success: true, data: { match } });
});

export const updateMatchResultHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
  const matchId = parseWithSchema(uuidParamSchema, req.params.matchId, 'Invalid match ID');
  const parsed = parseWithSchema(resultSchema, req.body);
  const participantAScore = parsed.participantAScore ?? parsed.teamAScore;
  const participantBScore = parsed.participantBScore ?? parsed.teamBScore;
  if (participantAScore === undefined || participantBScore === undefined) {
    throw new AppError(400, 'Both participant scores are required.', 'INVALID_SCORE');
  }
  const input = {
    ...parsed,
    participantAScore,
    participantBScore,
    complete: parsed.status ? parsed.status === 'COMPLETED' : parsed.complete,
  };
  const match = await updateMatchResult(matchId, req.user, input);
  res.status(200).json({
    success: true,
    message: 'Match result updated successfully.',
    data: { match },
  });
});

export const updateMatchStatusHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
  const matchId = parseWithSchema(uuidParamSchema, req.params.matchId, 'Invalid match ID');
  const input = parseWithSchema(statusSchema, req.body);
  const match = await updateMatchStatus(matchId, req.user, input.status);
  res.status(200).json({
    success: true,
    message: 'Match status updated successfully.',
    data: { match },
  });
});

export const leaderboardHandler = asyncHandler(async (req: Request, res: Response) => {
  const tournamentId = parseWithSchema(uuidParamSchema, req.params.tournamentId, 'Invalid tournament ID');
  const leaderboard = await calculateLeaderboard(tournamentId);
  res.status(200).json({ success: true, data: { leaderboard } });
});
