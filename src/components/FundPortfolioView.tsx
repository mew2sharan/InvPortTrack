import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import {
  FileSpreadsheet,
  Landmark,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import {
  AssetCategory,
  ChartRange,
  ConnectedSheet,
  FundHolding,
  FundPortfolioSummary,
  FundRecord,
  Holding,
  MarketChartData,
  MarketQuote,
  Trade,
  WatchlistMetrics,
} from '../types/portfolio';
import { fetchMarketChart, fetchWatchlistMetrics } from '../services/marketApi';
import { getDefaultFundTabName } from '../services/googleSheets';
import { getPresetsForCategory } from '../utils/fundMath';
import {
  formatCurrency,
  formatPercent,
  formatShares,
  formatSignedCurrency,
  getRsi14HighlightClass,
} from '../utils/portfolioMath';
import { ColumnDef, useColumnOrder } from '../hooks/useColumnOrder';
import { ColumnOrderMenu } from './ColumnOrderMenu';
import { HorizontalScrollTable } from './HorizontalScrollTable';
import { StockTechnicalChart } from './StockTechnicalChart';

type FundHoldingsColId =
  | 'instrument'
  | 'units'
  | 'avgCost'
  | 'price'
  | 'marketValue'
  | 'dayChange'
  | 'totalReturn'
  | 'sma50'
  | 'sma200'
  | 'rsi14'
  | 'expenseRatio'
  | 'weight'
  | 'actions';

const FUND_MF_HOLDINGS_DEFAULT_ORDER: readonly FundHoldingsColId[] = [
  'instrument',
  'units',
  'avgCost',
  'price',
  'marketValue',
  'dayChange',
  'totalReturn',
  'expenseRatio',
  'weight',
  'actions',
];

const FUND_ETF_HOLDINGS_DEFAULT_ORDER: readonly FundHoldingsColId[] = [
  'instrument',
  'units',
  'avgCost',
  'price',
  'marketValue',
  'dayChange',
  'totalReturn',
  'sma50',
  'sma200',
  'rsi14',
  'expenseRatio',
  'weight',
  'actions',
];

const ALLOCATION_COLORS = [
  '#2563eb',
  '#10b981',
  '#f59e0b',
  '#6366f1',
  '#06b6d4',
  '#ec4899',
  '#84cc16',
  '#64748b',
];

const QUICK_RANGES: { id: ChartRange; label: string }[] = [
  { id: '1mo', label: '1M' },
  { id: '3mo', label: '3M' },
  { id: '6mo', label: '6M' },
  { id: '1y', label: '1Y' },
  { id: '5y', label: '5Y' },
];

interface FundPortfolioViewProps {
  category: AssetCategory;
  records: FundRecord[];
  holdings: FundHolding[];
  summary: FundPortfolioSummary;
  quotes: Record<string, MarketQuote>;
  loading: boolean;
  darkMode: boolean;
  connectedSheet: ConnectedSheet | null;
  hasTab: boolean;
  tabName: string | null;
  onEnsureTab: () => void;
  onOpenNewTrade: (defaultTicker?: string) => void;
  onEditRecord: (record: FundRecord) => void;
  onDeleteRecord: (record: FundRecord) => void;
}

export function FundPortfolioView({
  category,
  records,
  holdings,
  summary,
  quotes,
  loading,
  darkMode,
  connectedSheet,
  hasTab,
  tabName,
  onEnsureTab,
  onOpenNewTrade,
  onEditRecord,
  onDeleteRecord,
}: FundPortfolioViewProps) {
  const isMutualFund = category === 'MUTUAL_FUND';
  const title = isMutualFund ? 'Mutual Funds' : 'ETFs';
  const singular = isMutualFund ? 'Mutual Fund' : 'ETF';
  const defaultTabName = getDefaultFundTabName(category);
  const presets = useMemo(() => getPresetsForCategory(category), [category]);
  const Icon = isMutualFund ? Landmark : Layers;

  const fallbackSymbol = isMutualFund ? 'VFIAX' : 'VOO';
  const [selectedSymbol, setSelectedSymbol] = useState<string>(
    holdings[0]?.ticker || fallbackSymbol
  );
  const [chartRange, setChartRange] = useState<ChartRange>('3mo');
  const [chartData, setChartData] = useState<MarketChartData | null>(null);
  const [loadingChart, setLoadingChart] = useState(false);
  const [chartRefreshTick, setChartRefreshTick] = useState(0);
  const hasAutoSelectedRef = useRef(false);

  const [metricsMap, setMetricsMap] = useState<Record<string, WatchlistMetrics>>({});
  const [loadingMetrics, setLoadingMetrics] = useState(false);
  const metricsReqIdRef = useRef(0);
  const prevEtfSymbolsRef = useRef<Set<string>>(new Set());

  const etfSymbolsKey = useMemo(
    () =>
      isMutualFund
        ? ''
        : Array.from(
            new Set(
              holdings
                .map((h) => h.ticker.trim().toUpperCase())
                .filter(Boolean)
            )
          )
            .sort()
            .join(','),
    [isMutualFund, holdings]
  );

  const refreshEtfMetrics = useCallback(
    async (forceLive = false) => {
      if (isMutualFund) return;
      const symbols = etfSymbolsKey ? etfSymbolsKey.split(',').filter(Boolean) : [];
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
    [isMutualFund, etfSymbolsKey]
  );

  useEffect(() => {
    if (isMutualFund) return;
    const current = new Set(etfSymbolsKey ? etfSymbolsKey.split(',').filter(Boolean) : []);
    let hasNew = false;
    current.forEach((s) => {
      if (!prevEtfSymbolsRef.current.has(s)) hasNew = true;
    });
    prevEtfSymbolsRef.current = current;
    void refreshEtfMetrics(hasNew);
  }, [isMutualFund, etfSymbolsKey, refreshEtfMetrics]);

  const fundHoldingsColumns = useMemo<ReadonlyArray<ColumnDef & { id: FundHoldingsColId }>>(
    () => [
      { id: 'instrument', label: 'Symbol / Name', align: 'left' },
      { id: 'units', label: isMutualFund ? 'Units' : 'Shares', align: 'right' },
      { id: 'avgCost', label: 'Avg Cost', align: 'right' },
      { id: 'price', label: isMutualFund ? 'NAV' : 'Price', align: 'right' },
      { id: 'marketValue', label: 'Market Value', align: 'right' },
      { id: 'dayChange', label: 'Day Chg', align: 'right' },
      { id: 'totalReturn', label: 'Total Return', align: 'right' },
      ...(!isMutualFund
        ? ([
            { id: 'sma50', label: 'SMA50', align: 'right' },
            { id: 'sma200', label: 'SMA200', align: 'right' },
            { id: 'rsi14', label: 'RSI14', align: 'right' },
          ] as const)
        : []),
      { id: 'expenseRatio', label: 'ER %', align: 'right' },
      { id: 'weight', label: 'Weight', align: 'right' },
      { id: 'actions', label: 'Actions', align: 'right' },
    ],
    [isMutualFund]
  );

  const colOrder = useColumnOrder(
    isMutualFund ? 'meridian_col_order_holdings_mf_v1' : 'meridian_col_order_holdings_etf_v1',
    isMutualFund ? FUND_MF_HOLDINGS_DEFAULT_ORDER : FUND_ETF_HOLDINGS_DEFAULT_ORDER
  );

  // Reset selected symbol when switching between Mutual Funds and ETFs views
  useEffect(() => {
    hasAutoSelectedRef.current = false;
    setSelectedSymbol(holdings[0]?.ticker || fallbackSymbol);
  }, [category]);

  useEffect(() => {
    if (!hasAutoSelectedRef.current && holdings.length > 0) {
      hasAutoSelectedRef.current = true;
      setSelectedSymbol(holdings[0].ticker);
    }
  }, [holdings]);

  useEffect(() => {
    let active = true;
    const loadChart = async () => {
      if (!selectedSymbol) return;
      setLoadingChart(true);
      setChartData(null);
      try {
        const data = await fetchMarketChart(
          selectedSymbol,
          chartRange,
          chartRefreshTick > 0
        );
        if (active) setChartData(data);
      } catch {
        if (active) setChartData(null);
      } finally {
        if (active) setLoadingChart(false);
      }
    };
    void loadChart();
    return () => {
      active = false;
    };
  }, [selectedSymbol, chartRange, chartRefreshTick]);

  const allocationData = useMemo(
    () =>
      holdings.map((h, idx) => ({
        name: h.ticker,
        fullName: h.name,
        weight: Number(h.weight.toFixed(2)),
        value: h.marketValue,
        currency: h.currency,
        color: ALLOCATION_COLORS[idx % ALLOCATION_COLORS.length],
      })),
    [holdings]
  );

  // Map FundRecords & FundHolding to StockTechnicalChart props so Buy/Sell markers work seamlessly
  const selectedTradesAsStockTrades: Trade[] = useMemo(
    () =>
      records
        .filter((r) => r.ticker.toUpperCase() === selectedSymbol.toUpperCase())
        .map((r) => ({
          rowIndex: r.rowIndex,
          date: r.date,
          ticker: r.ticker,
          type: r.type,
          shares: r.units,
          price: r.price,
          fees: r.fees,
          notes: r.notes,
        })),
    [records, selectedSymbol]
  );

  const selectedHoldingAsStockHolding: Holding | undefined = useMemo(() => {
    const h = holdings.find((item) => item.ticker.toUpperCase() === selectedSymbol.toUpperCase());
    if (!h) return undefined;
    return {
      ticker: h.ticker,
      name: h.name,
      exchange: h.exchange,
      currency: h.currency,
      shares: h.units,
      avgCost: h.avgCost,
      costBasis: h.costBasis,
      currentPrice: h.currentPrice,
      previousClose: h.previousClose,
      marketValue: h.marketValue,
      dayChange: h.dayChange,
      dayChangePercent: h.dayChangePercent,
      totalReturn: h.totalReturn,
      totalReturnPercent: h.totalReturnPercent,
      dividendsReceived: 0,
      dividendYieldOnCost: 0,
      totalReturnWithDividends: h.totalReturn,
      totalReturnWithDividendsPercent: h.totalReturnPercent,
      realizedPnl: h.realizedPnl,
      weight: h.weight,
      sparkline: h.sparkline,
      hasLiveQuote: h.hasLiveQuote,
    };
  }, [holdings, selectedSymbol]);

  const sortedLedger = useMemo(
    () =>
      [...records].sort((a, b) => {
        const cmp = b.date.localeCompare(a.date);
        return cmp !== 0 ? cmp : b.rowIndex - a.rowIndex;
      }),
    [records]
  );

  const pnlPositive = summary.unrealizedPnl >= 0;
  const dayPositive = summary.dayChange >= 0;

  return (
    <div className="space-y-6">
      {/* Section Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <Icon className="h-5 w-5 text-blue-600 dark:text-blue-400" />
            <h2 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              {title}
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {isMutualFund
              ? 'Track index and active mutual fund holdings, NAVs, expense ratios, and SIP history.'
              : 'Track exchange-traded funds, intraday prices, expense ratios, and allocation weights.'}
            {connectedSheet && hasTab && tabName && (
              <span className="ml-2 font-mono text-slate-600 dark:text-slate-300">
                · Tab: {tabName}
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {connectedSheet && !hasTab && (
            <button
              type="button"
              onClick={onEnsureTab}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Create &ldquo;{defaultTabName}&rdquo; Tab
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenNewTrade()}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            Log {singular}
          </button>
        </div>
      </div>

      {/* Missing Google Sheet Tab Banner */}
      {connectedSheet && !hasTab && (
        <div className="flex flex-col gap-3 rounded-lg border border-amber-300/70 bg-amber-50/70 px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-amber-900/60 dark:bg-amber-950/30">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Add a dedicated &ldquo;{defaultTabName}&rdquo; tab in your Google Sheet
            </h3>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
              {title} transactions are stored in their own worksheet tab inside &ldquo;
              {connectedSheet.title}&rdquo;. Create it now or it will be created automatically on
              your first logged trade.
            </p>
          </div>
          <button
            type="button"
            onClick={onEnsureTab}
            className="inline-flex items-center justify-center gap-1.5 rounded-md bg-amber-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-amber-700 whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Create {defaultTabName} Tab
          </button>
        </div>
      )}

      {/* 4-Card KPI Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Total {title} Value
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {formatCurrency(summary.totalValue, summary.currency)}
          </div>
          <div className="mt-1 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            Invested: {formatCurrency(summary.totalCostBasis, summary.currency)}
            {summary.isMultiCurrency ? ` · Mixed FX → ${summary.currency}` : ''}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Unrealized P&amp;L
          </div>
          <div
            className={`mt-2 font-mono text-2xl font-bold tabular-nums ${
              pnlPositive
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {formatSignedCurrency(summary.unrealizedPnl, summary.currency)}
          </div>
          <div
            className={`mt-1 font-mono text-[11px] font-medium tabular-nums ${
              pnlPositive
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {formatPercent(summary.unrealizedPnlPercent)} · Realized:{' '}
            {formatSignedCurrency(summary.realizedPnl, summary.currency)}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Day Change</div>
          <div
            className={`mt-2 font-mono text-2xl font-bold tabular-nums ${
              dayPositive
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {formatSignedCurrency(summary.dayChange, summary.currency)}
          </div>
          <div
            className={`mt-1 font-mono text-[11px] font-medium tabular-nums ${
              dayPositive
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {formatPercent(summary.dayChangePercent)} across {summary.holdingsCount} position
            {summary.holdingsCount === 1 ? '' : 's'}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Weighted Expense Ratio
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {summary.weightedExpenseRatio.toFixed(2)}%
          </div>
          <div className="mt-1 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            Est. {formatCurrency(summary.estimatedAnnualFee, summary.currency)}/yr fee drag
          </div>
        </div>
      </div>

      {/* Empty State with Quick-Add Presets */}
      {!loading && holdings.length === 0 && records.length === 0 && (
        <div className="rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center dark:border-slate-800 dark:bg-[#09090b]">
          <Icon className="mx-auto h-9 w-9 text-slate-400 dark:text-slate-600" />
          <h3 className="mt-3 font-display text-base font-semibold text-slate-900 dark:text-white">
            No {title} tracked yet
          </h3>
          <p className="mx-auto mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
            Log your first {singular} purchase using live market pricing or click a popular fund
            below to pre-fill the order form.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            {presets.map((preset) => (
              <button
                key={preset.ticker}
                type="button"
                onClick={() => onOpenNewTrade(preset.ticker)}
                className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-left transition-colors hover:border-blue-600 hover:bg-blue-50/40 dark:border-slate-800 dark:bg-slate-900/70 dark:hover:border-blue-500 dark:hover:bg-blue-950/30"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                    {preset.ticker}
                  </span>
                  <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                    ER {preset.expenseRatio}%
                  </span>
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  {preset.category}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Charts Row: Allocation + Technical Price Chart */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Allocation Donut */}
        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            {singular} Allocation
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Weight by current market value
          </p>

          {allocationData.length === 0 ? (
            <div className="flex h-60 items-center justify-center text-xs text-slate-500 dark:text-slate-400">
              Add a {singular.toLowerCase()} position to see allocation breakdown.
            </div>
          ) : (
            <>
              <div className="mt-4 h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={allocationData}
                      dataKey="weight"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={52}
                      outerRadius={78}
                      paddingAngle={2}
                      stroke="none"
                    >
                      {allocationData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val: any, _name: any, item: any) => [
                        `${Number(val).toFixed(2)}% (${formatCurrency(
                          item?.payload?.value || 0,
                          item?.payload?.currency || 'USD'
                        )})`,
                        item?.payload?.name || '',
                      ]}
                      contentStyle={{
                        backgroundColor: darkMode ? '#09090b' : '#ffffff',
                        borderColor: darkMode ? '#1e293b' : '#e2e8f0',
                        borderRadius: '0.5rem',
                        fontSize: '12px',
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-3 space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                {allocationData.map((entry) => (
                  <button
                    key={entry.name}
                    type="button"
                    onClick={() => setSelectedSymbol(entry.name)}
                    className="flex w-full items-center justify-between gap-2 text-left text-xs hover:text-blue-600 dark:hover:text-blue-400"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-sm"
                        style={{ backgroundColor: entry.color }}
                      />
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {entry.name}
                      </span>
                      <span className="truncate text-slate-500 dark:text-slate-400">
                        {entry.fullName}
                      </span>
                    </span>
                    <span className="shrink-0 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {entry.weight.toFixed(1)}%
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Technical Price Chart */}
        <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-2 dark:border-slate-800 dark:bg-[#09090b]">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <h3 className="truncate font-display text-sm font-semibold text-slate-900 dark:text-white">
                  {selectedSymbol} Price &amp; Technicals
                </h3>
                {quotes[selectedSymbol] && (
                  <span className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                    {formatCurrency(
                      quotes[selectedSymbol].price,
                      quotes[selectedSymbol].currency
                    )}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Historical chart with SMA50, SMA200, RSI14 &amp; MACD indicators
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {QUICK_RANGES.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setChartRange(r.id)}
                  className={`rounded px-2.5 py-1 font-mono text-[11px] font-medium transition-colors ${
                    chartRange === r.id
                      ? 'bg-slate-900 text-white dark:bg-blue-600'
                      : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                  }`}
                >
                  {r.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setChartRefreshTick((n) => n + 1)}
                title="Refresh chart"
                className="ml-1 rounded border border-slate-200 p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 dark:border-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingChart ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {/* Quick switcher tabs */}
          <div className="mt-3 flex flex-wrap gap-1.5 border-b border-slate-200 pb-3 dark:border-slate-800">
            {(holdings.length > 0
              ? holdings.map((h) => h.ticker)
              : presets.slice(0, 5).map((p) => p.ticker)
            ).map((sym) => (
              <button
                key={sym}
                type="button"
                onClick={() => setSelectedSymbol(sym)}
                className={`rounded border px-2 py-0.5 font-mono text-[11px] transition-colors ${
                  selectedSymbol === sym
                    ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/40 dark:text-blue-300'
                    : 'border-slate-200 text-slate-600 hover:border-slate-300 dark:border-slate-800 dark:text-slate-400 dark:hover:border-slate-700'
                }`}
              >
                {sym}
              </button>
            ))}
          </div>

          <div className="mt-4">
            {loadingChart && !chartData ? (
              <div className="flex h-72 items-center justify-center text-xs text-slate-500 dark:text-slate-400">
                Loading {selectedSymbol} ({chartRange.toUpperCase()}) chart...
              </div>
            ) : chartData && chartData.points.length > 0 ? (
              <StockTechnicalChart
                chartData={chartData}
                trades={selectedTradesAsStockTrades}
                holding={selectedHoldingAsStockHolding}
                darkMode={darkMode}
                priceHeight={240}
                showVolume
                showRsiPanel
                showMacdPanel
              />
            ) : (
              <div className="flex h-72 items-center justify-center text-xs text-slate-500 dark:text-slate-400">
                No historical chart data available for {selectedSymbol} ({chartRange.toUpperCase()}).
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Holdings Table */}
      {holdings.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#09090b]">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                {singular} Holdings
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {holdings.length} active position{holdings.length === 1 ? '' : 's'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {!isMutualFund && (
                <button
                  type="button"
                  onClick={() => void refreshEtfMetrics(true)}
                  disabled={loadingMetrics || holdings.length === 0}
                  title="Refresh SMA50, SMA200, and RSI14 for held ETFs"
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingMetrics ? 'animate-spin' : ''}`} />
                  Refresh Technicals
                </button>
              )}
              <ColumnOrderMenu
                columns={fundHoldingsColumns}
                columnOrder={colOrder.columnOrder}
                isCustomized={colOrder.isCustomized}
                onMoveColumn={colOrder.moveColumn}
                onReorderColumns={colOrder.reorderColumns}
                onReset={colOrder.resetColumnOrder}
              />
            </div>
          </div>

          <HorizontalScrollTable>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                <tr>
                  {colOrder.columnOrder.map((rawColId, colIdx) => {
                    const colId = rawColId as FundHoldingsColId;
                    const pad =
                      colIdx === 0
                        ? 'pl-5 pr-4'
                        : colIdx === colOrder.columnOrder.length - 1
                          ? 'pl-4 pr-5'
                          : 'px-4';
                    const isDragging = colOrder.draggedColId === colId;
                    const isDragOver =
                      colOrder.dragOverColId === colId && colOrder.draggedColId !== colId;
                    const dragClass = isDragging
                      ? 'opacity-40'
                      : isDragOver
                        ? 'bg-blue-50/80 dark:bg-blue-950/40 border-l-2 border-l-blue-500'
                        : '';
                    const colMeta = fundHoldingsColumns.find((c) => c.id === colId);
                    const alignClass = colId === 'instrument' ? 'text-left' : 'text-right';

                    const stickyThClass =
                      colId === 'instrument' && colIdx === 0
                        ? 'sticky left-0 z-20 bg-slate-50 dark:bg-slate-900 border-r border-slate-200/80 dark:border-slate-800/80'
                        : '';

                    return (
                      <th
                        key={colId}
                        {...colOrder.getHeaderDragProps(colId)}
                        title="Drag column header to reorder"
                        className={`${pad} py-3 ${alignClass} ${stickyThClass} whitespace-nowrap cursor-grab active:cursor-grabbing select-none transition-colors ${dragClass}`}
                      >
                        {colMeta?.label || colId}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {holdings.map((h) => {
                  const sym = h.ticker.trim().toUpperCase();
                  const m = metricsMap[sym];
                  const isLoadingMetric = !isMutualFund && loadingMetrics && !m;
                  const retPos = h.totalReturn >= 0;
                  const dayPos = h.dayChange >= 0;

                  const livePrice =
                    m && m.price > 0
                      ? m.price
                      : h.currentPrice > 0
                        ? h.currentPrice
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

                  const rsiHighlightClass = getRsi14HighlightClass(m?.rsi14);
                  const rsiTitle =
                    m?.rsi14 !== null && m?.rsi14 !== undefined
                      ? m.rsi14 < 35
                        ? `RSI14 ${m.rsi14.toFixed(1)} (< 35 oversold threshold)`
                        : m.rsi14 >= 65
                          ? `RSI14 ${m.rsi14.toFixed(1)} (≥ 65 elevated threshold)`
                          : `RSI14 ${m.rsi14.toFixed(1)}`
                      : undefined;

                  const renderCell = (colId: FundHoldingsColId, pad: string, isFirstCol: boolean) => {
                    switch (colId) {
                      case 'instrument':
                        return (
                          <td
                            key={colId}
                            className={`${pad} py-3 ${
                              isFirstCol
                                ? 'sticky left-0 z-10 bg-white dark:bg-[#09090b] group-hover:bg-slate-50 dark:group-hover:bg-slate-900/40 border-r border-slate-100 dark:border-slate-800/80 transition-colors'
                                : ''
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => setSelectedSymbol(h.ticker)}
                              className="text-left"
                            >
                              <div className="font-mono font-semibold text-slate-900 hover:text-blue-600 dark:text-white dark:hover:text-blue-400">
                                {h.ticker}
                              </div>
                              <div className="max-w-[220px] truncate text-[11px] text-slate-500 dark:text-slate-400">
                                {h.name}
                              </div>
                            </button>
                          </td>
                        );
                      case 'units':
                        return (
                          <td
                            key={colId}
                            className={`${pad} py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300`}
                          >
                            {formatShares(h.units)}
                          </td>
                        );
                      case 'avgCost':
                        return (
                          <td
                            key={colId}
                            className={`${pad} py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap`}
                          >
                            {formatCurrency(h.avgCost, h.currency)}
                          </td>
                        );
                      case 'price':
                        return (
                          <td
                            key={colId}
                            className={`${pad} py-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap`}
                          >
                            {formatCurrency(h.currentPrice, h.currency)}
                          </td>
                        );
                      case 'marketValue':
                        return (
                          <td
                            key={colId}
                            className={`${pad} py-3 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-white whitespace-nowrap`}
                          >
                            {formatCurrency(h.marketValue, h.currency)}
                          </td>
                        );
                      case 'dayChange':
                        return (
                          <td
                            key={colId}
                            className={`${pad} py-3 text-right font-mono tabular-nums whitespace-nowrap ${
                              dayPos
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {formatPercent(h.dayChangePercent)}
                          </td>
                        );
                      case 'totalReturn':
                        return (
                          <td
                            key={colId}
                            className={`${pad} py-3 text-right font-mono tabular-nums whitespace-nowrap ${
                              retPos
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            <div>{formatSignedCurrency(h.totalReturn, h.currency)}</div>
                            <div className="text-[10px]">{formatPercent(h.totalReturnPercent)}</div>
                          </td>
                        );
                      case 'sma50':
                        return (
                          <td
                            key={colId}
                            title={sma50Title}
                            className={`${pad} py-3 text-right font-mono tabular-nums whitespace-nowrap transition-colors ${
                              hasSma50 && !isLoadingMetric ? sma50BgClass : ''
                            }`}
                          >
                            {isLoadingMetric ? (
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
                            className={`${pad} py-3 text-right font-mono tabular-nums whitespace-nowrap transition-colors ${
                              hasSma200 && !isLoadingMetric ? sma200BgClass : ''
                            }`}
                          >
                            {isLoadingMetric ? (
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
                        const hasRsi = m?.rsi14 !== null && m?.rsi14 !== undefined;
                        return (
                          <td
                            key={colId}
                            title={rsiTitle}
                            className={`${pad} py-3 text-right font-mono tabular-nums whitespace-nowrap transition-colors ${
                              hasRsi && !isLoadingMetric
                                ? rsiHighlightClass || 'text-slate-800 dark:text-slate-200'
                                : ''
                            }`}
                          >
                            {isLoadingMetric ? (
                              <div className="ml-auto h-4 w-10 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                            ) : hasRsi ? (
                              <span className="text-xs font-medium">{m!.rsi14!.toFixed(1)}</span>
                            ) : (
                              <span className="text-xs text-slate-400">N/A</span>
                            )}
                          </td>
                        );
                      }
                      case 'expenseRatio':
                        return (
                          <td
                            key={colId}
                            className={`${pad} py-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400`}
                          >
                            {h.expenseRatio > 0 ? `${h.expenseRatio.toFixed(2)}%` : '—'}
                          </td>
                        );
                      case 'weight':
                        return (
                          <td
                            key={colId}
                            className={`${pad} py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300`}
                          >
                            {h.weight.toFixed(1)}%
                          </td>
                        );
                      case 'actions':
                        return (
                          <td key={colId} className={`${pad} py-3 text-right`}>
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setSelectedSymbol(h.ticker)}
                                className="rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:text-slate-900 dark:border-slate-800 dark:text-slate-400 dark:hover:border-slate-700 dark:hover:text-slate-200"
                              >
                                Chart
                              </button>
                              <button
                                type="button"
                                onClick={() => onOpenNewTrade(h.ticker)}
                                className="rounded bg-blue-600 px-2 py-1 text-[11px] font-medium text-white transition-colors hover:bg-blue-700"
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
                      className="group transition-colors hover:bg-slate-50 dark:hover:bg-slate-900/40"
                    >
                      {colOrder.columnOrder.map((rawColId, colIdx) => {
                        const pad =
                          colIdx === 0
                            ? 'pl-5 pr-4'
                            : colIdx === colOrder.columnOrder.length - 1
                              ? 'pl-4 pr-5'
                              : 'px-4';
                        return renderCell(rawColId as FundHoldingsColId, pad, colIdx === 0);
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </HorizontalScrollTable>
        </div>
      )}

      {/* Transaction Ledger */}
      {records.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#09090b]">
          <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              {singular} Transaction Ledger
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {records.length} recorded order{records.length === 1 ? '' : 's'}
              {tabName ? ` synced with "${tabName}"` : ''}
            </p>
          </div>

          <HorizontalScrollTable>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                <tr>
                  <th className="px-5 py-3">Date</th>
                  <th className="px-4 py-3">Ticker</th>
                  <th className="px-4 py-3">Side</th>
                  <th className="px-4 py-3 text-right">{isMutualFund ? 'Units' : 'Shares'}</th>
                  <th className="px-4 py-3 text-right">{isMutualFund ? 'NAV' : 'Price'}</th>
                  <th className="px-4 py-3 text-right">Fee</th>
                  <th className="px-4 py-3 text-right">ER %</th>
                  <th className="px-4 py-3">Notes</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {sortedLedger.map((r) => (
                  <tr
                    key={`${r.rowIndex}-${r.ticker}-${r.date}`}
                    className="transition-colors hover:bg-slate-50 dark:hover:bg-slate-900/40"
                  >
                    <td className="px-5 py-3 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {r.date}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-mono font-semibold text-slate-900 dark:text-white">
                        {r.ticker}
                      </div>
                      <div className="max-w-[180px] truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {r.name}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`font-mono text-[11px] font-semibold ${
                          r.type === 'BUY'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {r.type}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {formatShares(r.units)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {formatCurrency(r.price, r.currency)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {formatCurrency(r.fees, r.currency)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {r.expenseRatio > 0 ? `${r.expenseRatio.toFixed(2)}%` : '—'}
                    </td>
                    <td className="max-w-[180px] truncate px-4 py-3 text-slate-500 dark:text-slate-400">
                      {r.notes || '—'}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onEditRecord(r)}
                          aria-label={`Edit ${r.ticker} row ${r.rowIndex}`}
                          className="rounded p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteRecord(r)}
                          aria-label={`Delete ${r.ticker} row ${r.rowIndex}`}
                          className="rounded p-1.5 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </HorizontalScrollTable>
        </div>
      )}
    </div>
  );
}
