import { isValidDateString, LIMITS, safeIdSegment } from './validation';

export interface ParsedBulkRow {
  rowKey: string;
  rawLine: string;
  expenseDate: string;
  description: string;
  location: string;
  category: string;
  amount: string; // Kept as string in editor so users can adjust freely before saving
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

/**
 * Converts Bengali digits to ASCII digits ONLY for numeric extraction.
 * Original text (description/location/rawLine) is always preserved verbatim.
 */
function toAsciiDigits(text: string): string {
  return text.replace(/[০-৯]/g, (ch) => BENGALI_DIGITS[ch] ?? ch);
}

function parseExactNumericAmount(raw: string): string | null {
  const ascii = toAsciiDigits(raw).replace(/,/g, '').trim();
  if (!ascii) return null;
  if (!/^\d+(?:\.\d{1,2})?$/.test(ascii)) return null;
  const num = Number(ascii);
  if (!Number.isFinite(num) || num <= 0 || num > LIMITS.amountMax) return null;
  return ascii;
}

function extractLeadingDate(line: string): { date: string | null; rest: string } {
  const trimmed = line.trim();
  const asciiStart = toAsciiDigits(trimmed);

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = asciiStart.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:\s+|[\t|,;-]+\s*)(.*)$/);
  if (isoMatch) {
    const candidate = `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
    if (isValidDateString(candidate)) {
      return { date: candidate, rest: trimmed.slice(trimmed.length - isoMatch[4].length).trim() };
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = asciiStart.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:\s+|[\t|,;-]+\s*)(.*)$/);
  if (dmyMatch) {
    const candidate = `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
    if (isValidDateString(candidate)) {
      return { date: candidate, rest: trimmed.slice(trimmed.length - dmyMatch[4].length).trim() };
    }
  }

  return { date: null, rest: trimmed };
}

function extractTrailingAmount(text: string): { amount: string; remaining: string } {
  const trimmed = text.trim();
  const ascii = toAsciiDigits(trimmed);

  // Match trailing currency marker + amount, e.g. "Dhanmondi to Motijheel 250 tk" or "- ৳২৫০.৫০"
  const match = ascii.match(
    /^(.*?)(?:[\s\-–—:=]+)?(?:৳|bdt|tk\.?|taka|টাকা)?\s*(\d+(?:,\d{3})*(?:\.\d{1,2})?)\s*(?:৳|bdt|tk\.?|taka|টাকা)?\.?$/i,
  );
  if (match && match[2]) {
    const parsed = parseExactNumericAmount(match[2]);
    const prefix = trimmed.slice(0, match[1].length).replace(/[\s\-–—:=]+$/, '').trim();
    if (parsed !== null && prefix.length > 0) {
      return { amount: parsed, remaining: prefix };
    }
  }

  // Pure standalone number
  const onlyNum = parseExactNumericAmount(ascii);
  if (onlyNum !== null) {
    return { amount: onlyNum, remaining: '' };
  }

  return { amount: '', remaining: trimmed };
}

/**
 * Conservatively splits pasted lines into editable expense rows while preserving
 * the exact original line (`rawLine`), locations, descriptions, and numeric fares.
 * Never substitutes locations, routes, descriptions, or fares with fixed values.
 */
export function parseBulkExpenseLines(
  rawText: string,
  options: {
    defaultDate: string;
    defaultCategory: string;
  },
): ParsedBulkRow[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  return lines.slice(0, 200).map((rawLine) => {
    const safeRaw = rawLine.slice(0, LIMITS.rawLineMax);
    let expenseDate = options.defaultDate;
    let description = '';
    let location = '';
    let category = options.defaultCategory;
    let amount = '';
    let notes = '';

    // Structured delimiter support: Tab or Pipe ("|")
    const delimiter = rawLine.includes('\t') ? '\t' : rawLine.includes('|') ? '|' : null;
    if (delimiter) {
      const parts = rawLine.split(delimiter).map((p) => p.trim());

      // Check if first column is a date
      let startIdx = 0;
      const firstDateCheck = extractLeadingDate(`${parts[0]} x`);
      if (firstDateCheck.date) {
        expenseDate = firstDateCheck.date;
        startIdx = 1;
      } else if (isValidDateString(toAsciiDigits(parts[0]))) {
        expenseDate = toAsciiDigits(parts[0]);
        startIdx = 1;
      }

      const rest = parts.slice(startIdx).filter((p) => p.length > 0);

      // Find the last column that parses as an exact positive number
      let amountIdx = -1;
      for (let i = rest.length - 1; i >= 0; i -= 1) {
        const cleaned = rest[i].replace(/^(?:৳|bdt|tk\.?|taka|টাকা)\s*/i, '').replace(/\s*(?:৳|bdt|tk\.?|taka|টাকা)$/i, '');
        const parsed = parseExactNumericAmount(cleaned);
        if (parsed !== null) {
          amount = parsed;
          amountIdx = i;
          break;
        }
      }

      const textCols = rest.filter((_, i) => i !== amountIdx);
      if (textCols.length === 1) {
        description = textCols[0];
      } else if (textCols.length === 2) {
        description = textCols[0];
        location = textCols[1];
      } else if (textCols.length >= 3) {
        description = textCols[0];
        location = textCols[1];
        category = textCols[2].slice(0, LIMITS.categoryMax) || options.defaultCategory;
        if (textCols.length >= 4) {
          notes = textCols.slice(3).join(' | ');
        }
      }

      return {
        rowKey: `row_${safeIdSegment()}`,
        rawLine: safeRaw,
        expenseDate,
        description: description.slice(0, LIMITS.descriptionMax),
        location: location.slice(0, LIMITS.locationMax),
        category: category.slice(0, LIMITS.categoryMax),
        amount,
        notes: notes.slice(0, LIMITS.expenseNotesMax),
      };
    }

    // Free-form line parsing: keep exact text & fare verbatim
    const { date, rest } = extractLeadingDate(rawLine);
    if (date) {
      expenseDate = date;
    }

    const { amount: foundAmount, remaining } = extractTrailingAmount(rest);
    amount = foundAmount;

    // Keep exact route/location text verbatim inside description (or also copy route
    // phrase if it naturally contains "to", "->", or "থেকে" without modifying any words).
    description = remaining.slice(0, LIMITS.descriptionMax);
    if (/\s+(?:->|→|to|থেকে)\s+/i.test(remaining)) {
      location = remaining.slice(0, LIMITS.locationMax);
    }

    return {
      rowKey: `row_${safeIdSegment()}`,
      rawLine: safeRaw,
      expenseDate,
      description,
      location,
      category: options.defaultCategory.slice(0, LIMITS.categoryMax),
      amount,
      notes,
    };
  });
}
