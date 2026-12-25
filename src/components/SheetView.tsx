import {
  useEffect,
  useMemo,
  useState,
  type ClipboardEvent,
  type FormEvent,
} from 'react';
import {
  AlertCircle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Columns3,
  Download,
  LayoutGrid,
  Lock,
  Plus,
  Save,
  Search,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import { sheetColumnSuggestionLabel, TRANSLATIONS } from '../shared/i18n';
import { findUnmigratedLegacyExpenses } from '../shared/ledgerAggregation';
import {
  parseSheetPasteText,
  type ParsedSheetPasteRow,
} from '../shared/sheetParser';
import {
  SHEET_COLUMN_SUGGESTIONS,
  type Expense,
  type Language,
  type SheetRow,
  type SheetRowInput,
  type UserProfile,
  type UserSheetColumn,
} from '../shared/types';
import {
  computeSheetRowTotal,
  currentMonthPrefix,
  formatBdt,
  LIMITS,
  parseFlexibleNumber,
  safeIdSegment,
  sanitizeCsvCell,
  todayIsoDate,
} from '../shared/validation';
import { SheetColumnsModal } from './SheetColumnsModal';
import { SheetPasteModal } from './SheetPasteModal';

interface EditableRow {
  localKey: string;
  id?: string; // present when persisted in Firestore
  expenseDate: string;
  description: string;
  location: string;
  amounts: Record<string, string>;
  notes: string;
  dirty: boolean;
}

interface SheetViewProps {
  lang: Language;
  currentUser: UserProfile;
  isMasterAdmin: boolean;
  allUsers: UserProfile[];
  ownColumns: UserSheetColumn[];
  allSheetRows: SheetRow[];
  legacyExpenses: Expense[];
  loading: boolean;
  onAddColumn: (label: string) => Promise<void>;
  onRenameColumn: (columnId: string, label: string) => Promise<void>;
  onReorderColumns: (orderedColumnIds: string[]) => Promise<void>;
  onDeleteColumn: (columnId: string) => Promise<void>;
  onSaveRows: (rows: SheetRowInput[]) => Promise<void>;
  onDeleteRow: (row: SheetRow) => Promise<void>;
  onMigrateLegacy: (legacy: Expense[]) => Promise<void>;
  onLoadOtherUserColumns: (uid: string) => Promise<UserSheetColumn[]>;
  onNotify: (kind: 'success' | 'error', text: string) => void;
  addRowSignal?: number;
}

function toEditableRow(row: SheetRow): EditableRow {
  const amounts: Record<string, string> = {};
  for (const [colId, val] of Object.entries(row.amounts ?? {})) {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      amounts[colId] = String(val);
    }
  }
  return {
    localKey: row.id,
    id: row.id,
    expenseDate: row.expenseDate,
    description: row.description,
    location: row.location,
    amounts,
    notes: row.notes,
    dirty: false,
  };
}

