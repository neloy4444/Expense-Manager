import type { UserSheetColumn } from './types';
import { isValidDateString, LIMITS, safeIdSegment } from './validation';

export interface ParsedSheetPasteRow {
  tempId: string;
  expenseDate: string;
  description: string;
  location: string;
  amounts: Record<string, string>; // columnId -> string value for editable input
  notes: string;
}

const BENGALI_DIGITS: Record<string, string> = {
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

function toAsciiDigits(value: string): string {
  return value.replace(/[০-৯]/g, (ch) => BENGALI_DIGITS[ch] ?? ch);
}

function parseDateCell(raw: string): string | null {
  const ascii = toAsciiDigits(raw).trim();
  if (!ascii) return null;

  const iso = ascii.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (iso) {
    const candidate = `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
    return isValidDateString(candidate) ? candidate : null;
  }

  const dmy = ascii.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmy) {
    const candidate = `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
    return isValidDateString(candidate) ? candidate : null;
  }

  return null;
}

function parseNumericCell(raw: string): string | null {
  const stripped = toAsciiDigits(raw)
    .replace(/৳|bdt|tk\.?|taka|টাকা/gi, '')
    .replace(/,/g, '')
    .trim();
  if (!stripped || stripped === '-' || stripped === '—') return '';
  if (!/^\d+(?:\.\d{1,2})?$/.test(stripped)) return null;
  const num = Number(stripped);
  if (!Number.isFinite(num) || num < 0 || num > LIMITS.amountMax) return null;
  return stripped;
}

/**
 * Parses pasted tabular lines (TSV from Excel/Google Sheets, pipe-delimited, or CSV)
 * directly into the user's custom spreadsheet columns.
 *
 * Column order expected (flexible if fewer cells are pasted):
 *   Date | Description | Location | <custom column 1> | <custom column 2> ... | Notes
 *
 * Preserves original text verbatim; Bengali digits are converted only for dates & amounts.
 */
export function parseSheetPasteText(
  rawText: string,
  columns: UserSheetColumn[],
  defaultDate: string,
): ParsedSheetPasteRow[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => line.trim().length > 0);

  if (lines.length === 0) return [];

  return lines.slice(0, 200).map((line) => {
    const delimiter = line.includes('\t')
      ? '\t'
      : line.includes('|')
        ? '|'
        : line.includes(',')
          ? ','
          : null;

    const cells = delimiter ? line.split(delimiter).map((c) => c.trim()) : [line.trim()];

    let expenseDate = defaultDate;
    let cursor = 0;

    const detectedDate = parseDateCell(cells[0] ?? '');
    if (detectedDate) {
      expenseDate = detectedDate;
      cursor = 1;
    }

    const amounts: Record<string, string> = {};
    for (const col of columns) {
      amounts[col.id] = '';
    }

    // If single free-form cell (no delimiter), put entire text in description
    if (!delimiter) {
      return {
        tempId: `tmp_${safeIdSegment()}`,
        expenseDate,
        description: cells[cursor]?.slice(0, LIMITS.descriptionMax) ?? '',
        location: '',
        amounts,
        notes: '',
      };
    }

    const remaining = cells.slice(cursor);
    const description = (remaining[0] ?? '').slice(0, LIMITS.descriptionMax);
    const location = (remaining[1] ?? '').slice(0, LIMITS.locationMax);

    // Map subsequent cells directly to user's custom columns in order
    let colCursor = 2;
    for (const col of columns) {
      const rawCell = remaining[colCursor];
      if (rawCell === undefined) break;
      const num = parseNumericCell(rawCell);
      if (num !== null) {
        amounts[col.id] = num;
      }
      colCursor += 1;
    }

    // Any extra trailing cell(s) go to notes
    const extraNotes =
      remaining.length > colCursor
        ? remaining.slice(colCursor).filter(Boolean).join(' | ')
        : '';

    return {
      tempId: `tmp_${safeIdSegment()}`,
      expenseDate,
      description,
      location,
      amounts,
      notes: extraNotes.slice(0, LIMITS.sheetNotesMax),
    };
  });
}
