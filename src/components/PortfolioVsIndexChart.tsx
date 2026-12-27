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
import { AlertCircle, ArrowRight, RefreshCw, TrendingUp } from 'lucide-react';
import { ChartRange, Holding, MarketChartData } from '../types/portfolio';
import { fetchMarketChart } from '../services/marketApi';
import { formatPercent } from '../utils/portfolioMath';
import { MARKET_BENCHMARKS } from '../constants/benchmarks';

const RANGES: { id: ChartRange; label: string }[] = [
  { id: '1mo', label: '1M' },
  { id: '3mo', label: '3M' },
  { id: '6mo', label: '6M' },
  { id: '1y', label: '1Y' },
  { id: '5y', label: '5Y' },
];

type ComparisonRow = Record<string, string | number | null>;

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
  const [series, setSeries] = useState<ComparisonRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const selectedKey = selectedSymbols.join(',');
  const topHoldingKey = holdings
    .slice(0, 10)
    .map((h) => `${h.ticker}:${h.weight.toFixed(2)}`)
    .join(',');

  const toggleSymbol = (symbol: string) => {
    setSelectedSymbols((prev) => {
      if (prev.includes(symbol)) {
        // Keep at least one benchmark active
        if (prev.length === 1) return prev;
        return prev.filter((s) => s !== symbol);
      }
      return [...prev, symbol];
    });
  };

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const force = refreshTick > 0;
        const activeBenchmarks = selectedSymbols.filter(Boolean);
        const topHoldings = holdings.slice(0, 10);

        const [benchmarkCharts, holdingCharts] = await Promise.all([
          Promise.all(activeBenchmarks.map((sym) => fetchMarketChart(sym, range, force))),
          Promise.all(topHoldings.map((h) => fetchMarketChart(h.ticker, range, force))),
        ]);

        if (!active) return;

        const validBenchmarks: { symbol: string; chart: MarketChartData }[] = [];
        benchmarkCharts.forEach((chart, idx) => {
          if (chart && chart.points.length > 0) {
            validBenchmarks.push({ symbol: activeBenchmarks[idx], chart });
          }
        });

        if (validBenchmarks.length === 0) {
          setSeries([]);
          setError('Benchmark price data could not be loaded for comparison.');
          return;
        }

        // Build unified date grid sorted chronologically across all selected benchmarks
        const dateLabelMap = new Map<string, string>();
        const benchmarkMaps = validBenchmarks.map(({ symbol, chart }) => {
          const map = new Map<string, number>();
          chart.points.forEach((p) => {
            map.set(p.isoDate, p.close);
            if (!dateLabelMap.has(p.isoDate)) dateLabelMap.set(p.isoDate, p.date);
          });
          return {
            symbol,
            firstClose: chart.points[0]?.close || 0,
            byDate: map,
          };
        });

        const anchorDates = Array.from(dateLabelMap.keys()).sort();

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

        const lastBenchmarkClose = benchmarkMaps.map((bm) => bm.firstClose);
        const lastHoldingClose = validHoldings.map((vh) => vh.firstClose);

        const rows: ComparisonRow[] = anchorDates.map((iso) => {
          const row: ComparisonRow = {
            isoDate: iso,
            date: dateLabelMap.get(iso) || iso,
          };

          benchmarkMaps.forEach((bm, idx) => {
            const c = bm.byDate.get(iso);
            if (typeof c === 'number' && Number.isFinite(c)) {
              lastBenchmarkClose[idx] = c;
            }
            row[bm.symbol] =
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

        setSeries(rows);
      } catch (err: any) {
        if (!active) return;
        setError(err?.message || 'Unable to compute portfolio vs index comparison.');
        setSeries([]);
      } finally {
        if (active) setLoading(false);
      }
    };

    load();
    return () => {
      active = false;
    };
  }, [range, selectedKey, topHoldingKey, refreshTick]);

  const latest = series[series.length - 1];
  const axisColor = darkMode ? '#64748b' : '#94a3b8';
  const gridColor = darkMode ? '#1e293b' : '#e2e8f0';

  const activeBenchmarkDefs = useMemo(
    () => MARKET_BENCHMARKS.filter((b) => selectedSymbols.includes(b.symbol)),
    [selectedSymbols]
  );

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
          </div>
          <div className="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 font-mono text-xs tabular-nums">
            <span className="font-semibold text-blue-600 dark:text-blue-400">
              My Portfolio:{' '}
              {typeof latest?.portfolio === 'number' ? formatPercent(latest.portfolio) : '—'}
            </span>
            {activeBenchmarkDefs.map((bm) => {
              const val = latest?.[bm.symbol];
              return (
                <span key={bm.symbol} style={{ color: bm.color }} className="font-medium">
                  {bm.shortLabel}: {typeof val === 'number' ? formatPercent(val) : '—'}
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
            onClick={() => setRefreshTick((t) => t + 1)}
            disabled={loading}
            aria-label="Refresh comparison chart"
            title="Refresh comparison data"
            className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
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
          return (
            <button
              key={bm.symbol}
              type="button"
              onClick={() => toggleSymbol(bm.symbol)}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[11px] transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'border-slate-400 bg-slate-100 font-semibold text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white'
                  : 'border-slate-200 bg-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800 dark:border-slate-800 dark:text-slate-400 dark:hover:border-slate-700 dark:hover:text-slate-200'
              }`}
            >
              <span
                className="h-2 w-2 rounded-full shrink-0"
                style={{ backgroundColor: bm.color, opacity: active ? 1 : 0.45 }}
              />
              {bm.shortLabel}
            </button>
          );
        })}
      </div>

      {error && (
        <div className="mt-3 flex items-center gap-2 rounded-md border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-200">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="mt-4 w-full" style={{ height }}>
        {loading && series.length === 0 ? (
          <div className="flex h-full items-center justify-center rounded-md border border-dashed border-slate-200 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            Loading Portfolio vs Indexes comparison...
          </div>
        ) : series.length > 0 ? (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={series} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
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
                formatter={(val: any, name: any) => {
                  const key = String(name);
                  const def = MARKET_BENCHMARKS.find((b) => b.symbol === key);
                  return [
                    val !== null && val !== undefined ? formatPercent(Number(val)) : '—',
                    key === 'portfolio' ? 'My Portfolio' : def?.shortLabel || key,
                  ];
                }}
              />
              <Legend
                formatter={(value) => {
                  const key = String(value);
                  const def = MARKET_BENCHMARKS.find((b) => b.symbol === key);
                  return key === 'portfolio' ? 'My Portfolio' : def?.shortLabel || key;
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
              {activeBenchmarkDefs.map((bm) => (
                <Line
                  key={bm.symbol}
                  type="monotone"
                  dataKey={bm.symbol}
                  name={bm.symbol}
                  stroke={bm.color}
                  strokeWidth={1.7}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
              ))}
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
