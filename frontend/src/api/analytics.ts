import { apiRequest } from './client';
import {
  OrganizerAnalytics,
  ParticipantStatistics,
  TeamStatistics,
  TournamentReport,
  TournamentStatus,
} from '../types/models';

export async function getPlayerStatisticsApi() {
  const res = await apiRequest<{ statistics: ParticipantStatistics }>('/analytics/player/me');
  return res.data.statistics;
}

export async function getTeamStatisticsApi(teamId: string) {
  const res = await apiRequest<{ statistics: TeamStatistics }>(`/analytics/team/${teamId}`);
  return res.data.statistics;
}

export async function getTournamentReportApi(tournamentId: string) {
  const res = await apiRequest<{ report: TournamentReport }>(`/analytics/tournament/${tournamentId}/report`);
  return res.data.report;
}

export async function getOrganizerAnalyticsApi(filters: {
  sport?: string;
  status?: TournamentStatus;
  dateFrom?: string;
  dateTo?: string;
} = {}) {
  const res = await apiRequest<{ analytics: OrganizerAnalytics[] }>('/analytics/organizer', {
    query: {
      sport: filters.sport,
      status: filters.status,
      dateFrom: filters.dateFrom,
      dateTo: filters.dateTo,
    },
  });
  return res.data.analytics;
}
