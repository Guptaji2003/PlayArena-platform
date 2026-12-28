import { Router } from 'express';
import { Role } from '@prisma/client';
import {
  createTeamInvitationHandler,
  listTeamInvitationsHandler,
} from '../controllers/invitation.controller';
import {
  addTeamMemberHandler,
  createTeamHandler,
  deleteTeamHandler,
  getTeamHandler,
  leaveTeamHandler,
  listMyTeamsHandler,
  listTeamsHandler,
  removeTeamMemberHandler,
  transferTeamCaptainHandler,
  updateTeamHandler,
} from '../controllers/team.controller';
import { authenticate, authorizeRoles } from '../middleware/auth';

const router = Router();

router.use(authenticate);

router.get('/my-teams', listMyTeamsHandler);
router.get('/', listTeamsHandler);
router.post('/', authorizeRoles(Role.PLAYER), createTeamHandler);
router.get('/:teamId', getTeamHandler);
router.patch('/:teamId', authorizeRoles(Role.PLAYER), updateTeamHandler);
router.delete('/:teamId', authorizeRoles(Role.PLAYER), deleteTeamHandler);
router.post('/:teamId/members', authorizeRoles(Role.PLAYER), addTeamMemberHandler);
router.delete(
  '/:teamId/members/:memberId',
  authorizeRoles(Role.PLAYER),
  removeTeamMemberHandler
);
router.post('/:teamId/leave', authorizeRoles(Role.PLAYER), leaveTeamHandler);
router.patch(
  '/:teamId/transfer-captain',
  authorizeRoles(Role.PLAYER),
  transferTeamCaptainHandler
);

// Team invitations scoped under /api/teams/:teamId
router.post(
  '/:teamId/invite',
  authorizeRoles(Role.PLAYER),
  createTeamInvitationHandler
);
router.post(
  '/:teamId/invitations',
  authorizeRoles(Role.PLAYER),
  createTeamInvitationHandler
);
router.get(
  '/:teamId/invitations',
  authorizeRoles(Role.PLAYER, Role.ADMIN),
  listTeamInvitationsHandler
);

export default router;
