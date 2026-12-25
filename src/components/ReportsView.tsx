import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, Printer } from 'lucide-react';
import { categoryLabel, TRANSLATIONS } from '../shared/i18n';
import type { UnifiedLedgerEntry } from '../shared/ledgerAggregation';
import type { Language, UserProfile } from '../shared/types';
import { formatBdt, sanitizeCsvCell, todayIsoDate } from '../shared/validation';

type ReportGranularity = 'daily' | 'monthly' | 'yearly';

interface ReportsViewProps {
  lang: Language;
  user: UserProfile;
  entries: UnifiedLedgerEntry[];
  allUsers: UserProfile[];
}

export function ReportsView({
  lang,
  user,
  entries,
  allUsers,
}: ReportsViewProps) {
  const t = TRANSLATIONS[lang];
  const [granularity, setGranularity] = useState<ReportGranularity>('monthly');
  const [ownerFilter, setOwnerFilter] = useState<string>('all');

  const scopedEntries = useMemo(() => {
    if (ownerFilter === 'all') return entries;
    return entries.filter((e) => e.ownerId === ownerFilter);
  }, [entries, ownerFilter]);

  const report = useMemo(() => {
    const bucketMap = new Map<string, { total: number; count: number }>();
    const columnMap = new Map<string, number>();
    let grandTotal = 0;

    for (const entry of scopedEntries) {
      grandTotal += entry.amount;
      const key =
        granularity === 'daily'
          ? entry.expenseDate
          : granularity === 'monthly'
            ? entry.expenseDate.slice(0, 7)
            : entry.expenseDate.slice(0, 4);

      const prev = bucketMap.get(key) ?? { total: 0, count: 0 };
      bucketMap.set(key, { total: prev.total + entry.amount, count: prev.count + 1 });

      for (const part of entry.breakdown) {
        columnMap.set(part.label, (columnMap.get(part.label) ?? 0) + part.amount);
      }
    }

    const rows = Array.from(bucketMap.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([period, val]) => ({
        period,
        total: Math.round(val.total * 100) / 100,
        count: val.count,
        share: grandTotal > 0 ? Math.round((val.total / grandTotal) * 1000) / 10 : 0,
      }));

    const chartData = [...rows].slice(0, 14).reverse();

    const columnBreakdown = Array.from(columnMap.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([label, total]) => ({
        label: categoryLabel(label, lang),
        total: Math.round(total * 100) / 100,
        share: grandTotal > 0 ? Math.round((total / grandTotal) * 1000) / 10 : 0,
      }));

    const topCol = columnBreakdown[0] ?? null;
    const avgEntry = scopedEntries.length > 0 ? grandTotal / scopedEntries.length : 0;

    return {
      rows,
      chartData,
      columnBreakdown,
      grandTotal: Math.round(grandTotal * 100) / 100,
      avgEntry,
      topCol,
    };
  }, [scopedEntries, granularity, lang]);

  const handleExportCsv = () => {
    const header = [
      t.dateCol,
      t.descriptionCol,
      t.locationCol,
      t.categoryCol,
      t.ownerCol,
      t.totalCol,
      t.notesLabel,
    ];
    const lines = [header.map(sanitizeCsvCell).join(',')];

    for (const entry of scopedEntries) {
      const breakdownText = entry.breakdown
        .map((b) => `${categoryLabel(b.label, lang)}: ${b.amount}`)
        .join(' | ');
      lines.push(
        [
          entry.expenseDate,
          entry.description,
          entry.location,
          breakdownText,
          entry.ownerName,
          entry.amount,
          entry.notes,
        ]
          .map(sanitizeCsvCell)
          .join(','),
      );
    }

    lines.push(
      [t.sheetGrandTotal, '', '', '', '', report.grandTotal, '']
        .map(sanitizeCsvCell)
        .join(','),
    );

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `expense-report-${granularity}-${todayIsoDate()}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Controls bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center p-1 rounded-lg bg-[#0D1B2A] border border-[#1E3249]">
          {(['daily', 'monthly', 'yearly'] as ReportGranularity[]).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setGranularity(mode)}
              className={`px-4 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                granularity === mode
                  ? 'bg-[#10B981] text-[#04130E]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              {mode === 'daily'
                ? t.reportDaily
                : mode === 'monthly'
                  ? t.reportMonthly
                  : t.reportYearly}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {user.role === 'admin' && allUsers.length > 0 && (
            <select
              value={ownerFilter}
              onChange={(e) => setOwnerFilter(e.target.value)}
              aria-label={t.ownerLabel}
              className="h-9 px-3 rounded-lg bg-[#0D1B2A] border border-[#1E3249] text-xs text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
            >
              <option value="all">{t.allUsers}</option>
              {allUsers.map((u) => (
                <option key={u.uid} value={u.uid}>
                  {u.displayName} (@{u.username})
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0D1B2A] hover:bg-[#122336] border border-[#1E3249] text-xs font-medium text-[#F1F5F9] transition-colors cursor-pointer whitespace-nowrap print:hidden"
          >
            <Printer className="w-3.5 h-3.5" />
            {t.printReport}
          </button>

          <button
            type="button"
            disabled={scopedEntries.length === 0}
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-50 text-xs font-semibold text-[#04130E] transition-colors cursor-pointer whitespace-nowrap print:hidden"
          >
            <Download className="w-3.5 h-3.5" />
            {t.exportCsv}
          </button>
        </div>
      </div>

      {/* Summary metrics */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-5">
          <div className="text-xs font-medium text-[#94A3B8]">{t.allTimeTotal}</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#10B981]">
            {formatBdt(report.grandTotal, lang)}
          </div>
          <div className="mt-1 text-xs text-[#7C8FA6] tabular-nums">
            {scopedEntries.length} {t.entriesLabel}
          </div>
        </div>

        <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-5">
          <div className="text-xs font-medium text-[#94A3B8]">{t.avgPerEntry}</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#F1F5F9]">
            {formatBdt(report.avgEntry, lang)}
          </div>
          <div className="mt-1 text-xs text-[#7C8FA6]">BDT</div>
        </div>

        <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-5">
          <div className="text-xs font-medium text-[#94A3B8]">{t.topCategory}</div>
          <div className="mt-2 text-xl font-semibold text-[#F1F5F9] truncate">
            {report.topCol ? report.topCol.label : '—'}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-[#7C8FA6]">
            {report.topCol ? formatBdt(report.topCol.total, lang) : '৳ 0'}
          </div>
        </div>
      </div>

      {/* Period Chart */}
      <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-5">
        <h2 className="text-sm font-semibold text-[#F1F5F9] mb-4">
          {granularity === 'daily'
            ? t.chartDailyTrend
            : granularity === 'monthly'
              ? t.chartMonthlyTrend
              : t.chartYearlyComparison}
        </h2>
        {report.chartData.length === 0 ? (
          <div className="h-64 flex items-center justify-center text-sm text-[#7C8FA6]">
            {t.noExpensesTitle}
          </div>
        ) : (
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={report.chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#1E3249" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="period"
                  tick={{ fill: '#94A3B8', fontSize: 11 }}
                  axisLine={{ stroke: '#1E3249' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: '#7C8FA6', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={60}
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
                  formatter={(value: unknown) => [formatBdt(Number(value), lang), t.totalCol]}
                />
                <Bar dataKey="total" fill="#10B981" radius={[6, 6, 0, 0]} maxBarSize={48} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Period Summary & Column Breakdown Tables */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-7 rounded-xl bg-[#0D1B2A] border border-[#1E3249] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1E3249] text-xs font-medium text-[#7C8FA6]">
                  <th className="py-3 px-5 whitespace-nowrap">{t.periodLabel}</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">{t.countCol}</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">{t.shareCol}</th>
                  <th className="py-3 px-5 text-right whitespace-nowrap">{t.totalCol}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E3249]/70 text-sm">
                {report.rows.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-10 text-center text-[#7C8FA6]">
                      {t.noExpensesTitle}
                    </td>
                  </tr>
                ) : (
                  report.rows.map((row) => (
                    <tr key={row.period} className="hover:bg-[#122336]/70 transition-colors">
                      <td className="py-3 px-5 font-mono tabular-nums text-[#F1F5F9]">
                        {row.period}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#94A3B8]">
                        {row.count}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#94A3B8]">
                        {row.share.toFixed(1)}%
                      </td>
                      <td className="py-3 px-5 text-right font-mono tabular-nums font-medium text-[#10B981]">
                        {formatBdt(row.total, lang)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="xl:col-span-5 rounded-xl bg-[#0D1B2A] border border-[#1E3249] overflow-hidden">
          <div className="px-5 py-3 border-b border-[#1E3249] text-xs font-semibold text-[#F1F5F9]">
            {t.chartCategoryBreakdown}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1E3249] text-xs font-medium text-[#7C8FA6]">
                  <th className="py-3 px-5">{t.categoryCol}</th>
                  <th className="py-3 px-4 text-right">{t.shareCol}</th>
                  <th className="py-3 px-5 text-right">{t.totalCol}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E3249]/70 text-sm">
                {report.columnBreakdown.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="py-10 text-center text-[#7C8FA6]">
                      {t.noExpensesTitle}
                    </td>
                  </tr>
                ) : (
                  report.columnBreakdown.map((item) => (
                    <tr key={item.label} className="hover:bg-[#122336]/70">
                      <td className="py-3 px-5 text-[#F1F5F9]">{item.label}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#94A3B8]">
                        {item.share.toFixed(1)}%
                      </td>
                      <td className="py-3 px-5 text-right font-mono tabular-nums font-medium text-[#10B981]">
                        {formatBdt(item.total, lang)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
