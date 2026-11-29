import { useEffect, useState } from 'react';
import { FilePlus2, X } from 'lucide-react';
import { DEFAULT_HEADERS } from '../services/googleSheets';

interface CreateSheetModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (title: string, tabName: string) => void;
}

export function CreateSheetModal({ open, onClose, onSubmit }: CreateSheetModalProps) {
  const [title, setTitle] = useState('Meridian Stock Portfolio');
  const [tabName, setTabName] = useState('Trades');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    const year = new Date().getFullYear();
    setTitle(`Stock Portfolio ${year}`);
    setTabName('Trades');
  }, [open]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    const cleanTab = tabName.trim();
    if (!cleanTitle) {
      setError('Enter a name for your new Google Sheet.');
      return;
    }
    if (!cleanTab) {
      setError('Enter a worksheet tab name (for example, Trades).');
      return;
    }
    onSubmit(cleanTitle, cleanTab);
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-sheet-modal-title"
    >
      <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-[#111722]">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-emerald-200 bg-emerald-50 text-emerald-600 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-400">
              <FilePlus2 className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="create-sheet-modal-title"
                className="font-display text-base font-semibold text-slate-900 dark:text-white"
              >
                Create New Google Sheet
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Creates a brand-new portfolio spreadsheet in your Google Drive
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close new sheet dialog"
            className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {error && (
            <div className="rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
              {error}
            </div>
          )}

          <div>
            <label
              htmlFor="new-sheet-title"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400"
            >
              Spreadsheet Name
            </label>
            <input
              id="new-sheet-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Stock Portfolio 2026"
              autoFocus
              className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="new-sheet-tab"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400"
            >
              Worksheet Tab Name
            </label>
            <input
              id="new-sheet-tab"
              type="text"
              value={tabName}
              onChange={(e) => setTabName(e.target.value)}
              placeholder="Trades"
              className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-3 dark:border-slate-800 dark:bg-slate-900/60">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Pre-configured Header Columns (Row 1 frozen)
            </div>
            <div className="mt-1.5 font-mono text-xs text-slate-700 dark:text-slate-300">
              {DEFAULT_HEADERS.join(' · ')}
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
            >
              Review & Create Sheet
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
