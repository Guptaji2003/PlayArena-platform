import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Crown, Mail, PlusCircle, Search, Users, X } from 'lucide-react';
import { getErrorMessage } from '../api/client';
import {
  acceptInvitationApi,
  listReceivedInvitationsApi,
  rejectInvitationApi,
} from '../api/invitations';
import { createTeamApi, listMyTeamsApi } from '../api/teams';
import { Alert } from '../components/ui/Alert';
import { EmptyState, LoadingSpinner } from '../components/ui/LoadingSpinner';
import { Pagination } from '../components/ui/Pagination';
import { InvitationStatusBadge } from '../components/ui/StatusBadge';
import { useAuth } from '../context/AuthContext';
import {
  InvitationStatus,
  Pagination as PaginationMeta,
  Team,
  TeamInvitation,
} from '../types/models';
import { formatDateTime } from '../utils/format';

export function MyTeamsPage() {
  const { user } = useAuth();
  const [teams, setTeams] = useState<Team[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    limit: 12,
    total: 0,
    totalPages: 1,
  });
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Received invitations state
  const [invitations, setInvitations] = useState<TeamInvitation[]>([]);
  const [invStatusFilter, setInvStatusFilter] = useState<InvitationStatus | ''>('');
  const [loadingInvitations, setLoadingInvitations] = useState(true);
  const [respondingId, setRespondingId] = useState<string | null>(null);

  // Create team form state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [maxSize, setMaxSize] = useState('15');
  const [isCreating, setIsCreating] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  const loadTeams = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await listMyTeamsApi({
        page,
        limit: 12,
        search: searchQuery || undefined,
      });
      setTeams(data.teams);
      setPagination(data.pagination);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  }, [page, searchQuery]);

  const loadReceivedInvitations = useCallback(async () => {
    setLoadingInvitations(true);
    try {
      const data = await listReceivedInvitationsApi({
        limit: 20,
        status: invStatusFilter || undefined,
      });
      setInvitations(data.invitations);
    } catch (err) {
      setFeedback({ type: 'error', message: getErrorMessage(err) });
    } finally {
      setLoadingInvitations(false);
    }
  }, [invStatusFilter]);

  useEffect(() => {
    void loadTeams();
  }, [loadTeams]);

  useEffect(() => {
    void loadReceivedInvitations();
  }, [loadReceivedInvitations]);

  const handleCreateTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (name.trim().length < 2) {
      setFeedback({ type: 'error', message: 'Team name must be at least 2 characters.' });
      return;
    }

    const parsedMax = Number(maxSize);
    if (!Number.isInteger(parsedMax) || parsedMax < 2 || parsedMax > 100) {
      setFeedback({
        type: 'error',
        message: 'Maximum team size must be a whole number between 2 and 100.',
      });
      return;
    }

    setIsCreating(true);
    try {
      const res = await createTeamApi({
        name: name.trim(),
        description: description.trim() || undefined,
        maxSize: parsedMax,
      });
      setName('');
      setDescription('');
      setMaxSize('15');
      setShowCreateForm(false);
      setFeedback({
        type: 'success',
        message: res.message || `Team "${res.data.team.name}" created.`,
      });
      await loadTeams();
    } catch (err) {
      setFeedback({ type: 'error', message: getErrorMessage(err) });
    } finally {
      setIsCreating(false);
    }
  };

  const handleAcceptInvitation = async (invitationId: string) => {
    setFeedback(null);
    setRespondingId(invitationId);
    try {
      const res = await acceptInvitationApi(invitationId);
      setFeedback({
        type: 'success',
        message: res.message || 'Invitation accepted.',
      });
      await Promise.all([loadReceivedInvitations(), loadTeams()]);
    } catch (err) {
      setFeedback({ type: 'error', message: getErrorMessage(err) });
      await loadReceivedInvitations();
    } finally {
      setRespondingId(null);
    }
  };

  const handleRejectInvitation = async (invitationId: string) => {
    setFeedback(null);
    setRespondingId(invitationId);
    try {
      const res = await rejectInvitationApi(invitationId);
      setFeedback({
        type: 'success',
        message: res.message || 'Invitation rejected.',
      });
      await loadReceivedInvitations();
    } catch (err) {
      setFeedback({ type: 'error', message: getErrorMessage(err) });
      await loadReceivedInvitations();
    } finally {
      setRespondingId(null);
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setSearchQuery(searchInput.trim());
  };

  const pendingCount = invitations.filter((inv) => inv.status === 'PENDING').length;

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">My Teams & Invitations</h1>
          <p className="mt-1 text-sm text-slate-600">
            Create teams, invite players, respond to received invitations, and manage rosters.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowCreateForm((prev) => !prev)}
          className="btn-primary"
        >
          <PlusCircle className="h-4 w-4" />
          {showCreateForm ? 'Close Form' : 'Create Team'}
        </button>
      </div>

      {feedback && (
        <Alert
          variant={feedback.type}
          message={feedback.message}
          onDismiss={() => setFeedback(null)}
        />
      )}

      {showCreateForm && (
        <form onSubmit={handleCreateTeam} className="card space-y-4 p-6">
          <h2 className="text-lg font-bold text-slate-900">Create a New Team</h2>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label htmlFor="team-name" className="block text-sm font-medium text-slate-700">
                Team Name *
              </label>
              <input
                id="team-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Northside Strikers"
                className="input-field mt-1"
              />
            </div>

            <div>
              <label htmlFor="team-max-size" className="block text-sm font-medium text-slate-700">
                Maximum Team Size *
              </label>
              <input
                id="team-max-size"
                type="number"
                min={2}
                max={100}
                required
                value={maxSize}
                onChange={(e) => setMaxSize(e.target.value)}
                className="input-field mt-1"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="team-description"
              className="block text-sm font-medium text-slate-700"
            >
              Description
            </label>
            <textarea
              id="team-description"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional team bio, sport focus, or notes"
              className="input-field mt-1"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="btn-secondary"
            >
              Cancel
            </button>
            <button type="submit" disabled={isCreating} className="btn-primary">
              {isCreating ? 'Creating...' : 'Create Team'}
            </button>
          </div>
        </form>
      )}

      {/* Received Invitations Section */}
      <section className="card p-6">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2.5">
            <Mail className="h-5 w-5 text-emerald-600" />
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Received Team Invitations
                {pendingCount > 0 && (
                  <span className="ml-2 inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                    {pendingCount} pending
                  </span>
                )}
              </h2>
              <p className="text-xs text-slate-600">
                Review invitations sent to your player account.
              </p>
            </div>
          </div>

          <select
            aria-label="Filter received invitations by status"
            value={invStatusFilter}
            onChange={(e) => setInvStatusFilter(e.target.value as InvitationStatus | '')}
            className="input-field w-44"
          >
            <option value="">All Statuses</option>
            <option value="PENDING">Pending</option>
            <option value="ACCEPTED">Accepted</option>
            <option value="REJECTED">Rejected</option>
            <option value="EXPIRED">Expired</option>
            <option value="CANCELLED">Cancelled</option>
          </select>
        </div>

        <div className="mt-4">
          {loadingInvitations ? (
            <LoadingSpinner label="Loading invitations..." />
          ) : invitations.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-200 py-6 text-center text-sm text-slate-500">
              No team invitations found.
            </p>
          ) : (
            <div className="divide-y divide-slate-200">
              {invitations.map((inv) => {
                const isPending = inv.status === 'PENDING';
                const busy = respondingId === inv.id;
                return (
                  <div
                    key={inv.id}
                    className="flex flex-col justify-between gap-4 py-4 sm:flex-row sm:items-center"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          to={`/invitations/${inv.id}`}
                          className="font-semibold text-slate-900 hover:text-emerald-700"
                        >
                          {inv.team.name}
                        </Link>
                        <InvitationStatusBadge status={inv.status} />
                      </div>
                      <p className="text-xs text-slate-600">
                        Captain: <strong>{inv.team.captain.name}</strong> ({inv.team.captain.email}) ·
                        Roster: {inv.team._count.members}/{inv.team.maxSize}
                      </p>
                      <p className="text-xs text-slate-500">
                        Sent: {formatDateTime(inv.createdAt)} · Expires:{' '}
                        {formatDateTime(inv.expiresAt)}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        to={`/invitations/${inv.id}`}
                        className="btn-secondary px-3 py-1.5 text-xs"
                      >
                        Details
                      </Link>
                      {isPending && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleAcceptInvitation(inv.id)}
                            className="btn-primary px-3 py-1.5 text-xs"
                          >
                            <Check className="h-3.5 w-3.5" />
                            {busy ? 'Processing...' : 'Accept'}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleRejectInvitation(inv.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                          >
                            <X className="h-3.5 w-3.5" />
                            Reject
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <section className="space-y-4">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <h2 className="text-lg font-bold text-slate-900">Teams You Belong To</h2>
        </div>

        <form onSubmit={handleSearchSubmit} className="card flex flex-wrap gap-2 p-4">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search my teams by name..."
              className="input-field pl-9"
            />
          </div>
          <button type="submit" className="btn-secondary">
            Search
          </button>
        </form>

        {error && <Alert variant="error" message={error} onDismiss={() => setError(null)} />}

        {isLoading ? (
          <LoadingSpinner label="Loading your teams..." />
        ) : teams.length === 0 ? (
          <EmptyState
            icon={<Users className="h-6 w-6" />}
            title="No teams found"
            description="You do not belong to any teams yet. Create a team to become captain and invite players."
            action={
              <button
                type="button"
                onClick={() => setShowCreateForm(true)}
                className="btn-primary"
              >
                <PlusCircle className="h-4 w-4" />
                Create Your First Team
              </button>
            }
          />
        ) : (
          <>
            <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
              {teams.map((team) => {
                const isCaptain = team.captainId === user?.id;
                return (
                  <div key={team.id} className="card flex flex-col justify-between p-5">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-lg font-bold text-slate-900">{team.name}</h3>
                        {isCaptain && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                            <Crown className="h-3 w-3" />
                            Captain
                          </span>
                        )}
                      </div>
                      <p className="mt-2 line-clamp-2 text-sm text-slate-600">
                        {team.description || 'No description provided.'}
                      </p>
                      <div className="mt-4 space-y-1 text-xs text-slate-500">
                        <p>Captain: {team.captain.name}</p>
                        <p>
                          Roster: {team.members.length} / {team.maxSize} members · Active entries:{' '}
                          {team._count?.registrations ?? 0}
                        </p>
                      </div>
                    </div>

                    <div className="mt-4 border-t border-slate-100 pt-3">
                      <Link to={`/teams/${team.id}`} className="btn-secondary w-full">
                        View & Manage Team
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
            <Pagination pagination={pagination} onPageChange={setPage} />
          </>
        )}
      </section>
    </div>
  );
}
