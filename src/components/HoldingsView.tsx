import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BellPlus,
  Briefcase,
  Check,
  Landmark,
  Layers,
  LineChart,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  X,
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
  WatchlistMetrics,
} from '../types/portfolio';
import { fetchWatchlistMetrics } from '../services/marketApi';
import { convertAmount } from '../utils/fundMath';
import {
  formatCurrency,
  formatPercent,
  formatShares,
  formatSignedCurrency,
  getRsi14HighlightClass,
} from '../utils/portfolioMath';
import { ColumnDef, useColumnOrder } from '../hooks/useColumnOrder';
import { ColumnOrderMenu } from './ColumnOrderMenu';
import { FundPortfolioView } from './FundPortfolioView';
import { HorizontalScrollTable } from './HorizontalScrollTable';

type HoldingsTab = 'all' | 'stocks' | 'mutual_funds' | 'etfs';
type SortKey =
  | 'marketValue'
  | 'dayChangePercent'
  | 'totalReturnPercent'
  | 'weight'
  | 'ticker'
  | 'analystTargetPrice'
  | 'analystUpside'
  | 'userTargetPrice'
  | 'sma50'
  | 'sma200'
  | 'rsi14';
type HoldingKind = 'STOCK' | 'MUTUAL_FUND' | 'ETF';

type AllHoldingsColId =
  | 'instrument'
  | 'assetType'
  | 'quantity'
  | 'avgCost'
  | 'currentPrice'
  | 'dayChangePercent'
  | 'marketValue'
  | 'totalReturnPercent'
  | 'expenseRatio'
  | 'analystTargetPrice'
  | 'analystUpside'
  | 'userTargetPrice'
  | 'sma50'
  | 'sma200'
  | 'rsi14'
  | 'weight'
  | 'actions';

const ALL_HOLDINGS_COLUMNS: ReadonlyArray<ColumnDef & { id: AllHoldingsColId }> = [
  { id: 'instrument', label: 'Instrument', align: 'left' },
  { id: 'assetType', label: 'Asset Type', align: 'left' },
  { id: 'quantity', label: 'Units / Shares', align: 'right' },
  { id: 'avgCost', label: 'Avg Cost', align: 'right' },
  { id: 'currentPrice', label: 'Last Price', align: 'right' },
  { id: 'dayChangePercent', label: 'Day P&L', align: 'right' },
  { id: 'marketValue', label: 'Market Value', align: 'right' },
  { id: 'totalReturnPercent', label: 'Total Return', align: 'right' },
  { id: 'expenseRatio', label: 'ER %', align: 'right' },
  { id: 'analystTargetPrice', label: 'Analyst Target', align: 'right' },
  { id: 'analystUpside', label: 'Analyst Upside', align: 'right' },
  { id: 'userTargetPrice', label: 'User Target', align: 'right' },
  { id: 'sma50', label: 'SMA50', align: 'right' },
  { id: 'sma200', label: 'SMA200', align: 'right' },
  { id: 'rsi14', label: 'RSI14', align: 'right' },
  { id: 'weight', label: 'Weight', align: 'right' },
  { id: 'actions', label: 'Actions', align: 'right' },
];

const ALL_HOLDINGS_DEFAULT_ORDER: readonly AllHoldingsColId[] = ALL_HOLDINGS_COLUMNS.map(
  (c) => c.id
);

type StockHoldingsColId =
  | 'instrument'
  | 'shares'
  | 'avgCost'
  | 'currentPrice'
  | 'dayChangePercent'
  | 'marketValue'
  | 'totalReturnPercent'
  | 'analystTargetPrice'
  | 'analystUpside'
  | 'userTargetPrice'
  | 'sma50'
  | 'sma200'
  | 'rsi14'
  | 'weight'
  | 'actions';

const STOCK_HOLDINGS_COLUMNS: ReadonlyArray<ColumnDef & { id: StockHoldingsColId }> = [
  { id: 'instrument', label: 'Instrument', align: 'left' },
  { id: 'shares', label: 'Shares', align: 'right' },
  { id: 'avgCost', label: 'Avg Cost', align: 'right' },
  { id: 'currentPrice', label: 'Last Price', align: 'right' },
  { id: 'dayChangePercent', label: 'Day P&L', align: 'right' },
  { id: 'marketValue', label: 'Market Value', align: 'right' },
  { id: 'totalReturnPercent', label: 'Total Return Heatmap', align: 'right' },
  { id: 'analystTargetPrice', label: 'Analyst Target', align: 'right' },
  { id: 'analystUpside', label: 'Analyst Upside', align: 'right' },
  { id: 'userTargetPrice', label: 'User Target', align: 'right' },
  { id: 'sma50', label: 'SMA50', align: 'right' },
  { id: 'sma200', label: 'SMA200', align: 'right' },
  { id: 'rsi14', label: 'RSI14', align: 'right' },
  { id: 'weight', label: 'Weight', align: 'right' },
  { id: 'actions', label: 'Actions', align: 'right' },
];

