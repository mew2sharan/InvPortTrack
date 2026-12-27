import { useEffect, useMemo, useState } from 'react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertCircle, BellPlus, Plus, RefreshCw, Search, TrendingUp } from 'lucide-react';
import {
  ChartRange,
  Holding,
  MarketChartData,
  MarketQuote,
  TickerSearchResult,
  Trade,
} from '../types/portfolio';
import { fetchMarketChart, searchMarketTickers } from '../services/marketApi';
import {
  formatCompactVolume,
  formatCurrency,
  formatPercent,
  formatSignedCurrency,
} from '../utils/portfolioMath';
import { StockTechnicalChart } from './StockTechnicalChart';

const BENCHMARKS = [
  { symbol: '^GSPC', label: 'S&P 500' },
  { symbol: '^IXIC', label: 'NASDAQ' },
  { symbol: '^DJI', label: 'Dow Jones' },
  { symbol: '^RUT', label: 'Russell 2000' },
];

const RANGES: { id: ChartRange; label: string }[] = [
  { id: '1mo', label: '1M' },
  { id: '3mo', label: '3M' },
  { id: '6mo', label: '6M' },
  { id: '1y', label: '1Y' },
  { id: '5y', label: '5Y' },
];

type ChartMode = 'technical' | 'compare';

interface ComparisonPoint {
  isoDate: string;
  date: string;
  portfolio: number | null;
  sp500: number | null;
  nasdaq: number | null;
}

interface MarketTrendsViewProps {
  activeSymbol: string;
  inspectToken?: number;
  onSelectSymbol: (symbol: string) => void;
  holdings: Holding[];
  trades: Trade[];
  quotes: Record<string, MarketQuote>;
  darkMode: boolean;
  onOpenNewTrade: (ticker: string) => void;
  onCreateAlertForTicker: (ticker: string) => void;
}

