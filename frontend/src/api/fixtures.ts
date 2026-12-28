import { apiRequest } from './client';
import { Fixture, LeaderboardEntry, MatchStatus } from '../types/models';

export async function generateFixturesApi(
  tournamentId: string,
  options: { format?: string; confirmOverwrite?: boolean } = {}
) {
  const res = await apiRequest<{ fixture: Fixture }>(
    `/tournaments/${tournamentId}/fixtures/generate`,
    {
      method: 'POST',
      body: options,
    }
  );
  return res;
}

export async function listFixturesApi(tournamentId: string) {
  const res = await apiRequest<{ fixtures: Fixture[] }>(
    `/tournaments/${tournamentId}/fixtures`
  );
  return res.data.fixtures;
}

export async function publishFixturesApi(tournamentId: string) {
  const res = await apiRequest<{ fixture: Fixture }>(
    `/tournaments/${tournamentId}/fixtures/publish`,
    { method: 'PATCH' }
  );
  return res;
}

export async function listTournamentMatchesApi(tournamentId: string) {
  const res = await apiRequest<{ fixture: Fixture }>(`/tournaments/${tournamentId}/matches`);
  return res.data.fixture;
}

export async function updateMatchResultApi(
  matchId: string,
  participantAScore: number,
  participantBScore: number,
  options: { isDraw?: boolean; tieBreakerWinnerId?: string; complete?: boolean; overrideCompleted?: boolean } = {}
) {
  const res = await apiRequest<{ match: unknown }>(`/matches/${matchId}/result`, {
    method: 'PUT',
    body: { participantAScore, participantBScore, ...options },
  });
  return res;
}

export async function updateMatchStatusApi(matchId: string, status: MatchStatus) {
  const res = await apiRequest<{ match: unknown }>(`/matches/${matchId}/status`, {
    method: 'PATCH',
    body: { status },
  });
  return res;
}

export async function getLeaderboardApi(tournamentId: string) {
  const res = await apiRequest<{ leaderboard: LeaderboardEntry[] }>(
    `/tournaments/${tournamentId}/leaderboard`
  );
  return res.data.leaderboard;
}

export async function rescheduleMatchApi(
  matchId: string,
  scheduledDate: string,
  startTime: string,
  venue: string
) {
  const res = await apiRequest<{ match: unknown }>(
    `/matches/${matchId}/schedule`,
    {
      method: 'PATCH',
      body: { scheduledDate, startTime, venue },
    }
  );
  return res;
}
