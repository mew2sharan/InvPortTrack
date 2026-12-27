import { useMemo, useState } from 'react';
import { Download, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { AvanzaCourtageClass, MarketQuote, Trade } from '../types/portfolio';
import {
  AVANZA_COURTAGE_CLASSES,
  calculateAvanzaFee,
  inferCurrencyFromTicker,
} from '../utils/avanzaFees';
import { formatCurrency, formatShares } from '../utils/portfolioMath';
import { getDisplayStockName } from '../utils/stockNameResolver';

interface TransactionsViewProps {
  trades: Trade[];
  quotes: Record<string, MarketQuote>;
  avanzaClass: AvanzaCourtageClass;
  loading: boolean;
  sheetTitle: string;
  tabName: string;
  onAddTrade: () => void;
  onEditTrade: (trade: Trade) => void;
  onDeleteTrade: (trade: Trade) => void;
}

export function TransactionsView({
  trades,
  quotes,
  avanzaClass,
  loading,
  sheetTitle,
  tabName,
  onAddTrade,
  onEditTrade,
  onDeleteTrade,
}: TransactionsViewProps) {
  const [search, setSearch] = useState('');
  const [sideFilter, setSideFilter] = useState<'ALL' | 'BUY' | 'SELL'>('ALL');

  const classLabel =
    AVANZA_COURTAGE_CLASSES.find((c) => c.id === avanzaClass)?.label || avanzaClass;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...trades]
      .filter((t) => {
        if (sideFilter !== 'ALL' && t.type !== sideFilter) return false;
        if (!q) return true;
        const displayName = getDisplayStockName(t, quotes, trades).toLowerCase();
        return (
          displayName.includes(q) ||
          t.ticker.toLowerCase().includes(q) ||
          t.notes.toLowerCase().includes(q) ||
          t.date.includes(q)
        );
      })
      .sort((a, b) => {
        const cmp = b.date.localeCompare(a.date);
        return cmp !== 0 ? cmp : b.rowIndex - a.rowIndex;
      });
  }, [trades, quotes, search, sideFilter]);

  const handleExportCsv = () => {
    const header = [
      'Date',
      'Stock Name',
      'Type',
      'Shares',
      'Price',
      'PriceSEK',
      'Currency',
      'PE',
      'RSI14',
      'AvanzaFee',
      'Notes',
      'Ticker',
    ];
    const lines = [
      header.join(','),
      ...filtered.map((t) => {
        const currency = t.currency || inferCurrencyFromTicker(t.ticker, quotes[t.ticker]?.currency);
        const fullName = getDisplayStockName(t, quotes, trades);
        const avanzaFee = calculateAvanzaFee({
          ticker: t.ticker,
          currency,
          shares: t.shares,
          price: t.price,
          courtageClass: avanzaClass,
        }).totalFee;

        return [
          t.date,
          `"${fullName.replace(/"/g, '""')}"`,
          t.type,
          t.shares,
          t.price,
          t.priceSek ?? (currency === 'SEK' ? t.price : ''),
          currency,
          t.pe ?? '',
          t.rsi14 ?? '',
          avanzaFee,
          `"${t.notes.replace(/"/g, '""')}"`,
          t.ticker,
        ].join(',');
      }),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sheetTitle.replace(/[^a-z0-9-_]/gi, '_')}_${tabName}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#09090b]">
      <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 lg:flex-row lg:items-center lg:justify-between dark:border-slate-800">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Buy & Sell Ledger
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Source: {sheetTitle} · Tab {tabName} · Local stock currency · Avanza {classLabel} automatic fees
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-0.5 rounded-md bg-slate-100 p-1 dark:bg-slate-900">
            {(['ALL', 'BUY', 'SELL'] as const).map((side) => (
              <button
                key={side}
                type="button"
                onClick={() => setSideFilter(side)}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  sideFilter === side
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {side === 'ALL' ? 'All' : side === 'BUY' ? 'Buys' : 'Sells'}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter ticker or note..."
              className="w-44 rounded-md border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            Download CSV
          </button>

          <button
            type="button"
            onClick={onAddTrade}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            Log Trade
          </button>
        </div>
      </div>

      {loading ? (
        <div className="divide-y divide-slate-100 p-5 dark:divide-slate-800">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="flex items-center justify-between py-3">
              <div className="h-4 w-32 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
              <div className="h-4 w-24 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
              <div className="h-4 w-28 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="px-5 py-14 text-center">
          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
            {trades.length === 0
              ? 'No transactions recorded in this worksheet tab'
              : 'No trades match the active filter'}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {trades.length === 0
              ? 'Add a buy or sell execution to append the first transaction row to your Google Sheet.'
              : 'Clear your search query or select "All" to view every row.'}
          </p>
          {trades.length === 0 && (
            <button
              type="button"
              onClick={onAddTrade}
              className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700"
            >
              <Plus className="h-3.5 w-3.5" />
              Log First Transaction
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="px-5 py-3 font-medium">Row</th>
                <th className="px-3 py-3 font-medium">Date</th>
                <th className="px-3 py-3 font-medium">Stock Name</th>
                <th className="px-3 py-3 font-medium">Side</th>
                <th className="px-3 py-3 text-right font-medium">Shares</th>
                <th className="px-3 py-3 text-right font-medium">Price (Orig)</th>
                <th className="px-3 py-3 text-right font-medium">Price (SEK)</th>
                <th className="px-3 py-3 text-right font-medium">P/E</th>
                <th className="px-3 py-3 text-right font-medium">RSI14</th>
                <th className="px-3 py-3 text-right font-medium">Avanza Fee</th>
                <th className="px-3 py-3 text-right font-medium">Net Value</th>
                <th className="px-3 py-3 font-medium">Notes</th>
                <th className="px-5 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {filtered.map((t) => {
                const isBuy = t.type === 'BUY';
                const fullName = getDisplayStockName(t, quotes, trades);
                const currency = t.currency || inferCurrencyFromTicker(t.ticker, quotes[t.ticker]?.currency);
                const feeBreakdown = calculateAvanzaFee({
                  ticker: t.ticker,
                  currency,
                  shares: t.shares,
                  price: t.price,
                  courtageClass: avanzaClass,
                });
                const gross = t.shares * t.price;
                const net = isBuy
                  ? gross + feeBreakdown.totalFee
                  : Math.max(0, gross - feeBreakdown.totalFee);
                return (
                  <tr
                    key={`${t.rowIndex}-${t.ticker}-${t.date}`}
                    className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                  >
                    <td className="px-5 py-3 font-mono text-xs tabular-nums text-slate-400">
                      #{t.rowIndex}
                    </td>
                    <td className="px-3 py-3 font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                      {t.date}
                    </td>
                    <td className="px-3 py-3">
                      <div className="max-w-[200px] truncate text-xs font-semibold text-slate-900 dark:text-white" title={fullName}>
                        {fullName}
                      </div>
                      <div className="font-mono text-[10px] text-slate-400">
                        {t.ticker} · {currency}
                      </div>
                    </td>
                    <td className="px-3 py-3 font-mono text-xs font-semibold">
                      <span
                        className={
                          isBuy
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }
                      >
                        {isBuy ? '▲ BUY' : '▼ SELL'}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                      {formatShares(t.shares)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                      {formatCurrency(t.price, currency)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                      {t.priceSek !== undefined
                        ? formatCurrency(t.priceSek, 'SEK')
                        : currency === 'SEK'
                          ? formatCurrency(t.price, 'SEK')
                          : '—'}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                      {typeof t.pe === 'number' ? t.pe.toFixed(2) : '—'}
                    </td>
                    <td
                      className={`px-3 py-3 text-right font-mono text-xs tabular-nums ${
                        typeof t.rsi14 !== 'number'
                          ? 'text-slate-500 dark:text-slate-400'
                          : t.rsi14 >= 70
                            ? 'font-semibold text-rose-600 dark:text-rose-400'
                            : t.rsi14 <= 30
                              ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {typeof t.rsi14 === 'number' ? t.rsi14.toFixed(1) : '—'}
                    </td>
                    <td
                      className="px-3 py-3 text-right font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400"
                      title={`Courtage ${formatCurrency(feeBreakdown.courtageFee, currency)}${
                        feeBreakdown.fxFee > 0
                          ? ` + FX ${formatCurrency(feeBreakdown.fxFee, currency)}`
                          : ''
                      }`}
                    >
                      {formatCurrency(feeBreakdown.totalFee, currency)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs font-medium tabular-nums text-slate-900 dark:text-white">
                      {formatCurrency(net, currency)}
                    </td>
                    <td className="max-w-[200px] truncate px-3 py-3 text-xs text-slate-500 dark:text-slate-400">
                      {t.notes || '—'}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onEditTrade(t)}
                          title={`Edit row #${t.rowIndex}`}
                          aria-label={`Edit row #${t.rowIndex}`}
                          className="rounded p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-blue-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-blue-400"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteTrade(t)}
                          title={`Delete row #${t.rowIndex}`}
                          aria-label={`Delete row #${t.rowIndex}`}
                          className="rounded p-1.5 text-slate-500 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-rose-950/50 dark:hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
