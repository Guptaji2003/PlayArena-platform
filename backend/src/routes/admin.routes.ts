import { Router } from 'express';
import { Role } from '@prisma/client';
import { getAdminOverviewHandler } from '../controllers/admin.controller';
import { adminGetUser, adminListUsers, adminSetUserSuspensionHandler } from '../controllers/user.controller';
import { listTournamentsHandler } from '../controllers/tournament.controller';
import { authenticate, authorizeRoles } from '../middleware/auth';
import { listAuditLogsHandler } from '../controllers/audit.controller';

const router = Router();

router.use(authenticate, authorizeRoles(Role.ADMIN));

router.get('/overview', getAdminOverviewHandler);
router.get('/users', adminListUsers);
router.patch('/users/:userId/suspension', adminSetUserSuspensionHandler);
router.get('/users/:userId', adminGetUser);
router.get('/tournaments', listTournamentsHandler);
router.get('/audit-logs', listAuditLogsHandler);

export default router;