export function MarketTrendsView({
  activeSymbol,
  inspectToken = 0,
  onSelectSymbol,
  holdings,
  trades,
  quotes,
  darkMode,
  onOpenNewTrade,
  onCreateAlertForTicker,
}: MarketTrendsViewProps) {
  const [chartMode, setChartMode] = useState<ChartMode>('technical');
  const [range, setRange] = useState<ChartRange>('3mo');
  const [chartData, setChartData] = useState<MarketChartData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  // Portfolio vs Indexes comparison state
  const [comparisonSeries, setComparisonSeries] = useState<ComparisonPoint[]>([]);
  const [loadingCompare, setLoadingCompare] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [searchResults, setSearchResults] = useState<TickerSearchResult[]>([]);
  const [showSearch, setShowSearch] = useState(false);

  // Jump straight to Technical Chart whenever user clicks a stock from Holdings or Overview
  useEffect(() => {
    if (inspectToken > 0) {
      setChartMode('technical');
    }
  }, [inspectToken]);

  // Fetch single-symbol real OHLCV + SMA50 + SMA200 + RSI14 + MACD chart data on load/change
  useEffect(() => {
    if (chartMode !== 'technical') return;
    let active = true;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const force = refreshTick > 0;
        const data = await fetchMarketChart(activeSymbol, range, force);
        if (!active) return;
        setChartData(data);
        if (data.isFallback) {
          setError(
            `Live historical prices for ${activeSymbol} could not be reached. Please try refreshing or check your connection.`
          );
        }
      } catch (err: any) {
        if (!active) return;
        setError(err?.message || `Unable to load market data for ${activeSymbol}.`);
        setChartData(null);
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [activeSymbol, range, chartMode, refreshTick]);

  // Fetch real normalized comparison data: Weighted Portfolio vs S&P 500 vs NASDAQ
  const topHoldingKey = holdings
    .slice(0, 10)
    .map((h) => `${h.ticker}:${h.weight.toFixed(2)}`)
    .join(',');

  useEffect(() => {
    if (chartMode !== 'compare') return;
    let active = true;
    const loadCompare = async () => {
      setLoadingCompare(true);
      setCompareError(null);
      try {
        const force = refreshTick > 0;
        const topHoldings = holdings.slice(0, 10);
        const [spData, ndxData, ...holdingCharts] = await Promise.all([
          fetchMarketChart('^GSPC', range, force),
          fetchMarketChart('^IXIC', range, force),
          ...topHoldings.map((h) => fetchMarketChart(h.ticker, range, force)),
        ]);

        if (!active) return;

        if (spData.points.length === 0 && ndxData.points.length === 0) {
          setComparisonSeries([]);
          setCompareError('Live benchmark price data could not be loaded for comparison.');
          return;
        }

        // Anchor date grid to S&P 500 (or NASDAQ if S&P empty)
        const basePoints = spData.points.length > 0 ? spData.points : ndxData.points;
        const dateLabels = new Map<string, string>();
        const spMap = new Map<string, number>();
        const ndxMap = new Map<string, number>();

        spData.points.forEach((p) => {
          spMap.set(p.isoDate, p.close);
          dateLabels.set(p.isoDate, p.date);
        });
        ndxData.points.forEach((p) => {
          ndxMap.set(p.isoDate, p.close);
          if (!dateLabels.has(p.isoDate)) dateLabels.set(p.isoDate, p.date);
        });

        const spStart = spData.points[0]?.close || 0;
        const ndxStart = ndxData.points[0]?.close || 0;

        // Build per-holding normalized % return maps aligned by isoDate
        const validHoldings = topHoldings
          .map((h, idx) => {
            const chart = holdingCharts[idx];
            if (!chart || chart.points.length === 0) return null;
            const byDate = new Map<string, number>();
            chart.points.forEach((p) => byDate.set(p.isoDate, p.close));
            return {
              weight: h.weight > 0 ? h.weight : 1,
              firstClose: chart.points[0].close,
              byDate,
            };
          })
          .filter((item): item is NonNullable<typeof item> => Boolean(item) && item!.firstClose > 0);

        const lastKnownHoldingClose = validHoldings.map((vh) => vh.firstClose);
        let lastSp = spStart;
        let lastNdx = ndxStart;

        const points: ComparisonPoint[] = basePoints.map((bp) => {
          const iso = bp.isoDate;

          if (spMap.has(iso)) lastSp = spMap.get(iso)!;
          if (ndxMap.has(iso)) lastNdx = ndxMap.get(iso)!;

          let weightedReturn = 0;
          let totalWeight = 0;
          validHoldings.forEach((vh, idx) => {
            const c = vh.byDate.get(iso);
            if (typeof c === 'number' && Number.isFinite(c)) {
              lastKnownHoldingClose[idx] = c;
            }
            const pct = ((lastKnownHoldingClose[idx] - vh.firstClose) / vh.firstClose) * 100;
            weightedReturn += pct * vh.weight;
            totalWeight += vh.weight;
          });

          return {
            isoDate: iso,
            date: dateLabels.get(iso) || bp.date,
            portfolio: totalWeight > 0 ? Number((weightedReturn / totalWeight).toFixed(2)) : null,
            sp500: spStart > 0 ? Number((((lastSp - spStart) / spStart) * 100).toFixed(2)) : null,
            nasdaq: ndxStart > 0 ? Number((((lastNdx - ndxStart) / ndxStart) * 100).toFixed(2)) : null,
          };
        });

        setComparisonSeries(points);
      } catch (err: any) {
        if (!active) return;
        setCompareError(err?.message || 'Unable to compute portfolio vs index comparison.');
        setComparisonSeries([]);
      } finally {
        if (active) setLoadingCompare(false);
      }
    };
    loadCompare();
    return () => {
      active = false;
    };
  }, [chartMode, range, topHoldingKey, refreshTick]);

  useEffect(() => {
    const q = searchInput.trim();
    if (!q) {
      setSearchResults([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      const results = await searchMarketTickers(q);
      setSearchResults(results);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const activeQuote = quotes[activeSymbol];
  const activeHolding = holdings.find((h) => h.ticker === activeSymbol);
  const symbolTrades = useMemo(
    () => trades.filter((t) => t.ticker.toUpperCase() === activeSymbol.toUpperCase()),
    [trades, activeSymbol]
  );

  const isPositive = (chartData?.change ?? activeQuote?.change ?? 0) >= 0;
  const axisColor = darkMode ? '#64748b' : '#94a3b8';
  const gridColor = darkMode ? '#1e293b' : '#e2e8f0';

  const displayLabel =
    BENCHMARKS.find((b) => b.symbol === activeSymbol)?.label || activeSymbol;

  const latestCompare = comparisonSeries[comparisonSeries.length - 1];

  const totalPortfolioVal = useMemo(
    () => holdings.reduce((acc, h) => acc + h.marketValue, 0),
    [holdings]
  );
  const totalPortfolioDayChange = useMemo(
    () => holdings.reduce((acc, h) => acc + h.dayChange, 0),
    [holdings]
  );
  const portfolioDayPct =
    totalPortfolioVal - totalPortfolioDayChange > 0
      ? (totalPortfolioDayChange / (totalPortfolioVal - totalPortfolioDayChange)) * 100
      : 0;

  return (
    <div className="space-y-6">
      {/* Live Market Benchmarks / Portfolio Summary Comparison Strip */}
      <section className="grid grid-cols-1 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white sm:grid-cols-2 lg:grid-cols-3 lg:divide-x lg:divide-y-0 dark:divide-slate-800 dark:border-slate-800 dark:bg-[#09090b]">
        {/* Portfolio Overview Card -> switches to Portfolio vs Indexes */}
        <button
          type="button"
          onClick={() => setChartMode('compare')}
          className={`p-4 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-900/60 ${
            chartMode === 'compare' ? 'bg-blue-50/60 dark:bg-blue-950/25' : ''
          }`}
        >
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-600 dark:text-slate-300">
              My Portfolio vs Indexes
            </span>
            <span className="font-mono text-[11px] font-semibold text-blue-600 dark:text-blue-400">
              Compare %
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2 font-mono tabular-nums">
            <span className="text-base font-bold text-slate-900 dark:text-white">
              {formatCurrency(totalPortfolioVal)}
            </span>
            <span
              className={`text-xs font-medium ${
                totalPortfolioDayChange >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {totalPortfolioDayChange >= 0 ? '▲' : '▼'} {formatPercent(portfolioDayPct)}
            </span>
          </div>
        </button>

        {/* S&P 500 & NASDAQ Cards */}
        {BENCHMARKS.slice(0, 2).map((bm) => {
          const q = quotes[bm.symbol];
          const pos = (q?.change ?? 0) >= 0;
          const isSelected = chartMode === 'technical' && activeSymbol === bm.symbol;
          return (
            <button
              key={bm.symbol}
              type="button"
              onClick={() => {
                onSelectSymbol(bm.symbol);
                setChartMode('technical');
              }}
              className={`p-4 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-900/60 ${
                isSelected ? 'bg-blue-50/60 dark:bg-blue-950/25' : ''
              }`}
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-600 dark:text-slate-300">{bm.label}</span>
                <span className="font-mono text-[11px] text-slate-400">{bm.symbol}</span>
              </div>
              <div className="mt-1.5 flex items-baseline justify-between gap-2 font-mono tabular-nums">
                <span className="text-sm font-semibold text-slate-900 dark:text-white">
                  {q ? formatCurrency(q.price, q.currency) : '—'}
                </span>
                {q && (
                  <span
                    className={`text-xs font-medium ${
                      pos
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {pos ? '▲' : '▼'} {formatPercent(q.changePercent)}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </section>

      {/* Main Interactive Chart Panel */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
        {/* Toolbar: Mode Switcher, Search, Holdings Quick Switch, Action Buttons */}
        <div className="flex flex-col gap-4 border-b border-slate-200 pb-4 lg:flex-row lg:items-center lg:justify-between dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-3">
            {/* Mode Switcher */}
            <div className="flex items-center gap-0.5 rounded-md bg-slate-100 p-1 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setChartMode('compare')}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  chartMode === 'compare'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Portfolio vs Indexes
              </button>
              <button
                type="button"
                onClick={() => setChartMode('technical')}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  chartMode === 'technical'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Technical Chart
              </button>
            </div>

            {/* Ticker Search */}
            <div className="relative w-56">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchInput}
                onFocus={() => setShowSearch(true)}
                onBlur={() => window.setTimeout(() => setShowSearch(false), 180)}
                onChange={(e) => {
                  setSearchInput(e.target.value);
                  setShowSearch(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchInput.trim()) {
                    onSelectSymbol(searchInput.trim().toUpperCase());
                    setChartMode('technical');
                    setSearchInput('');
                    setShowSearch(false);
                  }
                }}
                placeholder="Search any stock or ETF..."
                className="w-full rounded-md border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
              {showSearch && searchResults.length > 0 && (
                <div className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-md border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-900">
                  {searchResults.map((item) => (
                    <button
                      key={`${item.symbol}-${item.exchange}`}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        onSelectSymbol(item.symbol.toUpperCase());
                        setChartMode('technical');
                        setSearchInput('');
                        setShowSearch(false);
                      }}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <div className="min-w-0">
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {item.symbol}
                        </span>
                        <span className="ml-2 truncate text-slate-500 dark:text-slate-400">
                          {item.name}
                        </span>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] text-slate-400">
                        {item.exchange}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {chartMode === 'technical' && !activeSymbol.startsWith('^') && (
              <>
                <button
                  type="button"
                  onClick={() => onCreateAlertForTicker(activeSymbol)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <BellPlus className="h-3.5 w-3.5" />
                  Set Alert
                </button>
                <button
                  type="button"
                  onClick={() => onOpenNewTrade(activeSymbol)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Trade {activeSymbol}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setRefreshTick((t) => t + 1)}
              disabled={loading || loadingCompare}
              aria-label="Refresh chart"
              title="Refresh chart data"
              className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading || loadingCompare ? 'animate-spin' : ''}`}
              />
            </button>
          </div>
        </div>

        {/* Portfolio Holdings quick switcher */}
        {holdings.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[11px] font-medium text-slate-400">Holdings:</span>
            {holdings.slice(0, 10).map((h) => (
              <button
                key={h.ticker}
                type="button"
                onClick={() => {
                  onSelectSymbol(h.ticker);
                  setChartMode('technical');
                }}
                className={`rounded-md border px-2.5 py-1 font-mono text-xs transition-colors whitespace-nowrap shrink-0 ${
                  chartMode === 'technical' && activeSymbol === h.ticker
                    ? 'border-blue-600 bg-blue-600/10 font-semibold text-blue-700 dark:border-blue-500 dark:bg-blue-500/15 dark:text-blue-300'
                    : 'border-slate-200 text-slate-600 hover:border-slate-300 hover:text-slate-900 dark:border-slate-800 dark:text-slate-400 dark:hover:border-slate-700 dark:hover:text-slate-200'
                }`}
              >
                {h.ticker}
              </button>
            ))}
          </div>
        )}

        {/* Header + Range Tabs */}
        <div className="mt-5 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          {chartMode === 'compare' ? (
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-mono font-semibold text-slate-900 dark:text-white">
                  Portfolio Performance vs Indexes
                </span>
                <span aria-hidden="true">·</span>
                <span>Normalized % return ({range.toUpperCase()})</span>
              </div>
              <div className="mt-2 flex flex-wrap items-baseline gap-4 font-mono text-sm tabular-nums">
                <span className="text-blue-600 dark:text-blue-400 font-semibold">
                  Portfolio:{' '}
                  {latestCompare?.portfolio !== null && latestCompare?.portfolio !== undefined
                    ? formatPercent(latestCompare.portfolio)
                    : '—'}
                </span>
                <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                  S&P 500:{' '}
                  {latestCompare?.sp500 !== null && latestCompare?.sp500 !== undefined
                    ? formatPercent(latestCompare.sp500)
                    : '—'}
                </span>
                <span className="text-amber-600 dark:text-amber-400 font-medium">
                  NASDAQ:{' '}
                  {latestCompare?.nasdaq !== null && latestCompare?.nasdaq !== undefined
                    ? formatPercent(latestCompare.nasdaq)
                    : '—'}
                </span>
              </div>
            </div>
          ) : (
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-mono font-semibold text-slate-900 dark:text-white">
                  {displayLabel}
                </span>
                {chartData?.name && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{chartData.name}</span>
                  </>
                )}
                {chartData?.exchange && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{chartData.exchange}</span>
                  </>
                )}
              </div>
              <div className="mt-2 flex flex-wrap items-baseline gap-3">
                <span className="font-mono text-3xl font-semibold tabular-nums text-slate-900 dark:text-white">
                  {chartData
                    ? formatCurrency(chartData.price, chartData.currency)
                    : activeQuote
                      ? formatCurrency(activeQuote.price, activeQuote.currency)
                      : '—'}
                </span>
                {chartData && !chartData.isFallback && (
                  <span
                    className={`font-mono text-sm font-medium tabular-nums ${
                      isPositive
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {isPositive ? '▲' : '▼'}{' '}
                    {formatSignedCurrency(chartData.change, chartData.currency)} (
                    {formatPercent(chartData.changePercent)}) · {range.toUpperCase()}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Range Tabs */}
          <div className="flex items-center gap-0.5 rounded-md bg-slate-100 p-1 dark:bg-slate-900">
            {RANGES.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setRange(r.id)}
                className={`rounded px-2.5 py-1 font-mono text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  range === r.id
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>

        {/* Comparison Mode Chart */}
        {chartMode === 'compare' && (
          <div className="mt-5">
            {compareError && (
              <div className="mb-4 flex items-center gap-2 rounded-md border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-200">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{compareError}</span>
              </div>
            )}

            <div className="h-[360px] w-full">
              {loadingCompare ? (
                <div className="flex h-full items-center justify-center rounded-md border border-dashed border-slate-200 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  Loading Portfolio vs S&P 500 & NASDAQ comparison...
                </div>
              ) : comparisonSeries.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={comparisonSeries}
                    margin={{ top: 12, right: 12, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                    <XAxis
                      dataKey="date"
                      tick={{ fill: axisColor, fontSize: 11, fontFamily: 'IBM Plex Mono' }}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={38}
                    />
                    <YAxis
                      orientation="right"
                      tick={{ fill: axisColor, fontSize: 11, fontFamily: 'IBM Plex Mono' }}
                      tickLine={false}
                      axisLine={false}
                      width={64}
                      tickFormatter={(v: number | string) => `${Number(v) >= 0 ? '+' : ''}${Number(v).toFixed(1)}%`}
                    />
                    <ReferenceLine y={0} stroke={axisColor} strokeDasharray="4 4" strokeOpacity={0.65} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: darkMode ? '#09090b' : '#ffffff',
                        borderColor: darkMode ? '#334155' : '#e2e8f0',
                        borderRadius: '6px',
                        fontSize: '12px',
                        fontFamily: 'IBM Plex Mono',
                        color: darkMode ? '#f1f5f9' : '#0f172a',
                      }}
                      formatter={(val: any, name: any) => [
                        val !== null && val !== undefined ? formatPercent(Number(val)) : '—',
                        name === 'portfolio'
                          ? 'My Portfolio'
                          : name === 'sp500'
                            ? 'S&P 500'
                            : 'NASDAQ',
                      ]}
                    />
                    <Legend
                      formatter={(value) =>
                        value === 'portfolio'
                          ? 'My Portfolio'
                          : value === 'sp500'
                            ? 'S&P 500'
                            : 'NASDAQ'
                      }
                      wrapperStyle={{ fontSize: '12px', fontFamily: 'IBM Plex Mono' }}
                    />
                    {holdings.length > 0 && (
                      <Line
                        type="monotone"
                        dataKey="portfolio"
                        stroke="#3b82f6"
                        strokeWidth={2.4}
                        dot={false}
                        connectNulls
                        isAnimationActive={false}
                      />
                    )}
                    <Line
                      type="monotone"
                      dataKey="sp500"
                      stroke="#10b981"
                      strokeWidth={1.8}
                      dot={false}
                      connectNulls
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="nasdaq"
                      stroke="#f59e0b"
                      strokeWidth={1.8}
                      dot={false}
                      connectNulls
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex h-full flex-col items-center justify-center rounded-md border border-dashed border-slate-200 text-center dark:border-slate-800">
                  <TrendingUp className="h-6 w-6 text-slate-400" />
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    No comparison data available right now.
                  </p>
                </div>
              )}
            </div>
            {holdings.length === 0 && (
              <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                Connect a portfolio with open holdings to overlay your weighted portfolio curve against S&P 500 and NASDAQ.
              </p>
            )}
          </div>
        )}

        {/* Technical Chart Mode (Price + SMA50 + SMA200 + RSI14 + MACD + Volume + B/S Markers) */}
        {chartMode === 'technical' && (
          <div className="mt-2">
            {error && (
              <div className="mt-3 flex items-center gap-2 rounded-md border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-200">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {loading && !chartData ? (
              <div className="mt-5 flex h-[340px] items-center justify-center rounded-md border border-dashed border-slate-200 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                Loading real market data & technical indicators for {activeSymbol}...
              </div>
            ) : chartData && chartData.points.length > 0 ? (
              <StockTechnicalChart
                chartData={chartData}
                trades={symbolTrades}
                holding={activeHolding}
                darkMode={darkMode}
                priceHeight={330}
                showVolume={true}
                showRsiPanel={true}
                showMacdPanel={true}
              />
            ) : (
              <div className="mt-5 flex h-[320px] flex-col items-center justify-center rounded-md border border-dashed border-slate-200 text-center dark:border-slate-800">
                <TrendingUp className="h-6 w-6 text-slate-400" />
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  No historical price data available for {activeSymbol} ({range.toUpperCase()}).
                </p>
                <button
                  type="button"
                  onClick={() => setRefreshTick((t) => t + 1)}
                  className="mt-3 rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Retry
                </button>
              </div>
            )}
          </div>
        )}

        {/* Session Statistics & Position Context */}
        <div className="mt-6 grid grid-cols-2 gap-4 border-t border-slate-200 pt-5 sm:grid-cols-3 lg:grid-cols-6 dark:border-slate-800">
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Open</div>
            <div className="mt-1 font-mono text-sm font-medium tabular-nums text-slate-900 dark:text-slate-100">
              {activeQuote ? formatCurrency(activeQuote.open, activeQuote.currency) : '—'}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Day High</div>
            <div className="mt-1 font-mono text-sm font-medium tabular-nums text-slate-900 dark:text-slate-100">
              {activeQuote ? formatCurrency(activeQuote.dayHigh, activeQuote.currency) : '—'}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Day Low</div>
            <div className="mt-1 font-mono text-sm font-medium tabular-nums text-slate-900 dark:text-slate-100">
              {activeQuote ? formatCurrency(activeQuote.dayLow, activeQuote.currency) : '—'}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Prev Close</div>
            <div className="mt-1 font-mono text-sm font-medium tabular-nums text-slate-900 dark:text-slate-100">
              {activeQuote
                ? formatCurrency(activeQuote.previousClose, activeQuote.currency)
                : chartData
                  ? formatCurrency(chartData.previousClose, chartData.currency)
                  : '—'}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Session Volume</div>
            <div className="mt-1 font-mono text-sm font-medium tabular-nums text-slate-900 dark:text-slate-100">
              {activeQuote?.volume ? formatCompactVolume(activeQuote.volume) : '—'}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Your Position</div>
            <div className="mt-1 font-mono text-sm font-medium tabular-nums text-slate-900 dark:text-slate-100">
              {activeHolding
                ? `${activeHolding.shares} sh · ${formatPercent(activeHolding.totalReturnPercent)}`
                : `${symbolTrades.length} logged trades`}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
