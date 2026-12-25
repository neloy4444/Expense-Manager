import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertCircle, X } from 'lucide-react';
import {
  DEFAULT_CATEGORY_SUGGESTIONS,
  type Expense,
  type ExpenseFormInput,
  type Language,
  type UserCategory,
  type UserProfile,
} from '../shared/types';
import { TRANSLATIONS } from '../shared/i18n';
import { LIMITS, todayIsoDate, validateExpensePayload } from '../shared/validation';

interface ExpenseModalProps {
  open: boolean;
  lang: Language;
  editingExpense: Expense | null;
  currentUser: UserProfile;
  allUsers: UserProfile[];
  userCategories: UserCategory[];
  onClose: () => void;
  onSave: (input: ExpenseFormInput, editing: Expense | null) => Promise<void>;
  onQuickCreateCategory?: (name: string) => Promise<void>;
}

export function ExpenseModal({
  open,
  lang,
  editingExpense,
  currentUser,
  allUsers,
  userCategories,
  onClose,
  onSave,
  onQuickCreateCategory,
}: ExpenseModalProps) {
  const t = TRANSLATIONS[lang];
  const [amount, setAmount] = useState('');
  const [expenseDate, setExpenseDate] = useState(todayIsoDate());
  const [category, setCategory] = useState('');
  const [saveNewCategory, setSaveNewCategory] = useState(false);
  const [description, setDescription] = useState('');
  const [location, setLocation] = useState('');
  const [notes, setNotes] = useState('');
  const [ownerId, setOwnerId] = useState(currentUser.uid);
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

  const isCustomUnsavedCategory = useMemo(() => {
    const trimmed = category.trim().toLowerCase();
    if (!trimmed) return false;
    return !userCategories.some((c) => c.name.trim().toLowerCase() === trimmed);
  }, [category, userCategories]);

  useEffect(() => {
    if (!open) return;
    if (editingExpense) {
      setAmount(String(editingExpense.amount));
      setExpenseDate(editingExpense.expenseDate);
      setCategory(editingExpense.category);
      setDescription(editingExpense.description);
      setLocation(editingExpense.location ?? '');
      setNotes(editingExpense.notes);
      setOwnerId(editingExpense.ownerId);
    } else {
      setAmount('');
      setExpenseDate(todayIsoDate());
      setCategory(userCategories[0]?.name ?? '');
      setDescription('');
      setLocation('');
      setNotes('');
      setOwnerId(currentUser.uid);
    }
    setSaveNewCategory(false);
    setError(null);
  }, [open, editingExpense, currentUser.uid, userCategories]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedCategory = category.trim();
    const payload: ExpenseFormInput = {
      amount: Number(amount),
      expenseDate,
      category: trimmedCategory,
      description: description.trim(),
      location: location.trim(),
      notes: notes.trim(),
      ownerId,
    };

    const check = validateExpensePayload(payload);
    if (!check.ok) {
      setError(check.errors.join(' '));
      return;
    }

    setSaving(true);
    try {
      await onSave(payload, editingExpense);
      if (saveNewCategory && isCustomUnsavedCategory && onQuickCreateCategory) {
        try {
          await onQuickCreateCategory(trimmedCategory);
        } catch {
          // Non-fatal: expense was already saved successfully
        }
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.somethingWentWrong);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="expense-modal-title"
    >
      <div className="w-full max-w-lg rounded-xl bg-[#0D1B2A] border border-[#1E3249] overflow-hidden max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#1E3249] shrink-0">
          <h2 id="expense-modal-title" className="text-lg font-semibold text-[#F1F5F9]">
            {editingExpense ? t.editExpense : t.addExpense}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#122336] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto">
          {error && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 flex items-start gap-2 text-sm text-red-200">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="exp-amount"
                className="block text-xs font-medium text-[#94A3B8] mb-1.5"
              >
                {t.amountLabel}
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-mono text-[#10B981]">
                  ৳
                </span>
                <input
                  id="exp-amount"
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={LIMITS.amountMax}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full h-11 pl-8 pr-3.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm font-mono tabular-nums text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
                  required
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="exp-date"
                className="block text-xs font-medium text-[#94A3B8] mb-1.5"
              >
                {t.dateLabel}
              </label>
              <input
                id="exp-date"
                type="date"
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                className="w-full h-11 px-3.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="exp-category"
                className="block text-xs font-medium text-[#94A3B8] mb-1.5"
              >
                {t.categoryLabel}
              </label>
              <input
                id="exp-category"
                type="text"
                list="expense-category-options"
                maxLength={LIMITS.categoryMax}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder={t.categoryPlaceholder}
                className="w-full h-11 px-3.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
                required
              />
              <datalist id="expense-category-options">
                {categoryOptions.map((cat) => (
                  <option key={cat} value={cat} />
                ))}
              </datalist>
            </div>

            {currentUser.role === 'admin' && !editingExpense && allUsers.length > 0 && (
              <div>
                <label
                  htmlFor="exp-owner"
                  className="block text-xs font-medium text-[#94A3B8] mb-1.5"
                >
                  {t.ownerLabel}
                </label>
                <select
                  id="exp-owner"
                  value={ownerId}
                  onChange={(e) => setOwnerId(e.target.value)}
                  className="w-full h-11 px-3 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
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

          {isCustomUnsavedCategory && onQuickCreateCategory && (
            <label className="flex items-center gap-2 text-xs text-[#94A3B8] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={saveNewCategory}
                onChange={(e) => setSaveNewCategory(e.target.checked)}
                className="w-4 h-4 rounded border-[#1E3249] bg-[#07111F] accent-[#10B981]"
              />
              <span>{t.saveCategoryOption}</span>
            </label>
          )}

          <div>
            <label
              htmlFor="exp-desc"
              className="block text-xs font-medium text-[#94A3B8] mb-1.5"
            >
              {t.descriptionLabel}
            </label>
            <input
              id="exp-desc"
              type="text"
              maxLength={LIMITS.descriptionMax}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t.descriptionPlaceholder}
              className="w-full h-11 px-3.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
              required
            />
          </div>

          <div>
            <label
              htmlFor="exp-location"
              className="block text-xs font-medium text-[#94A3B8] mb-1.5"
            >
              {t.locationLabel}
            </label>
            <input
              id="exp-location"
              type="text"
              maxLength={LIMITS.locationMax}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder={t.locationPlaceholder}
              className="w-full h-11 px-3.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
            />
          </div>

          <div>
            <label
              htmlFor="exp-notes"
              className="block text-xs font-medium text-[#94A3B8] mb-1.5"
            >
              {t.notesLabel}
            </label>
            <textarea
              id="exp-notes"
              rows={3}
              maxLength={LIMITS.expenseNotesMax}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={t.notesPlaceholder}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981] resize-none"
            />
          </div>

          {editingExpense?.rawLine && (
            <div className="p-2.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-[11px] font-mono text-[#7C8FA6]">
              {t.originalLineLabel}: {editingExpense.rawLine}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#1E3249]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-sm font-medium text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#122336] transition-colors cursor-pointer whitespace-nowrap"
            >
              {t.cancel}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-60 text-[#04130E] text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              {saving ? t.saving : t.save}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
