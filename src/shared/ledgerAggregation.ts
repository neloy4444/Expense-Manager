import type {
  ConveyanceBill,
  ConveyanceRow,
  Expense,
  SheetRow,
  UserSheetColumn,
} from './types';
import { safeIdSegment, LIMITS } from './validation';

export interface UnifiedLedgerEntry {
  id: string;
  source: 'conveyance' | 'sheet' | 'legacy';
  ownerId: string;
  ownerName: string;
  ownerUsername: string;
  expenseDate: string; // YYYY-MM-DD
  description: string;
  location: string;
  amount: number;
  notes: string;
  /** Breakdown by transport/column/category label for charts and reports */
  breakdown: { label: string; amount: number }[];
}

export function buildMigrationKey(row: {
  ownerId: string;
  expenseDate: string;
  description: string;
  amount: number;
}): string {
  return `${row.ownerId}|${row.expenseDate}|${row.description.trim().toLowerCase()}|${Math.round(row.amount * 100)}`;
}

function buildRouteLocation(fromLocation: string, toLocation: string): string {
  const from = fromLocation.trim();
  const to = toLocation.trim();
  if (from && to) return `${from} → ${to}`;
  return from || to;
}

/**
 * Builds a unified read-only feed combining Conveyance Bills (/conveyanceBills),
 * unmigrated spreadsheet rows (/sheetRows), and unmigrated legacy /expenses records
 * so Overview & Reports always reflect 100% of every user's financial history without
 * double-counting.
 */
export function buildUnifiedLedger(
  sheetRows: SheetRow[],
  legacyExpenses: Expense[],
  columnLabelById: Map<string, string>,
  conveyanceBills: ConveyanceBill[] = [],
): UnifiedLedgerEntry[] {
  const entries: UnifiedLedgerEntry[] = [];
  const seenKeys = new Set<string>();

  // 1. Primary source: Conveyance Bills (/conveyanceBills)
  for (const bill of conveyanceBills) {
    for (const row of bill.rows ?? []) {
      const amount = Math.round((row.amount ?? 0) * 100) / 100;
      if (!Number.isFinite(amount) || amount <= 0) continue;

      const location = buildRouteLocation(row.fromLocation ?? '', row.toLocation ?? '');
      const description =
        row.purpose?.trim() ||
        location ||
        row.transportBy?.trim() ||
        bill.refNo ||
        row.expenseDate;
      const transportLabel = row.transportBy?.trim() || 'Conveyance';

      seenKeys.add(
        buildMigrationKey({
          ownerId: bill.ownerId,
          expenseDate: row.expenseDate,
          description,
          amount,
        }),
      );
      if (row.purpose?.trim()) {
        seenKeys.add(
          buildMigrationKey({
            ownerId: bill.ownerId,
            expenseDate: row.expenseDate,
            description: row.purpose.trim(),
            amount,
          }),
        );
      }

      entries.push({
        id: `${bill.id}:${row.id}`,
        source: 'conveyance',
        ownerId: bill.ownerId,
        ownerName: bill.ownerName,
        ownerUsername: bill.ownerUsername,
        expenseDate: row.expenseDate,
        description,
        location,
        amount,
        notes: bill.refNo ? `Ref: ${bill.refNo}` : '',
        breakdown: [{ label: transportLabel, amount }],
      });
    }
  }

  // 2. Preserved spreadsheet rows (/sheetRows) not yet copied into a Conveyance Bill
  const sheetFingerprintSet = new Set<string>();
  for (const row of sheetRows) {
    const rowAmount = Math.round((row.rowTotal ?? 0) * 100) / 100;
    const desc = row.description || row.expenseDate;
    const key = buildMigrationKey({
      ownerId: row.ownerId,
      expenseDate: row.expenseDate,
      description: desc,
      amount: rowAmount,
    });
    sheetFingerprintSet.add(key);

    if (seenKeys.has(key)) {
      continue;
    }

    const breakdown: { label: string; amount: number }[] = [];
    for (const [colId, rawVal] of Object.entries(row.amounts ?? {})) {
      if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal > 0) {
        const label = columnLabelById.get(colId) ?? 'Expense';
        breakdown.push({ label, amount: Math.round(rawVal * 100) / 100 });
      }
    }
    if (breakdown.length === 0 && rowAmount > 0) {
      breakdown.push({ label: 'Expense', amount: rowAmount });
    }

    entries.push({
      id: row.id,
      source: 'sheet',
      ownerId: row.ownerId,
      ownerName: row.ownerName,
      ownerUsername: row.ownerUsername,
      expenseDate: row.expenseDate,
      description: desc,
      location: row.location ?? '',
      amount: rowAmount,
      notes: row.notes ?? '',
      breakdown,
    });
  }

  // 3. Preserved legacy /expenses records not yet in Conveyance Bills or /sheetRows
  for (const exp of legacyExpenses) {
    const key = buildMigrationKey({
      ownerId: exp.ownerId,
      expenseDate: exp.expenseDate,
      description: exp.description,
      amount: exp.amount,
    });
    if (seenKeys.has(key) || sheetFingerprintSet.has(key)) {
      continue;
    }
    entries.push({
      id: exp.id,
      source: 'legacy',
      ownerId: exp.ownerId,
      ownerName: exp.ownerName,
      ownerUsername: exp.ownerUsername,
      expenseDate: exp.expenseDate,
      description: exp.description,
      location: exp.location ?? '',
      amount: Math.round(exp.amount * 100) / 100,
      notes: exp.notes ?? '',
      breakdown: [{ label: exp.category, amount: Math.round(exp.amount * 100) / 100 }],
    });
  }

  entries.sort((a, b) => b.expenseDate.localeCompare(a.expenseDate));
  return entries;
}

