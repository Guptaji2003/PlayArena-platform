import { Router } from 'express';
import { Role } from '@prisma/client';
import {
  acceptInvitationHandler,
  cancelInvitationHandler,
  getInvitationByTokenHandler,
  getInvitationHandler,
  listReceivedInvitationsHandler,
  rejectInvitationHandler,
} from '../controllers/invitation.controller';
import { authenticate, authorizeRoles } from '../middleware/auth';

const router = Router();

router.use(authenticate);

router.get('/received', authorizeRoles(Role.PLAYER), listReceivedInvitationsHandler);
router.get('/token/:token', getInvitationByTokenHandler);
router.get('/:invitationId', getInvitationHandler);
router.patch('/:invitationId/accept', authorizeRoles(Role.PLAYER), acceptInvitationHandler);
router.patch('/:invitationId/reject', authorizeRoles(Role.PLAYER), rejectInvitationHandler);
router.patch('/:invitationId/cancel', authorizeRoles(Role.PLAYER), cancelInvitationHandler);

export default router;

