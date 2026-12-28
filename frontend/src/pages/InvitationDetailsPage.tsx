import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Check, Crown, Users, X } from 'lucide-react';
import { getErrorMessage } from '../api/client';
import {
  acceptInvitationApi,
  getInvitationApi,
  getInvitationByTokenApi,
  rejectInvitationApi,
} from '../api/invitations';
import { Alert } from '../components/ui/Alert';
import { LoadingSpinner } from '../components/ui/LoadingSpinner';
import { InvitationStatusBadge } from '../components/ui/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { TeamInvitation } from '../types/models';
import { formatDateTime } from '../utils/format';

export function InvitationDetailsPage() {
  const { invitationId, token } = useParams<{ invitationId?: string; token?: string }>();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [invitation, setInvitation] = useState<TeamInvitation | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );
  const [responding, setResponding] = useState(false);

  const loadInvitation = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = token
        ? await getInvitationByTokenApi(token)
        : invitationId
          ? await getInvitationApi(invitationId)
          : null;
      if (!data) {
        setError('Invalid invitation link.');
      } else {
        setInvitation(data);
      }
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  }, [invitationId, token]);

  useEffect(() => {
    void loadInvitation();
  }, [loadInvitation]);

  const isInvitee = Boolean(user && invitation && invitation.invitedPlayerId === user.id);

  const handleAccept = async () => {
    if (!invitation) return;
    setFeedback(null);
    setResponding(true);
    try {
      const res = await acceptInvitationApi(invitation.id);
      setInvitation(res.data.invitation);
      setFeedback({
        type: 'success',
        message: res.message || `You joined ${invitation.team.name}!`,
      });
    } catch (err) {
      setFeedback({ type: 'error', message: getErrorMessage(err) });
      await loadInvitation();
    } finally {
      setResponding(false);
    }
  };

  const handleReject = async () => {
    if (!invitation) return;
    setFeedback(null);
    setResponding(true);
    try {
      const res = await rejectInvitationApi(invitation.id);
      setInvitation(res.data.invitation);
      setFeedback({
        type: 'success',
        message: res.message || 'Invitation rejected.',
      });
    } catch (err) {
      setFeedback({ type: 'error', message: getErrorMessage(err) });
      await loadInvitation();
    } finally {
      setResponding(false);
    }
  };

  if (isLoading) {
    return <LoadingSpinner label="Loading team invitation..." />;
  }

  if (error || !invitation) {
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <Link to="/teams/my" className="btn-secondary">
          <ArrowLeft className="h-4 w-4" />
          Back to My Teams
        </Link>
        <Alert
          variant="error"
          title="Cannot load invitation"
          message={error || 'Invitation not found.'}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-center justify-between">
        <Link to="/teams/my" className="btn-secondary">
          <ArrowLeft className="h-4 w-4" />
          Back to My Teams
        </Link>
      </div>

      {feedback && (
        <Alert
          variant={feedback.type}
          message={feedback.message}
          onDismiss={() => setFeedback(null)}
        />
      )}

      <div className="card space-y-5 p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Team Invitation
          </span>
          <InvitationStatusBadge status={invitation.status} />
        </div>

        <div>
          <h1 className="text-2xl font-bold text-slate-900">{invitation.team.name}</h1>
          <p className="mt-2 text-sm text-slate-600">
            {invitation.team.description || 'No team description provided.'}
          </p>
        </div>

        <div className="grid gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm sm:grid-cols-2">
          <div className="flex items-start gap-2.5">
            <Crown className="mt-0.5 h-4 w-4 text-emerald-600" />
            <div>
              <p className="text-xs font-semibold uppercase text-slate-500">Team Captain</p>
              <p className="font-medium text-slate-900">{invitation.team.captain.name}</p>
              <p className="text-xs text-slate-600">{invitation.team.captain.email}</p>
            </div>
          </div>

          <div className="flex items-start gap-2.5">
            <Users className="mt-0.5 h-4 w-4 text-emerald-600" />
            <div>
              <p className="text-xs font-semibold uppercase text-slate-500">Current Roster</p>
              <p className="font-medium text-slate-900">
                {invitation.team._count.members} / {invitation.team.maxSize} members
              </p>
            </div>
          </div>
        </div>

        <div className="space-y-1 text-xs text-slate-500">
          <p>
            Invited Player: <strong>{invitation.invitedPlayer.name}</strong> (
            {invitation.invitedPlayer.email})
          </p>
          <p>Sent on: {formatDateTime(invitation.createdAt)}</p>
          <p>Expires on: {formatDateTime(invitation.expiresAt)}</p>
          {invitation.respondedAt && (
            <p>Responded on: {formatDateTime(invitation.respondedAt)}</p>
          )}
        </div>

        {isInvitee && invitation.status === 'PENDING' && (
          <div className="flex flex-wrap gap-3 border-t border-slate-200 pt-5">
            <button
              type="button"
              disabled={responding}
              onClick={handleAccept}
              className="btn-primary flex-1"
            >
              <Check className="h-4 w-4" />
              {responding ? 'Processing...' : 'Accept Invitation'}
            </button>
            <button
              type="button"
              disabled={responding}
              onClick={handleReject}
              className="btn-danger flex-1"
            >
              <X className="h-4 w-4" />
              Reject Invitation
            </button>
          </div>
        )}

        {invitation.status === 'ACCEPTED' && isInvitee && (
          <div className="border-t border-slate-200 pt-5">
            <button
              type="button"
              onClick={() => navigate(`/teams/${invitation.teamId}`)}
              className="btn-primary w-full"
            >
              Open Team Page
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