const STOCK_HOLDINGS_DEFAULT_ORDER: readonly StockHoldingsColId[] = STOCK_HOLDINGS_COLUMNS.map(
  (c) => c.id
);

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
  userTargets?: Record<string, number | null>;
  onUpdateUserTarget?: (ticker: string, target: number | null) => Promise<void> | void;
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
  userTargets = {},
  onUpdateUserTarget,
}: HoldingsViewProps) {
  const [activeTab, setActiveTab] = useState<HoldingsTab>('all');
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('weight');
  const [sortAsc, setSortAsc] = useState(false);

  const [metricsMap, setMetricsMap] = useState<Record<string, WatchlistMetrics>>({});
  const [loadingMetrics, setLoadingMetrics] = useState(false);
  const [editingTargetKey, setEditingTargetKey] = useState<string | null>(null);
  const [targetDraft, setTargetDraft] = useState('');
  const [savingTargetKey, setSavingTargetKey] = useState<string | null>(null);

  const metricsReqIdRef = useRef(0);
  const prevSymbolsRef = useRef<Set<string>>(new Set());

  const allCols = useColumnOrder('meridian_col_order_holdings_all_v1', ALL_HOLDINGS_DEFAULT_ORDER);
  const stockCols = useColumnOrder(
    'meridian_col_order_holdings_stocks_v1',
    STOCK_HOLDINGS_DEFAULT_ORDER
  );

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortKey(key);
      setSortAsc(key === 'ticker');
    }
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return <ArrowUpDown className="h-3 w-3 opacity-40" />;
    return sortDirIcon(sortAsc);
  };

  const sortDirIcon = (asc: boolean) =>
    asc ? (
      <ArrowUp className="h-3 w-3 text-blue-600 dark:text-blue-400" />
    ) : (
      <ArrowDown className="h-3 w-3 text-blue-600 dark:text-blue-400" />
    );

  const parseNumericTarget = (raw: string): number | null => {
    const trimmed = raw.trim().replace(',', '.');
    if (!trimmed) return null;
    const val = Number.parseFloat(trimmed);
    return Number.isFinite(val) && val >= 0 ? Number(val.toFixed(2)) : null;
  };

  const startEditTarget = (cellKey: string, currentVal: number | null) => {
    setEditingTargetKey(cellKey);
    setTargetDraft(
      typeof currentVal === 'number' && Number.isFinite(currentVal) ? String(currentVal) : ''
    );
  };

  const cancelEditTarget = () => {
    setEditingTargetKey(null);
    setTargetDraft('');
  };

  const saveEditTarget = async (cellKey: string, ticker: string, rawValue: string) => {
    if (!onUpdateUserTarget) return;
    setSavingTargetKey(cellKey);
    try {
      await onUpdateUserTarget(ticker, parseNumericTarget(rawValue));
      setEditingTargetKey(null);
      setTargetDraft('');
    } catch {
      // keep edit input open on save failure
    } finally {
      setSavingTargetKey((curr) => (curr === cellKey ? null : curr));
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

  const heldSymbolsKey = useMemo(
    () =>
      Array.from(
        new Set(
          [
            ...holdings.map((h) => h.ticker),
            ...mutualFundHoldings.map((h) => h.ticker),
            ...etfHoldings.map((h) => h.ticker),
          ]
            .map((t) => t.trim().toUpperCase())
            .filter(Boolean)
        )
      )
        .sort()
        .join(','),
    [holdings, mutualFundHoldings, etfHoldings]
  );

  const refreshMetrics = useCallback(
    async (forceLive = false) => {
      const symbols = heldSymbolsKey ? heldSymbolsKey.split(',').filter(Boolean) : [];
      if (symbols.length === 0) {
        setMetricsMap({});
        return;
      }
      const reqId = ++metricsReqIdRef.current;
      setLoadingMetrics(true);
      try {
        const res = await fetchWatchlistMetrics(symbols, { forceLive });
        if (reqId !== metricsReqIdRef.current) return;
        setMetricsMap((prev) => ({ ...prev, ...res.metrics }));
      } finally {
        if (reqId === metricsReqIdRef.current) {
          setLoadingMetrics(false);
        }
      }
    },
    [heldSymbolsKey]
  );

  useEffect(() => {
    const current = new Set(heldSymbolsKey ? heldSymbolsKey.split(',').filter(Boolean) : []);
    let hasNew = false;
    current.forEach((s) => {
      if (!prevSymbolsRef.current.has(s)) hasNew = true;
    });
    prevSymbolsRef.current = current;
    void refreshMetrics(hasNew);
  }, [heldSymbolsKey, refreshMetrics]);

  const compareNullableMetric = (
    av: number | null | undefined,
    bv: number | null | undefined,
    dir: number
  ): number => {
    const aNorm = typeof av === 'number' && Number.isFinite(av) ? av : null;
    const bNorm = typeof bv === 'number' && Number.isFinite(bv) ? bv : null;
    if (aNorm === null && bNorm === null) return 0;
    if (aNorm === null) return 1;
    if (bNorm === null) return -1;
    return (aNorm - bNorm) * dir;
  };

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
      if (sortKey === 'userTargetPrice') {
        return compareNullableMetric(
          userTargets[a.ticker.toUpperCase()],
          userTargets[b.ticker.toUpperCase()],
          dir
        );
      }
      if (sortKey === 'analystUpside') {
        const ma = metricsMap[a.ticker.toUpperCase()];
        const mb = metricsMap[b.ticker.toUpperCase()];
        const ap =
          ma?.analystTargetPrice != null && a.currentPrice > 0
            ? ((ma.analystTargetPrice - a.currentPrice) / a.currentPrice) * 100
            : null;
        const bp =
          mb?.analystTargetPrice != null && b.currentPrice > 0
            ? ((mb.analystTargetPrice - b.currentPrice) / b.currentPrice) * 100
            : null;
        return compareNullableMetric(ap, bp, dir);
      }
      if (
        sortKey === 'analystTargetPrice' ||
        sortKey === 'sma50' ||
        sortKey === 'sma200' ||
        sortKey === 'rsi14'
      ) {
        const ma = metricsMap[a.ticker.toUpperCase()];
        const mb = metricsMap[b.ticker.toUpperCase()];
        return compareNullableMetric(ma?.[sortKey], mb?.[sortKey], dir);
      }
      return (a[sortKey] - b[sortKey]) * dir;
    });
  }, [combined.rows, search, sortKey, sortAsc, metricsMap, userTargets]);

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
      if (sortKey === 'userTargetPrice') {
        return compareNullableMetric(
          userTargets[a.ticker.toUpperCase()],
          userTargets[b.ticker.toUpperCase()],
          dir
        );
      }
      if (sortKey === 'analystUpside') {
        const ma = metricsMap[a.ticker.toUpperCase()];
        const mb = metricsMap[b.ticker.toUpperCase()];
        const ap =
          ma?.analystTargetPrice != null && a.currentPrice > 0
            ? ((ma.analystTargetPrice - a.currentPrice) / a.currentPrice) * 100
            : null;
        const bp =
          mb?.analystTargetPrice != null && b.currentPrice > 0
            ? ((mb.analystTargetPrice - b.currentPrice) / b.currentPrice) * 100
            : null;
        return compareNullableMetric(ap, bp, dir);
      }
      if (
        sortKey === 'analystTargetPrice' ||
        sortKey === 'sma50' ||
        sortKey === 'sma200' ||
        sortKey === 'rsi14'
      ) {
        const ma = metricsMap[a.ticker.toUpperCase()];
        const mb = metricsMap[b.ticker.toUpperCase()];
        return compareNullableMetric(ma?.[sortKey], mb?.[sortKey], dir);
      }
      return (a[sortKey] - b[sortKey]) * dir;
    });
  }, [holdings, search, sortKey, sortAsc, metricsMap, userTargets]);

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
              <div className="flex flex-wrap items-center gap-2">
                <ColumnOrderMenu
                  columns={ALL_HOLDINGS_COLUMNS}
                  columnOrder={allCols.columnOrder}
                  isCustomized={allCols.isCustomized}
                  onMoveColumn={allCols.moveColumn}
                  onReorderColumns={allCols.reorderColumns}
                  onReset={allCols.resetColumnOrder}
                />
                <button
                  type="button"
                  onClick={() => void refreshMetrics(true)}
                  disabled={loadingMetrics || combined.rows.length === 0}
                  title="Refresh SMA50, SMA200, RSI14 & Analyst Targets"
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-600 hover:text-blue-600 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingMetrics ? 'animate-spin' : ''}`} />
                  Metrics
                </button>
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
              <HorizontalScrollTable>
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
                      {allCols.columnOrder.map((rawColId, colIdx) => {
                        const colId = rawColId as AllHoldingsColId;
                        const pad =
                          colIdx === 0
                            ? 'pl-5 pr-3'
                            : colIdx === allCols.columnOrder.length - 1
                              ? 'pl-3 pr-5'
                              : 'px-3';
                        const isDragging = allCols.draggedColId === colId;
                        const isDragOver =
                          allCols.dragOverColId === colId && allCols.draggedColId !== colId;
                        const dragClass = isDragging
                          ? 'opacity-40'
                          : isDragOver
                            ? 'bg-blue-50/80 dark:bg-blue-950/40 border-l-2 border-l-blue-500'
                            : '';

                        const alignClass =
                          colId === 'instrument' || colId === 'assetType'
                            ? 'text-left'
                            : 'text-right';

                        const headerContent = (() => {
                          switch (colId) {
                            case 'instrument':
                              return (
                                <button
                                  type="button"
                                  onClick={() => toggleSort('ticker')}
                                  className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                                >
                                  Instrument
                                  {renderSortIcon('ticker')}
                                </button>
                              );
                            case 'assetType':
                              return 'Asset Type';
                            case 'quantity':
                              return 'Units / Shares';
                            case 'avgCost':
                              return 'Avg Cost';
                            case 'currentPrice':
                              return 'Last Price';
                            case 'dayChangePercent':
                              return (
                                <button
                                  type="button"
                                  onClick={() => toggleSort('dayChangePercent')}
                                  className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                                >
                                  Day P&amp;L
                                  {renderSortIcon('dayChangePercent')}
                                </button>
                              );
                            case 'marketValue':
                              return (
                                <button
                                  type="button"
                                  onClick={() => toggleSort('marketValue')}
                                  className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                                >
                                  Market Value
                                  {renderSortIcon('marketValue')}
                                </button>
                              );
                            case 'totalReturnPercent':
                              return (
                                <button
                                  type="button"
                                  onClick={() => toggleSort('totalReturnPercent')}
                                  className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                                >
                                  Total Return
                                  {renderSortIcon('totalReturnPercent')}
                                </button>
                              );
                            case 'expenseRatio':
                              return 'ER %';
                            case 'analystTargetPrice':
                              return (
                                <button
                                  type="button"
                                  onClick={() => toggleSort('analystTargetPrice')}
                                  className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                                >
                                  Analyst Target
                                  {renderSortIcon('analystTargetPrice')}
                                </button>
                              );
                            case 'analystUpside':
                              return (
                                <button
                                  type="button"
                                  onClick={() => toggleSort('analystUpside')}
                                  className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                                >
                                  Analyst Upside
                                  {renderSortIcon('analystUpside')}
                                </button>
                              );
                            case 'userTargetPrice':
                              return (
                                <button
                                  type="button"
                                  onClick={() => toggleSort('userTargetPrice')}
                                  className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                                >
                                  User Target
                                  {renderSortIcon('userTargetPrice')}
                                </button>
                              );
                            case 'sma50':
                              return (
                                <button
                                  type="button"
                                  onClick={() => toggleSort('sma50')}
                                  className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                                >
                                  SMA50
                                  {renderSortIcon('sma50')}
                                </button>
                              );
                            case 'sma200':
                              return (
                                <button
                                  type="button"
                                  onClick={() => toggleSort('sma200')}
                                  className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                                >
                                  SMA200
                                  {renderSortIcon('sma200')}
                                </button>
                              );
                            case 'rsi14':
                              return (
                                <button
                                  type="button"
                                  onClick={() => toggleSort('rsi14')}
                                  className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                                >
                                  RSI14
                                  {renderSortIcon('rsi14')}
                                </button>
                              );
                            case 'weight':
                              return (
                                <button
                                  type="button"
                                  onClick={() => toggleSort('weight')}
                                  className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                                >
                                  Weight
                                  {renderSortIcon('weight')}
                                </button>
                              );
                            case 'actions':
                              return 'Actions';
                          }
                        })();

                        const isStickyInstrument = colIdx === 0 && colId === 'instrument';
                        const stickyThClass = isStickyInstrument
                          ? 'sticky left-0 z-20 bg-white dark:bg-[#09090b] border-r border-slate-100 dark:border-slate-800/80'
                          : '';

                        return (
                          <th
                            key={colId}
                            {...allCols.getHeaderDragProps(colId)}
                            title="Drag column header to reorder"
                            className={`${pad} py-3 ${alignClass} font-medium whitespace-nowrap cursor-grab active:cursor-grabbing select-none transition-colors ${stickyThClass} ${dragClass}`}
                          >
                            {headerContent}
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredUnified.map((row) => {
                      const rowDayPos = row.dayChangePercent >= 0;
                      const heatmapClass = getHeatmapClass(row.totalReturnPercent);
                      const sym = row.ticker.toUpperCase();
                      const m = metricsMap[sym];
                      const isLoadingRow = loadingMetrics && !m;

                      const analystTarget = m?.analystTargetPrice ?? null;
                      const analystDiffPct =
                        analystTarget !== null && row.currentPrice > 0
                          ? ((analystTarget - row.currentPrice) / row.currentPrice) * 100
                          : null;
                      const analystDiffAmt =
                        analystTarget !== null && row.currentPrice > 0
                          ? analystTarget - row.currentPrice
                          : null;
                      const analystUpsideTitle =
                        analystDiffPct !== null && analystDiffAmt !== null
                          ? `Upside / Downside vs Last Price: ${formatPercent(analystDiffPct)} (${formatSignedCurrency(analystDiffAmt, row.currency)})`
                          : 'Analyst target upside/downside unavailable for this instrument';
                      const analystTitle =
                        analystTarget !== null
                          ? [
                              `Mean Target: ${formatCurrency(analystTarget, row.currency)}`,
                              m?.analystTargetMedian !== null && m?.analystTargetMedian !== undefined
                                ? `Median Target: ${formatCurrency(m.analystTargetMedian, row.currency)}`
                                : '',
                              m?.analystTargetLow !== null &&
                              m?.analystTargetHigh !== null &&
                              m?.analystTargetLow !== undefined &&
                              m?.analystTargetHigh !== undefined
                                ? `Range: ${formatCurrency(m.analystTargetLow, row.currency)} – ${formatCurrency(m.analystTargetHigh, row.currency)}`
                                : '',
                              m?.analystCount ? `Analysts: ${m.analystCount}` : '',
                              m?.recommendationKey ? `Consensus: ${m.recommendationKey.toUpperCase()}` : '',
                            ]
                              .filter(Boolean)
                              .join('\n')
                          : 'Analyst target price unavailable for this instrument';

                      const livePrice =
                        row.currentPrice > 0
                          ? row.currentPrice
                          : m?.price && m.price > 0
                            ? m.price
                            : null;
                      const hasSma50 = m?.sma50 !== null && m?.sma50 !== undefined;
                      const hasSma200 = m?.sma200 !== null && m?.sma200 !== undefined;
                      const belowSma50 = livePrice !== null && hasSma50 && livePrice < m!.sma50!;
                      const belowSma200 = livePrice !== null && hasSma200 && livePrice < m!.sma200!;
                      const belowBothSma = belowSma50 && belowSma200;

                      const smaLightGreen =
                        'bg-emerald-100/85 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300';
                      const smaBrightGreen =
                        'bg-emerald-400 text-emerald-950 font-semibold dark:bg-emerald-500 dark:text-slate-950 font-semibold';

                      const sma50BgClass = belowBothSma
                        ? smaBrightGreen
                        : belowSma50
                          ? smaLightGreen
                          : 'text-slate-800 dark:text-slate-200';
                      const sma200BgClass = belowBothSma
                        ? smaBrightGreen
                        : belowSma200
                          ? smaLightGreen
                          : 'text-slate-800 dark:text-slate-200';

                      const sma50Title = belowBothSma
                        ? 'Live price is below both SMA50 and SMA200'
                        : belowSma50
                          ? 'Live price is below SMA50'
                          : undefined;
                      const sma200Title = belowBothSma
                        ? 'Live price is below both SMA50 and SMA200'
                        : belowSma200
                          ? 'Live price is below SMA200'
                          : undefined;

                      const rawUserTarget = userTargets[sym];
                      const hasUserTarget =
                        typeof rawUserTarget === 'number' && Number.isFinite(rawUserTarget);
                      const userTargetVal = hasUserTarget ? rawUserTarget : null;
                      const userTargetDiffPct =
                        userTargetVal !== null && row.currentPrice > 0
                          ? ((userTargetVal - row.currentPrice) / row.currentPrice) * 100
                          : null;
                      const targetCellKey = `all:${row.id}`;
                      const isEditingTarget = editingTargetKey === targetCellKey;
                      const isSavingTarget = savingTargetKey === targetCellKey;

                      const renderUnifiedCell = (
                        colId: AllHoldingsColId,
                        pad: string,
                        isFirstCol: boolean
                      ) => {
                        switch (colId) {
                          case 'instrument':
                            return (
                              <td
                                key={colId}
                                className={`${pad} py-3.5 ${
                                  isFirstCol
                                    ? 'sticky left-0 z-10 bg-white dark:bg-[#09090b] group-hover:bg-slate-50 dark:group-hover:bg-slate-800 border-r border-slate-100 dark:border-slate-800/80 transition-colors'
                                    : ''
                                }`}
                              >
                                <div className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                                  {row.ticker}
                                </div>
                                <div className="max-w-[180px] truncate text-xs text-slate-500 dark:text-slate-400">
                                  {row.name}
                                </div>
                              </td>
                            );
                          case 'assetType':
                            return (
                              <td key={colId} className={`${pad} py-3.5`}>
                                <span
                                  className={`font-mono text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap ${KIND_TEXT_STYLES[row.kind]}`}
                                >
                                  {KIND_LABELS[row.kind]} · {row.currency}
                                </span>
                              </td>
                            );
                          case 'quantity':
                            return (
                              <td
                                key={colId}
                                className={`${pad} py-3.5 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300`}
                              >
                                {formatShares(row.quantity)}
                              </td>
                            );
                          case 'avgCost':
                            return (
                              <td
                                key={colId}
                                className={`${pad} py-3.5 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap`}
                              >
                                {formatCurrency(row.avgCost, row.currency)}
                              </td>
                            );
                          case 'currentPrice':
                            return (
                              <td
                                key={colId}
                                className={`${pad} py-3.5 text-right font-mono text-xs font-medium tabular-nums text-slate-900 dark:text-white whitespace-nowrap`}
                              >
                                {formatCurrency(row.currentPrice, row.currency)}
                              </td>
                            );
                          case 'dayChangePercent':
                            return (
                              <td
                                key={colId}
                                className={`${pad} py-3.5 text-right font-mono text-xs tabular-nums whitespace-nowrap`}
                              >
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
                            );
                          case 'marketValue':
                            return (
                              <td
                                key={colId}
                                className={`${pad} py-3.5 text-right font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-white whitespace-nowrap`}
                              >
                                {formatCurrency(row.marketValue, row.currency)}
                              </td>
                            );
                          case 'totalReturnPercent':
                            return (
                              <td
                                key={colId}
                                className={`${pad} py-3.5 text-right font-mono text-xs tabular-nums whitespace-nowrap`}
                              >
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
                            );
                          case 'expenseRatio':
                            return (
                              <td
                                key={colId}
                                className={`${pad} py-3.5 text-right font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400`}
                              >
                                {row.expenseRatio && row.expenseRatio > 0
                                  ? `${row.expenseRatio.toFixed(2)}%`
                                  : '—'}
                              </td>
                            );
                          case 'analystTargetPrice':
                            return (
                              <td
                                key={colId}
                                className={`${pad} py-3.5 text-right font-mono tabular-nums whitespace-nowrap`}
                                title={analystTitle}
                              >
                                {isLoadingRow ? (
                                  <div className="ml-auto h-4 w-16 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                                ) : analystTarget !== null ? (
                                  <span className="text-xs text-slate-800 dark:text-slate-200">
                                    {formatCurrency(analystTarget, row.currency)}
                                  </span>
                                ) : (
                                  <span className="text-xs text-slate-400">N/A</span>
                                )}
                              </td>
                            );
                          case 'analystUpside':
                            return (
                              <td
                                key={colId}
                                className={`${pad} py-3.5 text-right font-mono tabular-nums whitespace-nowrap`}
                                title={analystUpsideTitle}
                              >
                                {isLoadingRow ? (
                                  <div className="ml-auto h-4 w-14 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                                ) : analystDiffPct !== null ? (
                                  <span
                                    className={`text-xs font-semibold ${
                                      analystDiffPct >= 0
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : 'text-rose-600 dark:text-rose-400'
                                    }`}
                                  >
                                    {formatPercent(analystDiffPct)}
                                  </span>
                                ) : (
                                  <span className="text-xs text-slate-400">N/A</span>
                                )}
                              </td>
                            );
                          case 'userTargetPrice':
                            return (
                              <td
                                key={colId}
                                className={`${pad} py-3.5 text-right font-mono tabular-nums whitespace-nowrap`}
                                onClick={(e) => e.stopPropagation()}
                              >
                                {isEditingTarget ? (
                                  <div className="flex items-center justify-end gap-1">
                                    <input
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      autoFocus
                                      value={targetDraft}
                                      disabled={isSavingTarget}
                                      onChange={(e) => setTargetDraft(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          void saveEditTarget(
                                            targetCellKey,
                                            row.ticker,
                                            targetDraft
                                          );
                                        } else if (e.key === 'Escape') {
                                          cancelEditTarget();
                                        }
                                      }}
                                      placeholder="Target"
                                      className="w-20 rounded border border-blue-500 bg-white px-1.5 py-0.5 text-right text-xs text-slate-900 focus:outline-none dark:bg-slate-900 dark:text-slate-100"
                                    />
                                    <button
                                      type="button"
                                      disabled={isSavingTarget}
                                      onClick={() =>
                                        void saveEditTarget(targetCellKey, row.ticker, targetDraft)
                                      }
                                      aria-label="Save user target price"
                                      className="rounded p-0.5 text-emerald-600 hover:bg-emerald-50 disabled:opacity-50 dark:text-emerald-400 dark:hover:bg-emerald-950/50"
                                    >
                                      <Check className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isSavingTarget}
                                      onClick={cancelEditTarget}
                                      aria-label="Cancel edit"
                                      className="rounded p-0.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                                    >
                                      <X className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => startEditTarget(targetCellKey, userTargetVal)}
                                    title={
                                      hasUserTarget
                                        ? `Your Target: ${formatCurrency(userTargetVal!, row.currency)} (click to edit)`
                                        : 'Click to set your own target price'
                                    }
                                    className="group/cell ml-auto block text-right"
                                  >
                                    {hasUserTarget ? (
                                      <>
                                        <div className="inline-flex items-center gap-1 text-xs font-medium text-slate-900 dark:text-white">
                                          <Pencil className="h-2.5 w-2.5 text-slate-400 opacity-0 transition-opacity group-hover/cell:opacity-80" />
                                          <span>{formatCurrency(userTargetVal!, row.currency)}</span>
                                        </div>
                                        {userTargetDiffPct !== null && (
                                          <div
                                            className={`text-[10px] ${
                                              userTargetDiffPct >= 0
                                                ? 'text-emerald-600 dark:text-emerald-400'
                                                : 'text-rose-600 dark:text-rose-400'
                                            }`}
                                          >
                                            {formatPercent(userTargetDiffPct)}
                                          </div>
                                        )}
                                      </>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 font-sans text-xs text-slate-400 italic hover:text-slate-700 dark:hover:text-slate-200">
                                        Set target
                                        <Pencil className="h-2.5 w-2.5 opacity-0 transition-opacity group-hover/cell:opacity-70" />
                                      </span>
                                    )}
                                  </button>
                                )}
                              </td>
                            );
                          case 'sma50':
                            return (
                              <td
                                key={colId}
                                title={sma50Title}
                                className={`${pad} py-3.5 text-right font-mono tabular-nums whitespace-nowrap transition-colors ${
                                  hasSma50 && !isLoadingRow ? sma50BgClass : ''
                                }`}
                              >
                                {isLoadingRow ? (
                                  <div className="ml-auto h-4 w-14 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                                ) : hasSma50 ? (
                                  <span className="text-xs">
                                    {formatCurrency(m!.sma50!, row.currency)}
                                  </span>
                                ) : (
                                  <span className="text-xs text-slate-400">N/A</span>
                                )}
                              </td>
                            );
                          case 'sma200':
                            return (
                              <td
                                key={colId}
                                title={sma200Title}
                                className={`${pad} py-3.5 text-right font-mono tabular-nums whitespace-nowrap transition-colors ${
                                  hasSma200 && !isLoadingRow ? sma200BgClass : ''
                                }`}
                              >
                                {isLoadingRow ? (
                                  <div className="ml-auto h-4 w-14 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                                ) : hasSma200 ? (
                                  <span className="text-xs">
                                    {formatCurrency(m!.sma200!, row.currency)}
                                  </span>
                                ) : (
                                  <span className="text-xs text-slate-400">N/A</span>
                                )}
                              </td>
                            );
                          case 'rsi14': {
                            const rsiHighlightClass = getRsi14HighlightClass(m?.rsi14);
                            return (
                              <td
                                key={colId}
                                className={`${pad} py-3.5 text-right font-mono tabular-nums whitespace-nowrap transition-colors ${
                                  !isLoadingRow && rsiHighlightClass
                                    ? rsiHighlightClass
                                    : 'text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                {isLoadingRow ? (
                                  <div className="ml-auto h-4 w-10 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                                ) : m?.rsi14 !== null && m?.rsi14 !== undefined ? (
                                  <span className="text-xs">{m.rsi14.toFixed(1)}</span>
                                ) : (
                                  <span className="text-xs text-slate-400">N/A</span>
                                )}
                              </td>
                            );
                          }
                          case 'weight':
                            return (
                              <td
                                key={colId}
                                className={`${pad} py-3.5 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300`}
                              >
                                {row.weight.toFixed(1)}%
                              </td>
                            );
                          case 'actions':
                            return (
                              <td
                                key={colId}
                                className={`${pad} py-3.5 text-right`}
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
                            );
                        }
                      };

                      return (
                        <tr
                          key={row.id}
                          onClick={() => onInspectTicker(row.ticker)}
                          className="group cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50"
                        >
                          {allCols.columnOrder.map((rawColId, colIdx) => {
                            const pad =
                              colIdx === 0
                                ? 'pl-5 pr-3'
                                : colIdx === allCols.columnOrder.length - 1
                                  ? 'pl-3 pr-5'
                                  : 'px-3';
                            return renderUnifiedCell(
                              rawColId as AllHoldingsColId,
                              pad,
                              colIdx === 0
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </HorizontalScrollTable>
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
            <div className="flex flex-wrap items-center gap-2">
              <ColumnOrderMenu
                columns={STOCK_HOLDINGS_COLUMNS}
                columnOrder={stockCols.columnOrder}
                isCustomized={stockCols.isCustomized}
                onMoveColumn={stockCols.moveColumn}
                onReorderColumns={stockCols.reorderColumns}
                onReset={stockCols.resetColumnOrder}
              />
              <button
                type="button"
                onClick={() => void refreshMetrics(true)}
                disabled={loadingMetrics || holdings.length === 0}
                title="Refresh SMA50, SMA200, RSI14 & Analyst Targets"
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-600 hover:text-blue-600 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingMetrics ? 'animate-spin' : ''}`} />
                Metrics
              </button>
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
            <HorizontalScrollTable>
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    {stockCols.columnOrder.map((rawColId, colIdx) => {
                      const colId = rawColId as StockHoldingsColId;
                      const pad =
                        colIdx === 0
                          ? 'pl-5 pr-3'
                          : colIdx === stockCols.columnOrder.length - 1
                            ? 'pl-3 pr-5'
                            : 'px-3';
                      const isDragging = stockCols.draggedColId === colId;
                      const isDragOver =
                        stockCols.dragOverColId === colId && stockCols.draggedColId !== colId;
                      const dragClass = isDragging
                        ? 'opacity-40'
                        : isDragOver
                          ? 'bg-blue-50/80 dark:bg-blue-950/40 border-l-2 border-l-blue-500'
                          : '';

                      const alignClass = colId === 'instrument' ? 'text-left' : 'text-right';

                      const headerContent = (() => {
                        switch (colId) {
                          case 'instrument':
                            return (
                              <button
                                type="button"
                                onClick={() => toggleSort('ticker')}
                                className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                              >
                                Instrument
                                {renderSortIcon('ticker')}
                              </button>
                            );
                          case 'shares':
                            return 'Shares';
                          case 'avgCost':
                            return 'Avg Cost';
                          case 'currentPrice':
                            return 'Last Price';
                          case 'dayChangePercent':
                            return (
                              <button
                                type="button"
                                onClick={() => toggleSort('dayChangePercent')}
                                className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                              >
                                Day P&amp;L
                                {renderSortIcon('dayChangePercent')}
                              </button>
                            );
                          case 'marketValue':
                            return (
                              <button
                                type="button"
                                onClick={() => toggleSort('marketValue')}
                                className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                              >
                                Market Value
                                {renderSortIcon('marketValue')}
                              </button>
                            );
                          case 'totalReturnPercent':
                            return (
                              <button
                                type="button"
                                onClick={() => toggleSort('totalReturnPercent')}
                                className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                              >
                                Total Return Heatmap
                                {renderSortIcon('totalReturnPercent')}
                              </button>
                            );
                          case 'analystTargetPrice':
                            return (
                              <button
                                type="button"
                                onClick={() => toggleSort('analystTargetPrice')}
                                className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                              >
                                Analyst Target
                                {renderSortIcon('analystTargetPrice')}
                              </button>
                            );
                          case 'analystUpside':
                            return (
                              <button
                                type="button"
                                onClick={() => toggleSort('analystUpside')}
                                className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                              >
                                Analyst Upside
                                {renderSortIcon('analystUpside')}
                              </button>
                            );
                          case 'userTargetPrice':
                            return (
                              <button
                                type="button"
                                onClick={() => toggleSort('userTargetPrice')}
                                className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                              >
                                User Target
                                {renderSortIcon('userTargetPrice')}
                              </button>
                            );
                          case 'sma50':
                            return (
                              <button
                                type="button"
                                onClick={() => toggleSort('sma50')}
                                className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                              >
                                SMA50
                                {renderSortIcon('sma50')}
                              </button>
                            );
                          case 'sma200':
                            return (
                              <button
                                type="button"
                                onClick={() => toggleSort('sma200')}
                                className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                              >
                                SMA200
                                {renderSortIcon('sma200')}
                              </button>
                            );
                          case 'rsi14':
                            return (
                              <button
                                type="button"
                                onClick={() => toggleSort('rsi14')}
                                className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                              >
                                RSI14
                                {renderSortIcon('rsi14')}
                              </button>
                            );
                          case 'weight':
                            return (
                              <button
                                type="button"
                                onClick={() => toggleSort('weight')}
                                className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                              >
                                Weight
                                {renderSortIcon('weight')}
                              </button>
                            );
                          case 'actions':
                            return 'Actions';
                        }
                      })();

                      const isStickyInstrument = colIdx === 0 && colId === 'instrument';
                      const stickyThClass = isStickyInstrument
                        ? 'sticky left-0 z-20 bg-white dark:bg-[#09090b] border-r border-slate-100 dark:border-slate-800/80'
                        : '';

                      return (
                        <th
                          key={colId}
                          {...stockCols.getHeaderDragProps(colId)}
                          title="Drag column header to reorder"
                          className={`${pad} py-3 ${alignClass} font-medium whitespace-nowrap cursor-grab active:cursor-grabbing select-none transition-colors ${stickyThClass} ${dragClass}`}
                        >
                          {headerContent}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredStocks.map((h) => {
                    const stockDayPos = h.dayChangePercent >= 0;
                    const heatmapClass = getHeatmapClass(h.totalReturnPercent);
                    const sym = h.ticker.toUpperCase();
                    const m = metricsMap[sym];
                    const isLoadingRow = loadingMetrics && !m;

                    const analystTarget = m?.analystTargetPrice ?? null;
                    const analystDiffPct =
                      analystTarget !== null && h.currentPrice > 0
                        ? ((analystTarget - h.currentPrice) / h.currentPrice) * 100
                        : null;
                    const analystDiffAmt =
                      analystTarget !== null && h.currentPrice > 0
                        ? analystTarget - h.currentPrice
                        : null;
                    const analystUpsideTitle =
                      analystDiffPct !== null && analystDiffAmt !== null
                        ? `Upside / Downside vs Last Price: ${formatPercent(analystDiffPct)} (${formatSignedCurrency(analystDiffAmt, h.currency)})`
                        : 'Analyst target upside/downside unavailable for this instrument';
                    const analystTitle =
                      analystTarget !== null
                        ? [
                            `Mean Target: ${formatCurrency(analystTarget, h.currency)}`,
                            m?.analystTargetMedian !== null && m?.analystTargetMedian !== undefined
                              ? `Median Target: ${formatCurrency(m.analystTargetMedian, h.currency)}`
                              : '',
                            m?.analystTargetLow !== null &&
                            m?.analystTargetHigh !== null &&
                            m?.analystTargetLow !== undefined &&
                            m?.analystTargetHigh !== undefined
                              ? `Range: ${formatCurrency(m.analystTargetLow, h.currency)} – ${formatCurrency(m.analystTargetHigh, h.currency)}`
                              : '',
                            m?.analystCount ? `Analysts: ${m.analystCount}` : '',
                            m?.recommendationKey ? `Consensus: ${m.recommendationKey.toUpperCase()}` : '',
                          ]
                            .filter(Boolean)
                            .join('\n')
                        : 'Analyst target price unavailable for this instrument';

                    const livePrice =
                      h.currentPrice > 0
                        ? h.currentPrice
                        : m?.price && m.price > 0
                          ? m.price
                          : null;
                    const hasSma50 = m?.sma50 !== null && m?.sma50 !== undefined;
                    const hasSma200 = m?.sma200 !== null && m?.sma200 !== undefined;
                    const belowSma50 = livePrice !== null && hasSma50 && livePrice < m!.sma50!;
                    const belowSma200 = livePrice !== null && hasSma200 && livePrice < m!.sma200!;
                    const belowBothSma = belowSma50 && belowSma200;

                    const smaLightGreen =
                      'bg-emerald-100/85 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300';
                    const smaBrightGreen =
                      'bg-emerald-400 text-emerald-950 font-semibold dark:bg-emerald-500 dark:text-slate-950 font-semibold';

                    const sma50BgClass = belowBothSma
                      ? smaBrightGreen
                      : belowSma50
                        ? smaLightGreen
                        : 'text-slate-800 dark:text-slate-200';
                    const sma200BgClass = belowBothSma
                      ? smaBrightGreen
                      : belowSma200
                        ? smaLightGreen
                        : 'text-slate-800 dark:text-slate-200';

                    const sma50Title = belowBothSma
                      ? 'Live price is below both SMA50 and SMA200'
                      : belowSma50
                        ? 'Live price is below SMA50'
                        : undefined;
                    const sma200Title = belowBothSma
                      ? 'Live price is below both SMA50 and SMA200'
                      : belowSma200
                        ? 'Live price is below SMA200'
                        : undefined;

                    const rawUserTarget = userTargets[sym];
                    const hasUserTarget =
                      typeof rawUserTarget === 'number' && Number.isFinite(rawUserTarget);
                    const userTargetVal = hasUserTarget ? rawUserTarget : null;
                    const userTargetDiffPct =
                      userTargetVal !== null && h.currentPrice > 0
                        ? ((userTargetVal - h.currentPrice) / h.currentPrice) * 100
                        : null;
                    const targetCellKey = `stocks:${h.ticker}`;
                    const isEditingTarget = editingTargetKey === targetCellKey;
                    const isSavingTarget = savingTargetKey === targetCellKey;

                    const renderStockCell = (
                      colId: StockHoldingsColId,
                      pad: string,
                      isFirstCol: boolean
                    ) => {
                      switch (colId) {
                        case 'instrument':
                          return (
                            <td
                              key={colId}
                              className={`${pad} py-3.5 ${
                                isFirstCol
                                  ? 'sticky left-0 z-10 bg-white dark:bg-[#09090b] group-hover:bg-slate-50 dark:group-hover:bg-slate-800 border-r border-slate-100 dark:border-slate-800/80 transition-colors'
                                  : ''
                              }`}
                            >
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
                          );
                        case 'shares':
                          return (
                            <td
                              key={colId}
                              className={`${pad} py-3.5 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300`}
                            >
                              {formatShares(h.shares)}
                            </td>
                          );
                        case 'avgCost':
                          return (
                            <td
                              key={colId}
                              className={`${pad} py-3.5 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap`}
                            >
                              {formatCurrency(h.avgCost, h.currency)}
                            </td>
                          );
                        case 'currentPrice':
                          return (
                            <td
                              key={colId}
                              className={`${pad} py-3.5 text-right font-mono text-xs font-medium tabular-nums text-slate-900 dark:text-white whitespace-nowrap`}
                            >
                              {formatCurrency(h.currentPrice, h.currency)}
                            </td>
                          );
                        case 'dayChangePercent':
                          return (
                            <td
                              key={colId}
                              className={`${pad} py-3.5 text-right font-mono text-xs tabular-nums whitespace-nowrap`}
                            >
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
                          );
                        case 'marketValue':
                          return (
                            <td
                              key={colId}
                              className={`${pad} py-3.5 text-right font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-white whitespace-nowrap`}
                            >
                              {formatCurrency(h.marketValue, h.currency)}
                            </td>
                          );
                        case 'totalReturnPercent':
                          return (
                            <td
                              key={colId}
                              className={`${pad} py-3.5 text-right font-mono text-xs tabular-nums whitespace-nowrap`}
                            >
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
                          );
                        case 'analystTargetPrice':
                          return (
                            <td
                              key={colId}
                              className={`${pad} py-3.5 text-right font-mono tabular-nums whitespace-nowrap`}
                              title={analystTitle}
                            >
                              {isLoadingRow ? (
                                <div className="ml-auto h-4 w-16 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                              ) : analystTarget !== null ? (
                                <span className="text-xs text-slate-800 dark:text-slate-200">
                                  {formatCurrency(analystTarget, h.currency)}
                                </span>
                              ) : (
                                <span className="text-xs text-slate-400">N/A</span>
                              )}
                            </td>
                          );
                        case 'analystUpside':
                          return (
                            <td
                              key={colId}
                              className={`${pad} py-3.5 text-right font-mono tabular-nums whitespace-nowrap`}
                              title={analystUpsideTitle}
                            >
                              {isLoadingRow ? (
                                <div className="ml-auto h-4 w-14 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                              ) : analystDiffPct !== null ? (
                                <span
                                  className={`text-xs font-semibold ${
                                    analystDiffPct >= 0
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                  }`}
                                >
                                  {formatPercent(analystDiffPct)}
                                </span>
                              ) : (
                                <span className="text-xs text-slate-400">N/A</span>
                              )}
                            </td>
                          );
                        case 'userTargetPrice':
                          return (
                            <td
                              key={colId}
                              className={`${pad} py-3.5 text-right font-mono tabular-nums whitespace-nowrap`}
                              onClick={(e) => e.stopPropagation()}
                            >
                              {isEditingTarget ? (
                                <div className="flex items-center justify-end gap-1">
                                  <input
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    autoFocus
                                    value={targetDraft}
                                    disabled={isSavingTarget}
                                    onChange={(e) => setTargetDraft(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        void saveEditTarget(targetCellKey, h.ticker, targetDraft);
                                      } else if (e.key === 'Escape') {
                                        cancelEditTarget();
                                      }
                                    }}
                                    placeholder="Target"
                                    className="w-20 rounded border border-blue-500 bg-white px-1.5 py-0.5 text-right text-xs text-slate-900 focus:outline-none dark:bg-slate-900 dark:text-slate-100"
                                  />
                                  <button
                                    type="button"
                                    disabled={isSavingTarget}
                                    onClick={() =>
                                      void saveEditTarget(targetCellKey, h.ticker, targetDraft)
                                    }
                                    aria-label="Save user target price"
                                    className="rounded p-0.5 text-emerald-600 hover:bg-emerald-50 disabled:opacity-50 dark:text-emerald-400 dark:hover:bg-emerald-950/50"
                                  >
                                    <Check className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isSavingTarget}
                                    onClick={cancelEditTarget}
                                    aria-label="Cancel edit"
                                    className="rounded p-0.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => startEditTarget(targetCellKey, userTargetVal)}
                                  title={
                                    hasUserTarget
                                      ? `Your Target: ${formatCurrency(userTargetVal!, h.currency)} (click to edit)`
                                      : 'Click to set your own target price'
                                  }
                                  className="group/cell ml-auto block text-right"
                                >
                                  {hasUserTarget ? (
                                    <>
                                      <div className="inline-flex items-center gap-1 text-xs font-medium text-slate-900 dark:text-white">
                                        <Pencil className="h-2.5 w-2.5 text-slate-400 opacity-0 transition-opacity group-hover/cell:opacity-80" />
                                        <span>{formatCurrency(userTargetVal!, h.currency)}</span>
                                      </div>
                                      {userTargetDiffPct !== null && (
                                        <div
                                          className={`text-[10px] ${
                                            userTargetDiffPct >= 0
                                              ? 'text-emerald-600 dark:text-emerald-400'
                                              : 'text-rose-600 dark:text-rose-400'
                                          }`}
                                        >
                                          {formatPercent(userTargetDiffPct)}
                                        </div>
                                      )}
                                    </>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 font-sans text-xs text-slate-400 italic hover:text-slate-700 dark:hover:text-slate-200">
                                      Set target
                                      <Pencil className="h-2.5 w-2.5 opacity-0 transition-opacity group-hover/cell:opacity-70" />
                                    </span>
                                  )}
                                </button>
                              )}
                            </td>
                          );
                        case 'sma50':
                          return (
                            <td
                              key={colId}
                              title={sma50Title}
                              className={`${pad} py-3.5 text-right font-mono tabular-nums whitespace-nowrap transition-colors ${
                                hasSma50 && !isLoadingRow ? sma50BgClass : ''
                              }`}
                            >
                              {isLoadingRow ? (
                                <div className="ml-auto h-4 w-14 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                              ) : hasSma50 ? (
                                <span className="text-xs">
                                  {formatCurrency(m!.sma50!, h.currency)}
                                </span>
                              ) : (
                                <span className="text-xs text-slate-400">N/A</span>
                              )}
                            </td>
                          );
                        case 'sma200':
                          return (
                            <td
                              key={colId}
                              title={sma200Title}
                              className={`${pad} py-3.5 text-right font-mono tabular-nums whitespace-nowrap transition-colors ${
                                hasSma200 && !isLoadingRow ? sma200BgClass : ''
                              }`}
                            >
                              {isLoadingRow ? (
                                <div className="ml-auto h-4 w-14 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                              ) : hasSma200 ? (
                                <span className="text-xs">
                                  {formatCurrency(m!.sma200!, h.currency)}
                                </span>
                              ) : (
                                <span className="text-xs text-slate-400">N/A</span>
                              )}
                            </td>
                          );
                        case 'rsi14': {
                          const rsiHighlightClass = getRsi14HighlightClass(m?.rsi14);
                          return (
                            <td
                              key={colId}
                              className={`${pad} py-3.5 text-right font-mono tabular-nums whitespace-nowrap transition-colors ${
                                !isLoadingRow && rsiHighlightClass
                                  ? rsiHighlightClass
                                  : 'text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {isLoadingRow ? (
                                <div className="ml-auto h-4 w-10 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                              ) : m?.rsi14 !== null && m?.rsi14 !== undefined ? (
                                <span className="text-xs">{m.rsi14.toFixed(1)}</span>
                              ) : (
                                <span className="text-xs text-slate-400">N/A</span>
                              )}
                            </td>
                          );
                        }
                        case 'weight':
                          return (
                            <td
                              key={colId}
                              className={`${pad} py-3.5 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300`}
                            >
                              {h.weight.toFixed(1)}%
                            </td>
                          );
                        case 'actions':
                          return (
                            <td
                              key={colId}
                              className={`${pad} py-3.5 text-right`}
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
                          );
                      }
                    };

                    return (
                      <tr
                        key={h.ticker}
                        onClick={() => onInspectTicker(h.ticker)}
                        className="group cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50"
                      >
                        {stockCols.columnOrder.map((rawColId, colIdx) => {
                          const pad =
                            colIdx === 0
                              ? 'pl-5 pr-3'
                              : colIdx === stockCols.columnOrder.length - 1
                                ? 'pl-3 pr-5'
                                : 'px-3';
                          return renderStockCell(
                            rawColId as StockHoldingsColId,
                            pad,
                            colIdx === 0
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </HorizontalScrollTable>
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