export function findUnmigratedLegacyExpenses(
  legacyExpenses: Expense[],
  sheetRows: SheetRow[],
  ownerId: string,
): Expense[] {
  const existingKeys = new Set(
    sheetRows
      .filter((r) => r.ownerId === ownerId)
      .map((r) =>
        buildMigrationKey({
          ownerId: r.ownerId,
          expenseDate: r.expenseDate,
          description: r.description,
          amount: r.rowTotal,
        }),
      ),
  );
  return legacyExpenses.filter(
    (exp) =>
      exp.ownerId === ownerId &&
      !existingKeys.has(
        buildMigrationKey({
          ownerId: exp.ownerId,
          expenseDate: exp.expenseDate,
          description: exp.description,
          amount: exp.amount,
        }),
      ),
  );
}

/**
 * Splits a free-form route string like "Dhanmondi to Motijheel" or "ঢাকা -> চট্টগ্রাম"
 * into best-effort From / To fields while preserving original text verbatim.
 */
function splitRouteText(raw: string): { from: string; to: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { from: '', to: '' };
  const match = trimmed.split(/\s*(?:→|->|to|থেকে|-)\s*/i);
  if (match.length >= 2) {
    return {
      from: match[0].trim().slice(0, LIMITS.conveyanceFieldMax),
      to: match.slice(1).join(' - ').trim().slice(0, LIMITS.conveyanceFieldMax),
    };
  }
  return { from: trimmed.slice(0, LIMITS.conveyanceFieldMax), to: '' };
}

/**
 * Finds preserved /sheetRows and /expenses owned by `ownerId` that have not yet been
 * copied into any Conveyance Bill, converting them non-destructively to ConveyanceRow items.
 */
