import nodemailer from 'nodemailer';
import { NotificationType, Prisma } from '@prisma/client';
import { getEnv } from '../config/env';
import { prisma } from '../lib/prisma';
import { AppError } from '../utils/appError';

const STALE_PROCESSING_MS = 5 * 60 * 1000;
const SMTP_CONNECTION_TIMEOUT_MS = 10_000;
const SMTP_GREETING_TIMEOUT_MS = 10_000;
const SMTP_SOCKET_TIMEOUT_MS = 15_000;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface NotificationMessage {
  userId: string;
  email?: string | null;
  type: NotificationType;
  title: string;
  message: string;
  relatedEntityId?: string;
  dedupeKey?: string;
}

export interface INotificationService {
  send(notification: NotificationMessage): Promise<void>;
}

export class ConsoleNotificationService implements INotificationService {
  async send(notification: NotificationMessage): Promise<void> {
    console.info(`[Notification] ${notification.type}: ${notification.title} -> ${notification.userId}`);
  }
}

export class EmailNotificationService implements INotificationService {
  async send(notification: NotificationMessage): Promise<void> {
    const env = getEnv();
    if (!env.smtpHost || !env.smtpPort || !env.smtpUsername || !env.smtpPassword || !env.smtpSenderEmail) {
      throw new AppError(
        503,
        'Email notification provider is not configured. SMTP_HOST, SMTP_PORT, SMTP_USERNAME, SMTP_PASSWORD, and SMTP_SENDER_EMAIL are required.',
        'EMAIL_NOT_CONFIGURED'
      );
    }
    if (!notification.email) {
      throw new AppError(400, 'Recipient email address is missing.', 'EMAIL_RECIPIENT_MISSING');
    }

    const transporter = nodemailer.createTransport({
      host: env.smtpHost,
      port: env.smtpPort,
      secure: env.smtpPort === 465,
      auth: { user: env.smtpUsername, pass: env.smtpPassword },
      connectionTimeout: SMTP_CONNECTION_TIMEOUT_MS,
      greetingTimeout: SMTP_GREETING_TIMEOUT_MS,
      socketTimeout: SMTP_SOCKET_TIMEOUT_MS,
    });

    await transporter.sendMail({
      from: env.smtpSenderEmail,
      to: notification.email,
      subject: notification.title,
      text: notification.message,
      html: `<h2>${escapeHtml(notification.title)}</h2><p>${escapeHtml(notification.message)}</p>`,
    });
  }
}

export class WhatsAppNotificationService {
  static createShareUrl(message: string): string {
    return `https://wa.me/?text=${encodeURIComponent(message)}`;
  }
}

export function getNotificationProvider(): INotificationService {
  const env = getEnv();
  if (env.nodeEnv === 'production' && env.smtpHost && env.smtpPort && env.smtpUsername && env.smtpPassword && env.smtpSenderEmail) {
    return new EmailNotificationService();
  }
  return new ConsoleNotificationService();
}

export async function dispatchNotification(notification: NotificationMessage): Promise<void> {
  const provider = getNotificationProvider();
  await provider.send(notification);
}

export async function createNotificationTx(
  tx: Prisma.TransactionClient,
  input: NotificationMessage
): Promise<void> {
  await tx.notification.createMany({
    data: {
      userId: input.userId,
      type: input.type,
      title: input.title,
      message: input.message,
      relatedEntityId: input.relatedEntityId,
      dedupeKey: input.dedupeKey,
    },
    skipDuplicates: true,
  });

  const timer = setTimeout(() => {
    void deliverPendingNotifications().catch(() => {});
  }, 25);
  timer.unref();
}

export async function deliverPendingNotifications(limit = 20): Promise<number> {
  const staleBefore = new Date(Date.now() - STALE_PROCESSING_MS);
  await prisma.notification.updateMany({
    where: {
      deliveryStatus: 'PROCESSING',
      createdAt: { lt: staleBefore },
    },
    data: {
      deliveryStatus: 'PENDING',
      deliveryError: 'Reclaimed stale processing notification.',
    },
  });

  const pending = await prisma.notification.findMany({
    where: { deliveryStatus: 'PENDING' },
    include: { user: { select: { email: true } } },
    orderBy: { createdAt: 'asc' },
    take: limit,
  });

  let processedCount = 0;

  for (const item of pending) {
    const claimed = await prisma.notification.updateMany({
      where: { id: item.id, deliveryStatus: 'PENDING' },
      data: {
        deliveryStatus: 'PROCESSING',
        deliveryAttemptCount: { increment: 1 },
      },
    });
    if (claimed.count === 0) continue;

    processedCount += 1;
    try {
      await dispatchNotification({
        userId: item.userId,
        email: item.user.email,
        type: item.type,
        title: item.title,
        message: item.message,
        relatedEntityId: item.relatedEntityId || undefined,
        dedupeKey: item.dedupeKey || undefined,
      });
      await prisma.notification.update({
        where: { id: item.id },
        data: { deliveryStatus: 'SENT', deliveryError: null },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Notification delivery failed.';
      await prisma.notification.update({
        where: { id: item.id },
        data: { deliveryStatus: 'FAILED', deliveryError: message },
      });
    }
  }

  return processedCount;
}

export async function listNotifications(userId: string, page = 1, limit = 20) {
  const skip = (page - 1) * limit;
  const [notifications, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.notification.count({ where: { userId, isRead: false } }),
  ]);
  const total = await prisma.notification.count({ where: { userId } });
  return {
    notifications,
    unreadCount,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) || 1 },
  };
}

export async function getUnreadNotificationCount(userId: string) {
  return prisma.notification.count({ where: { userId, isRead: false } });
}

export async function markNotificationRead(notificationId: string, userId: string) {
  const notification = await prisma.notification.findFirst({
    where: { id: notificationId, userId },
  });
  if (!notification) throw new AppError(404, 'Notification not found.', 'NOTIFICATION_NOT_FOUND');
  return prisma.notification.update({
    where: { id: notificationId },
    data: { isRead: true, readAt: new Date() },
  });
}

export async function retryNotificationDelivery(notificationId: string, userId: string) {
  const notification = await prisma.notification.findFirst({
    where: { id: notificationId, userId },
    include: { user: { select: { email: true } } },
  });
  if (!notification) throw new AppError(404, 'Notification not found.', 'NOTIFICATION_NOT_FOUND');

  const claimed = await prisma.notification.updateMany({
    where: { id: notificationId, userId, deliveryStatus: 'FAILED' },
    data: {
      deliveryStatus: 'PROCESSING',
      deliveryAttemptCount: { increment: 1 },
      deliveryError: null,
    },
  });
  if (claimed.count === 0) {
    throw new AppError(
      409,
      'Only failed notifications can be retried.',
      'NOTIFICATION_RETRY_NOT_ALLOWED'
    );
  }

  try {
    await dispatchNotification({
      userId,
      email: notification.user.email,
      type: notification.type,
      title: notification.title,
      message: notification.message,
      relatedEntityId: notification.relatedEntityId || undefined,
      dedupeKey: notification.dedupeKey || undefined,
    });
    return prisma.notification.update({
      where: { id: notificationId },
      data: { deliveryStatus: 'SENT', deliveryError: null },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Notification delivery failed.';
    return prisma.notification.update({
      where: { id: notificationId },
      data: { deliveryStatus: 'FAILED', deliveryError: message },
    });
  }
}

export async function markAllNotificationsRead(userId: string) {
  const result = await prisma.notification.updateMany({
    where: { userId, isRead: false },
    data: { isRead: true, readAt: new Date() },
  });
  return { updatedCount: result.count };
}
