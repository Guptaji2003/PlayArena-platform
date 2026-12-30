import { Router } from 'express';
import { Role } from '@prisma/client';
import {
  approveRegistrationHandler,
  cancelRegistrationHandler,
  getRegistrationHandler,
  listMyRegistrationsHandler,
  rejectRegistrationHandler,
} from '../controllers/registration.controller';
import { authenticate, authorizeRoles } from '../middleware/auth';

const router = Router();

router.use(authenticate);

router.get('/my', listMyRegistrationsHandler);
router.get('/:registrationId', getRegistrationHandler);
router.delete(
  '/:registrationId/cancel',
  authorizeRoles(Role.PLAYER, Role.ADMIN),
  cancelRegistrationHandler
);
router.patch('/:registrationId/approve', authorizeRoles(Role.ORGANIZER, Role.ADMIN), approveRegistrationHandler);
router.patch('/:registrationId/reject', authorizeRoles(Role.ORGANIZER, Role.ADMIN), rejectRegistrationHandler);
router.patch(
  '/:registrationId/cancel',
  authorizeRoles(Role.PLAYER, Role.ADMIN),
  cancelRegistrationHandler
);

export default router;

