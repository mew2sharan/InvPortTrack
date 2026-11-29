import { useState } from 'react';
import { AlertTriangle, Check, X } from 'lucide-react';
import { ConfirmDialogState } from '../types/portfolio';

interface ConfirmModalProps {
  request: ConfirmDialogState | null;
  onClose: () => void;
}

export function ConfirmModal({ request, onClose }: ConfirmModalProps) {
  const [submitting, setSubmitting] = useState(false);

  if (!request) return null;

  const isDanger = request.variant === 'danger';

  const handleConfirm = async () => {
    setSubmitting(true);
    try {
      await request.onConfirm();
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
    >
      <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-[#111722]">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md border ${
                isDanger
                  ? 'border-rose-200 bg-rose-50 text-rose-600 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-400'
                  : 'border-blue-200 bg-blue-50 text-blue-600 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-400'
              }`}
            >
              {isDanger ? <AlertTriangle className="h-4 w-4" /> : <Check className="h-4 w-4" />}
            </div>
            <h2
              id="confirm-modal-title"
              className="font-display text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              {request.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close confirmation dialog"
            className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          {request.description}
        </p>

        {request.details && request.details.length > 0 && (
          <div className="mt-4 space-y-1.5 border-t border-b border-slate-200 py-3 dark:border-slate-800">
            {request.details.map((line, i) => (
              <div
                key={i}
                className="font-mono text-xs text-slate-700 tabular-nums dark:text-slate-300"
              >
                {line}
              </div>
            ))}
          </div>
        )}

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={submitting}
            className={`rounded-md px-4 py-2 text-sm font-medium text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 whitespace-nowrap shrink-0 ${
              isDanger
                ? 'bg-rose-600 hover:bg-rose-700 focus-visible:outline-rose-600'
                : 'bg-blue-600 hover:bg-blue-700 focus-visible:outline-blue-600'
            }`}
          >
            {submitting ? 'Applying to Google Sheet...' : request.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