export function SheetView({
  lang,
  currentUser,
  isMasterAdmin,
  allUsers,
  ownColumns,
  allSheetRows,
  legacyExpenses,
  loading,
  onAddColumn,
  onRenameColumn,
  onReorderColumns,
  onDeleteColumn,
  onSaveRows,
  onDeleteRow,
  onMigrateLegacy,
  onLoadOtherUserColumns,
  onNotify,
  addRowSignal = 0,
}: SheetViewProps) {
  const t = TRANSLATIONS[lang];
  const today = todayIsoDate();
  const thisMonth = currentMonthPrefix();

  // For Master Admin: '__self__' (editable), '__all__' (summary across users), or specific user UID (read-only)
  const [selectedScope, setSelectedScope] = useState<string>('__self__');
  const [viewedUserColumns, setViewedUserColumns] = useState<UserSheetColumn[]>([]);
  const [loadingOtherCols, setLoadingOtherCols] = useState(false);

  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [rows, setRows] = useState<EditableRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newColInput, setNewColInput] = useState('');
  const [showBreakdown, setShowBreakdown] = useState(false);

  const [columnsModalOpen, setColumnsModalOpen] = useState(false);
  const [pasteModalOpen, setPasteModalOpen] = useState(false);
  const [pendingDeleteRow, setPendingDeleteRow] = useState<SheetRow | null>(null);
  const [deletingRow, setDeletingRow] = useState(false);

  const isAllUsersMode = isMasterAdmin && selectedScope === '__all__';
  const isReadOnlyOtherUser =
    isMasterAdmin && selectedScope !== '__self__' && selectedScope !== '__all__';
  const activeOwnerId = isReadOnlyOtherUser ? selectedScope : currentUser.uid;
  const activeColumns = isReadOnlyOtherUser ? viewedUserColumns : ownColumns;
  const activeColumnIds = useMemo(
    () => activeColumns.map((c) => c.id),
    [activeColumns],
  );

  // Sync own rows or selected user's rows into editable state
  useEffect(() => {
    if (isAllUsersMode) return;
    const scoped = allSheetRows.filter((r) => r.ownerId === activeOwnerId);
    setRows((prev) => {
      const unsavedNew =
        !isReadOnlyOtherUser ? prev.filter((r) => !r.id && r.dirty) : [];
      const unsavedEditedMap = new Map(
        !isReadOnlyOtherUser
          ? prev.filter((r) => r.id && r.dirty).map((r) => [r.id!, r])
          : [],
      );
      const mapped = scoped.map((row) => unsavedEditedMap.get(row.id) ?? toEditableRow(row));
      return [...unsavedNew, ...mapped];
    });
  }, [allSheetRows, activeOwnerId, isAllUsersMode, isReadOnlyOtherUser]);

  // Warn user before leaving tab with unsaved edits
  const dirtyRows = useMemo(() => rows.filter((r) => r.dirty), [rows]);
  useEffect(() => {
    if (dirtyRows.length === 0) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirtyRows.length]);

  // Respond to external "Add Row" signal from the top header button
  useEffect(() => {
    if (addRowSignal === 0 || isReadOnlyOtherUser || isAllUsersMode) return;
    const amounts: Record<string, string> = {};
    for (const col of ownColumns) {
      amounts[col.id] = '';
    }
    setRows((prev) => [
      {
        localKey: `new_${safeIdSegment()}`,
        expenseDate: todayIsoDate(),
        description: '',
        location: '',
        amounts,
        notes: '',
        dirty: true,
      },
      ...prev,
    ]);
  }, [addRowSignal]);

  // Load other user's custom columns when Master Admin selects them
  useEffect(() => {
    if (!isReadOnlyOtherUser) {
      setViewedUserColumns([]);
      return;
    }
    let cancelled = false;
    setLoadingOtherCols(true);
    onLoadOtherUserColumns(selectedScope)
      .then((cols) => {
        if (!cancelled) setViewedUserColumns(cols);
      })
      .catch(() => {
        if (!cancelled) setViewedUserColumns([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingOtherCols(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isReadOnlyOtherUser, selectedScope, onLoadOtherUserColumns]);

  const unmigratedLegacy = useMemo(() => {
    if (isReadOnlyOtherUser || isAllUsersMode) return [];
    return findUnmigratedLegacyExpenses(legacyExpenses, allSheetRows, currentUser.uid);
  }, [legacyExpenses, allSheetRows, currentUser.uid, isReadOnlyOtherUser, isAllUsersMode]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (fromDate && row.expenseDate < fromDate) return false;
      if (toDate && row.expenseDate > toDate) return false;
      if (q) {
        const hay = `${row.description} ${row.location} ${row.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, search, fromDate, toDate]);

  const filteredAllUsersRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allSheetRows.filter((row) => {
      if (fromDate && row.expenseDate < fromDate) return false;
      if (toDate && row.expenseDate > toDate) return false;
      if (q) {
        const hay =
          `${row.description} ${row.location} ${row.notes} ${row.ownerName} ${row.ownerUsername}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allSheetRows, search, fromDate, toDate]);

  const targetDailyDate = fromDate && fromDate === toDate ? fromDate : today;

  const totals = useMemo(() => {
    const colTotals: Record<string, number> = {};
    for (const col of activeColumns) {
      colTotals[col.id] = 0;
    }
    const dailyMap = new Map<string, number>();
    const monthlyMap = new Map<string, number>();
    let grand = 0;
    let dailyTargetSum = 0;
    let monthlyTargetSum = 0;

    for (const row of filteredRows) {
      let rowSum = 0;
      for (const col of activeColumns) {
        const parsed = parseFlexibleNumber(row.amounts[col.id]);
        const v = parsed !== null ? parsed : 0;
        colTotals[col.id] += v;
        rowSum += v;
      }
      grand += rowSum;
      dailyMap.set(row.expenseDate, (dailyMap.get(row.expenseDate) ?? 0) + rowSum);
      const ym = row.expenseDate.slice(0, 7);
      monthlyMap.set(ym, (monthlyMap.get(ym) ?? 0) + rowSum);
      if (row.expenseDate === targetDailyDate) {
        dailyTargetSum += rowSum;
      }
      if (ym === thisMonth) {
        monthlyTargetSum += rowSum;
      }
    }

    const dailyBreakdown = Array.from(dailyMap.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 14)
      .map(([date, total]) => ({ date, total: Math.round(total * 100) / 100 }));

    const monthlyBreakdown = Array.from(monthlyMap.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 12)
      .map(([month, total]) => ({ month, total: Math.round(total * 100) / 100 }));

    return {
      colTotals,
      grand: Math.round(grand * 100) / 100,
      dailyTargetSum: Math.round(dailyTargetSum * 100) / 100,
      monthlyTargetSum: Math.round(monthlyTargetSum * 100) / 100,
      dailyBreakdown,
      monthlyBreakdown,
    };
  }, [filteredRows, activeColumns, targetDailyDate, thisMonth]);

  const allUsersTotals = useMemo(() => {
    let grand = 0;
    let daily = 0;
    let monthly = 0;
    for (const r of filteredAllUsersRows) {
      grand += r.rowTotal;
      if (r.expenseDate === targetDailyDate) daily += r.rowTotal;
      if (r.expenseDate.startsWith(thisMonth)) monthly += r.rowTotal;
    }
    return {
      grand: Math.round(grand * 100) / 100,
      daily: Math.round(daily * 100) / 100,
      monthly: Math.round(monthly * 100) / 100,
    };
  }, [filteredAllUsersRows, targetDailyDate, thisMonth]);

  const computeRowSum = (row: EditableRow): number => {
    const numeric: Record<string, number> = {};
    for (const col of activeColumns) {
      const parsed = parseFlexibleNumber(row.amounts[col.id]);
      numeric[col.id] = parsed !== null ? parsed : 0;
    }
    return computeSheetRowTotal(numeric, activeColumnIds);
  };

  const hasInvalidCell = (row: EditableRow): boolean =>
    activeColumns.some((col) => parseFlexibleNumber(row.amounts[col.id]) === null);

  const handleUpdateField = (
    localKey: string,
    field: 'expenseDate' | 'description' | 'location' | 'notes',
    value: string,
  ) => {
    if (isReadOnlyOtherUser) return;
    setRows((prev) =>
      prev.map((row) =>
        row.localKey === localKey ? { ...row, [field]: value, dirty: true } : row,
      ),
    );
  };

  const handleUpdateAmount = (localKey: string, colId: string, value: string) => {
    if (isReadOnlyOtherUser) return;
    setRows((prev) =>
      prev.map((row) =>
        row.localKey === localKey
          ? {
              ...row,
              amounts: { ...row.amounts, [colId]: value },
              dirty: true,
            }
          : row,
      ),
    );
  };

  /**
   * Direct Excel-style Ctrl+V / Cmd+V multi-row/multi-column paste inside the grid.
   * When clipboard text contains tabs or newlines, intercepts paste and appends parsed rows.
   */
  const handleGridPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    if (isReadOnlyOtherUser) return;
    const text = e.clipboardData.getData('text/plain');
    if (!text || (!text.includes('\t') && !text.includes('\n'))) {
      return; // Normal single-cell paste
    }
    e.preventDefault();
    const parsed = parseSheetPasteText(text, ownColumns, todayIsoDate());
    if (parsed.length === 0) return;
    handleInsertPastedRows(parsed);
    onNotify('success', `${parsed.length} ${t.sheetPasteToast}`);
  };

  const handleAddRow = () => {
    if (isReadOnlyOtherUser) return;
    const amounts: Record<string, string> = {};
    for (const col of ownColumns) {
      amounts[col.id] = '';
    }
    setRows((prev) => [
      {
        localKey: `new_${safeIdSegment()}`,
        expenseDate: targetDailyDate,
        description: '',
        location: '',
        amounts,
        notes: '',
        dirty: true,
      },
      ...prev,
    ]);
  };

  const handleInsertPastedRows = (parsed: ParsedSheetPasteRow[]) => {
    const newRows: EditableRow[] = parsed.map((p) => ({
      localKey: `paste_${safeIdSegment()}`,
      expenseDate: p.expenseDate,
      description: p.description,
      location: p.location,
      amounts: p.amounts,
      notes: p.notes,
      dirty: true,
    }));
    setRows((prev) => [...newRows, ...prev]);
  };

  const handleRemoveRowClick = (row: EditableRow) => {
    if (isReadOnlyOtherUser) return;
    if (!row.id) {
      setRows((prev) => prev.filter((r) => r.localKey !== row.localKey));
      return;
    }
    const full = allSheetRows.find((r) => r.id === row.id);
    if (full) {
      setPendingDeleteRow(full);
    }
  };

  const handleConfirmDeleteRow = async () => {
    if (!pendingDeleteRow) return;
    setDeletingRow(true);
    setError(null);
    try {
      await onDeleteRow(pendingDeleteRow);
      setPendingDeleteRow(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.somethingWentWrong);
    } finally {
      setDeletingRow(false);
    }
  };

  const handleSaveSheet = async () => {
    if (isReadOnlyOtherUser || dirtyRows.length === 0) return;
    setError(null);

    if (dirtyRows.some((row) => hasInvalidCell(row))) {
      setError(t.sheetInvalidNumber);
      return;
    }

    setSaving(true);
    try {
      const payload: SheetRowInput[] = dirtyRows.map((row) => {
        const numericAmounts: Record<string, number> = {};
        for (const col of ownColumns) {
          const val = parseFlexibleNumber(row.amounts[col.id]);
          if (val !== null && val > 0) {
            numericAmounts[col.id] = val;
          }
        }
        return {
          id: row.id,
          expenseDate: row.expenseDate,
          description: row.description,
          location: row.location,
          amounts: numericAmounts,
          notes: row.notes,
        };
      });
      await onSaveRows(payload);
      setRows((prev) => prev.map((r) => ({ ...r, dirty: false })));
    } catch (err) {
      setError(err instanceof Error ? err.message : t.somethingWentWrong);
    } finally {
      setSaving(false);
    }
  };

  const handleMigrateClick = async () => {
    if (unmigratedLegacy.length === 0) return;
    setError(null);
    setMigrating(true);
    try {
      await onMigrateLegacy(unmigratedLegacy);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.somethingWentWrong);
    } finally {
      setMigrating(false);
    }
  };

  const handleQuickAddFirstCol = async (e: FormEvent) => {
    e.preventDefault();
    const label = newColInput.trim();
    if (!label) return;
    setError(null);
    try {
      await onAddColumn(label);
      setNewColInput('');
    } catch (err) {
      setError(err instanceof Error ? err.message : t.somethingWentWrong);
    }
  };

  const handleExportCsv = () => {
    const header = [
      t.dateCol,
      t.descriptionCol,
      t.locationCol,
      ...activeColumns.map((c) => c.label),
      t.sheetRowTotal,
      t.notesLabel,
    ];
    const lines = [header.map(sanitizeCsvCell).join(',')];

    for (const row of filteredRows) {
      const sum = computeRowSum(row);
      const cells = [
        row.expenseDate,
        row.description,
        row.location,
        ...activeColumns.map((c) => {
          const val = parseFlexibleNumber(row.amounts[c.id]);
          return val !== null && val > 0 ? val : '';
        }),
        sum,
        row.notes,
      ];
      lines.push(cells.map(sanitizeCsvCell).join(','));
    }

    const totalCells = [
      t.sheetGrandTotal,
      '',
      '',
      ...activeColumns.map((c) => Math.round((totals.colTotals[c.id] ?? 0) * 100) / 100),
      totals.grand,
      '',
    ];
    lines.push(totalCells.map(sanitizeCsvCell).join(','));

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `expense-sheet-${todayIsoDate()}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      {/* Intro & privacy line */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-[#94A3B8]">{t.sheetSubtitle}</p>
        <div className="inline-flex items-center gap-1.5 text-xs text-[#10B981]">
          <Lock className="w-3.5 h-3.5 shrink-0" />
          <span>{t.categoryPrivacyNote}</span>
        </div>
      </div>

      {/* Legacy data migration banner (non-destructive) */}
      {unmigratedLegacy.length > 0 && ownColumns.length > 0 && (
        <div className="p-4 rounded-xl bg-[#0D1B2A] border border-[#10B981]/35 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-[#F1F5F9]">
              {t.sheetMigrateTitle} ({unmigratedLegacy.length})
            </div>
            <p className="mt-0.5 text-xs text-[#94A3B8]">{t.sheetMigrateBody}</p>
          </div>
          <button
            type="button"
            disabled={migrating}
            onClick={() => void handleMigrateClick()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-60 text-[#04130E] text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            <ArrowRight className="w-3.5 h-3.5" />
            {migrating ? t.loading : t.sheetMigrateBtn}
          </button>
        </div>
      )}

      {/* Unsaved changes bar */}
      {dirtyRows.length > 0 && !isReadOnlyOtherUser && (
        <div className="px-4 py-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-100">
          <span>
            <strong className="font-mono tabular-nums">{dirtyRows.length}</strong>{' '}
            {t.sheetUnsavedNotice}
          </span>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveSheet()}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-amber-400 hover:bg-amber-300 text-[#07111F] font-semibold cursor-pointer whitespace-nowrap"
          >
            <Save className="w-3 h-3" />
            {saving ? t.sheetSaving : t.sheetSaveAll}
          </button>
        </div>
      )}

      {/* Admin read-only notice */}
      {isReadOnlyOtherUser && (
        <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-100">
          {t.sheetAdminReadOnly}
        </div>
      )}

      {error && (
        <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 flex items-start gap-2 text-sm text-red-200">
          <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* KPI Totals Strip: Daily, Monthly, Grand Total, Rows */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-4">
          <div className="text-xs font-medium text-[#94A3B8]">
            {t.sheetDailyTotal} · <span className="font-mono">{targetDailyDate}</span>
          </div>
          <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#F1F5F9]">
            {formatBdt(isAllUsersMode ? allUsersTotals.daily : totals.dailyTargetSum, lang)}
          </div>
        </div>
        <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-4">
          <div className="text-xs font-medium text-[#94A3B8]">
            {t.sheetMonthlyTotal} · <span className="font-mono">{thisMonth}</span>
          </div>
          <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#F1F5F9]">
            {formatBdt(isAllUsersMode ? allUsersTotals.monthly : totals.monthlyTargetSum, lang)}
          </div>
        </div>
        <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-4">
          <div className="text-xs font-medium text-[#94A3B8]">{t.sheetGrandTotal}</div>
          <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#10B981]">
            {formatBdt(isAllUsersMode ? allUsersTotals.grand : totals.grand, lang)}
          </div>
        </div>
        <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-4">
          <div className="text-xs font-medium text-[#94A3B8]">
            {lang === 'bn' ? 'সারি / কলাম' : 'Rows / Columns'}
          </div>
          <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#F1F5F9]">
            {isAllUsersMode ? filteredAllUsersRows.length : filteredRows.length}
            {!isAllUsersMode && (
              <span className="text-sm text-[#7C8FA6] font-normal">
                {' '}
                / {activeColumns.length}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {isMasterAdmin && (
            <select
              value={selectedScope}
              onChange={(e) => setSelectedScope(e.target.value)}
              aria-label={t.sheetViewingUser}
              className="h-9 px-3 rounded-lg bg-[#07111F] border border-[#1E3249] text-xs font-medium text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
            >
              <option value="__self__">{t.sheetMySheet}</option>
              <option value="__all__">{t.sheetAllUsersSummary}</option>
              {allUsers
                .filter((u) => u.uid !== currentUser.uid)
                .map((u) => (
                  <option key={u.uid} value={u.uid}>
                    {u.displayName} (@{u.username})
                  </option>
                ))}
            </select>
          )}

          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-[#7C8FA6] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t.searchPlaceholder}
              className="w-full h-9 pl-9 pr-3 rounded-lg bg-[#07111F] border border-[#1E3249] text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
            />
          </div>

          <div className="flex items-center gap-1.5">
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              aria-label={t.fromDate}
              className="h-9 px-2.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
            />
            <span className="text-xs text-[#7C8FA6]">–</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              aria-label={t.toDate}
              className="h-9 px-2.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
            />
          </div>
        </div>

        {!isAllUsersMode && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-[#1E3249]/80">
            <div className="flex flex-wrap items-center gap-2">
              {!isReadOnlyOtherUser && (
                <>
                  <button
                    type="button"
                    onClick={handleAddRow}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#122336] hover:bg-[#162B42] border border-[#2B4563] text-xs font-medium text-[#F1F5F9] cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#10B981]" />
                    {t.sheetAddRow}
                  </button>
                  <button
                    type="button"
                    onClick={() => setColumnsModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#07111F] hover:bg-[#122336] border border-[#1E3249] text-xs font-medium text-[#F1F5F9] cursor-pointer whitespace-nowrap"
                  >
                    <Columns3 className="w-3.5 h-3.5 text-[#10B981]" />
                    {t.sheetAddColumn}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPasteModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#07111F] hover:bg-[#122336] border border-[#1E3249] text-xs font-medium text-[#F1F5F9] cursor-pointer whitespace-nowrap"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5 text-[#10B981]" />
                    {t.sheetPasteRows}
                  </button>
                </>
              )}

              {filteredRows.length > 0 && (
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#07111F] hover:bg-[#122336] border border-[#1E3249] text-xs font-medium text-[#CBD5E1] cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  {t.exportCsv}
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <div className="inline-flex items-center p-0.5 rounded-lg bg-[#07111F] border border-[#1E3249]">
                <button
                  type="button"
                  onClick={() => setViewMode('table')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium cursor-pointer ${
                    viewMode === 'table'
                      ? 'bg-[#10B981] text-[#04130E]'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  <Table2 className="w-3.5 h-3.5" />
                  {t.sheetViewTable}
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('cards')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium cursor-pointer ${
                    viewMode === 'cards'
                      ? 'bg-[#10B981] text-[#04130E]'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  {t.sheetViewCards}
                </button>
              </div>

              {!isReadOnlyOtherUser && (
                <button
                  type="button"
                  disabled={saving || dirtyRows.length === 0}
                  onClick={() => void handleSaveSheet()}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-45 text-[#04130E] text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving
                    ? t.sheetSaving
                    : dirtyRows.length > 0
                      ? `${t.sheetSaveAll} (${dirtyRows.length})`
                      : t.sheetSaveAll}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Main Content Area */}
      {loading || loadingOtherCols ? (
        <div className="h-64 rounded-xl bg-[#0D1B2A] border border-[#1E3249] animate-pulse" />
      ) : isAllUsersMode ? (
        <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#1E3249] flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#F1F5F9]">
              {t.sheetAllUsersSummary}
            </h2>
            <span className="text-xs text-[#7C8FA6]">{t.sheetEmptyUserHint}</span>
          </div>
          {filteredAllUsersRows.length === 0 ? (
            <div className="p-12 text-center text-sm text-[#7C8FA6]">
              {t.sheetNoRowsTitle}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#1E3249] text-xs font-medium text-[#7C8FA6]">
                    <th className="py-3 px-4 whitespace-nowrap">{t.dateCol}</th>
                    <th className="py-3 px-4 whitespace-nowrap">{t.ownerCol}</th>
                    <th className="py-3 px-4">{t.descriptionCol}</th>
                    <th className="py-3 px-4">{t.locationCol}</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">{t.sheetRowTotal}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E3249]/70">
                  {filteredAllUsersRows.map((r) => (
                    <tr
                      key={r.id}
                      onClick={() => setSelectedScope(r.ownerId)}
                      className="hover:bg-[#122336]/70 cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-4 font-mono tabular-nums text-xs text-[#94A3B8] whitespace-nowrap">
                        {r.expenseDate}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="text-xs font-medium text-[#F1F5F9]">{r.ownerName}</div>
                        <div className="text-[11px] font-mono text-[#7C8FA6]">@{r.ownerUsername}</div>
                      </td>
                      <td className="py-3 px-4 text-[#F1F5F9]">{r.description || '—'}</td>
                      <td className="py-3 px-4 text-xs text-[#94A3B8]">{r.location || '—'}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-[#10B981] whitespace-nowrap">
                        {formatBdt(r.rowTotal, lang)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-[#1E3249] bg-[#07111F]">
                    <td colSpan={4} className="py-3 px-4 text-xs font-semibold text-[#F1F5F9]">
                      {t.sheetGrandTotal}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-sm font-semibold text-[#10B981]">
                      {formatBdt(allUsersTotals.grand, lang)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      ) : activeColumns.length === 0 && !isReadOnlyOtherUser ? (
        <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-6 sm:p-8 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-[#F1F5F9]">
              {t.sheetNoColumnsTitle}
            </h2>
            <p className="mt-1 text-sm text-[#94A3B8]">{t.sheetNoColumnsBody}</p>
          </div>
          <form onSubmit={handleQuickAddFirstCol} className="flex flex-col sm:flex-row gap-2.5 max-w-xl">
            <input
              type="text"
              maxLength={LIMITS.categoryMax}
              value={newColInput}
              onChange={(e) => setNewColInput(e.target.value)}
              placeholder={t.sheetColumnPlaceholder}
              className="flex-1 h-10 px-3.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
            />
            <button
              type="submit"
              disabled={!newColInput.trim()}
              className="h-10 px-5 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-50 text-[#04130E] text-sm font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              {t.sheetAddColumn}
            </button>
          </form>
          <div className="flex flex-wrap gap-2">
            {SHEET_COLUMN_SUGGESTIONS.map((s) => {
              const label = sheetColumnSuggestionLabel(s, lang);
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => void onAddColumn(label)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#07111F] hover:bg-[#122336] border border-[#1E3249] text-xs font-medium text-[#CBD5E1] hover:text-[#10B981] cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      ) : filteredRows.length === 0 ? (
        <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] px-6 py-14 text-center">
          <h3 className="text-base font-medium text-[#F1F5F9]">{t.sheetNoRowsTitle}</h3>
          <p className="mt-1.5 text-sm text-[#7C8FA6] max-w-md mx-auto">
            {t.sheetNoRowsBody}
          </p>
          {!isReadOnlyOtherUser && (
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={handleAddRow}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#04130E] text-sm font-semibold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                {t.sheetAddRow}
              </button>
              <button
                type="button"
                onClick={() => setPasteModalOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#122336] hover:bg-[#162B42] border border-[#2B4563] text-[#F1F5F9] text-sm font-medium cursor-pointer"
              >
                <ClipboardPaste className="w-4 h-4" />
                {t.sheetPasteRows}
              </button>
            </div>
          )}
        </div>
      ) : viewMode === 'table' ? (
        /* Excel-Style Editable Spreadsheet Table */
        <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[820px]">
              <thead>
                <tr className="border-b border-[#1E3249] bg-[#07111F] text-xs font-medium text-[#94A3B8]">
                  <th className="py-3 px-3 w-[142px] sticky left-0 z-10 bg-[#07111F] border-r border-[#1E3249]/70 whitespace-nowrap">
                    {t.dateCol}
                  </th>
                  <th className="py-3 px-2.5 min-w-[185px] whitespace-nowrap">
                    {t.descriptionCol}
                  </th>
                  <th className="py-3 px-2.5 min-w-[165px] whitespace-nowrap">
                    {t.locationCol}
                  </th>
                  {activeColumns.map((col) => (
                    <th
                      key={col.id}
                      className="py-3 px-2.5 min-w-[125px] text-right whitespace-nowrap text-[#CBD5E1]"
                    >
                      {col.label}
                    </th>
                  ))}
                  <th className="py-3 px-2.5 min-w-[140px] whitespace-nowrap">
                    {t.notesLabel}
                  </th>
                  <th className="py-3 px-3 min-w-[120px] text-right whitespace-nowrap text-[#10B981]">
                    {t.sheetRowTotal}
                  </th>
                  {!isReadOnlyOtherUser && <th className="py-3 px-2 w-10" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E3249]/70 text-xs">
                {filteredRows.map((row) => {
                  const rowSum = computeRowSum(row);
                  return (
                    <tr
                      key={row.localKey}
                      className={
                        row.dirty
                          ? 'bg-[#10B981]/[0.05]'
                          : 'hover:bg-[#122336]/50 transition-colors'
                      }
                    >
                      <td className="py-2 px-3 sticky left-0 z-10 bg-[#0D1B2A] border-r border-[#1E3249]/70 align-middle">
                        <input
                          type="date"
                          disabled={isReadOnlyOtherUser}
                          value={row.expenseDate}
                          onChange={(e) =>
                            handleUpdateField(row.localKey, 'expenseDate', e.target.value)
                          }
                          onPaste={handleGridPaste}
                          className="w-full h-8 px-2 rounded bg-[#07111F] border border-[#1E3249] font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-[#10B981] disabled:opacity-75"
                        />
                      </td>
                      <td className="py-2 px-2 align-middle">
                        <input
                          type="text"
                          disabled={isReadOnlyOtherUser}
                          maxLength={LIMITS.descriptionMax}
                          value={row.description}
                          onChange={(e) =>
                            handleUpdateField(row.localKey, 'description', e.target.value)
                          }
                          onPaste={handleGridPaste}
                          placeholder={t.descriptionPlaceholder}
                          className="w-full h-8 px-2.5 rounded bg-[#07111F] border border-[#1E3249] text-[#F1F5F9] placeholder-[#475569] focus:outline-none focus:border-[#10B981] disabled:opacity-75"
                        />
                      </td>
                      <td className="py-2 px-2 align-middle">
                        <input
                          type="text"
                          disabled={isReadOnlyOtherUser}
                          maxLength={LIMITS.locationMax}
                          value={row.location}
                          onChange={(e) =>
                            handleUpdateField(row.localKey, 'location', e.target.value)
                          }
                          onPaste={handleGridPaste}
                          placeholder={t.locationPlaceholder}
                          className="w-full h-8 px-2.5 rounded bg-[#07111F] border border-[#1E3249] text-[#F1F5F9] placeholder-[#475569] focus:outline-none focus:border-[#10B981] disabled:opacity-75"
                        />
                      </td>
                      {activeColumns.map((col) => {
                        const rawVal = row.amounts[col.id] ?? '';
                        const invalid = parseFlexibleNumber(rawVal) === null;
                        return (
                          <td key={col.id} className="py-2 px-2 align-middle">
                            <input
                              type="text"
                              inputMode="decimal"
                              disabled={isReadOnlyOtherUser}
                              value={rawVal}
                              onChange={(e) =>
                                handleUpdateAmount(row.localKey, col.id, e.target.value)
                              }
                              onPaste={handleGridPaste}
                              placeholder="0"
                              className={`w-full h-8 px-2.5 rounded bg-[#07111F] border font-mono tabular-nums text-right text-[#F1F5F9] placeholder-[#475569] focus:outline-none disabled:opacity-75 ${
                                invalid
                                  ? 'border-red-500 text-red-300'
                                  : 'border-[#1E3249] focus:border-[#10B981]'
                              }`}
                            />
                          </td>
                        );
                      })}
                      <td className="py-2 px-2 align-middle">
                        <input
                          type="text"
                          disabled={isReadOnlyOtherUser}
                          maxLength={LIMITS.sheetNotesMax}
                          value={row.notes}
                          onChange={(e) =>
                            handleUpdateField(row.localKey, 'notes', e.target.value)
                          }
                          onPaste={handleGridPaste}
                          placeholder="—"
                          className="w-full h-8 px-2.5 rounded bg-[#07111F] border border-[#1E3249] text-[#CBD5E1] placeholder-[#475569] focus:outline-none focus:border-[#10B981] disabled:opacity-75"
                        />
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-[#10B981] whitespace-nowrap align-middle">
                        {formatBdt(rowSum, lang)}
                      </td>
                      {!isReadOnlyOtherUser && (
                        <td className="py-2 px-2 text-center align-middle">
                          <button
                            type="button"
                            onClick={() => handleRemoveRowClick(row)}
                            aria-label={t.deleteExpense}
                            className="w-7 h-7 rounded flex items-center justify-center text-[#7C8FA6] hover:text-red-400 hover:bg-red-500/10 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-[#1E3249] bg-[#07111F] text-xs font-semibold">
                  <td
                    colSpan={3}
                    className="py-3 px-3 sticky left-0 z-10 bg-[#07111F] text-[#F1F5F9] whitespace-nowrap"
                  >
                    {t.sheetColumnTotals} ({filteredRows.length} {t.sheetRowsCount})
                  </td>
                  {activeColumns.map((col) => (
                    <td
                      key={col.id}
                      className="py-3 px-3 text-right font-mono tabular-nums text-[#F1F5F9] whitespace-nowrap"
                    >
                      {formatBdt(totals.colTotals[col.id] ?? 0, lang)}
                    </td>
                  ))}
                  <td className="py-3 px-2" />
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-sm text-[#10B981] whitespace-nowrap">
                    {formatBdt(totals.grand, lang)}
                  </td>
                  {!isReadOnlyOtherUser && <td />}
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      ) : (
        /* Mobile-Friendly Editable Cards View */
        <div className="space-y-4">
          {filteredRows.map((row) => {
            const rowSum = computeRowSum(row);
            return (
              <div
                key={row.localKey}
                className={`rounded-xl border p-4 space-y-3 ${
                  row.dirty
                    ? 'bg-[#10B981]/[0.05] border-[#10B981]/40'
                    : 'bg-[#0D1B2A] border-[#1E3249]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#1E3249]/80">
                  <input
                    type="date"
                    disabled={isReadOnlyOtherUser}
                    value={row.expenseDate}
                    onChange={(e) =>
                      handleUpdateField(row.localKey, 'expenseDate', e.target.value)
                    }
                    className="h-9 px-2.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-xs font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
                  />
                  <div className="flex items-center gap-2">
                    <span className="font-mono tabular-nums text-sm font-semibold text-[#10B981]">
                      {formatBdt(rowSum, lang)}
                    </span>
                    {!isReadOnlyOtherUser && (
                      <button
                        type="button"
                        onClick={() => handleRemoveRowClick(row)}
                        aria-label={t.deleteExpense}
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-red-400 hover:bg-red-500/10 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-[#7C8FA6] mb-1">
                      {t.descriptionCol}
                    </label>
                    <input
                      type="text"
                      disabled={isReadOnlyOtherUser}
                      value={row.description}
                      onChange={(e) =>
                        handleUpdateField(row.localKey, 'description', e.target.value)
                      }
                      placeholder={t.descriptionPlaceholder}
                      className="w-full h-9 px-3 rounded-lg bg-[#07111F] border border-[#1E3249] text-xs text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#7C8FA6] mb-1">
                      {t.locationCol}
                    </label>
                    <input
                      type="text"
                      disabled={isReadOnlyOtherUser}
                      value={row.location}
                      onChange={(e) =>
                        handleUpdateField(row.localKey, 'location', e.target.value)
                      }
                      placeholder={t.locationPlaceholder}
                      className="w-full h-9 px-3 rounded-lg bg-[#07111F] border border-[#1E3249] text-xs text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {activeColumns.map((col) => {
                    const rawVal = row.amounts[col.id] ?? '';
                    const invalid = parseFlexibleNumber(rawVal) === null;
                    return (
                      <div key={col.id}>
                        <label className="block text-[11px] text-[#94A3B8] mb-1 truncate">
                          {col.label}
                        </label>
                        <input
                          type="text"
                          inputMode="decimal"
                          disabled={isReadOnlyOtherUser}
                          value={rawVal}
                          onChange={(e) =>
                            handleUpdateAmount(row.localKey, col.id, e.target.value)
                          }
                          placeholder="0"
                          className={`w-full h-9 px-2.5 rounded-lg bg-[#07111F] border text-xs font-mono tabular-nums text-right text-[#F1F5F9] focus:outline-none ${
                            invalid
                              ? 'border-red-500 text-red-300'
                              : 'border-[#1E3249] focus:border-[#10B981]'
                          }`}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Collapsible Daily & Monthly Breakdown */}
      {!isAllUsersMode && filteredRows.length > 0 && (
        <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] overflow-hidden">
          <button
            type="button"
            onClick={() => setShowBreakdown((v) => !v)}
            className="w-full px-5 py-3 flex items-center justify-between text-xs font-semibold text-[#F1F5F9] hover:bg-[#122336]/60 cursor-pointer"
          >
            <span>{t.sheetBreakdownTitle}</span>
            {showBreakdown ? (
              <ChevronUp className="w-4 h-4 text-[#94A3B8]" />
            ) : (
              <ChevronDown className="w-4 h-4 text-[#94A3B8]" />
            )}
          </button>
          {showBreakdown && (
            <div className="p-5 border-t border-[#1E3249] grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <h3 className="text-xs font-medium text-[#7C8FA6] mb-2.5">
                  {t.sheetDailyBreakdown}
                </h3>
                <ul className="divide-y divide-[#1E3249]/70 text-xs">
                  {totals.dailyBreakdown.map((d) => (
                    <li key={d.date} className="py-2 flex items-center justify-between">
                      <span className="font-mono text-[#CBD5E1]">{d.date}</span>
                      <span className="font-mono tabular-nums font-medium text-[#10B981]">
                        {formatBdt(d.total, lang)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <h3 className="text-xs font-medium text-[#7C8FA6] mb-2.5">
                  {t.sheetMonthlyBreakdown}
                </h3>
                <ul className="divide-y divide-[#1E3249]/70 text-xs">
                  {totals.monthlyBreakdown.map((m) => (
                    <li key={m.month} className="py-2 flex items-center justify-between">
                      <span className="font-mono text-[#CBD5E1]">{m.month}</span>
                      <span className="font-mono tabular-nums font-medium text-[#10B981]">
                        {formatBdt(m.total, lang)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Column Manager Modal */}
      <SheetColumnsModal
        open={columnsModalOpen}
        lang={lang}
        columns={ownColumns}
        onClose={() => setColumnsModalOpen(false)}
        onAddColumn={onAddColumn}
        onRenameColumn={onRenameColumn}
        onReorderColumns={onReorderColumns}
        onDeleteColumn={onDeleteColumn}
      />

      {/* Paste Rows Modal */}
      <SheetPasteModal
        open={pasteModalOpen}
        lang={lang}
        columns={ownColumns}
        onClose={() => setPasteModalOpen(false)}
        onInsertRows={handleInsertPastedRows}
      />

      {/* Confirm Delete Saved Row */}
      {pendingDeleteRow && (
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
                onClick={() => setPendingDeleteRow(null)}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#122336] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="mt-2 text-sm text-[#94A3B8]">{t.sheetDeleteRowConfirm}</p>
            <div className="mt-4 p-3 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm">
              <div className="font-medium text-[#F1F5F9]">
                {pendingDeleteRow.description || pendingDeleteRow.expenseDate}
              </div>
              <div className="mt-1 text-xs font-mono tabular-nums text-[#7C8FA6]">
                {pendingDeleteRow.expenseDate} ·{' '}
                {formatBdt(pendingDeleteRow.rowTotal, lang)}
              </div>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setPendingDeleteRow(null)}
                className="px-4 py-2 rounded-lg text-sm font-medium text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#122336] cursor-pointer"
              >
                {t.cancel}
              </button>
              <button
                type="button"
                disabled={deletingRow}
                onClick={() => void handleConfirmDeleteRow()}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
              >
                {deletingRow ? t.loading : t.deleteExpense}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
