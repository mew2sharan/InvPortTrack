import { useMemo, useState } from 'react';
import { ArrowUpDown, BellPlus, LineChart, Plus, Search } from 'lucide-react';
import { Holding } from '../types/portfolio';
import {
  formatCurrency,
  formatPercent,
  formatShares,
  formatSignedCurrency,
} from '../utils/portfolioMath';
import { Sparkline } from './Sparkline';

type SortKey = 'marketValue' | 'dayChangePercent' | 'totalReturnPercent' | 'weight' | 'ticker';

interface HoldingsViewProps {
  holdings: Holding[];
  loading: boolean;
  onInspectTicker: (ticker: string) => void;
  onOpenNewTrade: (ticker?: string) => void;
  onCreateAlertForTicker: (ticker: string) => void;
}

export function HoldingsView({
  holdings,
  loading,
  onInspectTicker,
  onOpenNewTrade,
  onCreateAlertForTicker,
}: HoldingsViewProps) {
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('marketValue');
  const [sortAsc, setSortAsc] = useState(false);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortKey(key);
      setSortAsc(key === 'ticker');
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? holdings.filter(
          (h) => h.ticker.toLowerCase().includes(q) || h.name.toLowerCase().includes(q)
        )
      : holdings;

    return [...list].sort((a, b) => {
      const dir = sortAsc ? 1 : -1;
      if (sortKey === 'ticker') {
        return a.ticker.localeCompare(b.ticker) * dir;
      }
      return (a[sortKey] - b[sortKey]) * dir;
    });
  }, [holdings, search, sortKey, sortAsc]);

  const getHeatmapClass = (pct: number) => {
    if (pct >= 30) return 'bg-emerald-600 text-white dark:bg-emerald-600 dark:text-white shadow-xs';
    if (pct >= 15) return 'bg-emerald-500/25 text-emerald-800 dark:text-emerald-200 border border-emerald-500/40';
    if (pct >= 5) return 'bg-emerald-500/18 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30';
    if (pct > 0) return 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20';
    if (pct <= -30) return 'bg-rose-600 text-white dark:bg-rose-600 dark:text-white shadow-xs';
    if (pct <= -15) return 'bg-rose-500/25 text-rose-800 dark:text-rose-200 border border-rose-500/40';
    if (pct <= -5) return 'bg-rose-500/18 text-rose-700 dark:text-rose-300 border border-rose-500/30';
    if (pct < 0) return 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20';
    return 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700';
  };

  return (
    <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111722]">
      <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Open Positions
            </h2>
            <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
              Performance Heatmap Active
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Weighted-average cost basis · Live market valuation · Color intensity indicates total return %
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ticker or name..."
              className="w-52 rounded-md border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
          <button
            type="button"
            onClick={() => onOpenNewTrade()}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            Log Buy / Sell
          </button>
        </div>
      </div>

      {loading ? (
        <div className="divide-y divide-slate-100 p-5 dark:divide-slate-800">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="flex items-center justify-between py-3.5">
              <div className="h-4 w-40 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
              <div className="h-4 w-24 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
              <div className="h-4 w-28 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="px-5 py-14 text-center">
          <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
            {holdings.length === 0
              ? 'Your portfolio currently has no open stock holdings'
              : 'No holdings match your search filter'}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {holdings.length === 0
              ? 'Log a buy transaction to start tracking live P&L, allocation weight, and automated price alerts.'
              : 'Try clearing the search query to see all open positions.'}
          </p>
          {holdings.length === 0 && (
            <button
              type="button"
              onClick={() => onOpenNewTrade()}
              className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700"
            >
              <Plus className="h-3.5 w-3.5" />
              Log First Buy Order
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="px-5 py-3 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('ticker')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                  >
                    Instrument
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-3 py-3 text-right font-medium">Shares</th>
                <th className="px-3 py-3 text-right font-medium">Avg Cost</th>
                <th className="px-3 py-3 text-right font-medium">Last Price</th>
                <th className="px-3 py-3 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('dayChangePercent')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                  >
                    Day P&L
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-3 py-3 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('marketValue')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                  >
                    Market Value
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-3 py-3 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('totalReturnPercent')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                  >
                    Total Return Heatmap
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-3 py-3 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('weight')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                  >
                    Weight
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="hidden xl:table-cell px-3 py-3 text-right font-medium">Sparkline</th>
                <th className="px-5 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.map((h) => {
                const dayPos = h.dayChangePercent >= 0;
                const retPos = h.totalReturnPercent >= 0;
                const heatmapClass = getHeatmapClass(h.totalReturnPercent);

                return (
                  <tr
                    key={h.ticker}
                    onClick={() => onInspectTicker(h.ticker)}
                    className="cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50"
                  >
                    <td className="px-5 py-3.5">
                      <div className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                        {h.ticker}
                      </div>
                      <div className="max-w-[170px] truncate text-xs text-slate-500 dark:text-slate-400">
                        {h.name}
                      </div>
                    </td>
                    <td className="px-3 py-3.5 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                      {formatShares(h.shares)}
                    </td>
                    <td className="px-3 py-3.5 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                      {formatCurrency(h.avgCost, h.currency)}
                    </td>
                    <td className="px-3 py-3.5 text-right font-mono text-xs font-medium tabular-nums text-slate-900 dark:text-white">
                      {formatCurrency(h.currentPrice, h.currency)}
                    </td>
                    <td className="px-3 py-3.5 text-right font-mono text-xs tabular-nums">
                      <div
                        className={
                          dayPos
                            ? 'font-medium text-emerald-600 dark:text-emerald-400'
                            : 'font-medium text-rose-600 dark:text-rose-400'
                        }
                      >
                        {dayPos ? '▲' : '▼'} {formatPercent(h.dayChangePercent)}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {formatSignedCurrency(h.dayChange, h.currency)}
                      </div>
                    </td>
                    <td className="px-3 py-3.5 text-right font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-white">
                      {formatCurrency(h.marketValue, h.currency)}
                    </td>
                    <td className="px-3 py-3.5 text-right font-mono text-xs tabular-nums">
                      <div className="inline-flex flex-col items-end gap-0.5">
                        <span
                          className={`inline-flex items-center rounded px-2 py-0.5 text-xs font-semibold ${heatmapClass}`}
                        >
                          {formatPercent(h.totalReturnPercent)}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatSignedCurrency(h.totalReturn, h.currency)}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-3.5 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                      {h.weight.toFixed(1)}%
                    </td>
                    <td className="hidden xl:table-cell px-3 py-3.5 text-right">
                      <div className="inline-flex justify-end">
                        <Sparkline points={h.sparkline} positive={dayPos} width={72} height={24} />
                      </div>
                    </td>
                    <td
                      className="px-5 py-3.5 text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onInspectTicker(h.ticker)}
                          title={`Open ${h.ticker} market chart`}
                          aria-label={`Open ${h.ticker} market chart`}
                          className="rounded p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-blue-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-blue-400"
                        >
                          <LineChart className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onCreateAlertForTicker(h.ticker)}
                          title={`Set price alert for ${h.ticker}`}
                          aria-label={`Set price alert for ${h.ticker}`}
                          className="rounded p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-amber-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-amber-400"
                        >
                          <BellPlus className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenNewTrade(h.ticker)}
                          className="rounded border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 transition-colors hover:border-blue-600 hover:text-blue-600 dark:border-slate-700 dark:text-slate-300 dark:hover:border-blue-400 dark:hover:text-blue-400 whitespace-nowrap shrink-0"
                        >
                          Trade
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
