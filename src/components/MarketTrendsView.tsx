import { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BellPlus, Plus, RefreshCw, Search } from 'lucide-react';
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

interface MarketTrendsViewProps {
  activeSymbol: string;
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
  onSelectSymbol,
  holdings,
  trades,
  quotes,
  darkMode,
  onOpenNewTrade,
  onCreateAlertForTicker,
}: MarketTrendsViewProps) {
  const [range, setRange] = useState<ChartRange>('1mo');
  const [chartData, setChartData] = useState<MarketChartData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [searchResults, setSearchResults] = useState<TickerSearchResult[]>([]);
  const [showSearch, setShowSearch] = useState(false);

  const loadChart = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchMarketChart(activeSymbol, range);
      setChartData(data);
    } catch (err: any) {
      setError(err?.message || `Unable to load market data for ${activeSymbol}.`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadChart();
  }, [activeSymbol, range]);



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
    () => trades.filter((t) => t.ticker === activeSymbol),
    [trades, activeSymbol]
  );

  const isPositive = (chartData?.change ?? activeQuote?.change ?? 0) >= 0;
  const strokeColor = isPositive ? '#10b981' : '#f43f5e';
  const axisColor = darkMode ? '#64748b' : '#94a3b8';
  const gridColor = darkMode ? '#1e293b' : '#e2e8f0';

  const displayLabel =
    BENCHMARKS.find((b) => b.symbol === activeSymbol)?.label || activeSymbol;

  return (
    <div className="space-y-6">
      {/* Live Market Benchmarks / Portfolio Summary Comparison Strip */}
      <section className="grid grid-cols-1 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white sm:grid-cols-2 lg:grid-cols-3 lg:divide-x lg:divide-y-0 dark:divide-slate-800 dark:border-slate-800 dark:bg-[#09090b]">
        {/* Portfolio Overview Card */}
        <div className="p-4">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-600 dark:text-slate-300">My Portfolio</span>
            <span className="font-mono text-[11px] text-blue-500 font-semibold">Total Value</span>
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2 font-mono tabular-nums">
            <span className="text-base font-bold text-slate-900 dark:text-white">
              {formatCurrency(holdings.reduce((acc, h) => acc + h.marketValue, 0))}
            </span>
            <span
              className={`text-xs font-medium ${
                holdings.reduce((acc, h) => acc + h.dayChange, 0) >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {holdings.reduce((acc, h) => acc + h.dayChange, 0) >= 0 ? '▲' : '▼'}{' '}
              {formatPercent(
                holdings.reduce((acc, h) => acc + h.marketValue, 0) > 0
                  ? (holdings.reduce((acc, h) => acc + h.dayChange, 0) /
                      (holdings.reduce((acc, h) => acc + h.marketValue, 0) -
                        holdings.reduce((acc, h) => acc + h.dayChange, 0))) *
                      100
                  : 0
              )}
            </span>
          </div>
        </div>

        {/* S&P 500 Benchmark Card */}
        {(() => {
          const bm = BENCHMARKS[0];
          const q = quotes[bm.symbol];
          const pos = (q?.change ?? 0) >= 0;
          const isSelected = activeSymbol === bm.symbol;
          return (
            <button
              key={bm.symbol}
              type="button"
              onClick={() => onSelectSymbol(bm.symbol)}
              className={`p-4 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                isSelected ? 'bg-blue-50/50 dark:bg-blue-950/20' : ''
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
        })()}

        {/* NASDAQ Benchmark Card */}
        {(() => {
          const bm = BENCHMARKS[1];
          const q = quotes[bm.symbol];
          const pos = (q?.change ?? 0) >= 0;
          const isSelected = activeSymbol === bm.symbol;
          return (
            <button
              key={bm.symbol}
              type="button"
              onClick={() => onSelectSymbol(bm.symbol)}
              className={`p-4 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                isSelected ? 'bg-blue-50/50 dark:bg-blue-950/20' : ''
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
        })()}
      </section>

      {/* Main Interactive Chart Panel */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
        <div className="flex flex-col gap-4 border-b border-slate-200 pb-4 lg:flex-row lg:items-center lg:justify-between dark:border-slate-800">
          {/* Ticker search + Portfolio quick tabs */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative w-64">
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

            {holdings.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                {holdings.slice(0, 8).map((h) => (
                  <button
                    key={h.ticker}
                    type="button"
                    onClick={() => onSelectSymbol(h.ticker)}
                    className={`rounded-md border px-2.5 py-1 font-mono text-xs transition-colors whitespace-nowrap shrink-0 ${
                      activeSymbol === h.ticker
                        ? 'border-blue-600 bg-blue-600/10 font-semibold text-blue-700 dark:border-blue-500 dark:bg-blue-500/15 dark:text-blue-300'
                        : 'border-slate-200 text-slate-600 hover:border-slate-300 hover:text-slate-900 dark:border-slate-800 dark:text-slate-400 dark:hover:border-slate-700 dark:hover:text-slate-200'
                    }`}
                  >
                    {h.ticker}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!activeSymbol.startsWith('^') && (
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
              onClick={loadChart}
              disabled={loading}
              aria-label="Refresh chart"
              className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Selected Instrument Header & Range Tabs */}
        <div className="mt-5 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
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
              {chartData && (
                <span
                  className={`font-mono text-sm font-medium tabular-nums ${
                    isPositive
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {isPositive ? '▲' : '▼'}{' '}
                  {formatSignedCurrency(chartData.change, chartData.currency)} (
                  {formatPercent(chartData.changePercent)})
                </span>
              )}
            </div>
          </div>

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

        {error && (
          <div className="mt-4 rounded-md border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-200">
            {error}
          </div>
        )}

        {/* Price Area Chart */}
        <div className="mt-6 h-[320px] w-full">
          {loading && !chartData ? (
            <div className="flex h-full items-center justify-center rounded-md border border-dashed border-slate-200 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
              Loading market trend chart for {activeSymbol}...
            </div>
          ) : chartData && chartData.points.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData.points} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="trendsAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={strokeColor} stopOpacity={0.24} />
                    <stop offset="95%" stopColor={strokeColor} stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                <XAxis
                  dataKey="date"
                  tick={{ fill: axisColor, fontSize: 11, fontFamily: 'IBM Plex Mono' }}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={38}
                />
                <YAxis
                  domain={['auto', 'auto']}
                  orientation="right"
                  tick={{ fill: axisColor, fontSize: 11, fontFamily: 'IBM Plex Mono' }}
                  tickLine={false}
                  axisLine={false}
                  width={68}
                  tickFormatter={(v: number | string) => `$${Number(v).toFixed(Number(v) >= 1000 ? 0 : 2)}`}
                />
                <ReferenceLine
                  y={chartData.previousClose}
                  stroke={axisColor}
                  strokeDasharray="4 4"
                  strokeOpacity={0.65}
                />
                {activeHolding && (
                  <ReferenceLine
                    y={activeHolding.avgCost}
                    stroke="#2563eb"
                    strokeDasharray="3 3"
                    label={{
                      value: `Avg Cost ${formatCurrency(activeHolding.avgCost)}`,
                      position: 'insideTopLeft',
                      fill: darkMode ? '#60a5fa' : '#2563eb',
                      fontSize: 11,
                      fontFamily: 'IBM Plex Mono',
                    }}
                  />
                )}
                <Tooltip
                  contentStyle={{
                    backgroundColor: darkMode ? '#0f172a' : '#ffffff',
                    borderColor: darkMode ? '#334155' : '#e2e8f0',
                    borderRadius: '6px',
                    fontSize: '12px',
                    fontFamily: 'IBM Plex Mono',
                    color: darkMode ? '#f1f5f9' : '#0f172a',
                  }}
                  formatter={(val: any, name: any) => {
                    if (name === 'close') return [formatCurrency(Number(val), chartData.currency), 'Close'];
                    return [val, name];
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="close"
                  stroke={strokeColor}
                  strokeWidth={2}
                  fill="url(#trendsAreaGrad)"
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div className="flex h-full items-center justify-center rounded-md border border-dashed border-slate-200 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
              No trend data available for this timeframe.
            </div>
          )}
        </div>

        {/* Volume Sub-Chart */}
        {chartData && chartData.points.some((p) => p.volume > 0) && (
          <div className="mt-4 border-t border-slate-200 pt-3 dark:border-slate-800">
            <div className="mb-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Trading Volume
            </div>
            <div className="h-[84px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData.points} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                  <XAxis dataKey="date" hide />
                  <YAxis
                    orientation="right"
                    width={68}
                    tick={{ fill: axisColor, fontSize: 10, fontFamily: 'IBM Plex Mono' }}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(v: number | string) => formatCompactVolume(Number(v))}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: darkMode ? '#0f172a' : '#ffffff',
                      borderColor: darkMode ? '#334155' : '#e2e8f0',
                      borderRadius: '6px',
                      fontSize: '12px',
                      fontFamily: 'IBM Plex Mono',
                      color: darkMode ? '#f1f5f9' : '#0f172a',
                    }}
                    formatter={(val: any) => [formatCompactVolume(Number(val)), 'Volume']}
                  />
                  <Bar
                    dataKey="volume"
                    fill={darkMode ? '#334155' : '#cbd5e1'}
                    radius={[2, 2, 0, 0]}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {/* Live Session Statistics & Position Context */}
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
