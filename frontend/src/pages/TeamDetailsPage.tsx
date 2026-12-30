import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Copy,
  Crown,
  Edit,
  LogOut,
  MessageCircle,
  Send,
  Trash2,
  UserMinus,
  XCircle,
} from 'lucide-react';
import { getErrorMessage } from '../api/client';
import {
  buildInvitationLink,
  buildWhatsAppShareUrl,
  cancelInvitationApi,
  createTeamInvitationApi,
  listTeamInvitationsApi,
} from '../api/invitations';
import {
  deleteTeamApi,
  getTeamApi,
  leaveTeamApi,
  removeTeamMemberApi,
  transferTeamCaptainApi,
  updateTeamApi,
} from '../api/teams';
import { Alert } from '../components/ui/Alert';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { LoadingSpinner } from '../components/ui/LoadingSpinner';
import { InvitationStatusBadge } from '../components/ui/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { Team, TeamInvitation, TeamStatistics } from '../types/models';
import { getTeamStatisticsApi } from '../api/analytics';
import { formatDate, formatDateTime } from '../utils/format';

export function TeamDetailsPage() {
  const { teamId } = useParams<{ teamId: string }>();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [team, setTeam] = useState<Team | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  // Edit team state
  const [isEditing, setIsEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editMaxSize, setEditMaxSize] = useState('15');
  const [savingEdit, setSavingEdit] = useState(false);

  // Invitation form & sent invitations state
  const [inviteEmail, setInviteEmail] = useState('');
  const [expiresInHours, setExpiresInHours] = useState('72');
  const [sendingInvite, setSendingInvite] = useState(false);
  const [latestCreatedInvite, setLatestCreatedInvite] = useState<TeamInvitation | null>(null);
  const [sentInvitations, setSentInvitations] = useState<TeamInvitation[]>([]);
  const [loadingInvitations, setLoadingInvitations] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Modals & destructive actions
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false);
  const [leaveNewCaptainId, setLeaveNewCaptainId] = useState('');
  const [memberToRemove, setMemberToRemove] = useState<{
    playerId: string;
    name: string;
  } | null>(null);
  const [captainCandidate, setCaptainCandidate] = useState<{
    playerId: string;
    name: string;
  } | null>(null);
  const [inviteToCancel, setInviteToCancel] = useState<TeamInvitation | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [statistics, setStatistics] = useState<TeamStatistics | null>(null);

  const isCaptain = Boolean(user && team && team.captainId === user.id);
  const isMember = Boolean(
    user && team && team.members.some((member) => member.playerId === user.id)
  );

  const loadTeam = useCallback(async () => {
    if (!teamId) return;
    setIsLoading(true);
    setError(null);
    try {
      const data = await getTeamApi(teamId);
      setTeam(data);
      setEditName(data.name);
      setEditDescription(data.description || '');
      setEditMaxSize(String(data.maxSize));
      try {
        setStatistics(await getTeamStatisticsApi(teamId));
      } catch {
        setStatistics(null);
      }

      const otherMembers = data.members.filter((m) => m.playerId !== data.captainId);
      setLeaveNewCaptainId((prev) =>
        prev && otherMembers.some((m) => m.playerId === prev)
          ? prev
          : otherMembers[0]?.playerId || ''
      );
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  }, [teamId]);

  const loadSentInvitations = useCallback(async () => {
    if (!teamId || !isCaptain) return;
    setLoadingInvitations(true);
    try {
      const data = await listTeamInvitationsApi(teamId, { limit: 50 });
      setSentInvitations(data.invitations);
    } catch (err) {
      setFeedback({ type: 'error', message: getErrorMessage(err) });
    } finally {
      setLoadingInvitations(false);
    }
  }, [teamId, isCaptain]);

  useEffect(() => {
    void loadTeam();
  }, [loadTeam]);

  useEffect(() => {
    void loadSentInvitations();
  }, [loadSentInvitations]);

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!team) return;
    setFeedback(null);

    if (editName.trim().length < 2) {
      setFeedback({ type: 'error', message: 'Team name must be at least 2 characters.' });
      return;
    }

    const parsedMaxSize = Number(editMaxSize);
    if (!Number.isInteger(parsedMaxSize) || parsedMaxSize < 2 || parsedMaxSize > 100) {
      setFeedback({
        type: 'error',
        message: 'Maximum team size must be a whole number between 2 and 100.',
      });
      return;
    }

    setSavingEdit(true);
    try {
      const res = await updateTeamApi(team.id, {
        name: editName.trim(),
        description: editDescription.trim() || null,
        maxSize: parsedMaxSize,
      });
      setTeam(res.data.team);
      setIsEditing(false);
      setFeedback({ type: 'success', message: res.message || 'Team updated.' });
    } catch (err) {
      setFeedback({ type: 'error', message: getErrorMessage(err) });
    } finally {
      setSavingEdit(false);
    }
  };

  const handleSendInvitation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!team) return;
    setFeedback(null);

    if (!inviteEmail.trim() || !inviteEmail.includes('@')) {
      setFeedback({ type: 'error', message: 'Please enter a valid player email address.' });
      return;
    }

    setSendingInvite(true);
    try {
      const res = await createTeamInvitationApi(team.id, {
        email: inviteEmail.trim(),
        expiresInHours: Number(expiresInHours),
      });
      setLatestCreatedInvite(res.data.invitation);
      setInviteEmail('');
      setFeedback({
        type: 'success',
        message:
          res.message || `Invitation sent to ${res.data.invitation.invitedPlayer.name}.`,
      });
      await loadSentInvitations();
    } catch (err) {
      setFeedback({ type: 'error', message: getErrorMessage(err) });
    } finally {
      setSendingInvite(false);
    }
  };

  const handleCopyLink = async (inv: TeamInvitation) => {
    const link = buildInvitationLink(inv.token);
    try {
      await navigator.clipboard.writeText(link);
      setCopiedId(inv.id);
      setTimeout(() => setCopiedId((curr) => (curr === inv.id ? null : curr)), 2000);
    } catch {
      setFeedback({
        type: 'error',
        message: `Could not access clipboard. Share link: ${link}`,
      });
    }
  };

  const handleCancelInvitation = async () => {
    if (!inviteToCancel) return;
    setFeedback(null);
    setActionBusy(true);
    try {
      const res = await cancelInvitationApi(inviteToCancel.id);
      setInviteToCancel(null);
      setFeedback({ type: 'success', message: res.message || 'Invitation cancelled.' });
      await loadSentInvitations();
    } catch (err) {
      setFeedback({ type: 'error', message: getErrorMessage(err) });
      setInviteToCancel(null);
    } finally {
      setActionBusy(false);
    }
  };

  const handleRemoveMember = async () => {
    if (!team || !memberToRemove) return;
    setFeedback(null);
    setActionBusy(true);
    try {
      const res = await removeTeamMemberApi(team.id, memberToRemove.playerId);
      setTeam(res.data.team);
      setMemberToRemove(null);
      setFeedback({ type: 'success', message: res.message || 'Member removed.' });
    } catch (err) {
      setFeedback({ type: 'error', message: getErrorMessage(err) });
      setMemberToRemove(null);
    } finally {
      setActionBusy(false);
    }
  };

  const handleTransferCaptain = async () => {
    if (!team || !captainCandidate) return;
    setFeedback(null);
    setActionBusy(true);
    try {
      const res = await transferTeamCaptainApi(team.id, captainCandidate.playerId);
      setTeam(res.data.team);
      setCaptainCandidate(null);
      setFeedback({
        type: 'success',
        message: res.message || 'Captaincy transferred successfully.',
      });
    } catch (err) {
      setFeedback({ type: 'error', message: getErrorMessage(err) });
      setCaptainCandidate(null);
    } finally {
      setActionBusy(false);
    }
  };

  const handleLeaveTeam = async () => {
    if (!team) return;
    setFeedback(null);
    setActionBusy(true);
    try {
      await leaveTeamApi(team.id, isCaptain ? leaveNewCaptainId || undefined : undefined);
      setConfirmLeaveOpen(false);
      navigate('/teams/my', { replace: true });
    } catch (err) {
      setFeedback({ type: 'error', message: getErrorMessage(err) });
      setConfirmLeaveOpen(false);
    } finally {
      setActionBusy(false);
    }
  };

  const handleDeleteTeam = async () => {
    if (!team) return;
    setFeedback(null);
    setActionBusy(true);
    try {
      await deleteTeamApi(team.id);
      navigate('/teams/my', { replace: true });
    } catch (err) {
      setFeedback({ type: 'error', message: getErrorMessage(err) });
      setConfirmDeleteOpen(false);
    } finally {
      setActionBusy(false);
    }
  };

  if (isLoading) {
    return <LoadingSpinner label="Loading team details..." />;
  }

  if (error || !team) {
    return (
      <div className="space-y-4">
        <Link to="/teams/my" className="btn-secondary">
          <ArrowLeft className="h-4 w-4" />
          Back to My Teams
        </Link>
        <Alert variant="error" message={error || 'Team not found.'} />
      </div>
    );
  }

  const otherMembers = team.members.filter((m) => m.playerId !== team.captainId);
  const teamFull = team.members.length >= team.maxSize;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link to="/teams/my" className="btn-secondary">
          <ArrowLeft className="h-4 w-4" />
          Back to My Teams
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          {isMember && !(isCaptain && otherMembers.length === 0) && (
            <button
              type="button"
              onClick={() => setConfirmLeaveOpen(true)}
              className="btn-secondary text-rose-700 hover:bg-rose-50"
            >
              <LogOut className="h-4 w-4" />
              Leave Team
            </button>
          )}

          {isCaptain && (
            <>
              <button
                type="button"
                onClick={() => setIsEditing((prev) => !prev)}
                className="btn-secondary"
              >
                <Edit className="h-4 w-4" />
                {isEditing ? 'Cancel Edit' : 'Edit Team'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(true)}
                className="btn-danger"
              >
                <Trash2 className="h-4 w-4" />
                Delete Team
              </button>
            </>
          )}
        </div>
      </div>

      {feedback && (
        <Alert
          variant={feedback.type}
          message={feedback.message}
          onDismiss={() => setFeedback(null)}
        />
      )}

      <div className="card p-6">
        {isEditing && isCaptain ? (
          <form onSubmit={handleSaveEdit} className="space-y-4">
            <h2 className="text-lg font-bold text-slate-900">Edit Team Details</h2>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label htmlFor="edit-team-name" className="block text-sm font-medium text-slate-700">
                  Team Name *
                </label>
                <input
                  id="edit-team-name"
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="input-field mt-1"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-team-maxsize"
                  className="block text-sm font-medium text-slate-700"
                >
                  Maximum Team Size *
                </label>
                <input
                  id="edit-team-maxsize"
                  type="number"
                  min={Math.max(2, team.members.length)}
                  max={100}
                  required
                  value={editMaxSize}
                  onChange={(e) => setEditMaxSize(e.target.value)}
                  className="input-field mt-1"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="edit-team-desc"
                className="block text-sm font-medium text-slate-700"
              >
                Description
              </label>
              <textarea
                id="edit-team-desc"
                rows={3}
                value={editDescription}
                onChange={(e) => setEditDescription(e.target.value)}
                className="input-field mt-1"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                className="btn-secondary"
              >
                Cancel
              </button>
              <button type="submit" disabled={savingEdit} className="btn-primary">
                {savingEdit ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        ) : (
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-bold text-slate-900">{team.name}</h1>
              {isCaptain && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                  <Crown className="h-3.5 w-3.5" />
                  You are Captain
                </span>
              )}
            </div>
            <p className="mt-2 text-sm text-slate-600">
              {team.description || 'No team description provided.'}
            </p>
            <div className="mt-4 flex flex-wrap gap-6 border-t border-slate-100 pt-4 text-sm text-slate-600">
              <span>
                Captain: <strong className="text-slate-900">{team.captain.name}</strong>
                {team.captain.email ? ` (${team.captain.email})` : ''}
              </span>
              <span>
                Roster Capacity:{' '}
                <strong className="text-slate-900">
                  {team.members.length} / {team.maxSize}
                </strong>{' '}
                members
              </span>
              <span>Created: {formatDate(team.createdAt)}</span>
            </div>
          </div>
        )}
      </div>

      {statistics && (
        <section className="card p-5">
          <h2 className="text-lg font-bold text-slate-900">Team Performance</h2>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
            {[
              ['Tournaments', statistics.tournamentsParticipated],
              ['Matches', statistics.matchesPlayed],
              ['Wins', statistics.wins],
              ['Draws', statistics.draws],
              ['Losses', statistics.losses],
              ['Points', statistics.points],
              ['Scores For', statistics.scoresFor],
              ['Scores Against', statistics.scoresAgainst],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-lg border border-slate-200 p-3">
                <p className="text-xs text-slate-500">{label}</p>
                <p className="mt-1 text-xl font-bold text-slate-900">{value}</p>
              </div>
            ))}
          </div>
          {statistics.rankingHistory.length > 0 && (
            <div className="mt-4 border-t border-slate-100 pt-4">
              <h3 className="text-sm font-semibold text-slate-800">Tournament Ranking History</h3>
              <ul className="mt-2 divide-y divide-slate-100 text-sm">
                {statistics.rankingHistory.map((item) => (
                  <li key={item.tournamentId} className="flex items-center justify-between py-2">
                    <Link
                      to={`/tournaments/${item.tournamentId}`}
                      className="font-medium text-emerald-700 hover:underline"
                    >
                      {item.tournamentName}
                    </Link>
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                      {item.rank !== null ? `Rank #${item.rank}` : 'Unranked'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* Captain Invitation Controls */}
      {isCaptain && (
        <div className="grid gap-6 lg:grid-cols-2">
          <form onSubmit={handleSendInvitation} className="card space-y-4 p-6">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Invite Player to Team</h2>
              <p className="mt-1 text-sm text-slate-600">
                Invite a registered PLAYER account by email. You can also share the generated
                invitation link on WhatsApp.
              </p>
            </div>

            {teamFull && (
              <Alert
                variant="warning"
                message={`This team has reached its configured maximum size (${team.maxSize}). Increase max size or remove a member before inviting.`}
              />
            )}

            <div>
              <label htmlFor="invite-email" className="block text-sm font-medium text-slate-700">
                Player Email Address *
              </label>
              <input
                id="invite-email"
                type="email"
                required
                disabled={teamFull}
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="player@example.com"
                className="input-field mt-1"
              />
            </div>

            <div>
              <label htmlFor="invite-expiry" className="block text-sm font-medium text-slate-700">
                Invitation Expires In
              </label>
              <select
                id="invite-expiry"
                disabled={teamFull}
                value={expiresInHours}
                onChange={(e) => setExpiresInHours(e.target.value)}
                className="input-field mt-1"
              >
                <option value="24">24 Hours</option>
                <option value="72">3 Days (72 Hours)</option>
                <option value="168">7 Days</option>
              </select>
            </div>

            <button
              type="submit"
              disabled={sendingInvite || teamFull}
              className="btn-primary w-full"
            >
              <Send className="h-4 w-4" />
              {sendingInvite ? 'Sending Invitation...' : 'Send Invitation'}
            </button>

            {latestCreatedInvite && (
              <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-xs">
                <p className="font-semibold text-emerald-900">
                  Shareable Link for {latestCreatedInvite.invitedPlayer.name}:
                </p>
                <p className="break-all font-mono text-emerald-800">
                  {buildInvitationLink(latestCreatedInvite.token)}
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleCopyLink(latestCreatedInvite)}
                    className="btn-secondary px-2.5 py-1 text-xs"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    {copiedId === latestCreatedInvite.id ? 'Copied!' : 'Copy Link'}
                  </button>
                  <a
                    href={buildWhatsAppShareUrl(team.name, latestCreatedInvite.token)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    Share on WhatsApp
                  </a>
                </div>
              </div>
            )}
          </form>

          <div className="card p-6">
            <h2 className="text-lg font-bold text-slate-900">Sent Invitations</h2>
            <p className="mt-1 text-sm text-slate-600">
              Track invitation status or share pending invites via WhatsApp.
            </p>

            <div className="mt-4">
              {loadingInvitations ? (
                <LoadingSpinner label="Loading sent invitations..." />
              ) : sentInvitations.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-200 py-8 text-center text-sm text-slate-500">
                  No invitations sent from this team yet.
                </p>
              ) : (
                <div className="max-h-96 divide-y divide-slate-200 overflow-y-auto pr-1">
                  {sentInvitations.map((inv) => {
                    const isPending = inv.status === 'PENDING';
                    return (
                      <div key={inv.id} className="space-y-2 py-3 text-sm">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-slate-900">
                              {inv.invitedPlayer.name}
                            </p>
                            <p className="truncate text-xs text-slate-500">
                              {inv.invitedPlayer.email}
                            </p>
                          </div>
                          <InvitationStatusBadge status={inv.status} />
                        </div>

                        <p className="text-xs text-slate-500">
                          Expires: {formatDateTime(inv.expiresAt)}
                        </p>

                        {isPending && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {inv.token ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleCopyLink(inv)}
                                  className="btn-secondary px-2.5 py-1 text-xs"
                                >
                                  <Copy className="h-3 w-3" />
                                  {copiedId === inv.id ? 'Copied!' : 'Copy Link'}
                                </button>
                                <a
                                  href={buildWhatsAppShareUrl(team.name, inv.token)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                                >
                                  <MessageCircle className="h-3 w-3" />
                                  WhatsApp
                                </a>
                              </>
                            ) : (
                              <span className="text-xs text-slate-400">
                                Share link is shown only when created
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => setInviteToCancel(inv)}
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                            >
                              <XCircle className="h-3 w-3" />
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Team Roster */}
      <div className="card overflow-hidden">
        <div className="border-b border-slate-200 px-6 py-4">
          <h2 className="text-lg font-bold text-slate-900">Team Roster</h2>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-6 py-3">Player</th>
                <th className="px-6 py-3">Email</th>
                <th className="px-6 py-3">Role in Team</th>
                <th className="px-6 py-3">Joined</th>
                {isCaptain && <th className="px-6 py-3 text-right">Captain Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {team.members.map((member) => {
                const memberIsCaptain = member.playerId === team.captainId;
                return (
                  <tr key={member.id}>
                    <td className="px-6 py-3 font-medium text-slate-900">
                      {member.player.name}
                    </td>
                    <td className="px-6 py-3 text-slate-600">{member.player.email || '—'}</td>
                    <td className="px-6 py-3">
                      {memberIsCaptain ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                          <Crown className="h-3 w-3" />
                          Captain
                        </span>
                      ) : (
                        <span className="text-xs font-medium text-slate-600">Member</span>
                      )}
                    </td>
                    <td className="px-6 py-3 text-slate-500">
                      {formatDate(member.createdAt)}
                    </td>
                    {isCaptain && (
                      <td className="px-6 py-3 text-right">
                        {memberIsCaptain ? (
                          <span className="text-xs text-slate-400">
                            Transfer captaincy to leave or remove
                          </span>
                        ) : (
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setCaptainCandidate({
                                  playerId: member.playerId,
                                  name: member.player.name,
                                })
                              }
                              className="btn-secondary px-2.5 py-1 text-xs"
                            >
                              Make Captain
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setMemberToRemove({
                                  playerId: member.playerId,
                                  name: member.player.name,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                            >
                              <UserMinus className="h-3.5 w-3.5" />
                              Remove
                            </button>
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Leave Team Modal (supports captain transfer before leaving) */}
      {confirmLeaveOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">Leave Team</h3>
            {isCaptain ? (
              <div className="mt-2 space-y-3 text-sm text-slate-600">
                <p>
                  Because you are the captain of <strong>{team.name}</strong>, select another
                  member to inherit captaincy before leaving:
                </p>
                <select
                  value={leaveNewCaptainId}
                  onChange={(e) => setLeaveNewCaptainId(e.target.value)}
                  className="input-field"
                >
                  {otherMembers.map((m) => (
                    <option key={m.playerId} value={m.playerId}>
                      {m.player.name} ({m.player.email})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <p className="mt-2 text-sm text-slate-600">
                Are you sure you want to leave <strong>{team.name}</strong>?
              </p>
            )}

            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                className="btn-secondary"
                disabled={actionBusy}
                onClick={() => setConfirmLeaveOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-danger"
                disabled={actionBusy || (isCaptain && !leaveNewCaptainId)}
                onClick={handleLeaveTeam}
              >
                {actionBusy ? 'Processing...' : 'Confirm Leave'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={confirmDeleteOpen}
        title="Delete Team"
        description={`Are you sure you want to permanently delete "${team.name}"? Teams with tournament registration history cannot be deleted.`}
        confirmLabel="Delete Team"
        isSubmitting={actionBusy}
        onConfirm={handleDeleteTeam}
        onCancel={() => setConfirmDeleteOpen(false)}
      />

      <ConfirmModal
        open={Boolean(memberToRemove)}
        title="Remove Team Member"
        description={`Remove ${memberToRemove?.name} from ${team.name}?`}
        confirmLabel="Remove Member"
        isSubmitting={actionBusy}
        onConfirm={handleRemoveMember}
        onCancel={() => setMemberToRemove(null)}
      />

      <ConfirmModal
        open={Boolean(captainCandidate)}
        title="Transfer Captaincy"
        description={`Make ${captainCandidate?.name} the new captain of ${team.name}? You will no longer have captain privileges unless transferred back.`}
        confirmLabel="Transfer Captaincy"
        variant="primary"
        isSubmitting={actionBusy}
        onConfirm={handleTransferCaptain}
        onCancel={() => setCaptainCandidate(null)}
      />

      <ConfirmModal
        open={Boolean(inviteToCancel)}
        title="Cancel Invitation"
        description={`Cancel the pending invitation sent to ${inviteToCancel?.invitedPlayer.name}?`}
        confirmLabel="Cancel Invitation"
        isSubmitting={actionBusy}
        onConfirm={handleCancelInvitation}
        onCancel={() => setInviteToCancel(null)}
      />
    </div>
  );
}
