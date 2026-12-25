import { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, MapPin, Plus } from 'lucide-react';
import { categoryLabel, TRANSLATIONS } from '../shared/i18n';
import type { UnifiedLedgerEntry } from '../shared/ledgerAggregation';
import type { Language, UserProfile } from '../shared/types';
import {
  currentMonthPrefix,
  currentYearPrefix,
  formatBdt,
  todayIsoDate,
} from '../shared/validation';

interface OverviewViewProps {
  lang: Language;
  user: UserProfile;
  entries: UnifiedLedgerEntry[];
  totalActiveUsers: number;
  loading: boolean;
  onAddRow: () => void;
  onOpenSpreadsheet: () => void;
}

const CHART_COLORS = ['#10B981', '#34D399', '#059669', '#22D3EE', '#38BDF8', '#94A3B8'];

export function OverviewView({
  lang,
  user,
  entries,
  totalActiveUsers,
  loading,
  onAddRow,
  onOpenSpreadsheet,
}: OverviewViewProps) {
  const t = TRANSLATIONS[lang];
  const today = todayIsoDate();
  const thisMonth = currentMonthPrefix();
  const thisYear = currentYearPrefix();

  const stats = useMemo(() => {
    let todaySum = 0;
    let todayCount = 0;
    let monthSum = 0;
    let monthCount = 0;
    let yearSum = 0;
    let yearCount = 0;
    let allSum = 0;

    const columnMap = new Map<string, number>();
    const monthBuckets = new Map<string, number>();

    const now = new Date();
    for (let i = 5; i >= 0; i -= 1) {
      const dt = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
      monthBuckets.set(key, 0);
    }

    for (const entry of entries) {
      allSum += entry.amount;
      if (entry.expenseDate === today) {
        todaySum += entry.amount;
        todayCount += 1;
      }
      if (entry.expenseDate.startsWith(thisMonth)) {
        monthSum += entry.amount;
        monthCount += 1;
      }
      if (entry.expenseDate.startsWith(thisYear)) {
        yearSum += entry.amount;
        yearCount += 1;
      }
      for (const part of entry.breakdown) {
        columnMap.set(part.label, (columnMap.get(part.label) ?? 0) + part.amount);
      }
      const mKey = entry.expenseDate.slice(0, 7);
      if (monthBuckets.has(mKey)) {
        monthBuckets.set(mKey, (monthBuckets.get(mKey) ?? 0) + entry.amount);
      }
    }

    const monthlySeries = Array.from(monthBuckets.entries()).map(([ym, total]) => {
      const [y, m] = ym.split('-').map(Number);
      const label = new Intl.DateTimeFormat(lang === 'bn' ? 'bn-BD' : 'en-US', {
        month: 'short',
      }).format(new Date(y, m - 1, 1));
      return { month: label, total: Math.round(total) };
    });

    const breakdownSeries = Array.from(columnMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([colLabel, total]) => ({
        key: colLabel,
        label: categoryLabel(colLabel, lang),
        total: Math.round(total),
        share: allSum > 0 ? Math.round((total / allSum) * 100) : 0,
      }));

    return {
      todaySum,
      todayCount,
      monthSum,
      monthCount,
      yearSum,
      yearCount,
      allSum,
      monthlySeries,
      breakdownSeries,
    };
  }, [entries, today, thisMonth, thisYear, lang]);

  const recent = entries.slice(0, 6);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-28 rounded-xl bg-[#0D1B2A] border border-[#1E3249] animate-pulse" />
          ))}
        </div>
        <div className="h-80 rounded-xl bg-[#0D1B2A] border border-[#1E3249] animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <p className="text-sm text-[#94A3B8]">
        {user.role === 'admin' ? t.overviewSubtitleAdmin : t.overviewSubtitleUser}
      </p>

      {/* 4-column KPI strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-5">
          <div className="text-xs font-medium text-[#94A3B8]">{t.todayTotal}</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#F1F5F9]">
            {formatBdt(stats.todaySum, lang)}
          </div>
          <div className="mt-1.5 text-xs text-[#7C8FA6] tabular-nums">
            {stats.todayCount} {t.entriesLabel} · {today}
          </div>
        </div>

        <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-5">
          <div className="text-xs font-medium text-[#94A3B8]">{t.monthlyTotal}</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#10B981]">
            {formatBdt(stats.monthSum, lang)}
          </div>
          <div className="mt-1.5 text-xs text-[#7C8FA6] tabular-nums">
            {stats.monthCount} {t.entriesLabel} · {thisMonth}
          </div>
        </div>

        <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-5">
          <div className="text-xs font-medium text-[#94A3B8]">{t.yearlyTotal}</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#F1F5F9]">
            {formatBdt(stats.yearSum, lang)}
          </div>
          <div className="mt-1.5 text-xs text-[#7C8FA6] tabular-nums">
            {stats.yearCount} {t.entriesLabel} · {thisYear}
          </div>
        </div>

        <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-5">
          <div className="text-xs font-medium text-[#94A3B8]">
            {user.role === 'admin' ? t.activeUsersLabel : t.allTimeTotal}
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#F1F5F9]">
            {user.role === 'admin' ? totalActiveUsers : formatBdt(stats.allSum, lang)}
          </div>
          <div className="mt-1.5 text-xs text-[#7C8FA6] tabular-nums">
            {user.role === 'admin'
              ? `${t.allTimeTotal}: ${formatBdt(stats.allSum, lang)}`
              : `${entries.length} ${t.entriesLabel}`}
          </div>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-7 rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-[#F1F5F9]">{t.chartMonthlyTrend}</h2>
            <span className="text-xs text-[#7C8FA6]">BDT</span>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.monthlySeries} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#1E3249" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="month"
                  tick={{ fill: '#94A3B8', fontSize: 12 }}
                  axisLine={{ stroke: '#1E3249' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: '#7C8FA6', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={56}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(16, 185, 129, 0.08)' }}
                  contentStyle={{
                    backgroundColor: '#07111F',
                    borderColor: '#1E3249',
                    borderRadius: '8px',
                    color: '#F1F5F9',
                    fontSize: '12px',
                  }}
                  formatter={(value: unknown) => [formatBdt(Number(value), lang), t.amountCol]}
                />
                <Bar dataKey="total" fill="#10B981" radius={[6, 6, 0, 0]} maxBarSize={44} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="xl:col-span-5 rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-5">
          <h2 className="text-sm font-semibold text-[#F1F5F9] mb-4">
            {t.chartCategoryBreakdown}
          </h2>
          {stats.breakdownSeries.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center text-center text-sm text-[#7C8FA6]">
              <p>{t.noExpensesTitle}</p>
            </div>
          ) : (
            <div className="space-y-4">
              {stats.breakdownSeries.map((item, idx) => (
                <div key={item.key}>
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="text-[#F1F5F9] font-medium truncate pr-2">{item.label}</span>
                    <span className="font-mono tabular-nums text-[#94A3B8] shrink-0">
                      {formatBdt(item.total, lang)} · {item.share}%
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[#07111F] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.max(item.share, 3)}%`,
                        backgroundColor: CHART_COLORS[idx % CHART_COLORS.length],
                      }}
                    />
                  </div>
                </div>
              ))}
              <div className="h-1" />
            </div>
          )}
        </div>
      </div>

      {/* Recent Spreadsheet Rows */}
      <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#1E3249] flex items-center justify-between gap-4">
          <h2 className="text-sm font-semibold text-[#F1F5F9]">{t.recentExpenses}</h2>
          <button
            type="button"
            onClick={onOpenSpreadsheet}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#10B981] hover:underline cursor-pointer whitespace-nowrap"
          >
            {t.navConveyance}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {recent.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <h3 className="text-base font-medium text-[#F1F5F9]">{t.noExpensesTitle}</h3>
            <p className="mt-1.5 text-sm text-[#7C8FA6] max-w-sm mx-auto">{t.cbNoRowsHint}</p>
            <button
              type="button"
              onClick={onAddRow}
              className="mt-5 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#04130E] text-sm font-semibold transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              {t.cbNewBill}
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1E3249] text-xs font-medium text-[#7C8FA6]">
                  <th className="py-3 px-5 whitespace-nowrap">{t.dateCol}</th>
                  <th className="py-3 px-4">{t.descriptionCol}</th>
                  <th className="py-3 px-4">{t.locationCol}</th>
                  {user.role === 'admin' && (
                    <th className="py-3 px-4 whitespace-nowrap">{t.ownerCol}</th>
                  )}
                  <th className="py-3 px-5 text-right whitespace-nowrap">{t.amountCol}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E3249]/70 text-sm">
                {recent.map((entry) => (
                  <tr
                    key={`${entry.source}_${entry.id}`}
                    onClick={onOpenSpreadsheet}
                    className="hover:bg-[#122336]/70 transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-5 font-mono tabular-nums text-xs text-[#94A3B8] whitespace-nowrap">
                      {entry.expenseDate}
                    </td>
                    <td className="py-3 px-4 max-w-[260px]">
                      <div className="text-[#F1F5F9] font-medium truncate">
                        {entry.description}
                      </div>
                      <div className="text-xs text-[#7C8FA6] truncate">
                        {entry.breakdown.map((b) => `${categoryLabel(b.label, lang)}`).join(', ')}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-[#94A3B8] max-w-[200px] truncate">
                      {entry.location ? (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3 h-3 text-[#10B981] shrink-0" />
                          {entry.location}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    {user.role === 'admin' && (
                      <td className="py-3 px-4 text-xs text-[#94A3B8] whitespace-nowrap">
                        {entry.ownerName}
                      </td>
                    )}
                    <td className="py-3 px-5 text-right font-mono tabular-nums font-medium text-[#10B981] whitespace-nowrap">
                      {formatBdt(entry.amount, lang)}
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
