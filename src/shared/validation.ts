// Exact patterns mirrored from firebase-blueprint.json and firestore.rules
export const ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
export const USERNAME_PATTERN = /^[a-z0-9._-]{3,40}$/;
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const LIMITS = {
  amountMin: 0.01,
  amountMax: 100_000_000,
  displayNameMax: 80,
  usernameMin: 3,
  usernameMax: 40,
  emailMax: 160,
  departmentMax: 80,
  userNotesMax: 300,
  categoryMax: 60,
  descriptionMax: 200,
  locationMax: 200,
  expenseNotesMax: 1000,
  rawLineMax: 500,
  sheetNotesMax: 500,
  sheetColumnsMax: 40,
  conveyanceRefMax: 60,
  conveyanceNameMax: 80,
  conveyanceFieldMax: 160,
  conveyancePurposeMax: 240,
  conveyanceRowsMax: 300,
  conveyanceWordsMax: 400,
  summaryMax: 300,
  changeDetailMax: 600,
  passwordMin: 8,
} as const;

export const SYNTHETIC_EMAIL_DOMAIN = 'expense-app.internal';

export function normalizeUsername(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, LIMITS.usernameMax);
}

export function identifierToEmail(identifier: string): string {
  const cleaned = identifier.trim().toLowerCase();
  if (cleaned.includes('@')) {
    return cleaned;
  }
  const normalized = normalizeUsername(cleaned);
  return `${normalized}@${SYNTHETIC_EMAIL_DOMAIN}`;
}

export function isValidExpenseCategory(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length >= 1 &&
    value.trim().length <= LIMITS.categoryMax
  );
}

export function isValidDateString(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function validateExpensePayload(input: {
  amount: unknown;
  expenseDate: unknown;
  category: unknown;
  description: unknown;
  location?: unknown;
  notes?: unknown;
  rawLine?: unknown;
}): { ok: boolean; errors: string[] } {
  const errors: string[] = [];

  const amountNum = typeof input.amount === 'number' ? input.amount : Number(input.amount);
  if (!Number.isFinite(amountNum) || amountNum <= 0 || amountNum > LIMITS.amountMax) {
    errors.push('Amount must be a positive number up to 100,000,000 BDT.');
  }

  if (typeof input.expenseDate !== 'string' || !isValidDateString(input.expenseDate)) {
    errors.push('Expense date must be a valid YYYY-MM-DD date.');
  }

  if (!isValidExpenseCategory(input.category)) {
    errors.push(`Category is required (max ${LIMITS.categoryMax} characters).`);
  }

  const desc = typeof input.description === 'string' ? input.description.trim() : '';
  if (desc.length < 1 || desc.length > LIMITS.descriptionMax) {
    errors.push(`Description is required (max ${LIMITS.descriptionMax} characters).`);
  }

  const loc = typeof input.location === 'string' ? input.location : '';
  if (loc.length > LIMITS.locationMax) {
    errors.push(`Location / route must be ${LIMITS.locationMax} characters or fewer.`);
  }

  const notes = typeof input.notes === 'string' ? input.notes : '';
  if (notes.length > LIMITS.expenseNotesMax) {
    errors.push(`Notes must be ${LIMITS.expenseNotesMax} characters or fewer.`);
  }

  const rawLine = typeof input.rawLine === 'string' ? input.rawLine : '';
  if (rawLine.length > LIMITS.rawLineMax) {
    errors.push(`Original pasted line must be ${LIMITS.rawLineMax} characters or fewer.`);
  }

  return { ok: errors.length === 0, errors };
}

export function computeSheetRowTotal(
  amounts: Record<string, number>,
  activeColumnIds?: string[],
): number {
  let total = 0;
  if (activeColumnIds) {
    for (const colId of activeColumnIds) {
      const val = amounts[colId];
      if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
        total += val;
      }
    }
  } else {
    for (const val of Object.values(amounts)) {
      if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
        total += val;
      }
    }
  }
  return Math.round(total * 100) / 100;
}

export function validateSheetRowPayload(input: {
  expenseDate: string;
  description: string;
  location: string;
  amounts: Record<string, number>;
  notes: string;
}): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!isValidDateString(input.expenseDate)) {
    errors.push('Date must be a valid YYYY-MM-DD date.');
  }
  if (input.description.length > LIMITS.descriptionMax) {
    errors.push(`Description must be ${LIMITS.descriptionMax} characters or fewer.`);
  }
  if (input.location.length > LIMITS.locationMax) {
    errors.push(`Location must be ${LIMITS.locationMax} characters or fewer.`);
  }
  if (input.notes.length > LIMITS.sheetNotesMax) {
    errors.push(`Notes must be ${LIMITS.sheetNotesMax} characters or fewer.`);
  }
  const entries = Object.entries(input.amounts);
  if (entries.length > LIMITS.sheetColumnsMax) {
    errors.push(`Maximum ${LIMITS.sheetColumnsMax} columns per row.`);
  }
  for (const [, val] of entries) {
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 0 || val > LIMITS.amountMax) {
      errors.push('Each column amount must be 0 or a positive number up to 100,000,000 BDT.');
      break;
    }
  }
  return { ok: errors.length === 0, errors };
}

export function computeConveyanceTotal(rows: { amount: number }[]): number {
  let total = 0;
  for (const row of rows) {
    if (typeof row.amount === 'number' && Number.isFinite(row.amount) && row.amount > 0) {
      total += row.amount;
    }
  }
  return Math.round(total * 100) / 100;
}

