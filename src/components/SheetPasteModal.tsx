import { useEffect, useState } from 'react';
import { AlertCircle, ArrowLeft, ClipboardPaste, X } from 'lucide-react';
import { TRANSLATIONS } from '../shared/i18n';
import {
  parseSheetPasteText,
  type ParsedSheetPasteRow,
} from '../shared/sheetParser';
import type { Language, UserSheetColumn } from '../shared/types';
import { formatBdt, todayIsoDate } from '../shared/validation';

interface SheetPasteModalProps {
  open: boolean;
  lang: Language;
  columns: UserSheetColumn[];
  onClose: () => void;
  onInsertRows: (rows: ParsedSheetPasteRow[]) => void;
}

export function SheetPasteModal({
  open,
  lang,
  columns,
  onClose,
  onInsertRows,
}: SheetPasteModalProps) {
  const t = TRANSLATIONS[lang];
  const [step, setStep] = useState<'paste' | 'preview'>('paste');
  const [rawText, setRawText] = useState('');
  const [defaultDate, setDefaultDate] = useState(todayIsoDate());
  const [preview, setPreview] = useState<ParsedSheetPasteRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep('paste');
    setRawText('');
    setDefaultDate(todayIsoDate());
    setPreview([]);
    setError(null);
  }, [open]);

  if (!open) return null;

  const formatHeaderHint = [
    t.dateCol,
    t.descriptionCol,
    t.locationCol,
    ...columns.map((c) => c.label),
    t.notesLabel,
  ].join(' | ');

  const sampleLine = [
    todayIsoDate(),
    lang === 'bn' ? 'অফিস ট্রিপ' : 'Client Visit',
    lang === 'bn' ? 'ঢাকা থেকে চট্টগ্রাম' : 'Dhaka to Chattogram',
    ...columns.map((_, idx) => String((idx + 1) * 150)),
  ].join(' | ');

  const handleParse = () => {
    setError(null);
    const parsed = parseSheetPasteText(rawText, columns, defaultDate || todayIsoDate());
    if (parsed.length === 0) {
      setError(
        lang === 'bn'
          ? 'অন্তত একটি রেকর্ড পেস্ট করুন।'
          : 'Paste at least one record line to continue.',
      );
      return;
    }
    setPreview(parsed);
    setStep('preview');
  };

  const handleConfirm = () => {
    if (preview.length === 0) return;
    onInsertRows(preview);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sheet-paste-modal-title"
    >
      <div className="w-full max-w-5xl max-h-[90vh] rounded-xl bg-[#0D1B2A] border border-[#1E3249] flex flex-col overflow-hidden">
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-[#1E3249] shrink-0">
          <div>
            <h2
              id="sheet-paste-modal-title"
              className="text-lg font-semibold text-[#F1F5F9]"
            >
              {t.sheetPasteTitle}
            </h2>
            <p className="text-xs text-[#7C8FA6] mt-0.5">{t.sheetPasteSubtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#122336] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 flex items-start gap-2 text-sm text-red-200">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {step === 'paste' ? (
            <div className="space-y-4">
              <div className="max-w-xs">
                <label
                  htmlFor="sheet-paste-date"
                  className="block text-xs font-medium text-[#94A3B8] mb-1.5"
                >
                  {t.bulkDefaultDate}
                </label>
                <input
                  id="sheet-paste-date"
                  type="date"
                  value={defaultDate}
                  onChange={(e) => setDefaultDate(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-[#10B981]"
                />
              </div>

              <div className="p-3 rounded-lg bg-[#07111F] border border-[#1E3249] text-xs text-[#94A3B8] space-y-1">
                <div className="font-medium text-[#CBD5E1]">{t.sheetPasteFormatHint}:</div>
                <div className="font-mono text-[11px] text-[#10B981] break-words">
                  {formatHeaderHint}
                </div>
              </div>

              <textarea
                rows={9}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder={sampleLine}
                className="w-full px-4 py-3 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm font-mono text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981] resize-y leading-relaxed"
              />
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setStep('paste')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#07111F] hover:bg-[#122336] border border-[#1E3249] text-xs font-medium text-[#CBD5E1] cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  {t.bulkBackBtn}
                </button>
                <span className="text-xs font-mono tabular-nums text-[#94A3B8]">
                  {preview.length} {t.sheetRowsCount}
                </span>
              </div>

              <div className="rounded-lg border border-[#1E3249] bg-[#07111F] overflow-x-auto">
                <table className="w-full min-w-[680px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#1E3249] bg-[#0D1B2A] text-[#7C8FA6]">
                      <th className="py-2.5 px-3 whitespace-nowrap">{t.dateCol}</th>
                      <th className="py-2.5 px-3">{t.descriptionCol}</th>
                      <th className="py-2.5 px-3">{t.locationCol}</th>
                      {columns.map((col) => (
                        <th key={col.id} className="py-2.5 px-3 text-right whitespace-nowrap">
                          {col.label}
                        </th>
                      ))}
                      <th className="py-2.5 px-3 text-right whitespace-nowrap text-[#10B981]">
                        {t.sheetRowTotal}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E3249]/70">
                    {preview.map((row) => {
                      const sum = columns.reduce((acc, col) => {
                        const n = Number(row.amounts[col.id]);
                        return Number.isFinite(n) && n > 0 ? acc + n : acc;
                      }, 0);
                      return (
                        <tr key={row.tempId}>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-[#94A3B8] whitespace-nowrap">
                            {row.expenseDate}
                          </td>
                          <td className="py-2.5 px-3 text-[#F1F5F9]">
                            {row.description || '—'}
                          </td>
                          <td className="py-2.5 px-3 text-[#94A3B8]">
                            {row.location || '—'}
                          </td>
                          {columns.map((col) => (
                            <td
                              key={col.id}
                              className="py-2.5 px-3 text-right font-mono tabular-nums text-[#CBD5E1] whitespace-nowrap"
                            >
                              {row.amounts[col.id] ? formatBdt(Number(row.amounts[col.id]), lang) : '—'}
                            </td>
                          ))}
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-[#10B981] whitespace-nowrap">
                            {formatBdt(sum, lang)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-[#1E3249] flex items-center justify-end gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-sm font-medium text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#122336] cursor-pointer"
          >
            {t.cancel}
          </button>
          {step === 'paste' ? (
            <button
              type="button"
              onClick={handleParse}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#04130E] text-sm font-semibold cursor-pointer"
            >
              <ClipboardPaste className="w-4 h-4" />
              {t.sheetPastePreview}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleConfirm}
              className="px-5 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#04130E] text-sm font-semibold cursor-pointer"
            >
              {t.sheetInsertRows} ({preview.length})
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
