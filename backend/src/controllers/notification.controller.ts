import { Request, Response } from 'express';
import { z } from 'zod';
import {
  getUnreadNotificationCount,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  retryNotificationDelivery,
} from '../services/notification.service';
import { AppError } from '../utils/appError';
import { asyncHandler } from '../utils/asyncHandler';
import { parseWithSchema, uuidParamSchema } from '../utils/validate';

const listSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const listNotificationsHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
  const query = parseWithSchema(listSchema, req.query, 'Invalid query parameters');
  const data = await listNotifications(req.user.id, query.page, query.limit);
  res.status(200).json({ success: true, data });
});

export const unreadCountHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
  const unreadCount = await getUnreadNotificationCount(req.user.id);
  res.status(200).json({ success: true, data: { unreadCount } });
});

export const markNotificationReadHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
  const notificationId = parseWithSchema(uuidParamSchema, req.params.notificationId, 'Invalid notification ID');
  const notification = await markNotificationRead(notificationId, req.user.id);
  res.status(200).json({ success: true, message: 'Notification marked as read.', data: { notification } });
});

export const retryNotificationDeliveryHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
  const notificationId = parseWithSchema(uuidParamSchema, req.params.notificationId, 'Invalid notification ID');
  const notification = await retryNotificationDelivery(notificationId, req.user.id);
  res.status(200).json({ success: true, message: 'Notification delivery retried.', data: { notification } });
});

export const markAllNotificationsReadHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) throw new AppError(401, 'Authentication required.', 'UNAUTHORIZED');
  const data = await markAllNotificationsRead(req.user.id);
  res.status(200).json({ success: true, message: 'All notifications marked as read.', data });
});