export function validateConveyanceBillPayload(input: {
  refNo: string;
  billDate: string;
  employeeName: string;
  designation: string;
  rows: {
    expenseDate: string;
    fromLocation: string;
    toLocation: string;
    transportBy: string;
    purpose: string;
    amount: number;
  }[];
  preparedBy: string;
  checkedBy: string;
  receivedBy: string;
  approvedBy: string;
}): { ok: boolean; errors: string[] } {
  const errors: string[] = [];

  if (input.refNo.length > LIMITS.conveyanceRefMax) {
    errors.push(`Ref. No. must be ${LIMITS.conveyanceRefMax} characters or fewer.`);
  }
  if (!isValidDateString(input.billDate)) {
    errors.push('Bill Date must be a valid YYYY-MM-DD date.');
  }
  if (input.employeeName.length > LIMITS.conveyanceNameMax) {
    errors.push(`Name must be ${LIMITS.conveyanceNameMax} characters or fewer.`);
  }
  if (input.designation.length > LIMITS.conveyanceNameMax) {
    errors.push(`Designation must be ${LIMITS.conveyanceNameMax} characters or fewer.`);
  }
  if (input.rows.length > LIMITS.conveyanceRowsMax) {
    errors.push(`Maximum ${LIMITS.conveyanceRowsMax} rows per Conveyance Bill sheet.`);
  }
  for (let i = 0; i < input.rows.length; i += 1) {
    const r = input.rows[i];
    if (!isValidDateString(r.expenseDate)) {
      errors.push(`Row ${i + 1}: Date must be a valid YYYY-MM-DD date.`);
      break;
    }
    if (r.fromLocation.length > LIMITS.conveyanceFieldMax || r.toLocation.length > LIMITS.conveyanceFieldMax) {
      errors.push(`Row ${i + 1}: From/To must be ${LIMITS.conveyanceFieldMax} characters or fewer.`);
      break;
    }
    if (r.transportBy.length > LIMITS.conveyanceFieldMax) {
      errors.push(`Row ${i + 1}: By field must be ${LIMITS.conveyanceFieldMax} characters or fewer.`);
      break;
    }
    if (r.purpose.length > LIMITS.conveyancePurposeMax) {
      errors.push(`Row ${i + 1}: Purpose must be ${LIMITS.conveyancePurposeMax} characters or fewer.`);
      break;
    }
    if (typeof r.amount !== 'number' || !Number.isFinite(r.amount) || r.amount < 0 || r.amount > LIMITS.amountMax) {
      errors.push(`Row ${i + 1}: Taka amount must be 0 or a positive number up to 100,000,000 BDT.`);
      break;
    }
  }
  const sigFields = [
    ['Prepared By', input.preparedBy],
    ['Checked By', input.checkedBy],
    ['Received By', input.receivedBy],
    ['Approved By', input.approvedBy],
  ] as const;
  for (const [label, val] of sigFields) {
    if (val.length > LIMITS.conveyanceNameMax) {
      errors.push(`${label} must be ${LIMITS.conveyanceNameMax} characters or fewer.`);
    }
  }

  return { ok: errors.length === 0, errors };
}

export function validateNewUserInput(input: {
  displayName: string;
  username: string;
  email: string;
  password: string;
  department?: string;
  notes?: string;
}): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const name = input.displayName.trim();
  const uname = input.username.trim().toLowerCase();
  const email = input.email.trim().toLowerCase();

  if (name.length < 1 || name.length > LIMITS.displayNameMax) {
    errors.push(`Full name is required (max ${LIMITS.displayNameMax} characters).`);
  }
  if (!USERNAME_PATTERN.test(uname)) {
    errors.push('Username must be 3-40 chars (lowercase letters, numbers, ., _, -).');
  }
  if (!EMAIL_PATTERN.test(email) || email.length > LIMITS.emailMax) {
    errors.push('Please enter a valid email address.');
  }
  if (input.password.length < LIMITS.passwordMin) {
    errors.push(`Password must be at least ${LIMITS.passwordMin} characters.`);
  }
  if ((input.department ?? '').length > LIMITS.departmentMax) {
    errors.push(`Department must be ${LIMITS.departmentMax} characters or fewer.`);
  }
  if ((input.notes ?? '').length > LIMITS.userNotesMax) {
    errors.push(`Notes must be ${LIMITS.userNotesMax} characters or fewer.`);
  }
  return { ok: errors.length === 0, errors };
}

export function sanitizeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  const trimmed = str.replace(/\r?\n/g, ' ');
  const neutralized = /^[=+\-@\t\r]/.test(trimmed) ? `'${trimmed}` : trimmed;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function safeIdSegment(): string {
  const arr = new Uint8Array(12);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < arr.length; i += 1) {
      arr[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function formatBdt(amount: number, lang: 'en' | 'bn' = 'en'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const formatted = new Intl.NumberFormat(lang === 'bn' ? 'bn-BD' : 'en-BD', {
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(safe);
  return `৳ ${formatted}`;
}

export function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function currentMonthPrefix(): string {
  return todayIsoDate().slice(0, 7);
}

export function currentYearPrefix(): string {
  return todayIsoDate().slice(0, 4);
}

const BN_DIGIT_MAP: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

export function normalizeBengaliDigits(value: string): string {
  return value.replace(/[০-৯]/g, (ch) => BN_DIGIT_MAP[ch] ?? ch);
}

/**
 * Parses a numeric cell string accepting English or Bengali digits, commas,
 * and optional BDT/৳/টাকা markers. Returns null if invalid, 0 if blank.
 */
export function parseFlexibleNumber(raw: string | undefined): number | null {
  if (!raw) return 0;
  const cleaned = normalizeBengaliDigits(raw)
    .replace(/৳|bdt|tk\.?|taka|টাকা/gi, '')
    .replace(/,/g, '')
    .trim();
  if (!cleaned || cleaned === '-' || cleaned === '—') return 0;
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0 || num > LIMITS.amountMax) return null;
  return Math.round(num * 100) / 100;
}

