import { Request, Response } from 'express';
import { RegistrationType, TournamentStatus } from '@prisma/client';
import { z } from 'zod';
import {
  cancelTournament,
  closeTournamentRegistration,
  createTournament,
  getTournamentById,
  listOrganizerTournaments,
  listTournaments,
  publishTournament,
  unpublishTournament,
  updateTournament,
} from '../services/tournament.service';
import { AppError } from '../utils/appError';
import { asyncHandler } from '../utils/asyncHandler';
import { parseWithSchema, uuidParamSchema } from '../utils/validate';

const SUPPORTED_TOURNAMENT_FORMATS = [
  'ROUND_ROBIN',
  'KNOCKOUT',
  'DOUBLE_ELIMINATION',
  'GROUP_KNOCKOUT',
] as const;

type SupportedTournamentFormat = (typeof SUPPORTED_TOURNAMENT_FORMATS)[number];

export function parseSupportedTournamentFormat(value: string): SupportedTournamentFormat | null {
  const normalized = value
    .trim()
    .toUpperCase()
    .replace(/[_\s+\-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  if (normalized === 'ROUND_ROBIN' || normalized === 'ROUNDROBIN') return 'ROUND_ROBIN';
  if (normalized === 'KNOCKOUT' || normalized === 'SINGLE_ELIMINATION') return 'KNOCKOUT';
  if (normalized === 'DOUBLE_ELIMINATION') return 'DOUBLE_ELIMINATION';
  if (normalized === 'GROUP_KNOCKOUT' || normalized === 'GROUP_STAGE_KNOCKOUT') return 'GROUP_KNOCKOUT';
  return null;
}

const dateFieldSchema = z.coerce.date({
  required_error: 'Date is required',
  invalid_type_error: 'Invalid date format',
});

const createTournamentSchema = z.object({
  name: z.string().trim().min(3, 'Tournament name must be at least 3 characters').max(150),
  description: z
    .string()
    .trim()
    .min(10, 'Description must be at least 10 characters')
    .max(5000),
  sport: z.string().trim().min(2, 'Sport is required').max(80),
  format: z
    .string({ required_error: 'Format is required' })
    .trim()
    .transform((val, ctx) => {
      const canonical = parseSupportedTournamentFormat(val);
      if (!canonical) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Format must be one of: ${SUPPORTED_TOURNAMENT_FORMATS.join(', ')}`,
        });
        return z.NEVER;
      }
      return canonical;
    }),
  registrationType: z.nativeEnum(RegistrationType),
  maxParticipants: z.coerce
    .number()
    .int('maxParticipants must be an integer')
    .min(2, 'maxParticipants must be at least 2')
    .max(10000),
  minTeamSize: z.coerce
    .number()
    .int('minTeamSize must be an integer')
    .min(1, 'minTeamSize must be at least 1')
    .max(100)
    .nullable()
    .optional(),
  leaderboardWinPoints: z.coerce.number().int().min(0).optional(),
  leaderboardDrawPoints: z.coerce.number().int().min(0).optional(),
  leaderboardLossPoints: z.coerce.number().int().min(0).optional(),
  groupCount: z.coerce.number().int().min(1).max(32).nullable().optional(),
  qualifiersPerGroup: z.coerce.number().int().min(1).max(32).nullable().optional(),
  maxTeamSize: z.coerce
    .number()
    .int('maxTeamSize must be an integer')
    .min(1, 'maxTeamSize must be at least 1')
    .max(100)
    .nullable()
    .optional(),
  registrationStartDate: dateFieldSchema,
  registrationEndDate: dateFieldSchema,
  startDate: dateFieldSchema,
  endDate: dateFieldSchema,
  venue: z.string().trim().min(2, 'Venue is required').max(255),
});

const updateTournamentSchema = createTournamentSchema.partial();

const listTournamentsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(12),
  search: z.string().trim().optional(),
  sport: z.string().trim().optional(),
  status: z.nativeEnum(TournamentStatus).optional(),
  registrationType: z.nativeEnum(RegistrationType).optional(),
  location: z.string().trim().optional(),
  venue: z.string().trim().optional(),
  date: z.coerce.date().optional(),
  startDateFrom: z.coerce.date().optional(),
  startDateTo: z.coerce.date().optional(),
});

export const createTournamentHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
  }

  const input = parseWithSchema(createTournamentSchema, req.body);
  const tournament = await createTournament(req.user.id, input);

  res.status(201).json({
    success: true,
    message: 'Tournament created successfully.',
    data: { tournament },
  });
});

export const listTournamentsHandler = asyncHandler(async (req: Request, res: Response) => {
  const parsed = parseWithSchema(
    listTournamentsQuerySchema,
    req.query,
    'Invalid query parameters'
  );
  const query = {
    ...parsed,
    location: parsed.location || parsed.venue,
  };
  const result = await listTournaments(query, req.user);

  res.status(200).json({
    success: true,
    data: result,
  });
});

export const listOrganizerTournamentsHandler = asyncHandler(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
    }

    const parsed = parseWithSchema(
      listTournamentsQuerySchema,
      req.query,
      'Invalid query parameters'
    );
    const query = {
      ...parsed,
      location: parsed.location || parsed.venue,
    };
    const result = await listOrganizerTournaments(req.user.id, query);

    res.status(200).json({
      success: true,
      data: result,
    });
  }
);

export const getTournamentHandler = asyncHandler(async (req: Request, res: Response) => {
  const tournamentId = parseWithSchema(
    uuidParamSchema,
    req.params.tournamentId,
    'Invalid tournament ID'
  );
  const tournament = await getTournamentById(tournamentId, req.user);

  res.status(200).json({
    success: true,
    data: { tournament },
  });
});

export const updateTournamentHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
  }

  const tournamentId = parseWithSchema(
    uuidParamSchema,
    req.params.tournamentId,
    'Invalid tournament ID'
  );
  const input = parseWithSchema(updateTournamentSchema, req.body);
  const tournament = await updateTournament(tournamentId, req.user, input);

  res.status(200).json({
    success: true,
    message: 'Tournament updated successfully.',
    data: { tournament },
  });
});

export const publishTournamentHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
  }

  const tournamentId = parseWithSchema(
    uuidParamSchema,
    req.params.tournamentId,
    'Invalid tournament ID'
  );
  const tournament = await publishTournament(tournamentId, req.user);

  res.status(200).json({
    success: true,
    message: 'Tournament published successfully.',
    data: { tournament },
  });
});

export const closeRegistrationHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
  }
  const tournamentId = parseWithSchema(uuidParamSchema, req.params.tournamentId, 'Invalid tournament ID');
  const tournament = await closeTournamentRegistration(tournamentId, req.user);
  res.status(200).json({
    success: true,
    message: 'Tournament registration closed successfully.',
    data: { tournament },
  });
});

export const unpublishTournamentHandler = asyncHandler(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
    }

    const tournamentId = parseWithSchema(
      uuidParamSchema,
      req.params.tournamentId,
      'Invalid tournament ID'
    );
    const tournament = await unpublishTournament(tournamentId, req.user);

    res.status(200).json({
      success: true,
      message: 'Tournament unpublished successfully.',
      data: { tournament },
    });
  }
);

export const cancelTournamentHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
  }

  const tournamentId = parseWithSchema(
    uuidParamSchema,
    req.params.tournamentId,
    'Invalid tournament ID'
  );
  const tournament = await cancelTournament(tournamentId, req.user);

  res.status(200).json({
    success: true,
    message: 'Tournament cancelled successfully.',
    data: { tournament },
  });
});

