import { Router } from 'express';
import { Role } from '@prisma/client';
import {
  cancelTournamentHandler,
  closeRegistrationHandler,
  createTournamentHandler,
  getTournamentHandler,
  listTournamentsHandler,
  publishTournamentHandler,
  unpublishTournamentHandler,
  updateTournamentHandler,
} from '../controllers/tournament.controller';
import {
  approveRegistrationHandler,
  cancelRegistrationHandler,
  listTournamentRegistrationsHandler,
  registerForTournamentHandler,
  rejectRegistrationHandler,
} from '../controllers/registration.controller';
import { authenticate, authorizeRoles, optionalAuthenticate } from '../middleware/auth';
import { leaderboardHandler, listTournamentMatchesHandler } from '../controllers/match.controller';
import { tournamentSummaryHandler } from '../controllers/ai-summary.controller';
import {
  generateFixturesHandler,
  getFixtureHandler,
  listFixturesHandler,
  publishFixturesHandler,
} from '../controllers/fixture.controller';

const router = Router();

router.get('/', optionalAuthenticate, listTournamentsHandler);
router.post(
  '/',
  authenticate,
  authorizeRoles(Role.ORGANIZER, Role.ADMIN),
  createTournamentHandler
);
router.get('/:tournamentId', optionalAuthenticate, getTournamentHandler);
router.patch(
  '/:tournamentId',
  authenticate,
  authorizeRoles(Role.ORGANIZER, Role.ADMIN),
  updateTournamentHandler
);
router.patch(
  '/:tournamentId/publish',
  authenticate,
  authorizeRoles(Role.ORGANIZER, Role.ADMIN),
  publishTournamentHandler
);
router.patch(
  '/:tournamentId/close-registration',
  authenticate,
  authorizeRoles(Role.ORGANIZER, Role.ADMIN),
  closeRegistrationHandler
);
router.patch(
  '/:tournamentId/unpublish',
  authenticate,
  authorizeRoles(Role.ORGANIZER, Role.ADMIN),
  unpublishTournamentHandler
);
router.patch(
  '/:tournamentId/cancel',
  authenticate,
  authorizeRoles(Role.ORGANIZER, Role.ADMIN),
  cancelTournamentHandler
);

// Fixture endpoints scoped under /api/tournaments/:tournamentId
router.post(
  '/:tournamentId/fixtures/generate',
  authenticate,
  authorizeRoles(Role.ORGANIZER, Role.ADMIN),
  generateFixturesHandler
);
router.get('/:tournamentId/fixtures', optionalAuthenticate, listFixturesHandler);
router.get('/:tournamentId/fixtures/:fixtureId', optionalAuthenticate, getFixtureHandler);
router.get('/:tournamentId/matches', optionalAuthenticate, listTournamentMatchesHandler);
router.get('/:tournamentId/leaderboard', leaderboardHandler);
router.get('/:tournamentId/ai-summary', authenticate, tournamentSummaryHandler);
router.patch(
  '/:tournamentId/fixtures/publish',
  authenticate,
  authorizeRoles(Role.ORGANIZER, Role.ADMIN),
  publishFixturesHandler
);

// Registration endpoints scoped under /api/tournaments/:tournamentId
router.post(
  '/:tournamentId/registrations',
  authenticate,
  authorizeRoles(Role.PLAYER),
  registerForTournamentHandler
);
router.post(
  '/:tournamentId/register',
  authenticate,
  authorizeRoles(Role.PLAYER),
  registerForTournamentHandler
);
router.patch('/:tournamentId/registrations/:registrationId/approve', authenticate, authorizeRoles(Role.ORGANIZER, Role.ADMIN), approveRegistrationHandler);
router.patch('/:tournamentId/registrations/:registrationId/reject', authenticate, authorizeRoles(Role.ORGANIZER, Role.ADMIN), rejectRegistrationHandler);
router.delete(
  '/:tournamentId/registrations/:registrationId',
  authenticate,
  authorizeRoles(Role.PLAYER, Role.ADMIN),
  cancelRegistrationHandler
);
router.get(
  '/:tournamentId/registrations',
  authenticate,
  authorizeRoles(Role.ORGANIZER, Role.ADMIN),
  listTournamentRegistrationsHandler
);

export default router;

