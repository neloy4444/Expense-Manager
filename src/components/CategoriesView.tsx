import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  Lock,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { categoryLabel, TRANSLATIONS } from '../shared/i18n';
import {
  DEFAULT_CATEGORY_SUGGESTIONS,
  type Language,
  type UserCategory,
} from '../shared/types';
import { LIMITS } from '../shared/validation';

interface CategoriesViewProps {
  lang: Language;
  categories: UserCategory[];
  expenseCountsByCategory: Map<string, number>;
  loading: boolean;
  onCreateCategory: (name: string) => Promise<void>;
  onRenameCategory: (categoryId: string, newName: string) => Promise<void>;
  onDeleteCategory: (categoryId: string) => Promise<void>;
}

export function CategoriesView({
  lang,
  categories,
  expenseCountsByCategory,
  loading,
  onCreateCategory,
  onRenameCategory,
  onDeleteCategory,
}: CategoriesViewProps) {
  const t = TRANSLATIONS[lang];
  const [newName, setNewName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [pendingDelete, setPendingDelete] = useState<UserCategory | null>(null);
  const [deleting, setDeleting] = useState(false);

  const existingLowerSet = useMemo(
    () => new Set(categories.map((c) => c.name.trim().toLowerCase())),
    [categories],
  );

  const availableSuggestions = useMemo(
    () =>
      DEFAULT_CATEGORY_SUGGESTIONS.filter(
        (suggestion) => !existingLowerSet.has(suggestion.toLowerCase()),
      ),
    [existingLowerSet],
  );

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = newName.trim();
    if (!trimmed) {
      setError(
        lang === 'bn'
          ? 'ক্যাটাগরির নাম লিখুন।'
          : 'Please enter a category name.',
      );
      return;
    }
    if (trimmed.length > LIMITS.categoryMax) {
      setError(
        lang === 'bn'
          ? `সর্বোচ্চ ${LIMITS.categoryMax} অক্ষর ব্যবহার করা যাবে।`
          : `Category name must be ${LIMITS.categoryMax} characters or fewer.`,
      );
      return;
    }
    if (existingLowerSet.has(trimmed.toLowerCase())) {
      setError(
        lang === 'bn'
          ? 'এই ক্যাটাগরি ইতিমধ্যে আপনার তালিকায় আছে।'
          : 'This category is already in your private list.',
      );
      return;
    }

    setSubmitting(true);
    try {
      await onCreateCategory(trimmed);
      setNewName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : t.somethingWentWrong);
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickAdd = async (name: string) => {
    setError(null);
    setSubmitting(true);
    try {
      await onCreateCategory(name);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.somethingWentWrong);
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = (cat: UserCategory) => {
    setError(null);
    setEditingId(cat.id);
    setEditingValue(cat.name);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditingValue('');
  };

  const commitEdit = async (cat: UserCategory) => {
    setError(null);
    const trimmed = editingValue.trim();
    if (!trimmed) {
      setError(
        lang === 'bn'
          ? 'ক্যাটাগরির নাম খালি রাখা যাবে না।'
          : 'Category name cannot be empty.',
      );
      return;
    }
    if (trimmed === cat.name) {
      cancelEdit();
      return;
    }
    if (
      categories.some(
        (other) =>
          other.id !== cat.id &&
          other.name.trim().toLowerCase() === trimmed.toLowerCase(),
      )
    ) {
      setError(
        lang === 'bn'
          ? 'এই নামের আরেকটি ক্যাটাগরি ইতিমধ্যে রয়েছে।'
          : 'Another category with that name already exists.',
      );
      return;
    }

    setSavingEdit(true);
    try {
      await onRenameCategory(cat.id, trimmed);
      cancelEdit();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.somethingWentWrong);
    } finally {
      setSavingEdit(false);
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setError(null);
    setDeleting(true);
    try {
      await onDeleteCategory(pendingDelete.id);
      setPendingDelete(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.somethingWentWrong);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header / privacy context */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-[#94A3B8]">{t.categoriesSubtitle}</p>
        <div className="inline-flex items-center gap-1.5 text-xs text-[#10B981]">
          <Lock className="w-3.5 h-3.5 shrink-0" />
          <span>{t.categoryPrivacyNote}</span>
        </div>
      </div>

      {/* Add new category form */}
      <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-5 space-y-4">
        <form onSubmit={handleAdd} className="flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            value={newName}
            maxLength={LIMITS.categoryMax}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={t.newCategoryPlaceholder}
            aria-label={t.newCategoryPlaceholder}
            className="flex-1 h-11 px-4 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
          />
          <button
            type="submit"
            disabled={submitting || !newName.trim()}
            className="h-11 px-5 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-50 text-[#04130E] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4 shrink-0" />
            {t.addCategoryBtn}
          </button>
        </form>

        {error && (
          <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 flex items-start gap-2 text-sm text-red-200">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {availableSuggestions.length > 0 && (
          <div className="pt-2 border-t border-[#1E3249]/80">
            <div className="text-xs font-medium text-[#7C8FA6] mb-2.5">
              {t.starterSuggestionsLabel}
            </div>
            <div className="flex flex-wrap gap-2">
              {availableSuggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  disabled={submitting}
                  onClick={() => handleQuickAdd(suggestion)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#07111F] hover:bg-[#122336] border border-[#1E3249] text-xs font-medium text-[#CBD5E1] hover:text-[#10B981] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <Plus className="w-3 h-3 shrink-0" />
                  {categoryLabel(suggestion, lang)}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Private category list */}
      <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#1E3249] flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-[#F1F5F9]">
            {t.categoriesTitle}
          </h2>
          <span className="text-xs font-mono tabular-nums text-[#7C8FA6]">
            {categories.length}
          </span>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="h-12 rounded-lg bg-[#07111F] border border-[#1E3249] animate-pulse"
              />
            ))}
          </div>
        ) : categories.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <h3 className="text-base font-medium text-[#F1F5F9]">
              {t.noCategoriesTitle}
            </h3>
            <p className="mt-1.5 text-sm text-[#7C8FA6] max-w-md mx-auto">
              {t.noCategoriesBody}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-[#1E3249]/70">
            {categories.map((cat) => {
              const isEditing = editingId === cat.id;
              const usageCount = expenseCountsByCategory.get(cat.name) ?? 0;

              return (
                <li
                  key={cat.id}
                  className="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-[#122336]/60 transition-colors"
                >
                  {isEditing ? (
                    <div className="flex-1 flex items-center gap-2">
                      <input
                        type="text"
                        value={editingValue}
                        maxLength={LIMITS.categoryMax}
                        onChange={(e) => setEditingValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void commitEdit(cat);
                          } else if (e.key === 'Escape') {
                            cancelEdit();
                          }
                        }}
                        autoFocus
                        aria-label={t.renameLabel}
                        className="flex-1 h-9 px-3 rounded-lg bg-[#07111F] border border-[#10B981] text-sm text-[#F1F5F9] focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={savingEdit}
                        onClick={() => void commitEdit(cat)}
                        aria-label={t.save}
                        className="w-9 h-9 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-60 text-[#04130E] flex items-center justify-center cursor-pointer shrink-0"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={cancelEdit}
                        aria-label={t.cancel}
                        className="w-9 h-9 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#162B42] flex items-center justify-center cursor-pointer shrink-0"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#F1F5F9] truncate">
                          {cat.name}
                        </div>
                        <div className="text-xs text-[#7C8FA6] tabular-nums">
                          {usageCount} {t.entriesLabel}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => startEdit(cat)}
                          aria-label={t.renameLabel}
                          title={t.renameLabel}
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#162B42] transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDelete(cat)}
                          aria-label={t.deleteExpense}
                          title={t.deleteExpense}
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Delete confirmation modal */}
      {pendingDelete && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-6">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-base font-semibold text-[#F1F5F9]">
                {t.confirmDelete}
              </h3>
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#122336] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="mt-2 text-sm text-[#94A3B8]">
              {t.categoryDeleteConfirm}
            </p>
            <div className="mt-4 p-3 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm font-medium text-[#F1F5F9]">
              {pendingDelete.name}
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
                onClick={() => void confirmDelete()}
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
