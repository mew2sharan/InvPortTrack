import { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  BellPlus,
  Briefcase,
  Landmark,
  Layers,
  LineChart,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react';
import {
  AssetCategory,
  ConnectedSheet,
  FundHolding,
  FundPortfolioSummary,
  FundRecord,
  Holding,
  MarketQuote,
  PortfolioSummary,
} from '../types/portfolio';
import { convertAmount } from '../utils/fundMath';
import {
  formatCurrency,
  formatPercent,
  formatShares,
  formatSignedCurrency,
} from '../utils/portfolioMath';
import { FundPortfolioView } from './FundPortfolioView';

type HoldingsTab = 'all' | 'stocks' | 'mutual_funds' | 'etfs';
type SortKey = 'marketValue' | 'dayChangePercent' | 'totalReturnPercent' | 'weight' | 'ticker';
type HoldingKind = 'STOCK' | 'MUTUAL_FUND' | 'ETF';

interface UnifiedRow {
  id: string;
  kind: HoldingKind;
  ticker: string;
  name: string;
  currency: string;
  quantity: number;
  avgCost: number;
  currentPrice: number;
  dayChange: number;
  dayChangePercent: number;
  marketValue: number;
  marketValueSummary: number;
  totalReturn: number;
  totalReturnPercent: number;
  expenseRatio?: number;
  weight: number;
}

interface HoldingsViewProps {
  holdings: Holding[];
  summary: PortfolioSummary;
  mutualFunds: FundRecord[];
  mutualFundHoldings: FundHolding[];
  mutualFundSummary: FundPortfolioSummary;
  hasMutualFundsTab: boolean;
  mutualFundsTabName: string | null;
  etfs: FundRecord[];
  etfHoldings: FundHolding[];
  etfSummary: FundPortfolioSummary;
  hasEtfsTab: boolean;
  etfsTabName: string | null;
  quotes: Record<string, MarketQuote>;
  fxRatesToSek?: Record<string, number>;
  connectedSheet: ConnectedSheet | null;
  loading: boolean;
  darkMode: boolean;
  onInspectTicker: (ticker: string) => void;
  onOpenNewTrade: (ticker?: string) => void;
  onCreateAlertForTicker: (ticker: string) => void;
  onEnsureFundTab: (category: AssetCategory) => void;
  onOpenNewFundTrade: (category: AssetCategory, ticker?: string) => void;
  onEditFundRecord: (record: FundRecord) => void;
  onDeleteFundRecord: (record: FundRecord) => void;
  hasHoldingsTab?: boolean;
  holdingsTabName?: string | null;
  syncingHoldingsTab?: boolean;
  onSyncHoldingsTab?: () => void;
}

const KIND_LABELS: Record<HoldingKind, string> = {
  STOCK: 'Stock',
  MUTUAL_FUND: 'Mutual Fund',
  ETF: 'ETF',
};

const KIND_TEXT_STYLES: Record<HoldingKind, string> = {
  STOCK: 'text-blue-600 dark:text-blue-400',
  MUTUAL_FUND: 'text-violet-600 dark:text-violet-400',
  ETF: 'text-cyan-600 dark:text-cyan-400',
};

function getHeatmapClass(pct: number): string {
  if (pct >= 30) return 'bg-emerald-600 text-white dark:bg-emerald-600 dark:text-white shadow-xs';
  if (pct >= 15) return 'bg-emerald-500/25 text-emerald-800 dark:text-emerald-200 border border-emerald-500/40';
  if (pct >= 5) return 'bg-emerald-500/18 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30';
  if (pct > 0) return 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20';
  if (pct <= -30) return 'bg-rose-600 text-white dark:bg-rose-600 dark:text-white shadow-xs';
  if (pct <= -15) return 'bg-rose-500/25 text-rose-800 dark:text-rose-200 border border-rose-500/40';
  if (pct <= -5) return 'bg-rose-500/18 text-rose-700 dark:text-rose-300 border border-rose-500/30';
  if (pct < 0) return 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20';
  return 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700';
}

export function HoldingsView({
  holdings,
  summary,
  mutualFunds,
  mutualFundHoldings,
  mutualFundSummary,
  hasMutualFundsTab,
  mutualFundsTabName,
  etfs,
  etfHoldings,
  etfSummary,
  hasEtfsTab,
  etfsTabName,
  quotes,
  fxRatesToSek = { SEK: 1 },
  connectedSheet,
  loading,
  darkMode,
  onInspectTicker,
  onOpenNewTrade,
  onCreateAlertForTicker,
  onEnsureFundTab,
  onOpenNewFundTrade,
  onEditFundRecord,
  onDeleteFundRecord,
  hasHoldingsTab = false,
  holdingsTabName = null,
  syncingHoldingsTab = false,
  onSyncHoldingsTab,
}: HoldingsViewProps) {
  const [activeTab, setActiveTab] = useState<HoldingsTab>('all');
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('weight');
  const [sortAsc, setSortAsc] = useState(false);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortKey(key);
      setSortAsc(key === 'ticker');
    }
  };

  // Unified currency across all Stocks, Mutual Funds, and ETFs
  const combined = useMemo(() => {
    const currencySet = new Set<string>();
    holdings.forEach((h) => currencySet.add(h.currency.toUpperCase()));
    mutualFundHoldings.forEach((h) => currencySet.add(h.currency.toUpperCase()));
    etfHoldings.forEach((h) => currencySet.add(h.currency.toUpperCase()));

    const isMultiCurrency = currencySet.size > 1;
    const baseCurrency =
      currencySet.size === 1 ? Array.from(currencySet)[0] : summary.currency || 'SEK';
    const fx = fxRatesToSek;

    let stocksValue = 0;
    let mfValue = 0;
    let etfValue = 0;
    let totalCost = 0;
    let totalDayChange = 0;
    let totalPrevValue = 0;

    const rawRows: UnifiedRow[] = [];

    for (const h of holdings) {
      const valBase = convertAmount(h.marketValue, h.currency, baseCurrency, fx);
      const costBase = convertAmount(h.costBasis, h.currency, baseCurrency, fx);
      const dayBase = convertAmount(h.dayChange, h.currency, baseCurrency, fx);
      const prevBase = convertAmount(h.previousClose * h.shares, h.currency, baseCurrency, fx);
      stocksValue += valBase;
      totalCost += costBase;
      totalDayChange += dayBase;
      totalPrevValue += prevBase;
      rawRows.push({
        id: `STOCK:${h.ticker}`,
        kind: 'STOCK',
        ticker: h.ticker,
        name: h.name,
        currency: h.currency,
        quantity: h.shares,
        avgCost: h.avgCost,
        currentPrice: h.currentPrice,
        dayChange: h.dayChange,
        dayChangePercent: h.dayChangePercent,
        marketValue: h.marketValue,
        marketValueSummary: valBase,
        totalReturn: h.totalReturn,
        totalReturnPercent: h.totalReturnPercent,
        weight: 0,
      });
    }

    for (const h of mutualFundHoldings) {
      const valBase = convertAmount(h.marketValue, h.currency, baseCurrency, fx);
      const costBase = convertAmount(h.costBasis, h.currency, baseCurrency, fx);
      const dayBase = convertAmount(h.dayChange, h.currency, baseCurrency, fx);
      const prevBase = convertAmount(h.previousClose * h.units, h.currency, baseCurrency, fx);
      mfValue += valBase;
      totalCost += costBase;
      totalDayChange += dayBase;
      totalPrevValue += prevBase;
      rawRows.push({
        id: `MUTUAL_FUND:${h.ticker}`,
        kind: 'MUTUAL_FUND',
        ticker: h.ticker,
        name: h.name,
        currency: h.currency,
        quantity: h.units,
        avgCost: h.avgCost,
        currentPrice: h.currentPrice,
        dayChange: h.dayChange,
        dayChangePercent: h.dayChangePercent,
        marketValue: h.marketValue,
        marketValueSummary: valBase,
        totalReturn: h.totalReturn,
        totalReturnPercent: h.totalReturnPercent,
        expenseRatio: h.expenseRatio,
        weight: 0,
      });
    }

    for (const h of etfHoldings) {
      const valBase = convertAmount(h.marketValue, h.currency, baseCurrency, fx);
      const costBase = convertAmount(h.costBasis, h.currency, baseCurrency, fx);
      const dayBase = convertAmount(h.dayChange, h.currency, baseCurrency, fx);
      const prevBase = convertAmount(h.previousClose * h.units, h.currency, baseCurrency, fx);
      etfValue += valBase;
      totalCost += costBase;
      totalDayChange += dayBase;
      totalPrevValue += prevBase;
      rawRows.push({
        id: `ETF:${h.ticker}`,
        kind: 'ETF',
        ticker: h.ticker,
        name: h.name,
        currency: h.currency,
        quantity: h.units,
        avgCost: h.avgCost,
        currentPrice: h.currentPrice,
        dayChange: h.dayChange,
        dayChangePercent: h.dayChangePercent,
        marketValue: h.marketValue,
        marketValueSummary: valBase,
        totalReturn: h.totalReturn,
        totalReturnPercent: h.totalReturnPercent,
        expenseRatio: h.expenseRatio,
        weight: 0,
      });
    }

    const totalValue = stocksValue + mfValue + etfValue;
    const rows = rawRows.map((r) => ({
      ...r,
      weight: totalValue > 0 ? (r.marketValueSummary / totalValue) * 100 : 0,
    }));

    const unrealizedPnl = totalValue - totalCost;
    const unrealizedPnlPercent = totalCost > 0 ? (unrealizedPnl / totalCost) * 100 : 0;
    const dayChangePercent = totalPrevValue > 0 ? (totalDayChange / totalPrevValue) * 100 : 0;

    const stocksPct = totalValue > 0 ? (stocksValue / totalValue) * 100 : 0;
    const mfPct = totalValue > 0 ? (mfValue / totalValue) * 100 : 0;
    const etfPct = totalValue > 0 ? (etfValue / totalValue) * 100 : 0;

    return {
      rows,
      baseCurrency,
      isMultiCurrency,
      totalValue,
      totalCost,
      unrealizedPnl,
      unrealizedPnlPercent,
      totalDayChange,
      dayChangePercent,
      stocksValue,
      mfValue,
      etfValue,
      stocksPct,
      mfPct,
      etfPct,
      totalCount: rows.length,
    };
  }, [holdings, mutualFundHoldings, etfHoldings, summary.currency, fxRatesToSek]);

  const filteredUnified = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? combined.rows.filter(
          (r) =>
            r.ticker.toLowerCase().includes(q) ||
            r.name.toLowerCase().includes(q) ||
            KIND_LABELS[r.kind].toLowerCase().includes(q)
        )
      : combined.rows;

    return [...list].sort((a, b) => {
      const dir = sortAsc ? 1 : -1;
      if (sortKey === 'ticker') return a.ticker.localeCompare(b.ticker) * dir;
      if (sortKey === 'marketValue') return (a.marketValueSummary - b.marketValueSummary) * dir;
      return (a[sortKey] - b[sortKey]) * dir;
    });
  }, [combined.rows, search, sortKey, sortAsc]);

  const filteredStocks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? holdings.filter(
          (h) => h.ticker.toLowerCase().includes(q) || h.name.toLowerCase().includes(q)
        )
      : holdings;

    return [...list].sort((a, b) => {
      const dir = sortAsc ? 1 : -1;
      if (sortKey === 'ticker') return a.ticker.localeCompare(b.ticker) * dir;
      return (a[sortKey] - b[sortKey]) * dir;
    });
  }, [holdings, search, sortKey, sortAsc]);

  const tabs: { id: HoldingsTab; label: string; count: number; icon: typeof Briefcase }[] = [
    { id: 'all', label: 'All Holdings', count: combined.totalCount, icon: Briefcase },
    { id: 'stocks', label: 'Stocks', count: holdings.length, icon: LineChart },
    { id: 'mutual_funds', label: 'Mutual Funds', count: mutualFundHoldings.length, icon: Landmark },
    { id: 'etfs', label: 'ETFs', count: etfHoldings.length, icon: Layers },
  ];

  const pnlPos = combined.unrealizedPnl >= 0;
  const dayPos = combined.totalDayChange >= 0;

  return (
    <div className="space-y-6">
      {/* Sub-navigation bar inside Holdings */}
      <div className="flex flex-col gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
        <div
          className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-900"
          role="tablist"
          aria-label="Holdings asset class tabs"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-[#09090b] dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{tab.label}</span>
                <span className="font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-500">
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {(activeTab === 'all' || activeTab === 'stocks') && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenNewTrade()}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Log Stock
            </button>
            <button
              type="button"
              onClick={() => onOpenNewFundTrade('MUTUAL_FUND')}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-600 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-400 dark:hover:text-blue-400 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Mutual Fund
            </button>
            <button
              type="button"
              onClick={() => onOpenNewFundTrade('ETF')}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-600 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-400 dark:hover:text-blue-400 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              ETF
            </button>
            {connectedSheet && onSyncHoldingsTab && (
              <button
                type="button"
                onClick={onSyncHoldingsTab}
                disabled={syncingHoldingsTab || loading}
                title={`Update "${holdingsTabName || 'Holdings'}" tab in ${connectedSheet.title}`}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-600 hover:text-blue-600 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-400 dark:hover:text-blue-400 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingHoldingsTab ? 'animate-spin' : ''}`} />
                {hasHoldingsTab ? 'Sync Holdings Sheet' : 'Save Holdings Sheet'}
              </button>
            )}
          </div>
        )}
      </div>

      {/* ALL HOLDINGS UNIFIED TAB */}
      {activeTab === 'all' && (
        <div className="space-y-6">
          {/* Combined Portfolio KPI Strip */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Total Holdings Value
              </div>
              <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                {formatCurrency(combined.totalValue, combined.baseCurrency)}
              </div>
              <div className="mt-1 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                Invested: {formatCurrency(combined.totalCost, combined.baseCurrency)}
                {combined.isMultiCurrency ? ` · FX → ${combined.baseCurrency}` : ''}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Total Unrealized P&amp;L
              </div>
              <div
                className={`mt-2 font-mono text-2xl font-bold tabular-nums ${
                  pnlPos
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {formatSignedCurrency(combined.unrealizedPnl, combined.baseCurrency)}
              </div>
              <div
                className={`mt-1 font-mono text-[11px] font-medium tabular-nums ${
                  pnlPos
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {formatPercent(combined.unrealizedPnlPercent)} across {combined.totalCount} open
                position{combined.totalCount === 1 ? '' : 's'}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Combined Day Change
              </div>
              <div
                className={`mt-2 font-mono text-2xl font-bold tabular-nums ${
                  dayPos
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {formatSignedCurrency(combined.totalDayChange, combined.baseCurrency)}
              </div>
              <div
                className={`mt-1 font-mono text-[11px] font-medium tabular-nums ${
                  dayPos
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {dayPos ? '▲' : '▼'} {formatPercent(combined.dayChangePercent)} today
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Asset Class Mix
              </div>
              <div className="mt-3 flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                {combined.stocksPct > 0 && (
                  <div
                    className="h-full bg-blue-600"
                    style={{ width: `${combined.stocksPct}%` }}
                    title={`Stocks: ${combined.stocksPct.toFixed(1)}%`}
                  />
                )}
                {combined.mfPct > 0 && (
                  <div
                    className="h-full bg-violet-500"
                    style={{ width: `${combined.mfPct}%` }}
                    title={`Mutual Funds: ${combined.mfPct.toFixed(1)}%`}
                  />
                )}
                {combined.etfPct > 0 && (
                  <div
                    className="h-full bg-cyan-500"
                    style={{ width: `${combined.etfPct}%` }}
                    title={`ETFs: ${combined.etfPct.toFixed(1)}%`}
                  />
                )}
              </div>
              <div className="mt-2.5 grid grid-cols-3 gap-1 font-mono text-[11px] tabular-nums">
                <div>
                  <span className="inline-block h-2 w-2 rounded-xs bg-blue-600 mr-1" />
                  <span className="text-slate-500 dark:text-slate-400">Stk </span>
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {combined.stocksPct.toFixed(0)}%
                  </span>
                </div>
                <div>
                  <span className="inline-block h-2 w-2 rounded-xs bg-violet-500 mr-1" />
                  <span className="text-slate-500 dark:text-slate-400">MF </span>
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {combined.mfPct.toFixed(0)}%
                  </span>
                </div>
                <div>
                  <span className="inline-block h-2 w-2 rounded-xs bg-cyan-500 mr-1" />
                  <span className="text-slate-500 dark:text-slate-400">ETF </span>
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {combined.etfPct.toFixed(0)}%
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Unified Table */}
          <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#09090b]">
            <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  All Open Positions
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Stocks, Mutual Funds &amp; ETFs combined · Live valuation &amp; portfolio-wide
                  allocation weights
                </p>
              </div>
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search ticker, name, or type..."
                  className="w-60 rounded-md border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            {loading ? (
              <div className="divide-y divide-slate-100 p-5 dark:divide-slate-800">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="flex items-center justify-between py-3.5">
                    <div className="h-4 w-44 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                    <div className="h-4 w-24 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                    <div className="h-4 w-28 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                  </div>
                ))}
              </div>
            ) : filteredUnified.length === 0 ? (
              <div className="px-5 py-14 text-center">
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  {combined.rows.length === 0
                    ? 'Your portfolio has no open positions yet'
                    : 'No holdings match your search filter'}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {combined.rows.length === 0
                    ? 'Add a stock, mutual fund, or ETF to track your complete portfolio in one place.'
                    : 'Clear the search query to view all open positions.'}
                </p>
                {combined.rows.length === 0 && (
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenNewTrade()}
                      className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Stock
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenNewFundTrade('MUTUAL_FUND')}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Mutual Fund
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenNewFundTrade('ETF')}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add ETF
                    </button>
                  </div>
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
                      <th className="px-3 py-3 font-medium">Asset Type</th>
                      <th className="px-3 py-3 text-right font-medium">Units / Shares</th>
                      <th className="px-3 py-3 text-right font-medium">Avg Cost</th>
                      <th className="px-3 py-3 text-right font-medium">Last Price</th>
                      <th className="px-3 py-3 text-right font-medium">
                        <button
                          type="button"
                          onClick={() => toggleSort('dayChangePercent')}
                          className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                        >
                          Day P&amp;L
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
                          Total Return
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-3 py-3 text-right font-medium">ER %</th>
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
                      <th className="px-5 py-3 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredUnified.map((row) => {
                      const rowDayPos = row.dayChangePercent >= 0;
                      const heatmapClass = getHeatmapClass(row.totalReturnPercent);
                      return (
                        <tr
                          key={row.id}
                          onClick={() => onInspectTicker(row.ticker)}
                          className="cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50"
                        >
                          <td className="px-5 py-3.5">
                            <div className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                              {row.ticker}
                            </div>
                            <div className="max-w-[180px] truncate text-xs text-slate-500 dark:text-slate-400">
                              {row.name}
                            </div>
                          </td>
                          <td className="px-3 py-3.5">
                            <span
                              className={`font-mono text-[11px] font-semibold uppercase tracking-wide ${KIND_TEXT_STYLES[row.kind]}`}
                            >
                              {KIND_LABELS[row.kind]} · {row.currency}
                            </span>
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                            {formatShares(row.quantity)}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                            {formatCurrency(row.avgCost, row.currency)}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono text-xs font-medium tabular-nums text-slate-900 dark:text-white">
                            {formatCurrency(row.currentPrice, row.currency)}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono text-xs tabular-nums">
                            <div
                              className={
                                rowDayPos
                                  ? 'font-medium text-emerald-600 dark:text-emerald-400'
                                  : 'font-medium text-rose-600 dark:text-rose-400'
                              }
                            >
                              {rowDayPos ? '▲' : '▼'} {formatPercent(row.dayChangePercent)}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {formatSignedCurrency(row.dayChange, row.currency)}
                            </div>
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-white">
                            {formatCurrency(row.marketValue, row.currency)}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono text-xs tabular-nums">
                            <div className="inline-flex flex-col items-end gap-0.5">
                              <span
                                className={`inline-flex items-center rounded px-2 py-0.5 text-xs font-semibold ${heatmapClass}`}
                              >
                                {formatPercent(row.totalReturnPercent)}
                              </span>
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                {formatSignedCurrency(row.totalReturn, row.currency)}
                              </span>
                            </div>
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                            {row.expenseRatio && row.expenseRatio > 0
                              ? `${row.expenseRatio.toFixed(2)}%`
                              : '—'}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                            {row.weight.toFixed(1)}%
                          </td>
                          <td
                            className="px-5 py-3.5 text-right"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => onInspectTicker(row.ticker)}
                                title={`View ${row.ticker} chart`}
                                aria-label={`View ${row.ticker} chart`}
                                className="rounded p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-blue-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-blue-400"
                              >
                                <LineChart className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onCreateAlertForTicker(row.ticker)}
                                title={`Set price alert for ${row.ticker}`}
                                aria-label={`Set price alert for ${row.ticker}`}
                                className="rounded p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-amber-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-amber-400"
                              >
                                <BellPlus className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (row.kind === 'STOCK') onOpenNewTrade(row.ticker);
                                  else onOpenNewFundTrade(row.kind, row.ticker);
                                }}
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
        </div>
      )}

      {/* STOCKS SUB-TAB */}
      {activeTab === 'stocks' && (
        <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#09090b]">
          <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Open Stock Positions
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Weighted-average invested · Live market valuation · Performance heatmap
              </p>
            </div>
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
          ) : filteredStocks.length === 0 ? (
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
                        Day P&amp;L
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
                    <th className="px-5 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredStocks.map((h) => {
                    const stockDayPos = h.dayChangePercent >= 0;
                    const heatmapClass = getHeatmapClass(h.totalReturnPercent);
                    return (
                      <tr
                        key={h.ticker}
                        onClick={() => onInspectTicker(h.ticker)}
                        className="cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50"
                      >
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-1.5 font-mono text-xs">
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {h.ticker}
                            </span>
                            <span className="text-[10px] font-medium text-slate-400 dark:text-slate-500">
                              {h.currency}
                            </span>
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
                              stockDayPos
                                ? 'font-medium text-emerald-600 dark:text-emerald-400'
                                : 'font-medium text-rose-600 dark:text-rose-400'
                            }
                          >
                            {stockDayPos ? '▲' : '▼'} {formatPercent(h.dayChangePercent)}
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
      )}

      {/* MUTUAL FUNDS SUB-TAB */}
      {activeTab === 'mutual_funds' && (
        <FundPortfolioView
          category="MUTUAL_FUND"
          records={mutualFunds}
          holdings={mutualFundHoldings}
          summary={mutualFundSummary}
          quotes={quotes}
          loading={loading}
          darkMode={darkMode}
          connectedSheet={connectedSheet}
          hasTab={hasMutualFundsTab}
          tabName={mutualFundsTabName}
          onEnsureTab={() => onEnsureFundTab('MUTUAL_FUND')}
          onOpenNewTrade={(sym) => onOpenNewFundTrade('MUTUAL_FUND', sym)}
          onEditRecord={onEditFundRecord}
          onDeleteRecord={onDeleteFundRecord}
        />
      )}

      {/* ETFS SUB-TAB */}
      {activeTab === 'etfs' && (
        <FundPortfolioView
          category="ETF"
          records={etfs}
          holdings={etfHoldings}
          summary={etfSummary}
          quotes={quotes}
          loading={loading}
          darkMode={darkMode}
          connectedSheet={connectedSheet}
          hasTab={hasEtfsTab}
          tabName={etfsTabName}
          onEnsureTab={() => onEnsureFundTab('ETF')}
          onOpenNewTrade={(sym) => onOpenNewFundTrade('ETF', sym)}
          onEditRecord={onEditFundRecord}
          onDeleteRecord={onDeleteFundRecord}
        />
      )}
    </div>
  );
}
