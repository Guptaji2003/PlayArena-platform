import { Request, Response } from 'express';
import { z } from 'zod';
import {
  generateFixtures,
  getFixture,
  listFixtures,
  publishFixtures,
  rescheduleMatch,
} from '../services/fixture.service';
import { AppError } from '../utils/appError';
import { asyncHandler } from '../utils/asyncHandler';
import { parseWithSchema, uuidParamSchema } from '../utils/validate';

const generateFixturesSchema = z.object({
  format: z.string().trim().min(2).max(80).optional(),
  confirmOverwrite: z.boolean().optional().default(false),
  matchIntervalMinutes: z.coerce.number().int().min(5).max(1440).optional(),
  venues: z.array(z.string().trim().min(2).max(255)).max(20).optional(),
});

export const generateFixturesHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
  const tournamentId = parseWithSchema(uuidParamSchema, req.params.tournamentId, 'Invalid tournament ID');
  const options = parseWithSchema(generateFixturesSchema, req.body ?? {});
  const fixture = await generateFixtures(tournamentId, req.user, options);
  res.status(201).json({
    success: true,
    message: 'Fixtures generated successfully.',
    data: { fixture },
  });
});

export const listFixturesHandler = asyncHandler(async (req: Request, res: Response) => {
  const tournamentId = parseWithSchema(uuidParamSchema, req.params.tournamentId, 'Invalid tournament ID');
  const fixtures = await listFixtures(tournamentId, req.user);
  res.status(200).json({ success: true, data: { fixtures } });
});

export const getFixtureHandler = asyncHandler(async (req: Request, res: Response) => {
  const tournamentId = parseWithSchema(uuidParamSchema, req.params.tournamentId, 'Invalid tournament ID');
  const fixtureId = parseWithSchema(uuidParamSchema, req.params.fixtureId, 'Invalid fixture ID');
  const fixture = await getFixture(tournamentId, fixtureId, req.user);
  res.status(200).json({ success: true, data: { fixture } });
});

export const publishFixturesHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
  const tournamentId = parseWithSchema(uuidParamSchema, req.params.tournamentId, 'Invalid tournament ID');
  const fixture = await publishFixtures(tournamentId, req.user);
  res.status(200).json({
    success: true,
    message: 'Fixture schedule published successfully.',
    data: { fixture },
  });
});

const scheduleSchema = z.object({
  scheduledDate: z.string().min(1, 'Scheduled date is required'),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Start time must use HH:mm format'),
  venue: z.string().trim().min(2, 'Venue is required').max(255),
});

export const rescheduleMatchHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
  const matchId = parseWithSchema(uuidParamSchema, req.params.matchId, 'Invalid match ID');
  const input = parseWithSchema(scheduleSchema, req.body);
  const match = await rescheduleMatch(matchId, req.user, input);
  res.status(200).json({
    success: true,
    message: 'Match rescheduled successfully.',
    data: { match },
  });
});
