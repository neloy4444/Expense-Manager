import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Check,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { sheetColumnSuggestionLabel, TRANSLATIONS } from '../shared/i18n';
import {
  SHEET_COLUMN_SUGGESTIONS,
  type Language,
  type UserSheetColumn,
} from '../shared/types';
import { LIMITS } from '../shared/validation';

interface SheetColumnsModalProps {
  open: boolean;
  lang: Language;
  columns: UserSheetColumn[];
  onClose: () => void;
  onAddColumn: (label: string) => Promise<void>;
  onRenameColumn: (columnId: string, label: string) => Promise<void>;
  onReorderColumns: (orderedColumnIds: string[]) => Promise<void>;
  onDeleteColumn: (columnId: string) => Promise<void>;
}

export function SheetColumnsModal({
  open,
  lang,
  columns,
  onClose,
  onAddColumn,
  onRenameColumn,
  onReorderColumns,
  onDeleteColumn,
}: SheetColumnsModalProps) {
  const t = TRANSLATIONS[lang];
  const [newLabel, setNewLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const existingLower = useMemo(
    () => new Set(columns.map((c) => c.label.trim().toLowerCase())),
    [columns],
  );

  const availableSuggestions = useMemo(
    () =>
      SHEET_COLUMN_SUGGESTIONS.filter((s) => {
        const localized = sheetColumnSuggestionLabel(s, lang).toLowerCase();
        return (
          !existingLower.has(s.toLowerCase()) && !existingLower.has(localized)
        );
      }),
    [existingLower, lang],
  );

  if (!open) return null;

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = newLabel.trim();
    if (!trimmed) {
      setError(lang === 'bn' ? 'কলামের নাম লিখুন।' : 'Enter a column name.');
      return;
    }
    if (columns.length >= LIMITS.sheetColumnsMax) {
      setError(
        lang === 'bn'
          ? `সর্বোচ্চ ${LIMITS.sheetColumnsMax} টি কলাম যোগ করা যাবে।`
          : `Maximum ${LIMITS.sheetColumnsMax} custom columns allowed.`,
      );
      return;
    }
    if (existingLower.has(trimmed.toLowerCase())) {
      setError(
        lang === 'bn'
          ? 'এই নামের একটি কলাম ইতিমধ্যে আছে।'
          : 'A column with that name already exists.',
      );
      return;
    }
    setBusy(true);
    try {
      await onAddColumn(trimmed);
      setNewLabel('');
    } catch (err) {
      setError(err instanceof Error ? err.message : t.somethingWentWrong);
    } finally {
      setBusy(false);
    }
  };

  const handleQuickAdd = async (label: string) => {
    if (columns.length >= LIMITS.sheetColumnsMax) return;
    setError(null);
    setBusy(true);
    try {
      await onAddColumn(label);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.somethingWentWrong);
    } finally {
      setBusy(false);
    }
  };

  const handleMove = async (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= columns.length) return;
    const next = [...columns];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    setError(null);
    setBusy(true);
    try {
      await onReorderColumns(next.map((c) => c.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : t.somethingWentWrong);
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (col: UserSheetColumn) => {
    setError(null);
    setConfirmDeleteId(null);
    setEditingId(col.id);
    setEditingLabel(col.label);
  };

  const saveEdit = async (col: UserSheetColumn) => {
    const trimmed = editingLabel.trim();
    if (!trimmed) {
      setError(
        lang === 'bn' ? 'কলামের নাম খালি হতে পারে না।' : 'Column name cannot be empty.',
      );
      return;
    }
    if (trimmed === col.label) {
      setEditingId(null);
      return;
    }
    if (
      columns.some(
        (other) =>
          other.id !== col.id &&
          other.label.trim().toLowerCase() === trimmed.toLowerCase(),
      )
    ) {
      setError(
        lang === 'bn'
          ? 'এই নামের আরেকটি কলাম ইতিমধ্যে আছে।'
          : 'Another column with that name already exists.',
      );
      return;
    }
    setBusy(true);
    try {
      await onRenameColumn(col.id, trimmed);
      setEditingId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.somethingWentWrong);
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async (colId: string) => {
    setError(null);
    setBusy(true);
    try {
      await onDeleteColumn(colId);
      setConfirmDeleteId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.somethingWentWrong);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sheet-cols-modal-title"
    >
      <div className="w-full max-w-xl max-h-[90vh] rounded-xl bg-[#0D1B2A] border border-[#1E3249] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#1E3249] shrink-0">
          <div>
            <h2
              id="sheet-cols-modal-title"
              className="text-lg font-semibold text-[#F1F5F9]"
            >
              {t.sheetManageColumns}
            </h2>
            <p className="text-xs text-[#7C8FA6] mt-0.5">
              {columns.length} / {LIMITS.sheetColumnsMax}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#122336] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {error && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 flex items-start gap-2 text-sm text-red-200">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Add column form */}
          <form onSubmit={handleAdd} className="flex gap-2">
            <input
              type="text"
              maxLength={LIMITS.categoryMax}
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder={t.sheetColumnPlaceholder}
              className="flex-1 h-10 px-3.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
            />
            <button
              type="submit"
              disabled={busy || !newLabel.trim()}
              className="h-10 px-4 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-50 text-[#04130E] text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              {t.sheetAddColumn}
            </button>
          </form>

          {/* Optional suggestions */}
          {availableSuggestions.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-medium text-[#7C8FA6]">
                {t.sheetColumnSuggestions}
              </div>
              <div className="flex flex-wrap gap-2">
                {availableSuggestions.map((s) => {
                  const display = sheetColumnSuggestionLabel(s, lang);
                  return (
                    <button
                      key={s}
                      type="button"
                      disabled={busy}
                      onClick={() => void handleQuickAdd(display)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#07111F] hover:bg-[#122336] border border-[#1E3249] text-xs font-medium text-[#CBD5E1] hover:text-[#10B981] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3 h-3 shrink-0" />
                      {display}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Ordered columns list */}
          <div className="rounded-lg border border-[#1E3249] bg-[#07111F] overflow-hidden">
            {columns.length === 0 ? (
              <div className="p-6 text-center text-sm text-[#7C8FA6]">
                {t.sheetNoColumnsBody}
              </div>
            ) : (
              <ul className="divide-y divide-[#1E3249]/80">
                {columns.map((col, idx) => {
                  const isEditing = editingId === col.id;
                  const isDeleting = confirmDeleteId === col.id;
                  return (
                    <li key={col.id} className="px-4 py-3 space-y-2">
                      {isEditing ? (
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            maxLength={LIMITS.categoryMax}
                            value={editingLabel}
                            onChange={(e) => setEditingLabel(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void saveEdit(col);
                              } else if (e.key === 'Escape') {
                                setEditingId(null);
                              }
                            }}
                            autoFocus
                            className="flex-1 h-9 px-3 rounded-lg bg-[#0D1B2A] border border-[#10B981] text-sm text-[#F1F5F9] focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void saveEdit(col)}
                            aria-label={t.save}
                            className="w-9 h-9 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#04130E] flex items-center justify-center cursor-pointer shrink-0"
                          >
                            <Check className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            aria-label={t.cancel}
                            className="w-9 h-9 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#122336] flex items-center justify-center cursor-pointer shrink-0"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="text-xs font-mono tabular-nums text-[#64748B] w-5">
                              {idx + 1}.
                            </span>
                            <span className="text-sm font-medium text-[#F1F5F9] truncate">
                              {col.label}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={busy || idx === 0}
                              onClick={() => void handleMove(idx, -1)}
                              aria-label={t.sheetMoveLeft}
                              title={t.sheetMoveLeft}
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#122336] disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busy || idx === columns.length - 1}
                              onClick={() => void handleMove(idx, 1)}
                              aria-label={t.sheetMoveRight}
                              title={t.sheetMoveRight}
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#122336] disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => startEdit(col)}
                              aria-label={t.renameLabel}
                              title={t.renameLabel}
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#122336] cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmDeleteId(col.id)}
                              aria-label={t.deleteExpense}
                              title={t.deleteExpense}
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-red-400 hover:bg-red-500/10 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      )}

                      {isDeleting && (
                        <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 flex flex-wrap items-center justify-between gap-2 text-xs text-red-200">
                          <span>{t.sheetDeleteColumnConfirm}</span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2.5 py-1 rounded bg-[#0D1B2A] text-[#CBD5E1] cursor-pointer"
                            >
                              {t.cancel}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void confirmDelete(col.id)}
                              className="px-2.5 py-1 rounded bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer"
                            >
                              {t.deleteExpense}
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        <div className="px-6 py-3.5 border-t border-[#1E3249] flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#04130E] text-sm font-semibold cursor-pointer"
          >
            {lang === 'bn' ? 'সম্পন্ন' : 'Done'}
          </button>
        </div>
      </div>
    </div>
  );
}
