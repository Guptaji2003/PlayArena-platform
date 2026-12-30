import { getEnv } from '../config/env';
import { calculateLeaderboard } from './match.service';
import { getTournamentReport } from './analytics.service';

export interface AiSummaryResult {
  configured: boolean;
  generated: boolean;
  label: 'AI-generated summary' | 'Summary unavailable';
  summary: string;
}

export async function generateTournamentSummary(tournamentId: string): Promise<AiSummaryResult> {
  const env = getEnv();
  const [report, standings] = await Promise.all([
    getTournamentReport(tournamentId),
    calculateLeaderboard(tournamentId).catch(() => []),
  ]);

  if (!env.aiApiKey) {
    return {
      configured: false,
      generated: false,
      label: 'Summary unavailable',
      summary: 'AI summaries are not configured. Set AI_API_KEY, AI_API_URL, and AI_MODEL to enable them.',
    };
  }

  const source = JSON.stringify({
    tournament: {
      id: report.tournamentId,
      name: report.tournamentName,
      sport: report.sport,
      status: report.status,
      registrations: report.totalRegistrations,
      confirmedRegistrations: report.confirmedRegistrations,
      participatingPlayers: report.participatingPlayers,
      participatingTeams: report.participatingTeams,
      completedMatches: report.completedMatches,
      scheduledMatches: report.scheduledMatches,
      postponedMatches: report.postponedMatches,
      cancelledMatches: report.cancelledMatches,
    },
    standings,
  });

  try {
    const response = await fetch(env.aiApiUrl!, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.aiApiKey}`,
      },
      body: JSON.stringify({
        model: env.aiModel,
        messages: [
          {
            role: 'system',
            content: 'You are a tournament reporting assistant. Summarize only the supplied PlayArena database data. Never invent results or statistics. Clearly state that this is an AI-generated summary.',
          },
          {
            role: 'user',
            content: `Create a concise AI-generated summary of this tournament data. Do not add information not present: ${source}`,
          },
        ],
        temperature: 0.2,
      }),
    });

    if (!response.ok) {
      return {
        configured: true,
        generated: false,
        label: 'Summary unavailable',
        summary: `The AI summary provider returned HTTP ${response.status}.`,
      };
    }

    const payload = await response.json() as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const summary = payload.choices?.[0]?.message?.content?.trim();
    if (!summary) {
      return {
        configured: true,
        generated: false,
        label: 'Summary unavailable',
        summary: 'The AI provider returned no summary content.',
      };
    }

    return {
      configured: true,
      generated: true,
      label: 'AI-generated summary',
      summary,
    };
  } catch (error) {
    return {
      configured: true,
      generated: false,
      label: 'Summary unavailable',
      summary: 'The AI summary service is temporarily unavailable.',
    };
  }
}
