import { useCallback, useEffect, useState } from 'react';
import { Shield } from 'lucide-react';
import { getErrorMessage } from '../api/client';
import { listAuditLogsApi } from '../api/audit';
import { Alert } from '../components/ui/Alert';
import { LoadingSpinner, EmptyState } from '../components/ui/LoadingSpinner';
import { Pagination } from '../components/ui/Pagination';
import { AuditEvent, Pagination as PaginationMeta } from '../types/models';
import { formatDateTime } from '../utils/format';

function toDayBoundaryIso(dateStr: string, boundary: 'start' | 'end'): string | undefined {
  if (!dateStr) return undefined;
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return undefined;
  }
  const [year, month, day] = parts;
  const date =
    boundary === 'start'
      ? new Date(year, month - 1, day, 0, 0, 0, 0)
      : new Date(year, month - 1, day, 23, 59, 59, 999);
  return date.toISOString();
}

const AUDIT_ACTIONS = [
  'USER_REGISTERED',
  'USER_ACCOUNT_UPDATED',
  'PASSWORD_CHANGED',
  'TOURNAMENT_CREATED',
  'TOURNAMENT_UPDATED',
  'TOURNAMENT_PUBLISHED',
  'TOURNAMENT_UNPUBLISHED',
  'TOURNAMENT_CANCELLED',
  'TEAM_CREATED',
  'TEAM_UPDATED',
  'TEAM_MEMBER_ADDED',
  'TEAM_MEMBER_REMOVED',
  'TEAM_CAPTAIN_CHANGED',
  'TEAM_INVITATION_CREATED',
  'TEAM_INVITATION_ACCEPTED',
  'TEAM_INVITATION_REJECTED',
  'REGISTRATION_CREATED',
  'REGISTRATION_CANCELLED',
  'REGISTRATION_APPROVED',
  'REGISTRATION_REJECTED',
  'FIXTURE_GENERATED',
  'FIXTURE_PUBLISHED',
  'MATCH_RESULT_UPDATED',
  'MATCH_COMPLETED',
  'MATCH_STATUS_UPDATED',
  'MATCH_RESCHEDULED',
  'LEADERBOARD_RECALCULATED',
] as const;

export function AdminAuditLogsPage() {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [page, setPage] = useState(1);
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await listAuditLogsApi({
        page,
        limit: 20,
        action: action || undefined,
        entityType: entityType || undefined,
        dateFrom: toDayBoundaryIso(dateFrom, 'start'),
        dateTo: toDayBoundaryIso(dateTo, 'end'),
      });
      setEvents(data.events);
      setPagination(data.pagination);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [page, action, entityType, dateFrom, dateTo]);

  useEffect(() => { void load(); }, [load]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Audit Logs</h1>
        <p className="mt-1 text-sm text-slate-600">Security and platform activity history.</p>
      </div>

      <div className="card grid gap-3 p-4 sm:grid-cols-4">
        <select
          value={action}
          onChange={(e) => {
            setPage(1);
            setAction(e.target.value);
          }}
          aria-label="Filter by audit action"
          className="input-field"
        >
          <option value="">All Actions</option>
          {AUDIT_ACTIONS.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
        <input
          value={entityType}
          onChange={(e) => {
            setPage(1);
            setEntityType(e.target.value);
          }}
          placeholder="Entity type"
          className="input-field"
        />
        <input
          type="date"
          value={dateFrom}
          onChange={(e) => {
            setPage(1);
            setDateFrom(e.target.value);
          }}
          aria-label="Audit date from"
          className="input-field"
        />
        <input
          type="date"
          value={dateTo}
          onChange={(e) => {
            setPage(1);
            setDateTo(e.target.value);
          }}
          aria-label="Audit date to"
          className="input-field"
        />
      </div>

      {error && <Alert variant="error" message={error} onDismiss={() => setError(null)} />}

      {loading ? (
        <LoadingSpinner label="Loading audit logs..." />
      ) : events.length === 0 ? (
        <EmptyState icon={<Shield className="h-6 w-6" />} title="No audit events" description="No actions match the current filters." />
      ) : (
        <div className="card overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Entity</th>
                <th className="px-4 py-3">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {events.map((event) => (
                <tr key={event.id}>
                  <td className="px-4 py-3 text-slate-600">{formatDateTime(event.createdAt)}</td>
                  <td className="px-4 py-3"><span className="font-semibold">{event.actor.name}</span><span className="block text-xs text-slate-500">{event.actor.email}</span></td>
                  <td className="px-4 py-3 font-medium text-slate-900">{event.action}</td>
                  <td className="px-4 py-3"><span>{event.entityType}</span><span className="block text-xs text-slate-500">{event.entityId}</span></td>
                  <td className="max-w-md px-4 py-3 text-xs text-slate-600">{event.details ? JSON.stringify(event.details) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="p-4"><Pagination pagination={pagination} onPageChange={setPage} /></div>
        </div>
      )}
    </div>
  );
}
