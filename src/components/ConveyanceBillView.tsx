import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ClipboardEvent,
} from 'react';
import {
  AlertCircle,
  ArrowRightLeft,
  ClipboardPaste,
  Download,
  Eye,
  FilePlus2,
  Printer,
  Plus,
  Save,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { numberToBengaliWords, toBengaliDigits } from '../shared/bengaliWords';
import { parseConveyancePaste } from '../shared/conveyanceParser';
import { TRANSLATIONS } from '../shared/i18n';
import { findUnmigratedRecordsForConveyance } from '../shared/ledgerAggregation';
import type {
  ConveyanceBill,
  ConveyanceBillInput,
  Expense,
  Language,
  SheetRow,
  UserProfile,
} from '../shared/types';
import {
  computeConveyanceTotal,
  formatBdt,
  LIMITS,
  parseFlexibleNumber,
  safeIdSegment,
  sanitizeCsvCell,
  todayIsoDate,
} from '../shared/validation';

interface ConveyanceBillViewProps {
  lang: Language;
  currentUser: UserProfile;
  isMasterAdmin: boolean;
  allUsers: UserProfile[];
  allBills: ConveyanceBill[];
  sheetRows: SheetRow[];
  legacyExpenses: Expense[];
  loading: boolean;
  onSaveBill: (input: ConveyanceBillInput) => Promise<ConveyanceBill>;
  onDeleteBill: (bill: ConveyanceBill) => Promise<void>;
  onNotify: (kind: 'success' | 'error', text: string) => void;
  newBillSignal?: number;
  addRowSignal?: number;
}

interface DraftRow {
  id: string;
  expenseDate: string;
  fromLocation: string;
  toLocation: string;
  transportBy: string;
  purpose: string;
  amountRaw: string;
}

function createEmptyRow(defaultDate = todayIsoDate()): DraftRow {
  return {
    id: `crow_${safeIdSegment()}`,
    expenseDate: defaultDate,
    fromLocation: '',
    toLocation: '',
    transportBy: '',
    purpose: '',
    amountRaw: '',
  };
}

function createInitialDraftRows(count = 6, defaultDate = todayIsoDate()): DraftRow[] {
  return Array.from({ length: count }, () => createEmptyRow(defaultDate));
}

interface BillDraftState {
  id?: string;
  refNo: string;
  billDate: string;
  employeeName: string;
  designation: string;
  rows: DraftRow[];
  preparedBy: string;
  checkedBy: string;
  receivedBy: string;
  approvedBy: string;
}

function createEmptyBillDraft(user: UserProfile): BillDraftState {
  const today = todayIsoDate();
  return {
    id: undefined,
    refNo: '',
    billDate: today,
    employeeName: user.displayName ?? '',
    designation: user.department ?? '',
    rows: createInitialDraftRows(6, today),
    preparedBy: user.displayName ?? '',
    checkedBy: '',
    receivedBy: '',
    approvedBy: '',
  };
}

function billToDraft(bill: ConveyanceBill): BillDraftState {
  return {
    id: bill.id,
    refNo: bill.refNo ?? '',
    billDate: bill.billDate,
    employeeName: bill.employeeName ?? '',
    designation: bill.designation ?? '',
    rows:
      bill.rows && bill.rows.length > 0
        ? bill.rows.map((r) => ({
            id: r.id,
            expenseDate: r.expenseDate,
            fromLocation: r.fromLocation ?? '',
            toLocation: r.toLocation ?? '',
            transportBy: r.transportBy ?? '',
            purpose: r.purpose ?? '',
            amountRaw: r.amount > 0 ? String(r.amount) : '',
          }))
        : createInitialDraftRows(4, bill.billDate),
    preparedBy: bill.preparedBy ?? '',
    checkedBy: bill.checkedBy ?? '',
    receivedBy: bill.receivedBy ?? '',
    approvedBy: bill.approvedBy ?? '',
  };
}

function formatTakaCell(amount: number, lang: Language): string {
  const formatted = new Intl.NumberFormat(lang === 'bn' ? 'bn-BD' : 'en-BD', {
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount);
  return formatted;
}

export function ConveyanceBillView({
  lang,
  currentUser,
  isMasterAdmin,
  allUsers,
  allBills,
  sheetRows,
  legacyExpenses,
  loading,
  onSaveBill,
  onDeleteBill,
  onNotify,
  newBillSignal = 0,
  addRowSignal = 0,
}: ConveyanceBillViewProps) {
  const t = TRANSLATIONS[lang];

  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const [selectedBillId, setSelectedBillId] = useState<string | null>(null);
  const [viewingReadOnlyBill, setViewingReadOnlyBill] = useState<ConveyanceBill | null>(null);
  const [draft, setDraft] = useState<BillDraftState>(() => createEmptyBillDraft(currentUser));
  const [isDirty, setIsDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteBill, setConfirmDeleteBill] = useState(false);
  const [showPasteModal, setShowPasteModal] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [adminUserFilter, setAdminUserFilter] = useState<string>('all');
  const [initializedForUid, setInitializedForUid] = useState<string | null>(null);

  const ownBills = useMemo(
    () => allBills.filter((b) => b.ownerId === currentUser.uid),
    [allBills, currentUser.uid],
  );

  // Hydrate initial active bill once data finishes loading for the signed-in user
  useEffect(() => {
    if (loading) return;
    if (initializedForUid === currentUser.uid) return;
    setInitializedForUid(currentUser.uid);
    if (ownBills.length > 0) {
      setSelectedBillId(ownBills[0].id);
      setDraft(billToDraft(ownBills[0]));
      setIsDirty(false);
    } else {
      setSelectedBillId(null);
      setDraft(createEmptyBillDraft(currentUser));
      setIsDirty(false);
    }
  }, [loading, ownBills, currentUser, initializedForUid]);

  // Warn browser before leaving with unsaved changes
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!isDirty) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  const handleNewBill = useCallback(() => {
    setScope('mine');
    setViewingReadOnlyBill(null);
    setSelectedBillId(null);
    setDraft(createEmptyBillDraft(currentUser));
    setIsDirty(false);
  }, [currentUser]);

  const handleAddRow = useCallback(() => {
    setDraft((prev) => {
      if (prev.rows.length >= LIMITS.conveyanceRowsMax) {
        return prev;
      }
      const lastDate = prev.rows[prev.rows.length - 1]?.expenseDate || prev.billDate || todayIsoDate();
      return {
        ...prev,
        rows: [...prev.rows, createEmptyRow(lastDate)],
      };
    });
    setIsDirty(true);
  }, []);

  // Respond to top header CTA signals
  useEffect(() => {
    if (newBillSignal > 0) {
      handleNewBill();
    }
  }, [newBillSignal, handleNewBill]);

  useEffect(() => {
    if (addRowSignal > 0 && !viewingReadOnlyBill && scope === 'mine') {
      handleAddRow();
    }
  }, [addRowSignal, viewingReadOnlyBill, scope, handleAddRow]);

  const isReadOnly = Boolean(viewingReadOnlyBill);
  const activeSheet: BillDraftState = viewingReadOnlyBill
    ? billToDraft(viewingReadOnlyBill)
    : draft;

  const computedRows = useMemo(
    () =>
      activeSheet.rows.map((r) => {
        const parsed = parseFlexibleNumber(r.amountRaw);
        return {
          ...r,
          parsedAmount: parsed,
          valid: parsed !== null,
          numericAmount: parsed ?? 0,
        };
      }),
    [activeSheet.rows],
  );

  const hasInvalidAmount = computedRows.some((r) => !r.valid);

  const grandTotal = useMemo(
    () => computeConveyanceTotal(computedRows.map((r) => ({ amount: r.numericAmount }))),
    [computedRows],
  );

  const totalInWordsBn = useMemo(() => numberToBengaliWords(grandTotal), [grandTotal]);

  const unmigrated = useMemo(
    () =>
      findUnmigratedRecordsForConveyance(
        sheetRows,
        legacyExpenses,
        ownBills,
        currentUser.uid,
      ),
    [sheetRows, legacyExpenses, ownBills, currentUser.uid],
  );

  const updateHeader = (field: keyof Omit<BillDraftState, 'rows' | 'id'>, value: string) => {
    if (isReadOnly) return;
    setDraft((prev) => ({ ...prev, [field]: value }));
    setIsDirty(true);
  };

  const updateRowField = (
    rowId: string,
    field: keyof Omit<DraftRow, 'id'>,
    value: string,
  ) => {
    if (isReadOnly) return;
    setDraft((prev) => ({
      ...prev,
      rows: prev.rows.map((r) => (r.id === rowId ? { ...r, [field]: value } : r)),
    }));
    setIsDirty(true);
  };

  const removeRow = (rowId: string) => {
    if (isReadOnly) return;
    setDraft((prev) => {
      const next = prev.rows.filter((r) => r.id !== rowId);
      return {
        ...prev,
        rows: next.length > 0 ? next : [createEmptyRow(prev.billDate)],
      };
    });
    setIsDirty(true);
  };

  const applyParsedRows = (text: string, startIndex?: number) => {
    const parsed = parseConveyancePaste(text, draft.billDate || todayIsoDate());
    if (parsed.length === 0) {
      onNotify('error', lang === 'bn' ? 'কোনো বৈধ সারি পাওয়া যায়নি।' : 'No valid rows detected in pasted text.');
      return;
    }

    const mapped: DraftRow[] = parsed.map((p) => ({
      id: `crow_${safeIdSegment()}`,
      expenseDate: p.expenseDate,
      fromLocation: p.fromLocation,
      toLocation: p.toLocation,
      transportBy: p.transportBy,
      purpose: p.purpose,
      amountRaw: p.amountRaw,
    }));

    setDraft((prev) => {
      let nextRows: DraftRow[];
      if (typeof startIndex === 'number' && startIndex >= 0) {
        nextRows = [...prev.rows];
        mapped.forEach((m, offset) => {
          const targetIdx = startIndex + offset;
          if (targetIdx < nextRows.length) {
            nextRows[targetIdx] = { ...m, id: nextRows[targetIdx].id };
          } else {
            nextRows.push(m);
          }
        });
      } else {
        // Keep only non-blank existing rows when appending from Paste modal
        const nonEmpty = prev.rows.filter(
          (r) =>
            r.fromLocation.trim() ||
            r.toLocation.trim() ||
            r.transportBy.trim() ||
            r.purpose.trim() ||
            (parseFlexibleNumber(r.amountRaw) ?? 0) > 0,
        );
        nextRows = [...nonEmpty, ...mapped];
      }
      return {
        ...prev,
        rows: nextRows.slice(0, LIMITS.conveyanceRowsMax),
      };
    });

    setIsDirty(true);
    onNotify(
      'success',
      lang === 'bn'
        ? `${toBengaliDigits(parsed.length)}টি সারি পেস্ট হয়েছে — সংরক্ষণ করতে "${t.cbSaveBill}" চাপুন।`
        : `${parsed.length} rows pasted — click "${t.cbSaveBill}" to save.`,
    );
  };

  const handleCellPaste = (e: ClipboardEvent<HTMLInputElement>, rowIndex: number) => {
    if (isReadOnly) return;
    const text = e.clipboardData.getData('text');
    // Only intercept multi-row or tab-delimited Excel pastes
    if (!text.includes('\n') && !text.includes('\t')) return;
    e.preventDefault();
    applyParsedRows(text, rowIndex);
  };

  const handleSelectOwnBill = (billId: string) => {
    if (billId === '__new__') {
      handleNewBill();
      return;
    }
    const found = ownBills.find((b) => b.id === billId);
    if (!found) return;
    setScope('mine');
    setViewingReadOnlyBill(null);
    setSelectedBillId(found.id);
    setDraft(billToDraft(found));
    setIsDirty(false);
  };

  const handleOpenAdminBill = (bill: ConveyanceBill) => {
    if (bill.ownerId === currentUser.uid) {
      handleSelectOwnBill(bill.id);
      return;
    }
    setViewingReadOnlyBill(bill);
    setScope('mine');
    setIsDirty(false);
  };

  const handleMigrateToBill = () => {
    if (isReadOnly || unmigrated.rows.length === 0) return;
    const migratedDraftRows: DraftRow[] = unmigrated.rows.map((r) => ({
      id: r.id,
      expenseDate: r.expenseDate,
      fromLocation: r.fromLocation,
      toLocation: r.toLocation,
      transportBy: r.transportBy,
      purpose: r.purpose,
      amountRaw: r.amount > 0 ? String(r.amount) : '',
    }));

    setDraft((prev) => {
      const nonEmpty = prev.rows.filter(
        (r) =>
          r.fromLocation.trim() ||
          r.toLocation.trim() ||
          r.transportBy.trim() ||
          r.purpose.trim() ||
          (parseFlexibleNumber(r.amountRaw) ?? 0) > 0,
      );
      return {
        ...prev,
        rows: [...nonEmpty, ...migratedDraftRows].slice(0, LIMITS.conveyanceRowsMax),
      };
    });
    setIsDirty(true);
    onNotify(
      'success',
      lang === 'bn'
        ? `${toBengaliDigits(migratedDraftRows.length)} ${t.cbMigratedSuccess}`
        : `${migratedDraftRows.length} ${t.cbMigratedSuccess}`,
    );
  };

  const handleSave = async () => {
    if (isReadOnly) return;
    if (hasInvalidAmount) {
      onNotify('error', t.sheetInvalidNumber);
      return;
    }

    // Keep rows that have at least some data; if all blank, keep one empty row with billDate
    const nonBlankRows = computedRows
      .filter(
        (r) =>
          r.fromLocation.trim() ||
          r.toLocation.trim() ||
          r.transportBy.trim() ||
          r.purpose.trim() ||
          r.numericAmount > 0,
      )
      .map((r) => ({
        id: r.id,
        expenseDate: r.expenseDate,
        fromLocation: r.fromLocation.trim(),
        toLocation: r.toLocation.trim(),
        transportBy: r.transportBy.trim(),
        purpose: r.purpose.trim(),
        amount: r.numericAmount,
      }));

    setSaving(true);
    try {
      const saved = await onSaveBill({
        id: draft.id,
        refNo: draft.refNo,
        billDate: draft.billDate,
        employeeName: draft.employeeName,
        designation: draft.designation,
        rows: nonBlankRows,
        preparedBy: draft.preparedBy,
        checkedBy: draft.checkedBy,
        receivedBy: draft.receivedBy,
        approvedBy: draft.approvedBy,
      });
      setSelectedBillId(saved.id);
      setDraft(billToDraft(saved));
      setIsDirty(false);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : t.somethingWentWrong);
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDeleteBill = async () => {
    if (!selectedBillId || isReadOnly) return;
    const target = ownBills.find((b) => b.id === selectedBillId);
    if (!target) {
      setConfirmDeleteBill(false);
      return;
    }
    setDeleting(true);
    try {
      await onDeleteBill(target);
      setConfirmDeleteBill(false);
      const remaining = ownBills.filter((b) => b.id !== target.id);
      if (remaining.length > 0) {
        setSelectedBillId(remaining[0].id);
        setDraft(billToDraft(remaining[0]));
      } else {
        setSelectedBillId(null);
        setDraft(createEmptyBillDraft(currentUser));
      }
      setIsDirty(false);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : t.somethingWentWrong);
    } finally {
      setDeleting(false);
    }
  };

  const handleExportCsv = () => {
    const header = [
      'Ref. No.',
      'Bill Date',
      'Name',
      'Designation',
      'Row Date',
      'From',
      'To',
      'By',
      'Purpose',
      'Taka (BDT)',
    ];
    const csvLines = [header.map(sanitizeCsvCell).join(',')];
    for (const r of computedRows) {
      if (
        !r.fromLocation.trim() &&
        !r.toLocation.trim() &&
        !r.transportBy.trim() &&
        !r.purpose.trim() &&
        r.numericAmount <= 0
      ) {
        continue;
      }
      csvLines.push(
        [
          activeSheet.refNo,
          activeSheet.billDate,
          activeSheet.employeeName,
          activeSheet.designation,
          r.expenseDate,
          r.fromLocation,
          r.toLocation,
          r.transportBy,
          r.purpose,
          r.numericAmount,
        ]
          .map(sanitizeCsvCell)
          .join(','),
      );
    }
    csvLines.push(
      ['', '', '', '', '', '', '', '', 'TOTAL', grandTotal]
        .map(sanitizeCsvCell)
        .join(','),
    );
    csvLines.push(
      ['', '', '', '', '', '', '', '', 'IN WORD (BN)', totalInWordsBn]
        .map(sanitizeCsvCell)
        .join(','),
    );

    const blob = new Blob([`\uFEFF${csvLines.join('\n')}`], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const safeName = (activeSheet.refNo || activeSheet.billDate || 'conveyance-bill')
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-');
    link.download = `conveyance-bill-${safeName}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    onNotify('success', t.exportSuccess);
  };

  const handlePrintPdf = () => {
    window.print();
  };

  const pastePreviewRows = useMemo(
    () => (pasteText.trim() ? parseConveyancePaste(pasteText, draft.billDate || todayIsoDate()) : []),
    [pasteText, draft.billDate],
  );

  const filteredAdminBills = useMemo(() => {
    if (adminUserFilter === 'all') return allBills;
    return allBills.filter((b) => b.ownerId === adminUserFilter);
  }, [allBills, adminUserFilter]);

  return (
    <div className="space-y-4">
      {/* Top Toolbar (hidden on print) */}
      <div className="print:hidden space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 bg-[#0D1B2A] border border-[#1E3249] rounded-xl p-3">
          {/* Left: Bill switcher + Admin scope */}
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {isMasterAdmin && (
              <div className="inline-flex items-center p-0.5 rounded-lg bg-[#07111F] border border-[#1E3249]">
                <button
                  type="button"
                  onClick={() => {
                    setScope('mine');
                    setViewingReadOnlyBill(null);
                  }}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    scope === 'mine' && !viewingReadOnlyBill
                      ? 'bg-[#10B981] text-[#04130E]'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  {t.cbMyBills}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScope('all');
                    setViewingReadOnlyBill(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    scope === 'all'
                      ? 'bg-[#10B981] text-[#04130E]'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  <Users className="w-3.5 h-3.5 shrink-0" />
                  {t.cbAllUsersBills} ({allBills.length})
                </button>
              </div>
            )}

            {scope === 'mine' && !viewingReadOnlyBill && (
              <div className="flex items-center gap-2">
                <select
                  aria-label={t.cbSavedBills}
                  value={selectedBillId ?? '__new__'}
                  onChange={(e) => handleSelectOwnBill(e.target.value)}
                  className="h-9 px-3 rounded-lg bg-[#07111F] border border-[#1E3249] text-xs font-medium text-[#F1F5F9] focus:outline-none focus:border-[#10B981] max-w-[230px]"
                >
                  <option value="__new__">
                    + {t.cbUntitledBill} ({draft.billDate})
                  </option>
                  {ownBills.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.refNo ? `${b.refNo} · ` : ''}
                      {b.billDate} · {formatBdt(b.totalAmount, lang)}
                    </option>
                  ))}
                </select>
                {isDirty && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-300 whitespace-nowrap">
                    <span className="w-2 h-2 rounded-full bg-amber-400" />
                    {t.cbUnsavedChanges}
                  </span>
                )}
              </div>
            )}

            {viewingReadOnlyBill && (
              <button
                type="button"
                onClick={() => {
                  setViewingReadOnlyBill(null);
                  setScope('all');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-xs font-medium text-[#F1F5F9] hover:border-[#10B981] cursor-pointer whitespace-nowrap"
              >
                <X className="w-3.5 h-3.5" />
                {t.cbAllUsersBills}
              </button>
            )}
          </div>

          {/* Right: Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            {scope === 'mine' && (
              <>
                <button
                  type="button"
                  onClick={handleNewBill}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#122336] hover:bg-[#162B42] border border-[#1E3249] text-xs font-medium text-[#F1F5F9] cursor-pointer whitespace-nowrap"
                >
                  <FilePlus2 className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                  {t.cbNewBill}
                </button>

                {!isReadOnly && (
                  <>
                    <button
                      type="button"
                      onClick={handleAddRow}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#122336] hover:bg-[#162B42] border border-[#1E3249] text-xs font-medium text-[#F1F5F9] cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                      {t.cbAddRow}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowPasteModal(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#122336] hover:bg-[#162B42] border border-[#1E3249] text-xs font-medium text-[#F1F5F9] cursor-pointer whitespace-nowrap"
                    >
                      <ClipboardPaste className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                      {t.cbPasteExcel}
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#122336] hover:bg-[#162B42] border border-[#1E3249] text-xs font-medium text-[#F1F5F9] cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-[#94A3B8] shrink-0" />
                  {t.cbExportCsv}
                </button>

                <button
                  type="button"
                  onClick={handlePrintPdf}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#122336] hover:bg-[#162B42] border border-[#2B4563] text-xs font-medium text-[#F1F5F9] cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                  {t.cbPrintPdf}
                </button>

                {!isReadOnly && selectedBillId && (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteBill(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-xs font-medium text-red-300 cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    {t.cbDeleteBill}
                  </button>
                )}

                {!isReadOnly && (
                  <button
                    type="button"
                    disabled={saving || hasInvalidAmount}
                    onClick={handleSave}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-60 text-[#04130E] text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Save className="w-3.5 h-3.5 shrink-0" />
                    {saving ? t.cbSavingBill : t.cbSaveBill}
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Read-only banner for Master Admin viewing another user's bill */}
        {viewingReadOnlyBill && (
          <div className="px-4 py-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center gap-2 text-xs text-amber-200">
            <Eye className="w-4 h-4 shrink-0 text-amber-400" />
            <span>
              {t.cbAdminReadOnly} ({viewingReadOnlyBill.ownerName} · @{viewingReadOnlyBill.ownerUsername})
            </span>
          </div>
        )}

        {/* Non-destructive migration banner */}
        {scope === 'mine' && !isReadOnly && unmigrated.rows.length > 0 && (
          <div className="px-4 py-3 rounded-xl bg-[#0D1B2A] border border-[#10B981]/35 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <ArrowRightLeft className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" />
              <div className="text-xs">
                <div className="font-semibold text-[#F1F5F9]">
                  {t.cbMigrateTitle} ({unmigrated.rows.length})
                </div>
                <p className="text-[#94A3B8] mt-0.5">{t.cbMigrateBody}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleMigrateToBill}
              className="px-3.5 py-2 rounded-lg bg-[#10B981]/15 hover:bg-[#10B981]/25 border border-[#10B981]/40 text-xs font-semibold text-[#10B981] cursor-pointer whitespace-nowrap"
            >
              {t.cbMigrateBtn} ({unmigrated.rows.length})
            </button>
          </div>
        )}
      </div>

      {/* Master Admin: All Users Bills Directory */}
      {isMasterAdmin && scope === 'all' && !viewingReadOnlyBill ? (
        <div className="bg-[#0D1B2A] border border-[#1E3249] rounded-xl overflow-hidden">
          <div className="p-4 border-b border-[#1E3249] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#F1F5F9]">{t.cbAllBillsSummary}</h2>
              <p className="text-xs text-[#94A3B8]">
                {filteredAdminBills.length} {t.cbAllBillsCount}
              </p>
            </div>
            <select
              value={adminUserFilter}
              onChange={(e) => setAdminUserFilter(e.target.value)}
              className="h-9 px-3 rounded-lg bg-[#07111F] border border-[#1E3249] text-xs text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
            >
              <option value="all">{t.allUsers}</option>
              {allUsers.map((u) => (
                <option key={u.uid} value={u.uid}>
                  {u.displayName} (@{u.username})
                </option>
              ))}
            </select>
          </div>

          {filteredAdminBills.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#94A3B8]">{t.cbNoBillsYet}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-[#07111F]/60 text-xs font-medium text-[#94A3B8] border-b border-[#1E3249]">
                  <tr>
                    <th className="px-4 py-3">{t.cbRefNo}</th>
                    <th className="px-4 py-3">{t.cbDate}</th>
                    <th className="px-4 py-3">{t.ownerCol}</th>
                    <th className="px-4 py-3">{t.cbName}</th>
                    <th className="px-4 py-3">{t.cbDesignation}</th>
                    <th className="px-4 py-3 text-right">{t.cbRowsCount}</th>
                    <th className="px-4 py-3 text-right">{t.cbColTaka}</th>
                    <th className="px-4 py-3 text-right">{t.actionsCol}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E3249]">
                  {filteredAdminBills.map((bill) => (
                    <tr key={bill.id} className="hover:bg-[#122336]/60 transition-colors">
                      <td className="px-4 py-3 font-medium text-[#F1F5F9]">
                        {bill.refNo || '—'}
                      </td>
                      <td className="px-4 py-3 text-[#94A3B8] tabular-nums">{bill.billDate}</td>
                      <td className="px-4 py-3 text-[#F1F5F9]">
                        {bill.ownerName}
                        <span className="text-xs text-[#7C8FA6] ml-1">@{bill.ownerUsername}</span>
                      </td>
                      <td className="px-4 py-3 text-[#94A3B8]">{bill.employeeName || '—'}</td>
                      <td className="px-4 py-3 text-[#94A3B8]">{bill.designation || '—'}</td>
                      <td className="px-4 py-3 text-right text-[#94A3B8] tabular-nums">
                        {bill.rows?.length ?? 0}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-[#10B981] tabular-nums">
                        {formatBdt(bill.totalAmount, lang)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleOpenAdminBill(bill)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#10B981]/12 hover:bg-[#10B981]/25 text-xs font-medium text-[#10B981] cursor-pointer whitespace-nowrap"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          {t.cbOpenBill}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        /* Paper-Style Printable A4 Conveyance Bill Sheet */
        <div className="print-paper-sheet bg-white text-[#111827] border border-gray-300 rounded-md shadow-xl mx-auto max-w-[960px] p-5 sm:p-8 print:p-0">
          {/* Corporate Header */}
          <div className="text-center pb-4 border-b-2 border-[#111827]">
            <h2 className="text-xl sm:text-2xl font-bold tracking-[0.06em] text-[#0F172A] uppercase">
              {t.cbCompanyName}
            </h2>
            <div className="mt-2.5 inline-block px-5 py-1 border border-[#111827] text-xs sm:text-sm font-bold tracking-[0.12em] uppercase text-[#111827]">
              {t.cbBillTitle}
            </div>
          </div>

          {/* Header Fields Grid: Ref. No., Date, Name, Designation */}
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 border border-gray-800 text-xs sm:text-sm">
            <div className="flex items-center border-b border-gray-800 sm:border-r">
              <label
                htmlFor="cb-ref-no"
                className="w-28 sm:w-32 px-3 py-2 bg-gray-100 font-semibold text-gray-900 border-r border-gray-800 shrink-0"
              >
                {t.cbRefNo}
              </label>
              <input
                id="cb-ref-no"
                type="text"
                readOnly={isReadOnly}
                maxLength={LIMITS.conveyanceRefMax}
                value={activeSheet.refNo}
                onChange={(e) => updateHeader('refNo', e.target.value)}
                placeholder="PPSL/CB/..."
                className="flex-1 min-w-0 px-3 py-2 bg-white text-gray-900 placeholder:text-gray-400 focus:outline-none focus:bg-emerald-50/50"
              />
            </div>
            <div className="flex items-center border-b border-gray-800">
              <label
                htmlFor="cb-bill-date"
                className="w-28 sm:w-32 px-3 py-2 bg-gray-100 font-semibold text-gray-900 border-r border-gray-800 shrink-0"
              >
                {t.cbDate}
              </label>
              <input
                id="cb-bill-date"
                type="date"
                readOnly={isReadOnly}
                value={activeSheet.billDate}
                onChange={(e) => updateHeader('billDate', e.target.value)}
                className="flex-1 min-w-0 px-3 py-2 bg-white text-gray-900 tabular-nums focus:outline-none focus:bg-emerald-50/50"
              />
            </div>
            <div className="flex items-center border-b sm:border-b-0 border-gray-800 sm:border-r">
              <label
                htmlFor="cb-name"
                className="w-28 sm:w-32 px-3 py-2 bg-gray-100 font-semibold text-gray-900 border-r border-gray-800 shrink-0"
              >
                {t.cbName}
              </label>
              <input
                id="cb-name"
                type="text"
                readOnly={isReadOnly}
                maxLength={LIMITS.conveyanceNameMax}
                value={activeSheet.employeeName}
                onChange={(e) => updateHeader('employeeName', e.target.value)}
                placeholder={lang === 'bn' ? 'কর্মীর নাম' : 'Employee full name'}
                className="flex-1 min-w-0 px-3 py-2 bg-white text-gray-900 placeholder:text-gray-400 focus:outline-none focus:bg-emerald-50/50"
              />
            </div>
            <div className="flex items-center">
              <label
                htmlFor="cb-designation"
                className="w-28 sm:w-32 px-3 py-2 bg-gray-100 font-semibold text-gray-900 border-r border-gray-800 shrink-0"
              >
                {t.cbDesignation}
              </label>
              <input
                id="cb-designation"
                type="text"
                readOnly={isReadOnly}
                maxLength={LIMITS.conveyanceNameMax}
                value={activeSheet.designation}
                onChange={(e) => updateHeader('designation', e.target.value)}
                placeholder={lang === 'bn' ? 'পদবি' : 'Designation / Role'}
                className="flex-1 min-w-0 px-3 py-2 bg-white text-gray-900 placeholder:text-gray-400 focus:outline-none focus:bg-emerald-50/50"
              />
            </div>
          </div>

          {/* Main Editable Conveyance Table (horizontal scroll on mobile) */}
          <div className="print-table-wrap mt-4 overflow-x-auto">
            <table className="print-conveyance-table w-full min-w-[740px] border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="bg-gray-100 text-gray-900">
                  <th className="border border-gray-800 px-2 py-2.5 text-center font-bold w-[124px]">
                    {t.cbDate}
                  </th>
                  <th className="border border-gray-800 px-2 py-2.5 text-center font-bold w-[14%]">
                    {t.cbColFrom}
                  </th>
                  <th className="border border-gray-800 px-2 py-2.5 text-center font-bold w-[14%]">
                    {t.cbColTo}
                  </th>
                  <th className="border border-gray-800 px-2 py-2.5 text-center font-bold w-[13%]">
                    {t.cbColBy}
                  </th>
                  <th className="border border-gray-800 px-2 py-2.5 text-center font-bold">
                    {t.cbColPurpose}
                  </th>
                  <th className="border border-gray-800 px-2 py-2.5 text-right font-bold w-[120px]">
                    {t.cbColTaka}
                  </th>
                  {!isReadOnly && (
                    <th className="print:hidden border border-gray-800 px-1 py-2.5 text-center font-bold w-9">
                      <span className="sr-only">{t.deleteExpense}</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {computedRows.map((row, idx) => (
                  <tr key={row.id} className="hover:bg-emerald-50/25">
                    <td className="border border-gray-800 p-0 align-middle">
                      <input
                        type="date"
                        readOnly={isReadOnly}
                        aria-label={`Row ${idx + 1} Date`}
                        value={row.expenseDate}
                        onChange={(e) => updateRowField(row.id, 'expenseDate', e.target.value)}
                        onPaste={(e) => handleCellPaste(e, idx)}
                        className="w-full px-1.5 py-2 bg-transparent text-gray-900 text-xs tabular-nums focus:outline-none focus:bg-emerald-50"
                      />
                    </td>
                    <td className="border border-gray-800 p-0 align-middle">
                      <input
                        type="text"
                        readOnly={isReadOnly}
                        maxLength={LIMITS.conveyanceFieldMax}
                        aria-label={`Row ${idx + 1} From`}
                        value={row.fromLocation}
                        onChange={(e) => updateRowField(row.id, 'fromLocation', e.target.value)}
                        onPaste={(e) => handleCellPaste(e, idx)}
                        className="w-full px-2 py-2 bg-transparent text-gray-900 focus:outline-none focus:bg-emerald-50"
                      />
                    </td>
                    <td className="border border-gray-800 p-0 align-middle">
                      <input
                        type="text"
                        readOnly={isReadOnly}
                        maxLength={LIMITS.conveyanceFieldMax}
                        aria-label={`Row ${idx + 1} To`}
                        value={row.toLocation}
                        onChange={(e) => updateRowField(row.id, 'toLocation', e.target.value)}
                        onPaste={(e) => handleCellPaste(e, idx)}
                        className="w-full px-2 py-2 bg-transparent text-gray-900 focus:outline-none focus:bg-emerald-50"
                      />
                    </td>
                    <td className="border border-gray-800 p-0 align-middle">
                      <input
                        type="text"
                        readOnly={isReadOnly}
                        maxLength={LIMITS.conveyanceFieldMax}
                        aria-label={`Row ${idx + 1} By`}
                        value={row.transportBy}
                        onChange={(e) => updateRowField(row.id, 'transportBy', e.target.value)}
                        onPaste={(e) => handleCellPaste(e, idx)}
                        className="w-full px-2 py-2 bg-transparent text-gray-900 focus:outline-none focus:bg-emerald-50"
                      />
                    </td>
                    <td className="border border-gray-800 p-0 align-middle">
                      <input
                        type="text"
                        readOnly={isReadOnly}
                        maxLength={LIMITS.conveyancePurposeMax}
                        aria-label={`Row ${idx + 1} Purpose`}
                        value={row.purpose}
                        onChange={(e) => updateRowField(row.id, 'purpose', e.target.value)}
                        onPaste={(e) => handleCellPaste(e, idx)}
                        className="w-full px-2 py-2 bg-transparent text-gray-900 focus:outline-none focus:bg-emerald-50"
                      />
                    </td>
                    <td
                      className={`border border-gray-800 p-0 align-middle ${
                        !row.valid ? 'bg-red-100' : ''
                      }`}
                    >
                      <input
                        type="text"
                        inputMode="decimal"
                        readOnly={isReadOnly}
                        aria-label={`Row ${idx + 1} Taka`}
                        value={row.amountRaw}
                        onChange={(e) => updateRowField(row.id, 'amountRaw', e.target.value)}
                        onPaste={(e) => handleCellPaste(e, idx)}
                        placeholder="0"
                        className={`w-full px-2 py-2 bg-transparent text-right tabular-nums focus:outline-none focus:bg-emerald-50 ${
                          !row.valid ? 'text-red-700 font-semibold' : 'text-gray-900 font-medium'
                        }`}
                      />
                    </td>
                    {!isReadOnly && (
                      <td className="print:hidden border border-gray-800 p-0 text-center align-middle">
                        <button
                          type="button"
                          onClick={() => removeRow(row.id)}
                          title={t.deleteExpense}
                          aria-label={`Delete row ${idx + 1}`}
                          className="w-8 h-8 inline-flex items-center justify-center text-gray-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}

                {/* Grand Total Row */}
                <tr className="bg-gray-100 font-bold text-gray-900">
                  <td
                    colSpan={5}
                    className="border border-gray-800 px-3 py-2.5 text-right uppercase tracking-wide"
                  >
                    {t.cbTotalLabel}
                  </td>
                  <td className="border border-gray-800 px-2 py-2.5 text-right tabular-nums text-sm">
                    {formatTakaCell(grandTotal, lang)}
                  </td>
                  {!isReadOnly && (
                    <td className="print:hidden border border-gray-800 bg-gray-100" />
                  )}
                </tr>

                {/* In Word (Bengali) Row */}
                <tr className="bg-white">
                  <td
                    colSpan={isReadOnly ? 6 : 7}
                    className="border border-gray-800 px-3 py-2.5 text-xs sm:text-sm"
                  >
                    <span className="font-bold text-gray-900 mr-2">{t.cbInWordLabel}:</span>
                    <span className="font-medium text-gray-900">{totalInWordsBn}</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {hasInvalidAmount && (
            <div className="print:hidden mt-3 px-3 py-2 rounded bg-red-50 border border-red-300 flex items-center gap-2 text-xs text-red-700">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{t.sheetInvalidNumber}</span>
            </div>
          )}

          {/* Bottom Add Row convenience button (hidden on print) */}
          {!isReadOnly && (
            <div className="print:hidden mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-600">
              <button
                type="button"
                onClick={handleAddRow}
                disabled={draft.rows.length >= LIMITS.conveyanceRowsMax}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-gray-300 bg-gray-50 hover:bg-gray-100 text-gray-800 font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {t.cbAddRow} ({draft.rows.length}/{LIMITS.conveyanceRowsMax})
              </button>
              <span className="text-[11px] text-gray-500">
                {lang === 'bn'
                  ? 'টিপস: সরাসরি টেবিলে Excel থেকে একাধিক সারি Ctrl+V করে পেস্ট করুন। বাংলা/ইংরেজি অঙ্ক সমর্থিত।'
                  : 'Tip: Press Ctrl+V inside any cell to paste multiple rows from Excel. Bengali & English numerals supported.'}
              </span>
            </div>
          )}

          {/* 4-Column Signature Footer */}
          <div className="print-avoid-break mt-14 sm:mt-16 grid grid-cols-2 sm:grid-cols-4 gap-6 sm:gap-8 text-center">
            {(
              [
                ['preparedBy', t.cbPreparedBy],
                ['checkedBy', t.cbCheckedBy],
                ['receivedBy', t.cbReceivedBy],
                ['approvedBy', t.cbApprovedBy],
              ] as const
            ).map(([field, label]) => (
              <div key={field} className="flex flex-col items-center">
                <input
                  type="text"
                  readOnly={isReadOnly}
                  maxLength={LIMITS.conveyanceNameMax}
                  aria-label={label}
                  value={activeSheet[field]}
                  onChange={(e) => updateHeader(field, e.target.value)}
                  placeholder={isReadOnly ? '' : t.cbSignatureHint}
                  className="w-full text-center text-xs sm:text-sm font-medium text-gray-900 placeholder:text-gray-300 bg-transparent focus:outline-none focus:bg-emerald-50/50 pb-1"
                />
                <div className="w-full border-t border-gray-800 pt-1.5 text-xs font-semibold text-gray-900">
                  {label}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Paste from Excel Modal */}
      {showPasteModal && (
        <div className="print:hidden fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70">
          <div className="w-full max-w-2xl bg-[#0D1B2A] border border-[#1E3249] rounded-xl overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-[#1E3249] flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-[#F1F5F9]">{t.cbPasteTitle}</h3>
                <p className="text-xs text-[#94A3B8] mt-0.5">{t.cbPasteSubtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowPasteModal(false)}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#122336] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="text-xs text-[#94A3B8]">
                <span className="font-semibold text-[#F1F5F9]">{t.cbPasteFormatHint}:</span>{' '}
                Date | From | To | By | Purpose | Taka
              </div>
              <textarea
                rows={7}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={`2026-12-25\tUttara\tMotijheel\tBus\tClient Meeting\t120\n২৫/১২/২০২৬ | ধানমন্ডি | গুলশান | সিএনজি | অফিস ভিজিট | ৩৫০`}
                className="w-full px-3 py-2.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-xs font-mono text-[#F1F5F9] placeholder:text-[#475569] focus:outline-none focus:border-[#10B981]"
              />
              {pastePreviewRows.length > 0 && (
                <div className="max-h-40 overflow-auto rounded-lg border border-[#1E3249]">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#07111F] text-[#94A3B8] sticky top-0">
                      <tr>
                        <th className="px-2.5 py-2">{t.cbDate}</th>
                        <th className="px-2.5 py-2">{t.cbColFrom}</th>
                        <th className="px-2.5 py-2">{t.cbColTo}</th>
                        <th className="px-2.5 py-2">{t.cbColBy}</th>
                        <th className="px-2.5 py-2">{t.cbColPurpose}</th>
                        <th className="px-2.5 py-2 text-right">{t.cbColTaka}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1E3249]">
                      {pastePreviewRows.map((p, i) => (
                        <tr key={i} className="text-[#F1F5F9]">
                          <td className="px-2.5 py-1.5 tabular-nums">{p.expenseDate}</td>
                          <td className="px-2.5 py-1.5">{p.fromLocation || '—'}</td>
                          <td className="px-2.5 py-1.5">{p.toLocation || '—'}</td>
                          <td className="px-2.5 py-1.5">{p.transportBy || '—'}</td>
                          <td className="px-2.5 py-1.5">{p.purpose || '—'}</td>
                          <td className="px-2.5 py-1.5 text-right tabular-nums text-[#10B981]">
                            {p.amount}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowPasteModal(false)}
                  className="px-4 py-2 rounded-lg border border-[#1E3249] text-xs font-medium text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                >
                  {t.cancel}
                </button>
                <button
                  type="button"
                  disabled={pastePreviewRows.length === 0}
                  onClick={() => {
                    applyParsedRows(pasteText);
                    setPasteText('');
                    setShowPasteModal(false);
                  }}
                  className="px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-50 text-xs font-semibold text-[#04130E] cursor-pointer"
                >
                  {t.sheetInsertRows} ({pastePreviewRows.length})
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Bill Inline Confirmation Modal */}
      {confirmDeleteBill && (
        <div className="print:hidden fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70">
          <div className="w-full max-w-sm bg-[#0D1B2A] border border-[#1E3249] rounded-xl p-5 space-y-4 shadow-2xl">
            <h3 className="text-base font-semibold text-[#F1F5F9]">{t.cbDeleteBill}</h3>
            <p className="text-sm text-[#94A3B8]">{t.cbDeleteBillConfirm}</p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDeleteBill(false)}
                className="px-4 py-2 rounded-lg border border-[#1E3249] text-xs font-medium text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
              >
                {t.cancel}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDeleteBill}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-60 text-xs font-semibold text-white cursor-pointer"
              >
                {deleting ? t.loading : t.confirmDelete}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