export function findUnmigratedRecordsForConveyance(
  sheetRows: SheetRow[],
  legacyExpenses: Expense[],
  conveyanceBills: ConveyanceBill[],
  ownerId: string,
): { sheetCount: number; legacyCount: number; rows: ConveyanceRow[] } {
  const existingBillKeys = new Set<string>();
  for (const bill of conveyanceBills) {
    if (bill.ownerId !== ownerId) continue;
    for (const r of bill.rows ?? []) {
      const route = buildRouteLocation(r.fromLocation ?? '', r.toLocation ?? '');
      const desc = r.purpose?.trim() || route || r.transportBy?.trim() || r.expenseDate;
      existingBillKeys.add(
        buildMigrationKey({
          ownerId,
          expenseDate: r.expenseDate,
          description: desc,
          amount: r.amount,
        }),
      );
      if (r.purpose?.trim()) {
        existingBillKeys.add(
          buildMigrationKey({
            ownerId,
            expenseDate: r.expenseDate,
            description: r.purpose.trim(),
            amount: r.amount,
          }),
        );
      }
    }
  }

  const sheetFingerprints = new Set<string>();
  const rows: ConveyanceRow[] = [];
  let sheetCount = 0;
  let legacyCount = 0;

  for (const sr of sheetRows) {
    if (sr.ownerId !== ownerId) continue;
    const amt = Math.round((sr.rowTotal ?? 0) * 100) / 100;
    if (amt <= 0) continue;
    const desc = (sr.description || sr.expenseDate).trim();
    const key = buildMigrationKey({
      ownerId,
      expenseDate: sr.expenseDate,
      description: desc,
      amount: amt,
    });
    sheetFingerprints.add(key);
    if (existingBillKeys.has(key)) continue;

    const { from, to } = splitRouteText(sr.location ?? '');
    rows.push({
      id: `crow_${safeIdSegment()}`,
      expenseDate: sr.expenseDate,
      fromLocation: from,
      toLocation: to,
      transportBy: '',
      purpose: desc.slice(0, LIMITS.conveyancePurposeMax),
      amount: amt,
    });
    sheetCount += 1;
  }

  for (const exp of legacyExpenses) {
    if (exp.ownerId !== ownerId) continue;
    const amt = Math.round((exp.amount ?? 0) * 100) / 100;
    if (amt <= 0) continue;
    const key = buildMigrationKey({
      ownerId,
      expenseDate: exp.expenseDate,
      description: exp.description,
      amount: amt,
    });
    if (existingBillKeys.has(key) || sheetFingerprints.has(key)) continue;

    const { from, to } = splitRouteText(exp.location ?? '');
    rows.push({
      id: `crow_${safeIdSegment()}`,
      expenseDate: exp.expenseDate,
      fromLocation: from,
      toLocation: to,
      transportBy: (exp.category ?? '').slice(0, LIMITS.conveyanceFieldMax),
      purpose: exp.description.trim().slice(0, LIMITS.conveyancePurposeMax),
      amount: amt,
    });
    legacyCount += 1;
  }

  rows.sort((a, b) => a.expenseDate.localeCompare(b.expenseDate));
  return { sheetCount, legacyCount, rows };
}

export function mapLegacyCategoryToColumnId(
  category: string,
  columns: UserSheetColumn[],
): string | null {
  if (columns.length === 0) return null;
  const catLower = category.trim().toLowerCase();

  // Exact match
  const exact = columns.find((c) => c.label.trim().toLowerCase() === catLower);
  if (exact) return exact.id;

  // Semantic match to default columns (English or Bengali)
  const rules: { keywords: string[]; colKeywords: string[] }[] = [
    {
      keywords: ['food', 'dining', 'lunch', 'dinner', 'breakfast', 'meal', 'tea', 'snack', 'খাবার'],
      colKeywords: ['food', 'dining', 'খাবার'],
    },
    {
      keywords: ['transport', 'vehicle', 'bus', 'rickshaw', 'cng', 'uber', 'train', 'fare', 'travel', 'যাতায়াত', 'গাড়ি', 'বাস', 'ভাড়া'],
      colKeywords: ['vehicle', 'bus', 'transport', 'fare', 'গাড়ি', 'বাস', 'যাতায়াত'],
    },
    {
      keywords: ['hotel', 'rent', 'stay', 'room', 'housing', 'হোটেল', 'বাসস্থান', 'ভাড়া'],
      colKeywords: ['hotel', 'rent', 'stay', 'হোটেল'],
    },
  ];

  for (const rule of rules) {
    if (rule.keywords.some((k) => catLower.includes(k))) {
      const matched = columns.find((c) =>
        rule.colKeywords.some((ck) => c.label.toLowerCase().includes(ck)),
      );
      if (matched) return matched.id;
    }
  }

  // Fallback to "Other" / "অন্যান্য" column, or last column
  const otherCol = columns.find(
    (c) =>
      c.label.toLowerCase().includes('other') || c.label.includes('অন্যান্য'),
  );
  return (otherCol ?? columns[columns.length - 1]).id;
}
