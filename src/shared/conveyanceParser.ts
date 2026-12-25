import {
  isValidDateString,
  LIMITS,
  normalizeBengaliDigits,
  parseFlexibleNumber,
  todayIsoDate,
} from './validation';

export interface ParsedConveyanceRow {
  expenseDate: string;
  fromLocation: string;
  toLocation: string;
  transportBy: string;
  purpose: string;
  amount: number;
  amountRaw: string;
}

function normalizePastedDate(raw: string, fallback: string): string {
  const cleaned = normalizeBengaliDigits(raw).trim();
  if (!cleaned) return fallback;

  if (/^\d{4}-\d{2}-\d{2}$/.test(cleaned) && isValidDateString(cleaned)) {
    return cleaned;
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  const dmy = cleaned.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/);
  if (dmy) {
    const d = dmy[1].padStart(2, '0');
    const m = dmy[2].padStart(2, '0');
    const y = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    const iso = `${y}-${m}-${d}`;
    if (isValidDateString(iso)) return iso;
  }

  // YYYY/MM/DD
  const ymd = cleaned.match(/^(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})$/);
  if (ymd) {
    const y = ymd[1];
    const m = ymd[2].padStart(2, '0');
    const d = ymd[3].padStart(2, '0');
    const iso = `${y}-${m}-${d}`;
    if (isValidDateString(iso)) return iso;
  }

  return fallback;
}

function looksLikeDate(raw: string): boolean {
  const cleaned = normalizeBengaliDigits(raw).trim();
  return (
    /^\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2}$/.test(cleaned) ||
    /^\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}$/.test(cleaned)
  );
}

function isHeaderRow(cells: string[]): boolean {
  if (cells.length < 3) return false;
  const joined = cells.join(' ').toLowerCase();
  return (
    (joined.includes('date') || joined.includes('তারিখ')) &&
    (joined.includes('from') ||
      joined.includes('to') ||
      joined.includes('taka') ||
      joined.includes('amount') ||
      joined.includes('হতে') ||
      joined.includes('টাকা'))
  );
}

function splitLine(line: string): string[] {
  if (line.includes('\t')) {
    return line.split('\t').map((c) => c.trim());
  }
  if (line.includes('|')) {
    return line.split('|').map((c) => c.trim());
  }
  // CSV with simple quote awareness
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

/**
 * Parses Excel TSV, pipe-separated, or comma-separated lines into Conveyance Bill rows.
 * Column order: Date | From | To | By | Purpose | Taka
 * Preserves all user text and Bengali/English numerals verbatim.
 */
export function parseConveyancePaste(
  rawText: string,
  defaultDate = todayIsoDate(),
): ParsedConveyanceRow[] {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);

  const results: ParsedConveyanceRow[] = [];

  for (let idx = 0; idx < lines.length; idx += 1) {
    const cells = splitLine(lines[idx]);
    if (idx === 0 && isHeaderRow(cells)) {
      continue;
    }

    if (cells.length >= 6) {
      const amountParsed = parseFlexibleNumber(cells[5]);
      const amount = amountParsed ?? 0;
      results.push({
        expenseDate: normalizePastedDate(cells[0], defaultDate),
        fromLocation: cells[1].slice(0, LIMITS.conveyanceFieldMax),
        toLocation: cells[2].slice(0, LIMITS.conveyanceFieldMax),
        transportBy: cells[3].slice(0, LIMITS.conveyanceFieldMax),
        purpose: cells[4].slice(0, LIMITS.conveyancePurposeMax),
        amount,
        amountRaw: amount > 0 ? String(amount) : '',
      });
      continue;
    }

    if (cells.length === 5) {
      if (looksLikeDate(cells[0])) {
        // Date | From | To | By/Purpose | Taka
        const amountParsed = parseFlexibleNumber(cells[4]);
        const amount = amountParsed ?? 0;
        results.push({
          expenseDate: normalizePastedDate(cells[0], defaultDate),
          fromLocation: cells[1].slice(0, LIMITS.conveyanceFieldMax),
          toLocation: cells[2].slice(0, LIMITS.conveyanceFieldMax),
          transportBy: '',
          purpose: cells[3].slice(0, LIMITS.conveyancePurposeMax),
          amount,
          amountRaw: amount > 0 ? String(amount) : '',
        });
      } else {
        // From | To | By | Purpose | Taka
        const amountParsed = parseFlexibleNumber(cells[4]);
        const amount = amountParsed ?? 0;
        results.push({
          expenseDate: defaultDate,
          fromLocation: cells[0].slice(0, LIMITS.conveyanceFieldMax),
          toLocation: cells[1].slice(0, LIMITS.conveyanceFieldMax),
          transportBy: cells[2].slice(0, LIMITS.conveyanceFieldMax),
          purpose: cells[3].slice(0, LIMITS.conveyancePurposeMax),
          amount,
          amountRaw: amount > 0 ? String(amount) : '',
        });
      }
      continue;
    }

    // 2 to 4 columns: extract trailing numeric amount if present and keep text intact
    if (cells.length >= 2) {
      const hasLeadingDate = looksLikeDate(cells[0]);
      const expenseDate = hasLeadingDate
        ? normalizePastedDate(cells[0], defaultDate)
        : defaultDate;
      const body = hasLeadingDate ? cells.slice(1) : cells;
      const last = body[body.length - 1];
      const maybeAmount = parseFlexibleNumber(last);
      const amount = maybeAmount !== null && maybeAmount > 0 ? maybeAmount : 0;
      const textCells = maybeAmount !== null && maybeAmount > 0 ? body.slice(0, -1) : body;

      results.push({
        expenseDate,
        fromLocation: (textCells[0] ?? '').slice(0, LIMITS.conveyanceFieldMax),
        toLocation: (textCells[1] ?? '').slice(0, LIMITS.conveyanceFieldMax),
        transportBy: (textCells[2] ?? '').slice(0, LIMITS.conveyanceFieldMax),
        purpose: (textCells[3] ?? '').slice(0, LIMITS.conveyancePurposeMax),
        amount,
        amountRaw: amount > 0 ? String(amount) : '',
      });
      continue;
    }

    // Single free-form line: try trailing amount
    const single = lines[idx].trim();
    const trailingMatch = single.match(/^(.*?)\s+([০-৯\d,]+(?:\.[০-৯\d]{1,2})?)\s*(?:৳|bdt|tk\.?|taka|টাকা)?$/i);
    if (trailingMatch) {
      const parsed = parseFlexibleNumber(trailingMatch[2]);
      const amount = parsed ?? 0;
      results.push({
        expenseDate: defaultDate,
        fromLocation: '',
        toLocation: '',
        transportBy: '',
        purpose: trailingMatch[1].trim().slice(0, LIMITS.conveyancePurposeMax),
        amount,
        amountRaw: amount > 0 ? String(amount) : '',
      });
    } else {
      results.push({
        expenseDate: defaultDate,
        fromLocation: '',
        toLocation: '',
        transportBy: '',
        purpose: single.slice(0, LIMITS.conveyancePurposeMax),
        amount: 0,
        amountRaw: '',
      });
    }
  }

  return results;
}
