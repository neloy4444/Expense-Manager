import { useMemo, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { auditActionLabel, TRANSLATIONS } from '../shared/i18n';
import type { AuditLog, Language } from '../shared/types';
import { formatBdt } from '../shared/validation';

interface AuditLogViewProps {
  lang: Language;
  logs: AuditLog[];
  loading: boolean;
  onRefresh: () => void;
}

function formatTimestamp(ts: unknown, lang: Language): string {
  if (!ts) return '—';
  let date: Date | null = null;
  if (typeof ts === 'object' && ts !== null && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
    date = (ts as { toDate: () => Date }).toDate();
  } else if (ts instanceof Date) {
    date = ts;
  } else if (typeof ts === 'string' || typeof ts === 'number') {
    const parsed = new Date(ts);
    if (!Number.isNaN(parsed.getTime())) date = parsed;
  }
  if (!date) return '—';
  return new Intl.DateTimeFormat(lang === 'bn' ? 'bn-BD' : 'en-GB', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function AuditLogView({ lang, logs, loading, onRefresh }: AuditLogViewProps) {
  const t = TRANSLATIONS[lang];
  const [search, setSearch] = useState('');
  const [entityFilter, setEntityFilter] = useState<'all' | 'expense' | 'user'>('all');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((log) => {
      if (entityFilter !== 'all' && log.entityType !== entityFilter) return false;
      if (q) {
        const hay = `${log.actorName} ${log.action} ${log.summary} ${log.changeDetail}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [logs, search, entityFilter]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-[#94A3B8]">{t.auditSubtitle}</p>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0D1B2A] hover:bg-[#122336] border border-[#1E3249] text-xs font-medium text-[#F1F5F9] cursor-pointer whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          {t.refresh}
        </button>
      </div>

      <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-4 flex flex-wrap items-center gap-3">
        <div className="flex-1 min-w-[220px] relative">
          <Search className="w-4 h-4 text-[#7C8FA6] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.searchPlaceholder}
            className="w-full h-10 pl-10 pr-3 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
          />
        </div>

        <div className="inline-flex items-center p-1 rounded-lg bg-[#07111F] border border-[#1E3249]">
          {(['all', 'expense', 'user'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setEntityFilter(mode)}
              className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                entityFilter === mode
                  ? 'bg-[#122336] text-[#F1F5F9]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              {mode === 'all'
                ? lang === 'bn' ? 'সব' : 'All'
                : mode === 'expense'
                  ? t.navExpenses
                  : t.navUsers}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] overflow-hidden">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <h3 className="text-base font-medium text-[#F1F5F9]">{t.noAuditTitle}</h3>
            <p className="mt-1 text-sm text-[#7C8FA6]">{t.noAuditBody}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1E3249] text-xs font-medium text-[#7C8FA6]">
                  <th className="py-3 px-5 whitespace-nowrap">{t.timeCol}</th>
                  <th className="py-3 px-4 whitespace-nowrap">{t.actionCol}</th>
                  <th className="py-3 px-4 whitespace-nowrap">{t.actorCol}</th>
                  <th className="py-3 px-5">{t.summaryCol}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E3249]/70 text-sm">
                {filtered.map((log) => (
                  <tr key={log.id} className="hover:bg-[#122336]/70 transition-colors">
                    <td className="py-3 px-5 text-xs font-mono tabular-nums text-[#94A3B8] whitespace-nowrap align-top">
                      {formatTimestamp(log.timestamp, lang)}
                    </td>
                    <td
                      className={`py-3 px-4 text-xs font-medium whitespace-nowrap align-top ${
                        log.action === 'DELETE' || log.action === 'USER_DISABLE'
                          ? 'text-red-400'
                          : log.action === 'UPDATE' || log.action === 'USER_UPDATE'
                            ? 'text-amber-400'
                            : 'text-[#10B981]'
                      }`}
                    >
                      {auditActionLabel(log.action, lang)}
                    </td>
                    <td className="py-3 px-4 text-xs text-[#F1F5F9] whitespace-nowrap align-top">
                      {log.actorName}
                      <span className="text-[#7C8FA6]">
                        {' '}
                        · {log.actorRole === 'admin' ? t.roleAdmin : t.roleUser}
                      </span>
                    </td>
                    <td className="py-3 px-5 align-top">
                      <div className="text-sm text-[#F1F5F9]">{log.summary}</div>
                      <div className="mt-0.5 text-xs text-[#7C8FA6]">
                        {log.changeDetail}
                        {typeof log.previousAmount === 'number' && typeof log.newAmount === 'number' && log.previousAmount !== log.newAmount
                          ? ` · ${formatBdt(log.previousAmount, lang)} → ${formatBdt(log.newAmount, lang)}`
                          : ''}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
