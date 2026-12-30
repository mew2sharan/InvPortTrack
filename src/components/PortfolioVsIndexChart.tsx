import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { AlertCircle, ArrowRight, Loader2, RefreshCw, TrendingUp } from 'lucide-react';
import { ChartRange, Holding, MarketChartData } from '../types/portfolio';
import { fetchMarketChart } from '../services/marketApi';
import { formatPercent } from '../utils/portfolioMath';
import { MARKET_BENCHMARKS, getBenchmarkBySymbol } from '../constants/benchmarks';

const RANGES: { id: ChartRange; label: string }[] = [
  { id: '1mo', label: '1M' },
  { id: '3mo', label: '3M' },
  { id: '6mo', label: '6M' },
  { id: '1y', label: '1Y' },
  { id: '5y', label: '5Y' },
];

type ComparisonRow = Record<string, string | number | null>;

function toSeriesKey(symbol: string): string {
  return `bm_${symbol.replace(/[^A-Za-z0-9]/g, '_')}`;
}

function cacheKey(range: ChartRange, symbol: string): string {
  return `${range}::${symbol.trim().toUpperCase()}`;
}

function formatComparisonAxisTick(iso: string, range: ChartRange): string {
  if (!iso || typeof iso !== 'string') return '';
  const ts = Date.parse(`${iso}T00:00:00Z`);
  if (!Number.isFinite(ts)) return iso;
  return new Date(ts).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(range === '1y' || range === '5y' ? { year: '2-digit' } : {}),
    timeZone: 'UTC',
  });
}

function formatComparisonTooltipDate(iso: string): string {
  if (!iso || typeof iso !== 'string') return '';
  const ts = Date.parse(`${iso}T00:00:00Z`);
  if (!Number.isFinite(ts)) return iso;
  const formatted = new Date(ts).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return `${formatted} (${iso})`;
}

interface PortfolioVsIndexChartProps {
  holdings: Holding[];
  darkMode: boolean;
  height?: number;
  initialRange?: ChartRange;
  onViewIndexes?: () => void;
}

