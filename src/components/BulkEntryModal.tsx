import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ClipboardPaste,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  parseBulkExpenseLines,
  type ParsedBulkRow,
} from '../shared/bulkParser';
import { TRANSLATIONS } from '../shared/i18n';
import {
  DEFAULT_CATEGORY_SUGGESTIONS,
  type ExpenseFormInput,
  type Language,
  type UserCategory,
  type UserProfile,
} from '../shared/types';
import {
  formatBdt,
  LIMITS,
  safeIdSegment,
  todayIsoDate,
  validateExpensePayload,
} from '../shared/validation';

interface BulkEntryModalProps {
  open: boolean;
  lang: Language;
  currentUser: UserProfile;
  allUsers: UserProfile[];
  userCategories: UserCategory[];
  onClose: () => void;
  onSaveBulk: (items: ExpenseFormInput[], ownerId: string) => Promise<void>;
}

export function BulkEntryModal({
  open,
  lang,
  currentUser,
  allUsers,
  userCategories,
  onClose,
  onSaveBulk,
}: BulkEntryModalProps) {
  const t = TRANSLATIONS[lang];
  const [step, setStep] = useState<'paste' | 'review'>('paste');
  const [rawText, setRawText] = useState('');
  const [defaultDate, setDefaultDate] = useState(todayIsoDate());
  const [defaultCategory, setDefaultCategory] = useState('');
  const [ownerId, setOwnerId] = useState(currentUser.uid);
  const [rows, setRows] = useState<ParsedBulkRow[]>([]);
  const [applyCategoryValue, setApplyCategoryValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const categoryOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const c of userCategories) {
      const key = c.name.trim().toLowerCase();
      if (key && !seen.has(key)) {
        seen.add(key);
        list.push(c.name.trim());
      }
    }
    for (const s of DEFAULT_CATEGORY_SUGGESTIONS) {
      const key = s.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        list.push(s);
      }
    }
    return list;
  }, [userCategories]);

  useEffect(() => {
    if (!open) return;
    setStep('paste');
    setRawText('');
    setDefaultDate(todayIsoDate());
    const initialCat = userCategories[0]?.name ?? '';
    setDefaultCategory(initialCat);
    setApplyCategoryValue(initialCat);
    setOwnerId(currentUser.uid);
    setRows([]);
    setError(null);
  }, [open, currentUser.uid, userCategories]);

  const rowValidation = useMemo(
    () =>
      rows.map((row) =>
        validateExpensePayload({
          amount: Number(row.amount),
          expenseDate: row.expenseDate,
          category: row.category.trim(),
          description: row.description.trim(),
          location: row.location.trim(),
          notes: row.notes.trim(),
          rawLine: row.rawLine,
        }),
      ),
    [rows],
  );

  const totalAmount = useMemo(
    () =>
      rows.reduce((sum, row) => {
        const val = Number(row.amount);
        return Number.isFinite(val) && val > 0 ? sum + val : sum;
      }, 0),
    [rows],
  );

  const invalidCount = rowValidation.filter((r) => !r.ok).length;

  if (!open) return null;

  const handleParse = () => {
    setError(null);
    const parsed = parseBulkExpenseLines(rawText, {
      defaultDate: defaultDate || todayIsoDate(),
      defaultCategory: defaultCategory.trim(),
    });
    if (parsed.length === 0) {
      setError(
        lang === 'bn'
          ? 'অন্তত একটি খরচের লাইন পেস্ট করুন।'
          : 'Paste at least one expense line to parse.',
      );
      return;
    }
    setRows(parsed);
    setApplyCategoryValue(defaultCategory.trim());
    setStep('review');
  };

  const handleUpdateRow = (
    rowKey: string,
    field: keyof Omit<ParsedBulkRow, 'rowKey' | 'rawLine'>,
    value: string,
  ) => {
    setRows((prev) =>
      prev.map((row) =>
        row.rowKey === rowKey ? { ...row, [field]: value } : row,
      ),
    );
  };

  const handleAddBlankRow = () => {
    setRows((prev) => [
      ...prev,
      {
        rowKey: `row_${safeIdSegment()}`,
        rawLine: '',
        expenseDate: defaultDate || todayIsoDate(),
        description: '',
        location: '',
        category: defaultCategory.trim(),
        amount: '',
        notes: '',
      },
    ]);
  };

  const handleRemoveRow = (rowKey: string) => {
    setRows((prev) => prev.filter((row) => row.rowKey !== rowKey));
  };

  const handleApplyCategoryAll = () => {
    const val = applyCategoryValue.trim().slice(0, LIMITS.categoryMax);
    if (!val) return;
    setRows((prev) => prev.map((row) => ({ ...row, category: val })));
  };

  const handleSaveAll = async () => {
    setError(null);
    if (rows.length === 0) {
      setError(
        lang === 'bn'
          ? 'সংরক্ষণের জন্য কোনো সারি নেই।'
          : 'No rows to save.',
      );
      return;
    }

    const firstInvalidIdx = rowValidation.findIndex((r) => !r.ok);
    if (firstInvalidIdx !== -1) {
      setError(
        `Row ${firstInvalidIdx + 1}: ${rowValidation[firstInvalidIdx].errors.join(' ')}`,
      );
      return;
    }

    const payload: ExpenseFormInput[] = rows.map((row) => ({
      amount: Math.round(Number(row.amount) * 100) / 100,
      expenseDate: row.expenseDate,
      category: row.category.trim(),
      description: row.description.trim(),
      location: row.location.trim(),
      notes: row.notes.trim(),
      rawLine: row.rawLine || undefined,
    }));

    setSaving(true);
    try {
      await onSaveBulk(payload, ownerId);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.somethingWentWrong);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bulk-modal-title"
    >
      <datalist id="bulk-category-suggestions">
        {categoryOptions.map((cat) => (
          <option key={cat} value={cat} />
        ))}
      </datalist>

      <div className="w-full max-w-6xl max-h-[92vh] rounded-xl bg-[#0D1B2A] border border-[#1E3249] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-[#1E3249] shrink-0">
          <div className="min-w-0">
            <h2
              id="bulk-modal-title"
              className="text-lg font-semibold text-[#F1F5F9]"
            >
              {t.bulkTitle}
            </h2>
            <p className="mt-0.5 text-xs text-[#7C8FA6]">{t.bulkSubtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#122336] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 flex items-start gap-2 text-sm text-red-200">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {step === 'paste' ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label
                    htmlFor="bulk-default-date"
                    className="block text-xs font-medium text-[#94A3B8] mb-1.5"
                  >
                    {t.bulkDefaultDate}
                  </label>
                  <input
                    id="bulk-default-date"
                    type="date"
                    value={defaultDate}
                    onChange={(e) => setDefaultDate(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="bulk-default-category"
                    className="block text-xs font-medium text-[#94A3B8] mb-1.5"
                  >
                    {t.bulkDefaultCategory}
                  </label>
                  <input
                    id="bulk-default-category"
                    type="text"
                    list="bulk-category-suggestions"
                    maxLength={LIMITS.categoryMax}
                    value={defaultCategory}
                    onChange={(e) => setDefaultCategory(e.target.value)}
                    placeholder={t.categoryPlaceholder}
                    className="w-full h-10 px-3 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
                  />
                </div>

                {currentUser.role === 'admin' && allUsers.length > 0 && (
                  <div>
                    <label
                      htmlFor="bulk-owner"
                      className="block text-xs font-medium text-[#94A3B8] mb-1.5"
                    >
                      {t.ownerLabel}
                    </label>
                    <select
                      id="bulk-owner"
                      value={ownerId}
                      onChange={(e) => setOwnerId(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
                    >
                      {allUsers.map((u) => (
                        <option key={u.uid} value={u.uid}>
                          {u.displayName} (@{u.username})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div>
                <label
                  htmlFor="bulk-raw-textarea"
                  className="block text-xs font-medium text-[#94A3B8] mb-1.5"
                >
                  {t.bulkPasteLabel}
                </label>
                <textarea
                  id="bulk-raw-textarea"
                  rows={10}
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  placeholder={t.bulkPastePlaceholder}
                  className="w-full px-4 py-3 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm font-mono text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981] resize-y leading-relaxed"
                />
                <p className="mt-2 text-xs text-[#7C8FA6]">
                  {t.bulkNoteVerbatim}
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Review toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#1E3249]">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setStep('paste')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#07111F] hover:bg-[#122336] border border-[#1E3249] text-xs font-medium text-[#CBD5E1] cursor-pointer whitespace-nowrap"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    {t.bulkBackBtn}
                  </button>
                  <button
                    type="button"
                    onClick={handleAddBlankRow}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#07111F] hover:bg-[#122336] border border-[#1E3249] text-xs font-medium text-[#CBD5E1] cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {t.bulkAddRowBtn}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    list="bulk-category-suggestions"
                    maxLength={LIMITS.categoryMax}
                    value={applyCategoryValue}
                    onChange={(e) => setApplyCategoryValue(e.target.value)}
                    placeholder={t.categoryPlaceholder}
                    className="h-8 w-44 px-2.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
                  />
                  <button
                    type="button"
                    disabled={!applyCategoryValue.trim()}
                    onClick={handleApplyCategoryAll}
                    className="h-8 px-3 rounded-lg bg-[#122336] hover:bg-[#162B42] border border-[#2B4563] text-xs font-medium text-[#F1F5F9] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    {t.bulkApplyCategoryBtn}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#94A3B8]">
                <span>{t.bulkNoteVerbatim}</span>
                <span className="font-mono tabular-nums">
                  {rows.length} {t.bulkRowsReady} ·{' '}
                  <span className="text-[#10B981] font-semibold">
                    {formatBdt(totalAmount, lang)}
                  </span>
                  {invalidCount > 0 && (
                    <span className="ml-2 text-red-400">
                      ({invalidCount}{' '}
                      {lang === 'bn' ? 'টি অসম্পূর্ণ' : 'incomplete'})
                    </span>
                  )}
                </span>
              </div>

              {/* Editable Review Table */}
              <div className="rounded-lg border border-[#1E3249] overflow-x-auto bg-[#07111F]">
                <table className="w-full min-w-[920px] text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#1E3249] text-xs font-medium text-[#7C8FA6] bg-[#0D1B2A]">
                      <th className="py-2.5 px-3 w-[135px] whitespace-nowrap">
                        {t.dateCol}
                      </th>
                      <th className="py-2.5 px-2 min-w-[200px]">
                        {t.descriptionCol}
                      </th>
                      <th className="py-2.5 px-2 min-w-[170px]">
                        {t.locationCol}
                      </th>
                      <th className="py-2.5 px-2 min-w-[140px]">
                        {t.categoryCol}
                      </th>
                      <th className="py-2.5 px-2 w-[115px] text-right whitespace-nowrap">
                        {t.amountCol}
                      </th>
                      <th className="py-2.5 px-2 min-w-[140px]">
                        {t.notesLabel}
                      </th>
                      <th className="py-2.5 px-2 w-10" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E3249]/70">
                    {rows.map((row, idx) => {
                      const check = rowValidation[idx];
                      const invalid = check && !check.ok;
                      return (
                        <tr
                          key={row.rowKey}
                          className={
                            invalid ? 'bg-red-500/5' : 'hover:bg-[#0D1B2A]/60'
                          }
                        >
                          <td className="py-2.5 px-3 align-top">
                            <input
                              type="date"
                              value={row.expenseDate}
                              onChange={(e) =>
                                handleUpdateRow(
                                  row.rowKey,
                                  'expenseDate',
                                  e.target.value,
                                )
                              }
                              className="w-full h-9 px-2 rounded bg-[#0D1B2A] border border-[#1E3249] text-xs font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
                            />
                          </td>
                          <td className="py-2.5 px-2 align-top">
                            <input
                              type="text"
                              maxLength={LIMITS.descriptionMax}
                              value={row.description}
                              onChange={(e) =>
                                handleUpdateRow(
                                  row.rowKey,
                                  'description',
                                  e.target.value,
                                )
                              }
                              placeholder={t.descriptionPlaceholder}
                              className="w-full h-9 px-2.5 rounded bg-[#0D1B2A] border border-[#1E3249] text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
                            />
                            {row.rawLine && (
                              <div className="mt-1 text-[11px] font-mono text-[#64748B] truncate max-w-[260px]" title={row.rawLine}>
                                {t.originalLineLabel}: {row.rawLine}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-2 align-top">
                            <input
                              type="text"
                              maxLength={LIMITS.locationMax}
                              value={row.location}
                              onChange={(e) =>
                                handleUpdateRow(
                                  row.rowKey,
                                  'location',
                                  e.target.value,
                                )
                              }
                              placeholder={t.locationPlaceholder}
                              className="w-full h-9 px-2.5 rounded bg-[#0D1B2A] border border-[#1E3249] text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
                            />
                          </td>
                          <td className="py-2.5 px-2 align-top">
                            <input
                              type="text"
                              list="bulk-category-suggestions"
                              maxLength={LIMITS.categoryMax}
                              value={row.category}
                              onChange={(e) =>
                                handleUpdateRow(
                                  row.rowKey,
                                  'category',
                                  e.target.value,
                                )
                              }
                              placeholder={t.categoryPlaceholder}
                              className="w-full h-9 px-2.5 rounded bg-[#0D1B2A] border border-[#1E3249] text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
                            />
                          </td>
                          <td className="py-2.5 px-2 align-top">
                            <input
                              type="number"
                              step="0.01"
                              min="0.01"
                              max={LIMITS.amountMax}
                              value={row.amount}
                              onChange={(e) =>
                                handleUpdateRow(
                                  row.rowKey,
                                  'amount',
                                  e.target.value,
                                )
                              }
                              placeholder="0.00"
                              className="w-full h-9 px-2.5 rounded bg-[#0D1B2A] border border-[#1E3249] text-xs font-mono tabular-nums text-right text-[#10B981] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
                            />
                          </td>
                          <td className="py-2.5 px-2 align-top">
                            <input
                              type="text"
                              maxLength={LIMITS.expenseNotesMax}
                              value={row.notes}
                              onChange={(e) =>
                                handleUpdateRow(
                                  row.rowKey,
                                  'notes',
                                  e.target.value,
                                )
                              }
                              placeholder="—"
                              className="w-full h-9 px-2.5 rounded bg-[#0D1B2A] border border-[#1E3249] text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
                            />
                          </td>
                          <td className="py-2.5 px-2 align-top text-center">
                            <button
                              type="button"
                              onClick={() => handleRemoveRow(row.rowKey)}
                              aria-label="Remove row"
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#7C8FA6] hover:text-red-400 hover:bg-red-500/10 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-[#1E3249] flex flex-wrap items-center justify-end gap-3 shrink-0 bg-[#0D1B2A]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-sm font-medium text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#122336] transition-colors cursor-pointer whitespace-nowrap"
          >
            {t.cancel}
          </button>

          {step === 'paste' ? (
            <button
              type="button"
              onClick={handleParse}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#04130E] text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <ClipboardPaste className="w-4 h-4 shrink-0" />
              {t.bulkParseBtn}
            </button>
          ) : (
            <button
              type="button"
              disabled={saving || rows.length === 0}
              onClick={() => void handleSaveAll()}
              className="px-5 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-50 text-[#04130E] text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              {saving
                ? t.bulkSavingAll
                : `${t.bulkSaveAllBtn} (${rows.length})`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
