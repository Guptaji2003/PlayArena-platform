import { Router } from 'express';
import { Role } from '@prisma/client';
import {
  organizerAnalyticsHandler,
  playerStatisticsHandler,
  teamStatisticsHandler,
  tournamentReportHandler,
} from '../controllers/analytics.controller';
import { authenticate, authorizeRoles } from '../middleware/auth';

const router = Router();
router.use(authenticate);
router.get('/player/me', playerStatisticsHandler);
router.get('/team/:teamId', teamStatisticsHandler);
router.get('/tournament/:tournamentId/report', tournamentReportHandler);
router.get(
  '/organizer',
  authorizeRoles(Role.ORGANIZER, Role.ADMIN),
  organizerAnalyticsHandler
);

export default router;
