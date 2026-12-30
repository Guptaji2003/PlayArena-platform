import { AuditAction } from '@prisma/client';
import { Request, Response } from 'express';
import { z } from 'zod';
import { listAuditLogs } from '../services/audit.service';
import { AppError } from '../utils/appError';
import { asyncHandler } from '../utils/asyncHandler';
import { parseWithSchema } from '../utils/validate';

const auditFilterSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  action: z.nativeEnum(AuditAction).optional(),
  actorId: z.string().uuid().optional(),
  entityType: z.string().trim().optional(),
  entityId: z.string().uuid().optional(),
  dateFrom: z.coerce.date().optional(),
  dateTo: z.coerce.date().optional(),
});

export const listAuditLogsHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
  const filters = parseWithSchema(auditFilterSchema, req.query, 'Invalid audit log filters');
  const data = await listAuditLogs(filters);
  res.status(200).json({ success: true, data });
});
