import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, ArrowLeft, BellPlus, Plus, RefreshCw, TrendingUp } from 'lucide-react';
import {
  ChartRange,
  Holding,
  MarketChartData,
  MarketQuote,
  Trade,
} from '../types/portfolio';
import { fetchMarketChart } from '../services/marketApi';
import {
  formatCompactVolume,
  formatCurrency,
  formatPercent,
  formatSignedCurrency,
} from '../utils/portfolioMath';
import { StockTechnicalChart } from './StockTechnicalChart';
import {
  BenchmarkRegion,
  MARKET_BENCHMARKS,
  getBenchmarkBySymbol,
} from '../constants/benchmarks';
import { resolveAliasTicker, resolveTickerFromName } from '../utils/stockNameResolver';

const RANGES: { id: ChartRange; label: string }[] = [
  { id: '1mo', label: '1M' },
  { id: '3mo', label: '3M' },
  { id: '6mo', label: '6M' },
  { id: '1y', label: '1Y' },
  { id: '5y', label: '5Y' },
];

const REGION_FILTERS: { id: 'ALL' | BenchmarkRegion; label: string }[] = [
  { id: 'ALL', label: 'All' },
  { id: 'US', label: 'US' },
  { id: 'Nordic', label: 'Nordic' },
  { id: 'Europe', label: 'Europe' },
  { id: 'Asia-Pacific', label: 'Asia-Pacific' },
  { id: 'Commodities', label: 'Gold' },
];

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
  const [regionFilter, setRegionFilter] = useState<'ALL' | BenchmarkRegion>('ALL');
  const [range, setRange] = useState<ChartRange>('3mo');
  const [chartData, setChartData] = useState<MarketChartData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const activeBenchmark = useMemo(() => getBenchmarkBySymbol(activeSymbol), [activeSymbol]);
  const isViewingCustomTicker = !activeBenchmark;

  const visibleBenchmarks = useMemo(
    () =>
      regionFilter === 'ALL'
        ? MARKET_BENCHMARKS
        : MARKET_BENCHMARKS.filter((b) => b.region === regionFilter),
    [regionFilter]
  );

  const canonicalActiveSymbol = useMemo(
    () =>
      resolveAliasTicker(activeSymbol) ||
      resolveTickerFromName(activeSymbol, { quotes, existingTrades: trades }) ||
      activeSymbol,
    [activeSymbol, quotes, trades]
  );

  // Fetch real historical OHLCV + SMA50 + SMA200 + RSI14 + MACD chart data
  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError(null);
      setChartData((prev) =>
        prev &&
        (prev.symbol.toUpperCase() === activeSymbol.toUpperCase() ||
          prev.symbol.toUpperCase() === canonicalActiveSymbol.toUpperCase())
          ? prev
          : null
      );
      try {
        const force = refreshTick > 0;
        const data = await fetchMarketChart(canonicalActiveSymbol, range, force);
        if (!active) return;
        setChartData(data);
        if (data.isFallback) {
          setError(
            `Historical prices for ${activeBenchmark?.label || activeSymbol} could not be loaded right now. Try refreshing.`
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
  }, [activeSymbol, canonicalActiveSymbol, range, refreshTick, activeBenchmark?.label]);

  const resolvedUpperSymbols = useMemo(() => {
    const set = new Set<string>([
      activeSymbol.trim().toUpperCase(),
      canonicalActiveSymbol.trim().toUpperCase(),
    ]);
    if (chartData?.symbol && !chartData.isFallback) {
      set.add(chartData.symbol.trim().toUpperCase());
    }
    return set;
  }, [activeSymbol, canonicalActiveSymbol, chartData?.symbol, chartData?.isFallback]);

  const resolvedPrimarySymbol =
    chartData?.symbol && !chartData.isFallback ? chartData.symbol : canonicalActiveSymbol;

  const activeQuote =
    quotes[resolvedPrimarySymbol] ||
    quotes[canonicalActiveSymbol.toUpperCase()] ||
    quotes[activeSymbol];

  const activeHolding = useMemo(
    () => holdings.find((h) => resolvedUpperSymbols.has(h.ticker.toUpperCase())),
    [holdings, resolvedUpperSymbols]
  );
  const symbolTrades = useMemo(
    () => trades.filter((t) => resolvedUpperSymbols.has(t.ticker.toUpperCase())),
    [trades, resolvedUpperSymbols]
  );

  // When opening an individual stock chart from Holdings/Watchlist, ensure the timeframe covers logged trade dates
  useEffect(() => {
    if (symbolTrades.length === 0) return;
    const sortedDates = symbolTrades
      .map((t) => t.date)
      .filter(Boolean)
      .sort();
    const earliest = sortedDates[0];
    if (!earliest) return;
    const ageDays = (Date.now() - Date.parse(`${earliest}T00:00:00Z`)) / 86_400_000;
    if (!Number.isFinite(ageDays)) return;
    if (ageDays <= 90) return;
    if (ageDays <= 180) setRange((curr) => (curr === '1mo' || curr === '3mo' ? '6mo' : curr));
    else if (ageDays <= 365)
      setRange((curr) => (curr === '1mo' || curr === '3mo' || curr === '6mo' ? '1y' : curr));
    else setRange('5y');
  }, [activeSymbol, inspectToken, symbolTrades.length]);

  const isPositive = (chartData?.change ?? activeQuote?.change ?? 0) >= 0;
  const displayLabel =
    activeBenchmark?.label ||
    activeHolding?.name ||
    chartData?.name ||
    activeQuote?.name ||
    activeSymbol;
  const lastBarIso =
    chartData && chartData.points.length > 0
      ? chartData.points[chartData.points.length - 1].isoDate
      : null;

  return (
    <div className="space-y-6">
      {/* Global Indexes & Gold Cards */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
        <div className="flex flex-col gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Global Indexes &amp; Gold
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Select an index or gold benchmark to inspect price history and technical indicators
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-900">
            {REGION_FILTERS.map((rf) => (
              <button
                key={rf.id}
                type="button"
                onClick={() => setRegionFilter(rf.id)}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  regionFilter === rf.id
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {rf.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {visibleBenchmarks.map((bm) => {
            const q = quotes[bm.symbol];
            const pos = (q?.change ?? 0) >= 0;
            const isSelected = activeSymbol.toUpperCase() === bm.symbol.toUpperCase();
            return (
              <button
                key={bm.symbol}
                type="button"
                onClick={() => onSelectSymbol(bm.symbol)}
                className={`rounded-md border p-3.5 text-left transition-colors ${
                  isSelected
                    ? 'border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/30'
                    : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 dark:border-slate-800 dark:bg-[#09090b] dark:hover:border-slate-700 dark:hover:bg-slate-900/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-2 min-w-0 font-medium text-slate-800 dark:text-slate-100">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: bm.color }}
                    />
                    <span className="truncate">{bm.shortLabel}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-slate-400">
                    {bm.symbol}
                  </span>
                </div>
                <div className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                  {bm.region}
                </div>
                <div className="mt-2 flex items-baseline justify-between gap-2 font-mono tabular-nums">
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
        </div>
      </section>

      {/* Main Interactive Technical Chart Panel */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
        <div className="flex flex-col gap-4 border-b border-slate-200 pb-4 sm:flex-row sm:items-end sm:justify-between dark:border-slate-800">
          <div>
            {isViewingCustomTicker && (
              <button
                type="button"
                onClick={() => onSelectSymbol('^GSPC')}
                className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Indexes
              </button>
            )}
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-mono font-semibold text-slate-900 dark:text-white">
                {displayLabel}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{resolvedPrimarySymbol}</span>
              {activeBenchmark && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{activeBenchmark.region}</span>
                </>
              )}
              {chartData?.exchange && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{chartData.exchange}</span>
                </>
              )}
              {lastBarIso && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">Prev closes thru {lastBarIso}</span>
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

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isViewingCustomTicker && (
              <>
                <button
                  type="button"
                  onClick={() => onCreateAlertForTicker(resolvedPrimarySymbol)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <BellPlus className="h-3.5 w-3.5" />
                  Set Alert
                </button>
                <button
                  type="button"
                  onClick={() => onOpenNewTrade(resolvedPrimarySymbol)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Trade {resolvedPrimarySymbol}
                </button>
              </>
            )}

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

            <button
              type="button"
              onClick={() => setRefreshTick((t) => t + 1)}
              disabled={loading}
              aria-label="Refresh chart"
              title="Refresh chart data"
              className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Technical Chart (Price + SMA50 + SMA200 + RSI14 + MACD + Volume) */}
        <div className="mt-2">
          {error && (
            <div className="mt-3 flex items-center gap-2 rounded-md border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-200">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {loading && !chartData ? (
            <div className="mt-5 flex h-[340px] items-center justify-center rounded-md border border-dashed border-slate-200 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
              Loading market data &amp; technical indicators for {displayLabel}...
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
              onRequestRange={setRange}
            />
          ) : (
            <div className="mt-5 flex h-[320px] flex-col items-center justify-center rounded-md border border-dashed border-slate-200 text-center dark:border-slate-800">
              <TrendingUp className="h-6 w-6 text-slate-400" />
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                No historical price data available for {displayLabel} ({range.toUpperCase()}).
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

        {/* Session Statistics */}
        <div className="mt-6 grid grid-cols-2 gap-4 border-t border-slate-200 pt-5 sm:grid-cols-3 lg:grid-cols-5 dark:border-slate-800">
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
        </div>
      </section>
    </div>
  );
}
