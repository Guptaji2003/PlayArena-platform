import { Router } from 'express';
import {
  listNotificationsHandler,
  markAllNotificationsReadHandler,
  markNotificationReadHandler,
  retryNotificationDeliveryHandler,
  unreadCountHandler,
} from '../controllers/notification.controller';
import { authenticate } from '../middleware/auth';

const router = Router();
router.use(authenticate);
router.get('/', listNotificationsHandler);
router.get('/unread-count', unreadCountHandler);
router.patch('/read-all', markAllNotificationsReadHandler);
router.patch('/:notificationId/read', markNotificationReadHandler);
router.post('/:notificationId/retry', retryNotificationDeliveryHandler);

export default router;
