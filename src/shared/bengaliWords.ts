// Exact Bengali 0–99 lookup table (Bengali numbers 11–99 have unique lexical forms).
const BN_0_TO_99: readonly string[] = [
  'শূন্য',
  'এক',
  'দুই',
  'তিন',
  'চার',
  'পাঁচ',
  'ছয়',
  'সাত',
  'আট',
  'নয়',
  'দশ',
  'এগারো',
  'বারো',
  'তেরো',
  'চৌদ্দ',
  'পনেরো',
  'ষোলো',
  'সতেরো',
  'আঠারো',
  'উনিশ',
  'বিশ',
  'একুশ',
  'বাইশ',
  'তেইশ',
  'চব্বিশ',
  'পঁচিশ',
  'ছাব্বিশ',
  'সাতাশ',
  'আটাশ',
  'ঊনত্রিশ',
  'ত্রিশ',
  'একত্রিশ',
  'বত্রিশ',
  'তেত্রিশ',
  'চৌত্রিশ',
  'পঁয়ত্রিশ',
  'ছত্রিশ',
  'সাঁইত্রিশ',
  'আটত্রিশ',
  'ঊনচল্লিশ',
  'চল্লিশ',
  'একচল্লিশ',
  'বিয়াল্লিশ',
  'তেতাল্লিশ',
  'চুয়াল্লিশ',
  'পঁয়তাল্লিশ',
  'ছেচল্লিশ',
  'সাতচল্লিশ',
  'আটচল্লিশ',
  'ঊনপঞ্চাশ',
  'পঞ্চাশ',
  'একান্ন',
  'বায়ান্ন',
  'তিপ্পান্ন',
  'চুয়ান্ন',
  'পঞ্চান্ন',
  'ছাপ্পান্ন',
  'সাতান্ন',
  'আটান্ন',
  'ঊনষাট',
  'ষাট',
  'একষট্টি',
  'বাষট্টি',
  'তেষট্টি',
  'চৌষট্টি',
  'পঁয়ষট্টি',
  'ছেষট্টি',
  'সাতষট্টি',
  'আটষট্টি',
  'ঊনসত্তর',
  'সত্তর',
  'একাত্তর',
  'বাহাত্তর',
  'তিয়াত্তর',
  'চুয়াত্তর',
  'পঁচাত্তর',
  'ছিয়াত্তর',
  'সাতাত্তর',
  'আটাত্তর',
  'ঊনআশি',
  'আশি',
  'একাশি',
  'বিরাশি',
  'তিরাশি',
  'চুরাশি',
  'পঁচাশি',
  'ছিয়াশি',
  'সাতাশি',
  'আটাশি',
  'ঊননব্বই',
  'নব্বই',
  'একানব্বই',
  'বিরানব্বই',
  'তিরানব্বই',
  'চুরানব্বই',
  'পঁচানব্বই',
  'ছিয়ানব্বই',
  'সাতানব্বই',
  'আটানব্বই',
  'নিরানব্বই',
];

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'] as const;

export function toBengaliDigits(value: string | number): string {
  return String(value).replace(/\d/g, (d) => BN_DIGITS[Number(d)] ?? d);
}

function convertIntegerToBengali(n: number): string {
  if (n === 0) return '';
  const parts: string[] = [];

  // South Asian numbering system: কোটি (10^7), লক্ষ (10^5), হাজার (10^3), শত (10^2)
  const crore = Math.floor(n / 10_000_000);
  if (crore > 0) {
    parts.push(`${crore < 100 ? BN_0_TO_99[crore] : convertIntegerToBengali(crore)} কোটি`);
  }
  const remAfterCrore = n % 10_000_000;

  const lakh = Math.floor(remAfterCrore / 100_000);
  if (lakh > 0) {
    parts.push(`${BN_0_TO_99[lakh]} লক্ষ`);
  }
  const remAfterLakh = remAfterCrore % 100_000;

  const thousand = Math.floor(remAfterLakh / 1_000);
  if (thousand > 0) {
    parts.push(`${BN_0_TO_99[thousand]} হাজার`);
  }
  const remAfterThousand = remAfterLakh % 1_000;

  const hundred = Math.floor(remAfterThousand / 100);
  if (hundred > 0) {
    parts.push(`${BN_0_TO_99[hundred]} শত`);
  }
  const remainder = remAfterThousand % 100;

  if (remainder > 0) {
    parts.push(BN_0_TO_99[remainder]);
  }

  return parts.join(' ');
}

/**
 * Converts a BDT amount into formal Bengali currency words ending in "টাকা মাত্র".
 * Example: 2550.5 -> "দুই হাজার পাঁচ শত পঞ্চাশ টাকা পঞ্চাশ পয়সা মাত্র"
 */
export function numberToBengaliWords(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) {
    return 'শূন্য টাকা মাত্র';
  }

  const rounded = Math.round(amount * 100);
  const taka = Math.floor(rounded / 100);
  const paisa = rounded % 100;

  const parts: string[] = [];
  if (taka > 0) {
    parts.push(`${convertIntegerToBengali(taka)} টাকা`);
  } else {
    parts.push('শূন্য টাকা');
  }
  if (paisa > 0) {
    parts.push(`${BN_0_TO_99[paisa]} পয়সা`);
  }
  parts.push('মাত্র');

  return parts.join(' ').trim();
}
