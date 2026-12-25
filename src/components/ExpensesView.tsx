import { useMemo, useState } from 'react';
import {
  ClipboardPaste,
  Download,
  MapPin,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { categoryLabel, TRANSLATIONS } from '../shared/i18n';
import type {
  Expense,
  Language,
  UserCategory,
  UserProfile,
} from '../shared/types';
import { formatBdt } from '../shared/validation';

interface ExpensesViewProps {
  lang: Language;
  user: UserProfile;
  expenses: Expense[];
  allUsers: UserProfile[];
  userCategories: UserCategory[];
  exporting: boolean;
  onAddExpense: () => void;
  onOpenBulkEntry: () => void;
  onEditExpense: (expense: Expense) => void;
  onDeleteExpense: (expense: Expense) => Promise<void>;
  onExportCsv: (title: string, rows: Expense[], total: number) => Promise<void>;
}

export function ExpensesView({
  lang,
  user,
  expenses,
  allUsers,
  userCategories,
  exporting,
  onAddExpense,
  onOpenBulkEntry,
  onEditExpense,
  onDeleteExpense,
  onExportCsv,
}: ExpensesViewProps) {
  const t = TRANSLATIONS[lang];
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [ownerFilter, setOwnerFilter] = useState<string>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [pendingDelete, setPendingDelete] = useState<Expense | null>(null);
  const [deleting, setDeleting] = useState(false);

  const availableCategories = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const c of userCategories) {
      const name = c.name.trim();
      if (name && !seen.has(name)) {
        seen.add(name);
        list.push(name);
      }
    }
    for (const exp of expenses) {
      const name = exp.category.trim();
      if (name && !seen.has(name)) {
        seen.add(name);
        list.push(name);
      }
    }
    list.sort((a, b) => a.localeCompare(b));
    return list;
  }, [userCategories, expenses]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return expenses.filter((exp) => {
      if (categoryFilter !== 'all' && exp.category !== categoryFilter) return false;
      if (ownerFilter !== 'all' && exp.ownerId !== ownerFilter) return false;
      if (fromDate && exp.expenseDate < fromDate) return false;
      if (toDate && exp.expenseDate > toDate) return false;
      if (q) {
        const hay = [
          exp.description,
          exp.location ?? '',
          exp.rawLine ?? '',
          exp.notes,
          exp.category,
          exp.ownerName,
          exp.ownerUsername,
          exp.createdByName,
          exp.updatedByName,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [expenses, search, categoryFilter, ownerFilter, fromDate, toDate]);

  const totalFiltered = useMemo(
    () => filtered.reduce((acc, item) => acc + item.amount, 0),
    [filtered],
  );

  const hasActiveFilters =
    search.trim() !== '' ||
    categoryFilter !== 'all' ||
    ownerFilter !== 'all' ||
    fromDate !== '' ||
    toDate !== '';

  const resetFilters = () => {
    setSearch('');
    setCategoryFilter('all');
    setOwnerFilter('all');
    setFromDate('');
    setToDate('');
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await onDeleteExpense(pendingDelete);
      setPendingDelete(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Filter Toolbar */}
      <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-5 relative">
            <Search className="w-4 h-4 text-[#7C8FA6] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t.searchPlaceholder}
              className="w-full h-10 pl-10 pr-3 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
            />
          </div>

          <div className="md:col-span-3">
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              aria-label={t.categoryLabel}
              className="w-full h-10 px-3 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
            >
              <option value="all">{t.allCategories}</option>
              {availableCategories.map((cat) => (
                <option key={cat} value={cat}>
                  {categoryLabel(cat, lang)}
                </option>
              ))}
            </select>
          </div>

          {user.role === 'admin' ? (
            <div className="md:col-span-4">
              <select
                value={ownerFilter}
                onChange={(e) => setOwnerFilter(e.target.value)}
                aria-label={t.ownerLabel}
                className="w-full h-10 px-3 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
              >
                <option value="all">{t.allUsers}</option>
                {allUsers.map((u) => (
                  <option key={u.uid} value={u.uid}>
                    {u.displayName} (@{u.username})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="md:col-span-4 grid grid-cols-2 gap-2">
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                aria-label={t.fromDate}
                className="w-full h-10 px-2.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
              />
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                aria-label={t.toDate}
                className="w-full h-10 px-2.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-3 text-xs text-[#94A3B8]">
            {user.role === 'admin' && (
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  aria-label={t.fromDate}
                  className="h-9 px-2.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
                />
                <span className="text-[#7C8FA6]">–</span>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  aria-label={t.toDate}
                  className="h-9 px-2.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
                />
              </div>
            )}
            <span className="tabular-nums">
              {t.entriesShown} {filtered.length} {t.ofTotal} {expenses.length} ·{' '}
              <span className="font-mono text-[#10B981] font-medium">
                {formatBdt(totalFiltered, lang)}
              </span>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#122336] transition-colors cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {t.resetFilters}
              </button>
            )}
            <button
              type="button"
              onClick={onOpenBulkEntry}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#07111F] hover:bg-[#122336] border border-[#1E3249] text-xs font-medium text-[#F1F5F9] transition-colors cursor-pointer whitespace-nowrap"
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              {t.bulkEntry}
            </button>
            {filtered.length > 0 && (
              <button
                type="button"
                disabled={exporting}
                onClick={() => onExportCsv('expense-history', filtered, totalFiltered)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#122336] hover:bg-[#162B42] border border-[#2B4563] text-xs font-medium text-[#F1F5F9] transition-colors cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                {exporting ? t.exporting : t.exportCsv}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Expense Ledger Table */}
      <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] overflow-hidden">
        {filtered.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <h3 className="text-base font-medium text-[#F1F5F9]">
              {expenses.length === 0 ? t.noExpensesTitle : t.noMatchesTitle}
            </h3>
            <p className="mt-1.5 text-sm text-[#7C8FA6] max-w-sm mx-auto">
              {expenses.length === 0 ? t.noExpensesBody : t.noMatchesBody}
            </p>
            {expenses.length === 0 && (
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={onAddExpense}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#04130E] text-sm font-semibold transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  {t.addExpense}
                </button>
                <button
                  type="button"
                  onClick={onOpenBulkEntry}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#122336] hover:bg-[#162B42] border border-[#2B4563] text-[#F1F5F9] text-sm font-medium transition-colors cursor-pointer"
                >
                  <ClipboardPaste className="w-4 h-4" />
                  {t.bulkEntry}
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1E3249] text-xs font-medium text-[#7C8FA6]">
                  <th className="py-3 px-5 whitespace-nowrap">{t.dateCol}</th>
                  <th className="py-3 px-4">{t.descriptionCol}</th>
                  <th className="py-3 px-4 whitespace-nowrap">{t.categoryCol}</th>
                  {user.role === 'admin' && (
                    <th className="py-3 px-4 whitespace-nowrap">{t.ownerCol}</th>
                  )}
                  <th className="py-3 px-4 text-right whitespace-nowrap">{t.amountCol}</th>
                  <th className="py-3 px-5 text-right whitespace-nowrap">{t.actionsCol}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E3249]/70 text-sm">
                {filtered.map((exp) => (
                  <tr key={exp.id} className="hover:bg-[#122336]/70 transition-colors">
                    <td className="py-3 px-5 font-mono tabular-nums text-xs text-[#94A3B8] whitespace-nowrap align-top">
                      {exp.expenseDate}
                    </td>
                    <td className="py-3 px-4 max-w-[340px] align-top">
                      <div className="text-[#F1F5F9] font-medium">{exp.description}</div>
                      {exp.location && (
                        <div className="mt-0.5 inline-flex items-center gap-1 text-xs text-[#94A3B8]">
                          <MapPin className="w-3 h-3 text-[#10B981] shrink-0" />
                          <span>{exp.location}</span>
                        </div>
                      )}
                      {exp.notes && (
                        <div className="mt-0.5 text-xs text-[#7C8FA6] line-clamp-2">
                          {exp.notes}
                        </div>
                      )}
                      {exp.rawLine && exp.rawLine.trim() !== exp.description.trim() && (
                        <div className="mt-0.5 text-[11px] font-mono text-[#64748B] truncate" title={exp.rawLine}>
                          {t.originalLineLabel}: {exp.rawLine}
                        </div>
                      )}
                      <div className="mt-1 text-[11px] text-[#64748B]">
                        {t.addedBy}: {exp.createdByName}
                        {exp.updatedByUid !== exp.createdByUid || exp.updatedByName !== exp.createdByName
                          ? ` · ${t.editedBy}: ${exp.updatedByName}`
                          : ''}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-[#94A3B8] whitespace-nowrap align-top">
                      {categoryLabel(exp.category, lang)}
                    </td>
                    {user.role === 'admin' && (
                      <td className="py-3 px-4 align-top whitespace-nowrap">
                        <div className="text-xs text-[#F1F5F9]">{exp.ownerName}</div>
                        <div className="text-[11px] text-[#7C8FA6] font-mono">
                          @{exp.ownerUsername}
                        </div>
                      </td>
                    )}
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-[#10B981] whitespace-nowrap align-top">
                      {formatBdt(exp.amount, lang)}
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap align-top">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onEditExpense(exp)}
                          aria-label={t.editExpense}
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#162B42] transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDelete(exp)}
                          aria-label={t.deleteExpense}
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Delete Confirmation Dialog */}
      {pendingDelete && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-6">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-base font-semibold text-[#F1F5F9]">{t.confirmDelete}</h3>
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#122336] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="mt-2 text-sm text-[#94A3B8]">{t.deleteConfirmText}</p>
            <div className="mt-4 p-3 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm">
              <div className="text-[#F1F5F9] font-medium">{pendingDelete.description}</div>
              <div className="mt-1 text-xs text-[#7C8FA6] font-mono tabular-nums">
                {pendingDelete.expenseDate} · {formatBdt(pendingDelete.amount, lang)}
              </div>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="px-4 py-2 rounded-lg text-sm font-medium text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#122336] cursor-pointer"
              >
                {t.cancel}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={confirmDelete}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
              >
                {deleting ? t.loading : t.deleteExpense}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
