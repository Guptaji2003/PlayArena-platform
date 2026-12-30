import React, { useCallback, useEffect, useState } from 'react';
import { Filter, Search, Users } from 'lucide-react';
import { listAdminUsersApi, setAdminUserSuspensionApi } from '../api/admin';
import { getErrorMessage } from '../api/client';
import { Alert } from '../components/ui/Alert';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { EmptyState, LoadingSpinner } from '../components/ui/LoadingSpinner';
import { Pagination } from '../components/ui/Pagination';
import { RoleBadge } from '../components/ui/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { Pagination as PaginationMeta, Role, User } from '../types/models';
import { formatDate } from '../utils/format';

export function AdminUsersPage() {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState<User[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 1,
  });
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [role, setRole] = useState<Role | ''>('');
  const [applied, setApplied] = useState({ search: '', role: '' as Role | '' });
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [actionTarget, setActionTarget] = useState<User | null>(null);
  const [isUpdatingSuspension, setIsUpdatingSuspension] = useState(false);

  const loadUsers = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await listAdminUsersApi({
        page,
        limit: 20,
        search: applied.search || undefined,
        role: applied.role || undefined,
      });
      setUsers(data.users);
      setPagination(data.pagination);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  }, [page, applied]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setApplied({ search: search.trim(), role });
  };

  const handleConfirmSuspension = async () => {
    if (!actionTarget) return;
    const nextSuspended = !Boolean(actionTarget.isSuspended);
    setIsUpdatingSuspension(true);
    setFeedback(null);
    try {
      const res = await setAdminUserSuspensionApi(actionTarget.id, nextSuspended);
      setFeedback({
        type: 'success',
        message: res.message || (nextSuspended ? 'User suspended.' : 'User unsuspended.'),
      });
      setActionTarget(null);
      await loadUsers();
    } catch (err) {
      setFeedback({ type: 'error', message: getErrorMessage(err) });
      setActionTarget(null);
    } finally {
      setIsUpdatingSuspension(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Platform Users</h1>
        <p className="mt-1 text-sm text-slate-600">
          Inspect registered players, organizers, and administrator accounts.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="card grid gap-3 p-4 sm:grid-cols-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name or email..."
            className="input-field pl-9"
          />
        </div>
        <select
          value={role}
          onChange={(e) => setRole(e.target.value as Role | '')}
          className="input-field"
        >
          <option value="">All Roles</option>
          <option value="PLAYER">Player</option>
          <option value="ORGANIZER">Organizer</option>
          <option value="ADMIN">Admin</option>
        </select>
        <button type="submit" className="btn-primary">
          <Filter className="h-4 w-4" />
          Apply Filters
        </button>
      </form>

      {feedback && (
        <Alert
          variant={feedback.type}
          message={feedback.message}
          onDismiss={() => setFeedback(null)}
        />
      )}

      {error && <Alert variant="error" message={error} onDismiss={() => setError(null)} />}

      {isLoading ? (
        <LoadingSpinner label="Loading platform users..." />
      ) : users.length === 0 ? (
        <EmptyState
          icon={<Users className="h-6 w-6" />}
          title="No users matched"
          description="Try adjusting your search or role filter."
        />
      ) : (
        <div className="space-y-4">
          <div className="card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-5 py-3">Name</th>
                    <th className="px-5 py-3">Email</th>
                    <th className="px-5 py-3">Role</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3">Joined</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {users.map((u) => {
                    const isSelf = currentUser?.id === u.id;
                    const suspended = Boolean(u.isSuspended);
                    return (
                      <tr key={u.id} className="hover:bg-slate-50">
                        <td className="px-5 py-3 font-medium text-slate-900">{u.name}</td>
                        <td className="px-5 py-3 text-slate-600">{u.email}</td>
                        <td className="px-5 py-3">
                          <RoleBadge role={u.role} />
                        </td>
                        <td className="px-5 py-3">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                              suspended
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {suspended ? 'Suspended' : 'Active'}
                          </span>
                        </td>
                        <td className="px-5 py-3 text-slate-500">{formatDate(u.createdAt)}</td>
                        <td className="px-5 py-3 text-right">
                          {isSelf ? (
                            <span className="text-xs text-slate-400">Current Admin</span>
                          ) : u.role === 'ADMIN' ? (
                            <span className="text-xs text-slate-400">Protected Admin</span>
                          ) : (
                            <button
                              type="button"
                              className={`${suspended ? 'btn-secondary' : 'btn-danger'} px-3 py-1 text-xs`}
                              onClick={() => setActionTarget(u)}
                            >
                              {suspended ? 'Unsuspend' : 'Suspend'}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <Pagination pagination={pagination} onPageChange={setPage} />
        </div>
      )}

      <ConfirmModal
        open={Boolean(actionTarget)}
        title={actionTarget?.isSuspended ? 'Unsuspend User Account' : 'Suspend User Account'}
        description={
          actionTarget?.isSuspended
            ? `Restore platform access for ${actionTarget?.name} (${actionTarget?.email})?`
            : `Suspend ${actionTarget?.name} (${actionTarget?.email})? They will be blocked from signing in and accessing protected endpoints until unsuspended.`
        }
        confirmLabel={actionTarget?.isSuspended ? 'Unsuspend' : 'Suspend'}
        variant={actionTarget?.isSuspended ? 'primary' : 'danger'}
        isSubmitting={isUpdatingSuspension}
        onConfirm={() => {
          void handleConfirmSuspension();
        }}
        onCancel={() => {
          if (!isUpdatingSuspension) setActionTarget(null);
        }}
      />
    </div>
  );
}