export function PortfolioVsIndexChart({
  holdings,
  darkMode,
  height = 300,
  initialRange = '3mo',
  onViewIndexes,
}: PortfolioVsIndexChartProps) {
  const [range, setRange] = useState<ChartRange>(initialRange);
  const [selectedSymbols, setSelectedSymbols] = useState<string[]>(() =>
    MARKET_BENCHMARKS.filter((b) => b.defaultCompare).map((b) => b.symbol)
  );

  // Per-(range, symbol) loaded chart cache so toggling extra indexes only fetches missing ones
  const [chartsByKey, setChartsByKey] = useState<Record<string, MarketChartData>>({});
  const [loadingSymbols, setLoadingSymbols] = useState<Record<string, boolean>>({});
  const [failedSymbols, setFailedSymbols] = useState<Record<string, string>>({});

  const chartsRef = useRef<Record<string, MarketChartData>>({});
  chartsRef.current = chartsByKey;
  const inflightRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const topHoldings = useMemo(() => holdings.slice(0, 10), [holdings]);
  const topHoldingTickersKey = topHoldings.map((h) => h.ticker).join(',');

  // Fetch a single symbol on demand for the given range
  const fetchSymbolChart = useCallback(
    async (symbol: string, targetRange: ChartRange, force = false): Promise<MarketChartData | null> => {
      const upper = symbol.trim().toUpperCase();
      const key = cacheKey(targetRange, upper);

      if (!force && chartsRef.current[key]?.points?.length) {
        return chartsRef.current[key];
      }
      if (!force && inflightRef.current.has(key)) {
        return null;
      }

      inflightRef.current.add(key);
      if (mountedRef.current) {
        setLoadingSymbols((prev) => ({ ...prev, [upper]: true }));
        setFailedSymbols((prev) => {
          if (!(upper in prev)) return prev;
          const next = { ...prev };
          delete next[upper];
          return next;
        });
      }

      try {
        const data = await fetchMarketChart(upper, targetRange, force);
        if (!mountedRef.current) return null;

        if (data && Array.isArray(data.points) && data.points.length > 0 && !data.isFallback) {
          setChartsByKey((prev) => ({ ...prev, [key]: data }));
          setFailedSymbols((prev) => {
            if (!(upper in prev)) return prev;
            const next = { ...prev };
            delete next[upper];
            return next;
          });
          return data;
        }

        // Record failure only for benchmark symbols so user gets clear feedback
        if (getBenchmarkBySymbol(upper)) {
          setFailedSymbols((prev) => ({
            ...prev,
            [upper]: `No price data returned for ${getBenchmarkBySymbol(upper)?.shortLabel || upper}.`,
          }));
        }
        return null;
      } catch {
        if (mountedRef.current && getBenchmarkBySymbol(upper)) {
          setFailedSymbols((prev) => ({
            ...prev,
            [upper]: `Could not load ${getBenchmarkBySymbol(upper)?.shortLabel || upper}.`,
          }));
        }
        return null;
      } finally {
        inflightRef.current.delete(key);
        if (mountedRef.current) {
          setLoadingSymbols((prev) => {
            if (!prev[upper]) return prev;
            const next = { ...prev };
            delete next[upper];
            return next;
          });
        }
      }
    },
    []
  );

  // Ensure all selected benchmarks & top holdings are loaded for the current range (fetches only missing ones)
  useEffect(() => {
    const neededSymbols = Array.from(
      new Set([...selectedSymbols, ...topHoldings.map((h) => h.ticker)])
    );

    neededSymbols.forEach((sym) => {
      const key = cacheKey(range, sym);
      if (!chartsRef.current[key]?.points?.length) {
        void fetchSymbolChart(sym, range, false);
      }
    });
  }, [range, selectedSymbols, topHoldingTickersKey, fetchSymbolChart, topHoldings]);

  const handleRefresh = useCallback(() => {
    const neededSymbols = Array.from(
      new Set([...selectedSymbols, ...topHoldings.map((h) => h.ticker)])
    );
    neededSymbols.forEach((sym) => {
      void fetchSymbolChart(sym, range, true);
    });
  }, [selectedSymbols, topHoldings, range, fetchSymbolChart]);

  // Toggle an index chip; newly added symbols are immediately fetched by the effect above
  const toggleSymbol = useCallback((symbol: string) => {
    const upper = symbol.trim().toUpperCase();
    setSelectedSymbols((prev) => {
      if (prev.includes(upper)) {
        if (prev.length === 1) return prev;
        return prev.filter((s) => s !== upper);
      }
      return [...prev, upper];
    });
  }, []);

  // Clear per-symbol failures when range changes so they retry cleanly
  useEffect(() => {
    setFailedSymbols({});
  }, [range]);

  const activeBenchmarkDefs = useMemo(
    () => MARKET_BENCHMARKS.filter((b) => selectedSymbols.includes(b.symbol)),
    [selectedSymbols]
  );

  // Map series key -> display label for tooltips/legend
  const labelBySeriesKey = useMemo(() => {
    const map: Record<string, string> = { portfolio: 'My Portfolio' };
    MARKET_BENCHMARKS.forEach((bm) => {
      map[toSeriesKey(bm.symbol)] = bm.shortLabel;
    });
    return map;
  }, []);

  // Build aligned comparison series from whichever selected benchmarks & holdings have loaded
  const series = useMemo<ComparisonRow[]>(() => {
    const loadedBenchmarks = activeBenchmarkDefs
      .map((bm) => ({
        def: bm,
        seriesKey: toSeriesKey(bm.symbol),
        chart: chartsByKey[cacheKey(range, bm.symbol)],
      }))
      .filter((item): item is { def: (typeof activeBenchmarkDefs)[number]; seriesKey: string; chart: MarketChartData } =>
        Boolean(item.chart && item.chart.points.length > 0)
      );

    if (loadedBenchmarks.length === 0) return [];

    // Unified sorted chronological date axis across all loaded benchmarks
    const dateLabelMap = new Map<string, string>();
    const benchmarkMaps = loadedBenchmarks.map(({ seriesKey, chart }) => {
      const byDate = new Map<string, number>();
      chart.points.forEach((p) => {
        byDate.set(p.isoDate, p.close);
        if (!dateLabelMap.has(p.isoDate)) dateLabelMap.set(p.isoDate, p.date);
      });
      return {
        seriesKey,
        firstClose: chart.points[0]?.close || 0,
        byDate,
      };
    });

    const anchorDates = Array.from(dateLabelMap.keys()).sort();

    const validHoldings = topHoldings
      .map((h) => {
        const chart = chartsByKey[cacheKey(range, h.ticker)];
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

    const lastBenchmarkClose = benchmarkMaps.map((bm) => bm.firstClose);
    const lastHoldingClose = validHoldings.map((vh) => vh.firstClose);

    return anchorDates.map((iso) => {
      const row: ComparisonRow = {
        isoDate: iso,
        date: dateLabelMap.get(iso) || iso,
      };

      benchmarkMaps.forEach((bm, idx) => {
        const c = bm.byDate.get(iso);
        if (typeof c === 'number' && Number.isFinite(c)) {
          lastBenchmarkClose[idx] = c;
        }
        row[bm.seriesKey] =
          bm.firstClose > 0
            ? Number((((lastBenchmarkClose[idx] - bm.firstClose) / bm.firstClose) * 100).toFixed(2))
            : null;
      });

      let weightedReturn = 0;
      let totalWeight = 0;
      validHoldings.forEach((vh, idx) => {
        const c = vh.byDate.get(iso);
        if (typeof c === 'number' && Number.isFinite(c)) {
          lastHoldingClose[idx] = c;
        }
        const pct = ((lastHoldingClose[idx] - vh.firstClose) / vh.firstClose) * 100;
        weightedReturn += pct * vh.weight;
        totalWeight += vh.weight;
      });
      row.portfolio =
        totalWeight > 0 ? Number((weightedReturn / totalWeight).toFixed(2)) : null;

      return row;
    });
  }, [activeBenchmarkDefs, chartsByKey, range, topHoldings]);

  const latest = series[series.length - 1];
  const axisColor = darkMode ? '#64748b' : '#94a3b8';
  const gridColor = darkMode ? '#1e293b' : '#e2e8f0';

  const loadingBenchmarkLabels = activeBenchmarkDefs
    .filter((bm) => loadingSymbols[bm.symbol])
    .map((bm) => bm.shortLabel);
  const isAnyLoading = Object.keys(loadingSymbols).length > 0;
  const activeFailedMessages = activeBenchmarkDefs
    .filter((bm) => failedSymbols[bm.symbol])
    .map((bm) => ({ symbol: bm.symbol, label: bm.shortLabel, msg: failedSymbols[bm.symbol] }));

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
      {/* Header row */}
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-4 sm:flex-row sm:items-start sm:justify-between dark:border-slate-800">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Portfolio vs Indexes
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              · Normalized % return ({range.toUpperCase()})
            </span>
            {loadingBenchmarkLabels.length > 0 && (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400">
                <Loader2 className="h-3 w-3 animate-spin" />
                Loading {loadingBenchmarkLabels.join(', ')}...
              </span>
            )}
          </div>
          <div className="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 font-mono text-xs tabular-nums">
            <span className="font-semibold text-blue-600 dark:text-blue-400">
              My Portfolio:{' '}
              {typeof latest?.portfolio === 'number' ? formatPercent(latest.portfolio) : '—'}
            </span>
            {activeBenchmarkDefs.map((bm) => {
              const val = latest?.[toSeriesKey(bm.symbol)];
              const isLoadingBm = Boolean(loadingSymbols[bm.symbol]);
              return (
                <span key={bm.symbol} style={{ color: bm.color }} className="font-medium">
                  {bm.shortLabel}:{' '}
                  {isLoadingBm && typeof val !== 'number'
                    ? '...'
                    : typeof val === 'number'
                      ? formatPercent(val)
                      : '—'}
                </span>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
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
            onClick={handleRefresh}
            disabled={isAnyLoading}
            aria-label="Refresh comparison chart"
            title="Refresh comparison data"
            className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isAnyLoading ? 'animate-spin' : ''}`} />
          </button>
          {onViewIndexes && (
            <button
              type="button"
              onClick={onViewIndexes}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              All Indexes
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Benchmark comparison selector chips */}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[11px] font-medium text-slate-400">Compare:</span>
        {MARKET_BENCHMARKS.map((bm) => {
          const active = selectedSymbols.includes(bm.symbol);
          const isLoadingBm = Boolean(loadingSymbols[bm.symbol]);
          const hasFailed = Boolean(failedSymbols[bm.symbol]);
          return (
            <button
              key={bm.symbol}
              type="button"
              onClick={() => toggleSymbol(bm.symbol)}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[11px] transition-colors whitespace-nowrap shrink-0 ${
                active && hasFailed
                  ? 'border-rose-400 bg-rose-50 font-medium text-rose-700 dark:border-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
                  : active
                    ? 'border-slate-400 bg-slate-100 font-semibold text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white'
                    : 'border-slate-200 bg-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800 dark:border-slate-800 dark:text-slate-400 dark:hover:border-slate-700 dark:hover:text-slate-200'
              }`}
            >
              {isLoadingBm ? (
                <Loader2 className="h-2.5 w-2.5 animate-spin shrink-0" style={{ color: bm.color }} />
              ) : (
                <span
                  className="h-2 w-2 rounded-full shrink-0"
                  style={{ backgroundColor: bm.color, opacity: active ? 1 : 0.45 }}
                />
              )}
              {bm.shortLabel}
            </button>
          );
        })}
      </div>

      {activeFailedMessages.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-200">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>
              Could not load data for:{' '}
              {activeFailedMessages.map((f) => f.label).join(', ')}.
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              activeFailedMessages.forEach((f) => void fetchSymbolChart(f.symbol, range, true));
            }}
            className="rounded border border-rose-400/60 px-2 py-0.5 text-[11px] font-medium hover:bg-rose-100 dark:hover:bg-rose-900/40"
          >
            Retry
          </button>
        </div>
      )}

      <div className="mt-4 w-full" style={{ height }}>
        {isAnyLoading && series.length === 0 ? (
          <div className="flex h-full items-center justify-center rounded-md border border-dashed border-slate-200 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            Loading Portfolio vs Indexes comparison...
          </div>
        ) : series.length > 0 ? (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={series} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
              <XAxis
                dataKey="isoDate"
                tickFormatter={(iso: string) => formatComparisonAxisTick(iso, range)}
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
                tickFormatter={(v: number | string) =>
                  `${Number(v) >= 0 ? '+' : ''}${Number(v).toFixed(1)}%`
                }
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
                labelFormatter={(iso: any) => formatComparisonTooltipDate(String(iso))}
                formatter={(val: any, name: any) => {
                  const key = String(name);
                  return [
                    val !== null && val !== undefined ? formatPercent(Number(val)) : '—',
                    labelBySeriesKey[key] || key,
                  ];
                }}
              />
              <Legend
                formatter={(value) => {
                  const key = String(value);
                  return labelBySeriesKey[key] || key;
                }}
                wrapperStyle={{ fontSize: '11px', fontFamily: 'IBM Plex Mono' }}
              />
              {holdings.length > 0 && (
                <Line
                  type="monotone"
                  dataKey="portfolio"
                  name="portfolio"
                  stroke="#3b82f6"
                  strokeWidth={2.4}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
              )}
              {activeBenchmarkDefs.map((bm) => {
                const sKey = toSeriesKey(bm.symbol);
                if (!chartsByKey[cacheKey(range, bm.symbol)]?.points?.length) return null;
                return (
                  <Line
                    key={bm.symbol}
                    type="monotone"
                    dataKey={sKey}
                    name={sKey}
                    stroke={bm.color}
                    strokeWidth={1.7}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                );
              })}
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
          Connect a portfolio with open holdings to overlay your weighted portfolio curve against these benchmarks.
        </p>
      )}
    </section>
  );
}
