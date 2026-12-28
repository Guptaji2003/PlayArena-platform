import { apiRequest } from './client';
import { AppNotification, Pagination } from '../types/models';

export async function listNotificationsApi(page = 1, limit = 20) {
  const res = await apiRequest<{
    notifications: AppNotification[];
    unreadCount: number;
    pagination: Pagination;
  }>('/notifications', { query: { page, limit } });
  return res.data;
}

export async function getUnreadNotificationCountApi() {
  const res = await apiRequest<{ unreadCount: number }>('/notifications/unread-count');
  return res.data.unreadCount;
}

export async function markNotificationReadApi(notificationId: string) {
  return apiRequest<{ notification: AppNotification }>(
    `/notifications/${notificationId}/read`,
    { method: 'PATCH' }
  );
}

export async function markAllNotificationsReadApi() {
  return apiRequest<{ updatedCount: number }>('/notifications/read-all', { method: 'PATCH' });
}

export async function retryNotificationDeliveryApi(notificationId: string) {
  return apiRequest<{ notification: AppNotification }>(
    `/notifications/${notificationId}/retry`,
    { method: 'POST' }
  );
}
