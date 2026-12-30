import { Router } from 'express';
import { Role } from '@prisma/client';
import { rescheduleMatchHandler } from '../controllers/fixture.controller';
import {
  getMatchHandler,
  updateMatchResultHandler,
  updateMatchStatusHandler,
} from '../controllers/match.controller';
import { authenticate, authorizeRoles, optionalAuthenticate } from '../middleware/auth';

const router = Router();

router.get('/:matchId', optionalAuthenticate, getMatchHandler);
router.put('/:matchId/result', authenticate, authorizeRoles(Role.ORGANIZER, Role.ADMIN), updateMatchResultHandler);
router.patch('/:matchId/status', authenticate, authorizeRoles(Role.ORGANIZER, Role.ADMIN), updateMatchStatusHandler);
router.patch(
  '/:matchId/schedule',
  authenticate,
  authorizeRoles(Role.ORGANIZER, Role.ADMIN),
  rescheduleMatchHandler
);

export default router;
