import { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck, RotateCw } from 'lucide-react';
import { getErrorMessage } from '../api/client';
import {
  listNotificationsApi,
  markAllNotificationsReadApi,
  markNotificationReadApi,
  retryNotificationDeliveryApi,
} from '../api/notifications';
import { Alert } from '../components/ui/Alert';
import { EmptyState, LoadingSpinner } from '../components/ui/LoadingSpinner';
import { Pagination } from '../components/ui/Pagination';
import { AppNotification, Pagination as PaginationMeta } from '../types/models';
import { formatDateTime } from '../utils/format';

export function NotificationsPage() {
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadNotifications = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await listNotificationsApi(page, 20);
      setNotifications(data.notifications);
      setPagination(data.pagination);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => { void loadNotifications(); }, [loadNotifications]);

  const markRead = async (notificationId: string) => {
    setBusy(true);
    try {
      await markNotificationReadApi(notificationId);
      window.dispatchEvent(new Event('playarena:notifications-updated'));
      await loadNotifications();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const retryDelivery = async (notificationId: string) => {
    setBusy(true);
    setError(null);
    try {
      await retryNotificationDeliveryApi(notificationId);
      window.dispatchEvent(new Event('playarena:notifications-updated'));
      await loadNotifications();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const markAllRead = async () => {
    setBusy(true);
    try {
      await markAllNotificationsReadApi();
      window.dispatchEvent(new Event('playarena:notifications-updated'));
      await loadNotifications();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Notifications</h1>
          <p className="mt-1 text-sm text-slate-600">Updates about registrations, teams, matches and tournaments.</p>
        </div>
        {notifications.some((notification) => !notification.isRead) && (
          <button type="button" className="btn-secondary" onClick={markAllRead} disabled={busy}>
            <CheckCheck className="h-4 w-4" /> Mark all as read
          </button>
        )}
      </div>

      {error && <Alert variant="error" message={error} onDismiss={() => setError(null)} />}

      {loading ? (
        <LoadingSpinner label="Loading notifications..." />
      ) : notifications.length === 0 ? (
        <EmptyState icon={<Bell className="h-6 w-6" />} title="No notifications" description="New tournament and match updates will appear here." />
      ) : (
        <div className="space-y-3">
          {notifications.map((notification) => (
            <article key={notification.id} className={`card p-4 ${notification.isRead ? 'border-slate-200' : 'border-emerald-300 bg-emerald-50/40'}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    {!notification.isRead && <span className="h-2 w-2 rounded-full bg-emerald-500" aria-label="Unread" />}
                    <h2 className="font-semibold text-slate-900">{notification.title}</h2>
                  </div>
                  <p className="mt-1 text-sm text-slate-700">{notification.message}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span>{formatDateTime(notification.createdAt)}</span>
                    {notification.deliveryStatus && (
                      <span
                        className={`rounded-full px-2 py-0.5 font-medium ${
                          notification.deliveryStatus === 'FAILED'
                            ? 'bg-rose-100 text-rose-700'
                            : notification.deliveryStatus === 'SENT'
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        Delivery: {notification.deliveryStatus}
                      </span>
                    )}
                    {notification.deliveryStatus === 'FAILED' && notification.deliveryError && (
                      <span className="text-rose-600">{notification.deliveryError}</span>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {notification.deliveryStatus === 'FAILED' && (
                    <button type="button" className="btn-secondary px-3 py-1.5 text-xs" onClick={() => retryDelivery(notification.id)} disabled={busy}>
                      <RotateCw className="h-3.5 w-3.5" /> Retry delivery
                    </button>
                  )}
                  {!notification.isRead && (
                    <button type="button" className="btn-secondary px-3 py-1.5 text-xs" onClick={() => markRead(notification.id)} disabled={busy}>
                      Mark read
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
          <Pagination pagination={pagination} onPageChange={setPage} />
        </div>
      )}
    </div>
  );
}
