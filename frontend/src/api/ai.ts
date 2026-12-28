import { apiRequest } from './client';
import { AiSummary } from '../types/models';

export async function getTournamentAiSummaryApi(tournamentId: string) {
  const res = await apiRequest<{ summary: AiSummary }>(
    `/tournaments/${tournamentId}/ai-summary`
  );
  return res.data.summary;
}
