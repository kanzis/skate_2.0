import {
  ChevronRight,
  Download,
  HardDrive,
  Trash2,
  TrendingUp,
  Upload,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatRelativeDate } from '../lib/coachStorage';
import {
  clearAllOfflineData,
  estimateOfflineStorage,
  exportOfflineBackup,
  formatBytes,
  importOfflineBackup,
  type OfflineStorageSummary,
} from '../lib/offlineDb';
import type { SessionRecord } from '../types';

interface HistoryViewProps {
  sessions: SessionRecord[];
  onSelectSession: (session: SessionRecord) => void;
  onDeleteSession: (id: string) => void;
  onReplaceSessions: (sessions: SessionRecord[]) => void;
  onStartNew: () => void;
}

interface TrickGroup {
  key: string;
  trickName: string;
  sport: string;
  attempts: SessionRecord[]; // oldest -> newest
  first: SessionRecord;
  latest: SessionRecord;
  bestScore: number;
  delta: number;
}

function ProgressChart({ attempts }: { attempts: SessionRecord[] }) {
  const width = 280;
  const height = 88;
  const padX = 18;
  const padY = 16;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const points = attempts.map((sess, idx) => {
    const x =
      attempts.length === 1
        ? width / 2
        : padX + (idx / (attempts.length - 1)) * innerW;
    const score = Math.max(1, Math.min(10, sess.feedback.readinessScore));
    const y = padY + (1 - (score - 1) / 9) * innerH;
    return { x, y, score, id: sess.id };
  });

  const linePath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');

  const areaPath =
    points.length >= 2
      ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(height - padY).toFixed(1)} L ${points[0].x.toFixed(1)} ${(height - padY).toFixed(1)} Z`
      : '';

  const gradId = `progGrad_${attempts[0]?.id ?? 'default'}`;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-[88px] overflow-visible"
      role="img"
      aria-label="Readiness score progression chart"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#39FF88" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#3B82F6" stopOpacity="0.02" />
        </linearGradient>
      </defs>

      {/* Subtle horizontal reference lines for scores 1, 5, 10 */}
      {[1, 5, 10].map((lvl) => {
        const y = padY + (1 - (lvl - 1) / 9) * innerH;
        return (
          <line
            key={lvl}
            x1={padX}
            y1={y}
            x2={width - padX}
            y2={y}
            stroke="#1E3A6B"
            strokeDasharray={lvl === 5 ? '3 3' : undefined}
            strokeWidth={1}
          />
        );
      })}

      {areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}
      {points.length >= 2 && (
        <path
          d={linePath}
          fill="none"
          stroke="#39FF88"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {points.map((p, idx) => {
        const isLatest = idx === points.length - 1;
        return (
          <g key={p.id}>
            <circle
              cx={p.x}
              cy={p.y}
              r={isLatest ? 4.5 : 3.2}
              fill={isLatest ? '#39FF88' : '#0D1D3A'}
              stroke="#39FF88"
              strokeWidth={2}
            />
            <text
              x={p.x}
              y={Math.max(10, p.y - 8)}
              textAnchor="middle"
              fill={isLatest ? '#39FF88' : '#CBD5E1'}
              fontSize="10"
              fontFamily="IBM Plex Mono, monospace"
              fontWeight={isLatest ? '700' : '500'}
            >
              {p.score}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function HistoryView({
  sessions,
  onSelectSession,
  onDeleteSession,
  onReplaceSessions,
  onStartNew,
}: HistoryViewProps) {
  const [viewMode, setViewMode] = useState<'progress' | 'sessions'>('progress');
  const [query, setQuery] = useState('');
  const [storageInfo, setStorageInfo] = useState<OfflineStorageSummary | null>(null);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    estimateOfflineStorage().then((summary) => {
      if (active) setStorageInfo(summary);
    });
    return () => {
      active = false;
    };
  }, [sessions.length]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(
      (s) =>
        s.trickName.toLowerCase().includes(q) ||
        s.sport.toLowerCase().includes(q)
    );
  }, [sessions, query]);

  const trickGroups = useMemo<TrickGroup[]>(() => {
    const map = new Map<string, SessionRecord[]>();
    for (const s of filtered) {
      const key = s.trickName.trim().toLowerCase();
      const list = map.get(key) ?? [];
      list.push(s);
      map.set(key, list);
    }

    const groups: TrickGroup[] = [];
    for (const [key, list] of map.entries()) {
      const chronological = [...list].sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      );
      const first = chronological[0];
      const latest = chronological[chronological.length - 1];
      const bestScore = chronological.reduce(
        (best, item) => Math.max(best, item.feedback.readinessScore),
        0
      );
      groups.push({
        key,
        trickName: latest.trickName,
        sport: latest.sport,
        attempts: chronological,
        first,
        latest,
        bestScore,
        delta: latest.feedback.readinessScore - first.feedback.readinessScore,
      });
    }

    return groups.sort(
      (a, b) =>
        new Date(b.latest.createdAt).getTime() -
        new Date(a.latest.createdAt).getTime()
    );
  }, [filtered]);

  const bestJump = useMemo(() => {
    let maxGain = 0;
    for (const g of trickGroups) {
      if (g.attempts.length >= 2 && g.delta > maxGain) {
        maxGain = g.delta;
      }
    }
    return maxGain;
  }, [trickGroups]);

  const avgScore =
    sessions.length > 0
      ? (
          sessions.reduce((sum, s) => sum + s.feedback.readinessScore, 0) /
          sessions.length
        ).toFixed(1)
      : '—';

  const handleExport = async () => {
    setBackupError(null);
    setBackupNotice(null);
    try {
      const json = await exportOfflineBackup();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `kanzis-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setBackupNotice('Backup saved to your device.');
    } catch {
      setBackupError('Could not export your backup right now.');
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBackupError(null);
    setBackupNotice(null);
    try {
      const text = await file.text();
      const { imported, sessions: merged } = await importOfflineBackup(text);
      onReplaceSessions(merged);
      setBackupNotice(`Restored ${imported} session${imported === 1 ? '' : 's'} onto this device.`);
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'Could not read that backup file.');
    }
  };

  const handleClearAll = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    await clearAllOfflineData();
    onReplaceSessions([]);
    setConfirmClear(false);
    setBackupNotice('All local offline data cleared from this device.');
    setStorageInfo({ usedBytes: 0, sessionCount: 0, frameSetsCount: 0, audioCount: 0 });
  };

  return (
    <div className="flex flex-col gap-5 pb-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Progress &amp; Log
          </h1>
          <p className="text-sm text-[#9DB2CE] mt-1 font-mono tabular-nums">
            {sessions.length} clip{sessions.length === 1 ? '' : 's'} saved offline · avg{' '}
            <span className="text-[#39FF88]">{avgScore}/10</span>
          </p>
        </div>

        {sessions.length > 0 && (
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by trick or sport"
            className="min-h-[44px] sm:w-64 px-3.5 rounded-xl border border-[#244680] bg-[#0D1D3A] text-sm text-white placeholder:text-[#6E86A8] focus:outline-none focus:border-[#39FF88]"
          />
        )}
      </div>

      {sessions.length > 0 && (
        <>
          {/* Summary Metrics Strip */}
          <div className="grid grid-cols-3 divide-x divide-[#1E3A6B] bg-[#0D1D3A] border border-[#1E3A6B] rounded-2xl py-3.5">
            <div className="px-3 text-center">
              <div className="font-mono text-xl font-bold text-white tabular-nums">
                {sessions.length}
              </div>
              <div className="text-[11px] text-[#9DB2CE]">Attempts</div>
            </div>
            <div className="px-3 text-center">
              <div className="font-mono text-xl font-bold text-[#60A5FA] tabular-nums">
                {trickGroups.length}
              </div>
              <div className="text-[11px] text-[#9DB2CE]">Tricks</div>
            </div>
            <div className="px-3 text-center">
              <div className="font-mono text-xl font-bold text-[#39FF88] tabular-nums">
                {bestJump > 0 ? `+${bestJump}` : '—'}
              </div>
              <div className="text-[11px] text-[#9DB2CE]">Best jump</div>
            </div>
          </div>

          {/* Segmented View Switch */}
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#08152B] border border-[#1E3A6B] rounded-xl max-w-xs">
            <button
              type="button"
              onClick={() => setViewMode('progress')}
              className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                viewMode === 'progress'
                  ? 'bg-[#3B82F6] text-white'
                  : 'text-[#9DB2CE] hover:text-white'
              }`}
            >
              <TrendingUp className="w-3.5 h-3.5" />
              Improvement
            </button>
            <button
              type="button"
              onClick={() => setViewMode('sessions')}
              className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                viewMode === 'sessions'
                  ? 'bg-[#3B82F6] text-white'
                  : 'text-[#9DB2CE] hover:text-white'
              }`}
            >
              All Clips
            </button>
          </div>
        </>
      )}

      {sessions.length === 0 ? (
        <div className="bg-[#0D1D3A] border border-[#1E3A6B] rounded-2xl p-8 text-center flex flex-col items-center gap-3">
          <h2 className="font-display text-lg font-semibold text-white">
            No clips saved offline yet
          </h2>
          <p className="text-sm text-[#9DB2CE] max-w-sm">
            Record or upload your first attempt, name the trick, and your coaching notes, frames, and progress chart save straight onto this device.
          </p>
          <button
            type="button"
            onClick={onStartNew}
            className="mt-2 min-h-[44px] px-5 rounded-xl bg-[#39FF88] hover:bg-[#22E574] text-[#042312] text-sm font-bold cursor-pointer"
          >
            Record First Clip
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-[#0D1D3A] border border-[#1E3A6B] rounded-2xl p-6 text-center text-sm text-[#9DB2CE]">
          No saved sessions match "{query}".
        </div>
      ) : viewMode === 'progress' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {trickGroups.map((group) => {
            const hasMultiple = group.attempts.length >= 2;
            const deltaText =
              group.delta > 0
                ? `+${group.delta}`
                : group.delta === 0
                  ? '±0'
                  : `${group.delta}`;
            const deltaColor =
              group.delta > 0
                ? 'text-[#39FF88]'
                : group.delta < 0
                  ? 'text-amber-300'
                  : 'text-[#9DB2CE]';

            return (
              <article
                key={group.key}
                className="bg-[#0D1D3A] border border-[#1E3A6B] rounded-2xl p-5 flex flex-col gap-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-display text-lg font-bold text-white truncate">
                      {group.trickName}
                    </h2>
                    <div className="text-xs text-[#9DB2CE] mt-0.5 flex flex-wrap items-center gap-x-1.5">
                      <span>{group.sport}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {group.attempts.length} tr{group.attempts.length === 1 ? 'y' : 'ies'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        Best {group.bestScore}/10
                      </span>
                    </div>
                  </div>

                  <div className="shrink-0 text-right">
                    <div className={`font-mono text-base font-bold tabular-nums ${hasMultiple ? deltaColor : 'text-[#39FF88]'}`}>
                      {hasMultiple ? deltaText : `${group.latest.feedback.readinessScore}/10`}
                    </div>
                    <div className="text-[11px] font-mono text-[#9DB2CE] tabular-nums">
                      {hasMultiple
                        ? `${group.first.feedback.readinessScore} → ${group.latest.feedback.readinessScore}`
                        : 'Baseline'}
                    </div>
                  </div>
                </div>

                {/* Progress Sparkline */}
                <div className="bg-[#08152B] border border-[#1E3A6B]/80 rounded-xl px-2 py-2">
                  <ProgressChart attempts={group.attempts} />
                </div>

                {/* First vs Latest Thumbnails */}
                {hasMultiple ? (
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => onSelectSession(group.first)}
                      className="relative aspect-[4/3] rounded-xl overflow-hidden border border-[#1E3A6B] hover:border-[#60A5FA] bg-[#040B18] cursor-pointer text-left transition-colors"
                    >
                      {group.first.thumbnailUrl ? (
                        <img
                          src={group.first.thumbnailUrl}
                          alt={`First ${group.trickName}`}
                          className="w-full h-full object-cover opacity-90"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-xs text-[#6E86A8]">
                          First try
                        </div>
                      )}
                      <span className="absolute bottom-1.5 left-1.5 px-2 py-0.5 rounded bg-[#071226]/90 text-[10px] font-mono text-[#CBD5E1] tabular-nums">
                        First · {group.first.feedback.readinessScore}/10
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onSelectSession(group.latest)}
                      className="relative aspect-[4/3] rounded-xl overflow-hidden border border-[#39FF88]/60 hover:border-[#39FF88] bg-[#040B18] cursor-pointer text-left transition-colors"
                    >
                      {group.latest.thumbnailUrl ? (
                        <img
                          src={group.latest.thumbnailUrl}
                          alt={`Latest ${group.trickName}`}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-xs text-[#39FF88]">
                          Latest try
                        </div>
                      )}
                      <span className="absolute bottom-1.5 left-1.5 px-2 py-0.5 rounded bg-[#071226]/90 text-[10px] font-mono text-[#39FF88] tabular-nums">
                        Latest · {group.latest.feedback.readinessScore}/10
                      </span>
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-[#9DB2CE] leading-relaxed">
                    Film one more {group.trickName} to unlock your side-by-side improvement comparison and score jump.
                  </p>
                )}

                <div className="text-xs text-slate-200 leading-relaxed pt-2 border-t border-[#1E3A6B]/80">
                  <span className="font-semibold text-[#39FF88]">Latest note: </span>
                  {group.latest.feedback.comparisonNote || group.latest.feedback.headline}
                </div>

                {group.latest.feedback.nextDrill && (
                  <div className="text-xs text-[#B6C7DF] leading-relaxed">
                    <span className="font-semibold text-[#60A5FA]">Next focus: </span>
                    {group.latest.feedback.nextDrill}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => onSelectSession(group.latest)}
                  className="min-h-[42px] w-full rounded-xl bg-[#08152B] hover:bg-[#132952] border border-[#244680] text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  Open latest coaching note
                  <ChevronRight className="w-4 h-4 text-[#39FF88]" />
                </button>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filtered.map((session) => (
            <div
              key={session.id}
              className="bg-[#0D1D3A] border border-[#1E3A6B] hover:border-[#39FF88]/70 rounded-2xl p-3.5 flex items-center gap-3.5 transition-colors"
            >
              <button
                type="button"
                onClick={() => onSelectSession(session)}
                className="flex items-center gap-3.5 flex-1 min-w-0 text-left cursor-pointer"
              >
                <div className="w-16 h-16 rounded-xl overflow-hidden bg-[#08152B] shrink-0 border border-[#244680]">
                  {session.thumbnailUrl ? (
                    <img
                      src={session.thumbnailUrl}
                      alt={session.trickName}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-xs font-mono text-[#39FF88]">
                      {session.feedback.readinessScore}/10
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-base font-semibold text-white truncate">
                      {session.trickName}
                    </h3>
                    <span className="text-xs font-mono font-bold text-[#39FF88] tabular-nums shrink-0">
                      {session.feedback.readinessScore}/10
                    </span>
                  </div>
                  <div className="text-xs text-[#9DB2CE] mt-0.5 truncate">
                    {session.sport} · {formatRelativeDate(session.createdAt)}
                  </div>
                  <p className="text-xs text-[#CBD5E1] mt-1 truncate">
                    {session.feedback.headline}
                  </p>
                </div>

                <ChevronRight className="w-4 h-4 text-[#60A5FA] shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => onDeleteSession(session.id)}
                aria-label={`Delete ${session.trickName} session`}
                className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[#7E96B8] hover:text-rose-300 hover:bg-rose-500/15 cursor-pointer shrink-0"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Offline Device Storage Management */}
      <section className="bg-[#0D1D3A] border border-[#1E3A6B] rounded-2xl p-5 flex flex-col gap-3 mt-2">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <HardDrive className="w-4 h-4 text-[#39FF88] shrink-0" />
            <div>
              <h2 className="font-display text-sm font-semibold text-white">
                Saved offline on this device
              </h2>
              <p className="text-xs text-[#9DB2CE] mt-0.5 font-mono tabular-nums">
                {storageInfo
                  ? `${storageInfo.sessionCount} logs · ${storageInfo.frameSetsCount} clip strips · ${storageInfo.audioCount} voice notes${storageInfo.usedBytes > 0 ? ` · ${formatBytes(storageInfo.usedBytes)}` : ''}`
                  : 'Checking local storage...'}
              </p>
            </div>
          </div>
        </div>

        <p className="text-xs text-[#9DB2CE] leading-relaxed">
          Your practice log, motion frames, and played coach voice notes stay stored locally on your phone — no cloud account required.
        </p>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleExport}
            disabled={sessions.length === 0}
            className="min-h-[42px] px-3.5 rounded-xl bg-[#08152B] hover:bg-[#132952] disabled:opacity-50 border border-[#244680] text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
          >
            <Download className="w-3.5 h-3.5 text-[#39FF88]" />
            Export backup
          </button>

          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="min-h-[42px] px-3.5 rounded-xl bg-[#08152B] hover:bg-[#132952] border border-[#244680] text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 text-[#60A5FA]" />
            Import backup
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportFile}
            className="hidden"
          />

          {sessions.length > 0 && (
            <button
              type="button"
              onClick={handleClearAll}
              onBlur={() => setConfirmClear(false)}
              className={`min-h-[42px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                confirmClear
                  ? 'bg-rose-500/20 border-rose-400 text-rose-200'
                  : 'bg-[#08152B] border-[#244680] text-[#9DB2CE] hover:text-rose-200 hover:border-rose-400/50'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              {confirmClear ? 'Tap again to clear all' : 'Clear local data'}
            </button>
          )}
        </div>

        {backupNotice && (
          <p className="text-xs text-[#39FF88] font-medium">{backupNotice}</p>
        )}
        {backupError && (
          <p className="text-xs text-rose-300 font-medium" role="alert">{backupError}</p>
        )}
      </section>
    </div>
  );
}
