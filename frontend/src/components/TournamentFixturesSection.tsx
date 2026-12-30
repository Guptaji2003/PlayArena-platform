import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, CheckCircle2, RefreshCw } from 'lucide-react';
import { getErrorMessage } from '../api/client';
import {
  generateFixturesApi,
  listFixturesApi,
  publishFixturesApi,
  getLeaderboardApi,
  rescheduleMatchApi,
  updateMatchResultApi,
  updateMatchStatusApi,
} from '../api/fixtures';
import { closeTournamentRegistrationApi } from '../api/tournaments';
import { Fixture, LeaderboardEntry, MatchStatus, Tournament } from '../types/models';
import { Alert } from './ui/Alert';
import { LoadingSpinner } from './ui/LoadingSpinner';

interface Props {
  tournament: Tournament;
  canManage: boolean;
  onTournamentUpdated: (tournament: Tournament) => void;
}

interface ScheduleDraft {
  scheduledDate: string;
  startTime: string;
  venue: string;
}

export function TournamentFixturesSection({ tournament, canManage, onTournamentUpdated }: Props) {
  const [fixtures, setFixtures] = useState<Fixture[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [confirmGenerate, setConfirmGenerate] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, ScheduleDraft>>({});
  const [scoreDrafts, setScoreDrafts] = useState<Record<string, { a: number; b: number; override: boolean; tieBreakerWinnerId?: string }>>({});
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);

  const loadFixtures = useCallback(async () => {
    setLoading(true);
    try {
      const result = await listFixturesApi(tournament.id);
      setFixtures(result);
      const nextDrafts: Record<string, ScheduleDraft> = {};
      const nextScoreDrafts: Record<string, { a: number; b: number; override: boolean; tieBreakerWinnerId?: string }> = {};
      result.forEach((fixture) => fixture.rounds.forEach((round) => round.matches.forEach((match) => {
        if (!match.isBye) {
          nextDrafts[match.id] = {
            scheduledDate: match.scheduledDate ? match.scheduledDate.slice(0, 10) : '',
            startTime: match.startTime || '',
            venue: match.venue || tournament.venue,
          };
          nextScoreDrafts[match.id] = {
            a: match.participantAScore ?? 0,
            b: match.participantBScore ?? 0,
            override: false,
          };
        }
      })));
      setDrafts(nextDrafts);
      setScoreDrafts(nextScoreDrafts);
      if (/ROUND_ROBIN/i.test(tournament.format.replace(/[_\s-]/g, '_'))) {
        try {
          setLeaderboard(await getLeaderboardApi(tournament.id));
        } catch {
          setLeaderboard([]);
        }
      } else {
        setLeaderboard([]);
      }
    } catch (err) {
      setFeedback({ type: 'error', message: getErrorMessage(err) });
    } finally {
      setLoading(false);
    }
  }, [tournament.id, tournament.venue, tournament.format]);

  useEffect(() => { void loadFixtures(); }, [loadFixtures]);

  const closeRegistration = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const result = await closeTournamentRegistrationApi(tournament.id);
      onTournamentUpdated(result.data.tournament);
      setFeedback({ type: 'success', message: result.message || 'Registration closed.' });
    } catch (err) {
      setFeedback({ type: 'error', message: getErrorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const generateFixtures = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const result = await generateFixturesApi(tournament.id, {
        confirmOverwrite: Boolean(fixture),
      });
      setFixtures([result.data.fixture]);
      setConfirmGenerate(false);
      setFeedback({ type: 'success', message: result.message || 'Fixtures generated.' });
      await loadFixtures();
    } catch (err) {
      setFeedback({ type: 'error', message: getErrorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const submitResult = async (matchId: string, complete: boolean) => {
    const draft = scoreDrafts[matchId];
    if (!draft) return;
    setBusy(true);
    setFeedback(null);
    try {
      await updateMatchResultApi(matchId, draft.a, draft.b, {
        isDraw: draft.a === draft.b,
        complete,
        overrideCompleted: draft.override,
        tieBreakerWinnerId: draft.tieBreakerWinnerId,
      });
      setFeedback({ type: 'success', message: complete ? 'Match completed.' : 'Match score updated.' });
      await loadFixtures();
    } catch (err) {
      setFeedback({ type: 'error', message: getErrorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const changeStatus = async (matchId: string, status: MatchStatus) => {
    setBusy(true);
    setFeedback(null);
    try {
      await updateMatchStatusApi(matchId, status);
      setFeedback({ type: 'success', message: `Match marked ${status.toLowerCase()}.` });
      await loadFixtures();
    } catch (err) {
      setFeedback({ type: 'error', message: getErrorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const publishFixtures = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const result = await publishFixturesApi(tournament.id);
      setFixtures([result.data.fixture]);
      setFeedback({ type: 'success', message: result.message || 'Schedule published.' });
    } catch (err) {
      setFeedback({ type: 'error', message: getErrorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const reschedule = async (matchId: string) => {
    const draft = drafts[matchId];
    if (!draft?.scheduledDate || !draft.startTime || !draft.venue) {
      setFeedback({ type: 'error', message: 'Date, start time, and venue are required.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await rescheduleMatchApi(matchId, draft.scheduledDate, draft.startTime, draft.venue);
      setFeedback({ type: 'success', message: 'Match rescheduled.' });
      await loadFixtures();
    } catch (err) {
      setFeedback({ type: 'error', message: getErrorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const fixture = fixtures[0] || null;
  const hasCompletedMatch = Boolean(
    fixture?.rounds.some((round) =>
      round.matches.some((match) => !match.isBye && match.status === 'COMPLETED')
    )
  );

  return (
    <div className="card p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Fixtures & Schedule</h2>
          <p className="mt-1 text-sm text-slate-600">
            Format: <strong>{tournament.format}</strong> · Confirmed: <strong>{tournament.activeRegistrationsCount}</strong>
          </p>
        </div>

        {canManage && (
          <div className="flex flex-wrap gap-2">
            {tournament.status === 'PUBLISHED' && (
              <button type="button" className="btn-secondary" onClick={closeRegistration} disabled={busy}>
                Close Registration
              </button>
            )}
            {tournament.status === 'REGISTRATION_CLOSED' && (!fixture || !hasCompletedMatch) && (
              <button type="button" className={fixture ? 'btn-secondary' : 'btn-primary'} onClick={() => setConfirmGenerate(true)} disabled={busy}>
                <CalendarDays className="h-4 w-4" /> {fixture ? 'Regenerate Fixtures' : 'Generate Fixtures'}
              </button>
            )}
            {fixture?.status === 'DRAFT' && (
              <button type="button" className="btn-primary" onClick={publishFixtures} disabled={busy}>
                <CheckCircle2 className="h-4 w-4" /> Publish Schedule
              </button>
            )}
          </div>
        )}
      </div>

      {feedback && <div className="mt-4"><Alert variant={feedback.type} message={feedback.message} onDismiss={() => setFeedback(null)} /></div>}

      {confirmGenerate && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
          <p className="text-sm text-amber-900">
            {fixture
              ? `Regenerate ${tournament.format} fixtures from ${tournament.activeRegistrationsCount} confirmed participants? This will replace the existing ${fixture.status.toLowerCase()} fixture schedule.`
              : `Generate ${tournament.format} fixtures from ${tournament.activeRegistrationsCount} confirmed participants?`}
          </p>
          <div className="flex gap-2">
            <button type="button" className="btn-secondary" onClick={() => setConfirmGenerate(false)}>Cancel</button>
            <button type="button" className="btn-primary" onClick={generateFixtures} disabled={busy}>Confirm Generate</button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="mt-5"><LoadingSpinner label="Loading fixtures..." /></div>
      ) : !fixture ? (
        <p className="mt-5 text-sm text-slate-600">No fixtures have been generated yet.</p>
      ) : (
        <div className="mt-5 space-y-5">
          {fixture.rounds.map((round) => (
            <section key={round.id}>
              <h3 className="text-sm font-bold uppercase tracking-wide text-slate-600">{round.name}</h3>
              <div className="mt-2 divide-y divide-slate-200 rounded-lg border border-slate-200">
                {round.matches.map((match) => {
                  const draft = drafts[match.id];
                  return (
                    <div key={match.id} className="grid gap-3 p-3 lg:grid-cols-[minmax(180px,1fr)_minmax(240px,1fr)_auto] lg:items-end">
                      <div>
                        <p className="text-xs font-semibold text-slate-500">Match {match.matchNumber}</p>
                        {match.isBye ? (
                          <p className="mt-1 font-semibold text-amber-700">
                            {match.participantAName || match.participantBName} — BYE
                          </p>
                        ) : (
                          <p className="mt-1 text-sm font-semibold text-slate-900">
                            {match.participantAName || 'TBD'} <span className="text-slate-400">vs</span> {match.participantBName || 'TBD'}
                          </p>
                        )}
                        {match.status === 'COMPLETED' && <p className="mt-1 text-xs text-emerald-700">Completed</p>}
                      </div>

                      {!match.isBye && (
                        <div className="grid gap-2 sm:grid-cols-3">
                          <input
                            type="date"
                            className="input-field"
                            aria-label="Match date"
                            value={draft?.scheduledDate || ''}
                            disabled={!canManage || match.status === 'COMPLETED' || match.status === 'CANCELLED'}
                            onChange={(e) => setDrafts((prev) => ({ ...prev, [match.id]: { ...draft!, scheduledDate: e.target.value } }))}
                          />
                          <input
                            type="time"
                            className="input-field"
                            aria-label="Start time"
                            value={draft?.startTime || ''}
                            disabled={!canManage || match.status === 'COMPLETED' || match.status === 'CANCELLED'}
                            onChange={(e) => setDrafts((prev) => ({ ...prev, [match.id]: { ...draft!, startTime: e.target.value } }))}
                          />
                          <input
                            type="text"
                            className="input-field"
                            aria-label="Venue"
                            value={draft?.venue || ''}
                            disabled={!canManage || match.status === 'COMPLETED' || match.status === 'CANCELLED'}
                            onChange={(e) => setDrafts((prev) => ({ ...prev, [match.id]: { ...draft!, venue: e.target.value } }))}
                          />
                        </div>
                      )}

                      {canManage && !match.isBye && match.status !== 'COMPLETED' && match.status !== 'CANCELLED' && (
                        <button type="button" className="btn-secondary px-3 py-2" onClick={() => reschedule(match.id)} disabled={busy}>
                          <RefreshCw className="h-4 w-4" /> Save
                        </button>
                      )}

                      {!match.isBye && (
                        <div className="lg:col-span-3 grid gap-2 border-t border-slate-100 pt-3 sm:grid-cols-[120px_120px_1fr] sm:items-end">
                          {canManage ? (
                            <>
                              <label className="text-xs font-semibold text-slate-600">
                                {match.participantAName || 'Participant A'} score
                                <input
                                  type="number"
                                  min="0"
                                  className="input-field mt-1"
                                  value={scoreDrafts[match.id]?.a ?? 0}
                                  disabled={match.status === 'CANCELLED'}
                                  onChange={(e) => setScoreDrafts((prev) => ({ ...prev, [match.id]: { ...(prev[match.id] || { b: 0, override: false }), a: Math.max(0, Number(e.target.value)) } }))}
                                />
                              </label>
                              <label className="text-xs font-semibold text-slate-600">
                                {match.participantBName || 'Participant B'} score
                                <input
                                  type="number"
                                  min="0"
                                  className="input-field mt-1"
                                  value={scoreDrafts[match.id]?.b ?? 0}
                                  disabled={match.status === 'CANCELLED'}
                                  onChange={(e) => setScoreDrafts((prev) => ({ ...prev, [match.id]: { ...(prev[match.id] || { a: 0, override: false }), b: Math.max(0, Number(e.target.value)) } }))}
                                />
                              </label>
                              <div className="flex flex-wrap gap-2">
                                {(tournament.format.toUpperCase().includes('KNOCK') || tournament.format.toUpperCase().includes('SINGLE_ELIMINATION')) && scoreDrafts[match.id]?.a === scoreDrafts[match.id]?.b && (
                                  <select
                                    className="input-field min-w-44"
                                    value={scoreDrafts[match.id]?.tieBreakerWinnerId || ''}
                                    onChange={(e) => setScoreDrafts((prev) => ({ ...prev, [match.id]: { ...(prev[match.id] || { a: 0, b: 0, override: false }), tieBreakerWinnerId: e.target.value || undefined } }))}
                                  >
                                    <option value="">Select tie-break winner</option>
                                    {match.participantAId && <option value={match.participantAId}>{match.participantAName || 'Participant A'}</option>}
                                    {match.participantBId && <option value={match.participantBId}>{match.participantBName || 'Participant B'}</option>}
                                  </select>
                                )}
                                {match.status === 'COMPLETED' && (
                                  <label className="flex items-center gap-2 text-xs text-slate-600">
                                    <input
                                      type="checkbox"
                                      checked={scoreDrafts[match.id]?.override ?? false}
                                      onChange={(e) => setScoreDrafts((prev) => ({ ...prev, [match.id]: { ...(prev[match.id] || { a: 0, b: 0 }), override: e.target.checked } }))}
                                    />
                                    Override completed result
                                  </label>
                                )}
                                <button type="button" className="btn-secondary px-3 py-2" onClick={() => submitResult(match.id, false)} disabled={busy || match.status === 'CANCELLED'}>
                                  Save Score
                                </button>
                                <button type="button" className="btn-primary px-3 py-2" onClick={() => submitResult(match.id, true)} disabled={busy || match.status === 'CANCELLED'}>
                                  Complete Match
                                </button>
                                <button type="button" className="btn-secondary px-3 py-2" onClick={() => changeStatus(match.id, 'LIVE')} disabled={busy || match.status === 'COMPLETED'}>
                                  Live
                                </button>
                                <button type="button" className="btn-secondary px-3 py-2" onClick={() => changeStatus(match.id, 'POSTPONED')} disabled={busy || match.status === 'COMPLETED'}>
                                  Postpone
                                </button>
                                <button type="button" className="btn-danger px-3 py-2" onClick={() => changeStatus(match.id, 'CANCELLED')} disabled={busy || match.status === 'COMPLETED'}>
                                  Cancel
                                </button>
                              </div>
                            </>
                          ) : (
                            <p className="sm:col-span-3 text-sm text-slate-700">
                              Score: <strong>{match.participantAScore ?? '-'}</strong> – <strong>{match.participantBScore ?? '-'}</strong>
                              {match.status === 'COMPLETED' ? ' · Completed' : ` · ${match.status}`}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {leaderboard.length > 0 && (
        <div className="mt-6">
          <h2 className="text-lg font-bold text-slate-900">Leaderboard</h2>
          <p className="mt-1 text-xs text-slate-500">Tie-break: head-to-head, score difference, total scores.</p>
          <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2">Rank</th>
                  <th className="px-3 py-2">Participant</th>
                  <th className="px-3 py-2">P</th>
                  <th className="px-3 py-2">W</th>
                  <th className="px-3 py-2">D</th>
                  <th className="px-3 py-2">L</th>
                  <th className="px-3 py-2">Pts</th>
                  <th className="px-3 py-2">SF</th>
                  <th className="px-3 py-2">SA</th>
                  <th className="px-3 py-2">Diff</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {leaderboard.map((entry) => (
                  <tr key={entry.participantId}>
                    <td className="px-3 py-2 font-bold">{entry.rank}</td>
                    <td className="px-3 py-2 font-semibold">{entry.participantName}</td>
                    <td className="px-3 py-2">{entry.matchesPlayed}</td>
                    <td className="px-3 py-2">{entry.wins}</td>
                    <td className="px-3 py-2">{entry.draws}</td>
                    <td className="px-3 py-2">{entry.losses}</td>
                    <td className="px-3 py-2 font-bold">{entry.points}</td>
                    <td className="px-3 py-2">{entry.scoresFor}</td>
                    <td className="px-3 py-2">{entry.scoresAgainst}</td>
                    <td className="px-3 py-2">{entry.scoreDifference}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
