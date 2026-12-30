import { apiRequest } from './client';
import { InvitationStatus, Pagination, TeamInvitation } from '../types/models';

export async function createTeamInvitationApi(
  teamId: string,
  payload: { email: string; expiresInHours?: number }
) {
  const res = await apiRequest<{ invitation: TeamInvitation }>(
    `/teams/${teamId}/invitations`,
    {
      method: 'POST',
      body: payload,
    }
  );
  return res;
}

export async function listTeamInvitationsApi(
  teamId: string,
  params: { page?: number; limit?: number; status?: InvitationStatus | '' } = {}
) {
  const res = await apiRequest<{ invitations: TeamInvitation[]; pagination: Pagination }>(
    `/teams/${teamId}/invitations`,
    {
      query: { ...params },
    }
  );
  return res.data;
}

export async function listReceivedInvitationsApi(
  params: { page?: number; limit?: number; status?: InvitationStatus | '' } = {}
) {
  const res = await apiRequest<{ invitations: TeamInvitation[]; pagination: Pagination }>(
    '/invitations/received',
    {
      query: { ...params },
    }
  );
  return res.data;
}

export async function getInvitationApi(invitationId: string) {
  const res = await apiRequest<{ invitation: TeamInvitation }>(
    `/invitations/${invitationId}`
  );
  return res.data.invitation;
}

export async function getInvitationByTokenApi(token: string) {
  const res = await apiRequest<{ invitation: TeamInvitation }>(
    `/invitations/token/${token}`
  );
  return res.data.invitation;
}

export async function acceptInvitationApi(invitationId: string) {
  const res = await apiRequest<{ invitation: TeamInvitation }>(
    `/invitations/${invitationId}/accept`,
    {
      method: 'PATCH',
    }
  );
  return res;
}

export async function rejectInvitationApi(invitationId: string) {
  const res = await apiRequest<{ invitation: TeamInvitation }>(
    `/invitations/${invitationId}/reject`,
    {
      method: 'PATCH',
    }
  );
  return res;
}

export async function cancelInvitationApi(invitationId: string) {
  const res = await apiRequest<{ invitation: TeamInvitation }>(
    `/invitations/${invitationId}/cancel`,
    {
      method: 'PATCH',
    }
  );
  return res;
}

export function buildWhatsAppShareUrl(teamName: string, token: string): string {
  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173';
  const shareUrl = `${origin}/invitations/token/${token}`;
  const message = `You are invited to join team "${teamName}" on PlayArena! View and respond here: ${shareUrl}`;
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

export function buildInvitationLink(token: string): string {
  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173';
  return `${origin}/invitations/token/${token}`;
}

