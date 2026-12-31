import { useMemo, useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChartRange, Holding, MarketChartData, Trade } from '../types/portfolio';
import {
  formatAxisCurrency,
  formatCompactVolume,
  formatCurrency,
  formatShares,
  getRsi14HighlightClass,
} from '../utils/portfolioMath';

interface StockTechnicalChartProps {
  chartData: MarketChartData;
  trades: Trade[];
  holding?: Holding;
  darkMode: boolean;
  priceHeight?: number;
  showVolume?: boolean;
  showRsiPanel?: boolean;
  showMacdPanel?: boolean;
  onRequestRange?: (range: ChartRange) => void;
}

interface MappedTradeMarker {
  trade: Trade;
  barDate: string;
  barIsoDate: string;
  yValue: number;
}

interface TradeDateLine {
  barIsoDate: string;
  displayLabel: string;
  stroke: string;
}

function formatIsoAxisTick(iso: string, range: ChartRange): string {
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

function formatIsoTooltipDate(iso: string): string {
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

interface EnrichedChartRow {
  timestamp: number;
  isoDate: string;
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  sma50: number | null;
  sma200: number | null;
  rsi14: number | null;
  macd: number | null;
  macdSignal: number | null;
  macdHist: number | null;
  tradesOnBar: Trade[];
}

function renderTradeDot(type: 'BUY' | 'SELL') {
  return (props: any) => {
    const { cx, cy } = props;
    if (typeof cx !== 'number' || typeof cy !== 'number' || Number.isNaN(cx) || Number.isNaN(cy)) {
      return <g />;
    }
    const isBuy = type === 'BUY';
    const fill = isBuy ? '#10b981' : '#f43f5e';
    const label = isBuy ? 'B' : 'S';

    return (
      <g transform={`translate(${cx}, ${cy})`}>
        <circle r={8} fill={fill} stroke="#ffffff" strokeWidth={1.75} />
        <text
          x={0}
          y={3}
          textAnchor="middle"
          fill="#ffffff"
          fontSize={9}
          fontWeight={700}
          fontFamily="IBM Plex Mono, monospace"
        >
          {label}
        </text>
      </g>
    );
  };
}

export function StockTechnicalChart({
  chartData,
  trades,
  holding,
  darkMode,
  priceHeight = 320,
  showVolume = true,
  showRsiPanel = true,
  showMacdPanel = false,
  onRequestRange,
}: StockTechnicalChartProps) {
  const [showSma50, setShowSma50] = useState(true);
  const [showSma200, setShowSma200] = useState(true);
  const [showAvgLine, setShowAvgLine] = useState(true);
  const [showTrades, setShowTrades] = useState(true);
  const [showRsi, setShowRsi] = useState(showRsiPanel);
  const [showMacd, setShowMacd] = useState(showMacdPanel);

  const currency = chartData.currency || holding?.currency || 'USD';
  const isPositive = chartData.change >= 0;
  const strokeColor = isPositive ? '#10b981' : '#f43f5e';
  const axisColor = darkMode ? '#64748b' : '#94a3b8';
  const gridColor = darkMode ? '#1e293b' : '#e2e8f0';
  const avgColor = darkMode ? '#60a5fa' : '#2563eb';
  const syncId = `meridian-chart-${chartData.symbol}`;

  // Map ticker buy/sell trades onto matching chart bars + deduplicated vertical date lines
  const { enrichedRows, mappedMarkers, dateLines, outOfRangeTradesCount, recommendedRange } =
    useMemo(() => {
      const pts = chartData.points || [];
      const tradesByBarIndex = new Map<number, Trade[]>();
      const markers: MappedTradeMarker[] = [];
      const linesByIso = new Map<string, Trade[]>();
      let outCount = 0;
      let earliestTradeIso = '';

      if (trades.length > 0) {
        const sortedDates = trades
          .map((t) => t.date)
          .filter(Boolean)
          .sort();
        earliestTradeIso = sortedDates[0] || '';
      }

      if (pts.length > 0 && trades.length > 0) {
        const minIso = pts[0].isoDate;
        const maxIso = pts[pts.length - 1].isoDate;

        for (const t of trades) {
          if (t.date < minIso || t.date > maxIso) {
            outCount += 1;
            continue;
          }
          // Find exact isoDate match or earliest bar on/after trade date
          let matchedIdx = pts.findIndex((p) => p.isoDate === t.date);
          if (matchedIdx === -1) {
            matchedIdx = pts.findIndex((p) => p.isoDate >= t.date);
          }
          if (matchedIdx === -1) {
            matchedIdx = pts.length - 1;
          }

          const bar = pts[matchedIdx];
          const arr = tradesByBarIndex.get(matchedIdx) || [];
          arr.push(t);
          tradesByBarIndex.set(matchedIdx, arr);

          const ratio = bar.close > 0 && t.price > 0 ? t.price / bar.close : 1;
          const yValue = t.price > 0 && ratio > 0.2 && ratio < 5 ? t.price : bar.close;

          markers.push({
            trade: t,
            barDate: bar.date,
            barIsoDate: bar.isoDate,
            yValue,
          });

          const existingForIso = linesByIso.get(bar.isoDate) || [];
          existingForIso.push(t);
          linesByIso.set(bar.isoDate, existingForIso);
        }
      }

      const lines: TradeDateLine[] = Array.from(linesByIso.entries()).map(([barIsoDate, list]) => {
        const hasBuy = list.some((x) => x.type === 'BUY');
        const hasSell = list.some((x) => x.type === 'SELL');
        const prefix = hasBuy && hasSell ? 'B/S' : hasBuy ? 'BUY' : 'SELL';
        const stroke = hasBuy && hasSell ? '#f59e0b' : hasBuy ? '#10b981' : '#f43f5e';
        const exactDate = list.length === 1 ? list[0].date : barIsoDate;
        return {
          barIsoDate,
          displayLabel: `${prefix} ${exactDate}`,
          stroke,
        };
      });

      let suggested: ChartRange | null = null;
      if (outCount > 0 && earliestTradeIso) {
        const ageDays = (Date.now() - Date.parse(`${earliestTradeIso}T00:00:00Z`)) / 86_400_000;
        if (ageDays <= 180) suggested = '6mo';
        else if (ageDays <= 365) suggested = '1y';
        else suggested = '5y';
      }

      const rows: EnrichedChartRow[] = pts.map((p, idx) => ({
        ...p,
        tradesOnBar: tradesByBarIndex.get(idx) || [],
      }));

      return {
        enrichedRows: rows,
        mappedMarkers: markers,
        dateLines: lines,
        outOfRangeTradesCount: outCount,
        recommendedRange: suggested,
      };
    }, [chartData.points, trades]);

  // Compute Y-axis domain so price, SMA50, SMA200, avgCost dotted line, and Buy/Sell dots all stay comfortably visible
  const yDomain = useMemo<[number, number] | ['auto', 'auto']>(() => {
    if (enrichedRows.length === 0) return ['auto', 'auto'];
    let min = Infinity;
    let max = -Infinity;

    for (const r of enrichedRows) {
      if (r.close < min) min = r.close;
      if (r.close > max) max = r.close;
      if (showSma50 && r.sma50 !== null) {
        if (r.sma50 < min) min = r.sma50;
        if (r.sma50 > max) max = r.sma50;
      }
      if (showSma200 && r.sma200 !== null) {
        if (r.sma200 < min) min = r.sma200;
        if (r.sma200 > max) max = r.sma200;
      }
    }

    if (showAvgLine && holding && holding.avgCost > 0) {
      const avgRatio = chartData.price > 0 ? holding.avgCost / chartData.price : 1;
      if (avgRatio > 0.15 && avgRatio < 6) {
        if (holding.avgCost < min) min = holding.avgCost;
        if (holding.avgCost > max) max = holding.avgCost;
      }
    }

    if (showTrades) {
      for (const m of mappedMarkers) {
        if (m.yValue < min) min = m.yValue;
        if (m.yValue > max) max = m.yValue;
      }
    }

    if (!Number.isFinite(min) || !Number.isFinite(max)) return ['auto', 'auto'];
    const pad = Math.max((max - min) * 0.08, min * 0.015, 0.01);
    return [Math.max(0, Number((min - pad).toFixed(4))), Number((max + pad).toFixed(4))];
  }, [enrichedRows, showSma50, showSma200, showAvgLine, showTrades, holding, mappedMarkers, chartData.price]);

  const latestRsi = chartData.latestRsi14;
  const rsiHighlightClass = getRsi14HighlightClass(latestRsi);
  const rsiStatus =
    latestRsi === null
      ? '—'
      : latestRsi >= 65
        ? 'High'
        : latestRsi < 35
          ? 'Low'
          : 'Neutral';

  const rsiStatusColor =
    latestRsi === null
      ? 'text-slate-400'
      : rsiHighlightClass
        ? ''
        : 'text-sky-600 dark:text-sky-400';

  return (
    <div>
      {/* Indicator Controls & Live Readouts */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-y border-slate-200 py-2.5 text-xs dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowSma50((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 font-mono text-[11px] transition-colors whitespace-nowrap shrink-0 ${
              showSma50
                ? 'border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                : 'border-slate-200 text-slate-400 dark:border-slate-800 dark:text-slate-500'
            }`}
          >
            <span className="h-0.5 w-2.5 bg-amber-500" />
            <span>SMA50</span>
            {chartData.latestSma50 !== null && (
              <span className="tabular-nums">
                {formatCurrency(chartData.latestSma50, currency)}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowSma200((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 font-mono text-[11px] transition-colors whitespace-nowrap shrink-0 ${
              showSma200
                ? 'border-violet-500/50 bg-violet-500/10 text-violet-700 dark:text-violet-300'
                : 'border-slate-200 text-slate-400 dark:border-slate-800 dark:text-slate-500'
            }`}
          >
            <span className="h-0.5 w-2.5 bg-violet-500" />
            <span>SMA200</span>
            {chartData.latestSma200 !== null && (
              <span className="tabular-nums">
                {formatCurrency(chartData.latestSma200, currency)}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowRsi((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 font-mono text-[11px] transition-colors whitespace-nowrap shrink-0 ${
              showRsi
                ? rsiHighlightClass
                  ? `border-transparent ${rsiHighlightClass}`
                  : 'border-sky-500/50 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                : 'border-slate-200 text-slate-400 dark:border-slate-800 dark:text-slate-500'
            }`}
          >
            <span className="h-0.5 w-2.5 bg-sky-500" />
            <span>RSI14</span>
            <span className={`tabular-nums font-semibold ${showRsi && rsiHighlightClass ? '' : rsiStatusColor}`}>
              {latestRsi !== null ? `${latestRsi.toFixed(1)}` : '—'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowMacd((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 font-mono text-[11px] transition-colors whitespace-nowrap shrink-0 ${
              showMacd
                ? 'border-indigo-500/50 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300'
                : 'border-slate-200 text-slate-400 dark:border-slate-800 dark:text-slate-500'
            }`}
          >
            <span className="h-0.5 w-2.5 bg-indigo-500" />
            <span>MACD</span>
            <span className="tabular-nums font-semibold">
              {chartData.latestMacd !== null && chartData.latestMacd !== undefined
                ? chartData.latestMacd.toFixed(2)
                : '—'}
            </span>
          </button>

          {holding && (
            <button
              type="button"
              onClick={() => setShowAvgLine((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 font-mono text-[11px] transition-colors whitespace-nowrap shrink-0 ${
                showAvgLine
                  ? 'border-blue-500/50 bg-blue-500/10 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 text-slate-400 dark:border-slate-800 dark:text-slate-500'
              }`}
            >
              <span className="h-0 w-3 border-t-2 border-dotted border-blue-500" />
              <span>Avg {formatCurrency(holding.avgCost, holding.currency)}</span>
            </button>
          )}

          {(trades.length > 0 || Boolean(holding)) && (
            <button
              type="button"
              role="switch"
              aria-checked={showTrades}
              onClick={() => setShowTrades((v) => !v)}
              title="Enable or disable marking your buy and sell trade dates on this chart"
              className={`inline-flex items-center gap-2 rounded border px-2.5 py-1 font-mono text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                showTrades
                  ? 'border-emerald-600/60 bg-emerald-500/10 text-emerald-700 dark:border-emerald-500/50 dark:text-emerald-300'
                  : 'border-slate-300 bg-transparent text-slate-500 hover:border-slate-400 hover:text-slate-800 dark:border-slate-700 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <span
                className={`relative inline-flex h-3.5 w-6 shrink-0 items-center rounded-full transition-colors ${
                  showTrades ? 'bg-emerald-600 dark:bg-emerald-500' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-2.5 w-2.5 transform rounded-full bg-white transition-transform ${
                    showTrades ? 'translate-x-3' : 'translate-x-0.5'
                  }`}
                />
              </span>
              <span>
                My Trades: {showTrades ? 'On' : 'Off'} (
                {trades.length > 0 ? `${mappedMarkers.length}/${trades.length}` : '0 logged'})
              </span>
            </button>
          )}
        </div>

        {outOfRangeTradesCount > 0 && showTrades && (
          <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <span>
              {outOfRangeTradesCount} earlier {outOfRangeTradesCount === 1 ? 'trade' : 'trades'} before this window
            </span>
            {onRequestRange && recommendedRange && (
              <button
                type="button"
                onClick={() => onRequestRange(recommendedRange)}
                className="font-mono font-medium text-blue-600 hover:underline dark:text-blue-400 whitespace-nowrap"
              >
                Switch to {recommendedRange.toUpperCase()}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Exact Trade Dates Summary Line (unboxed metadata when trades are enabled) */}
      {trades.length > 0 && showTrades && mappedMarkers.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
          <span className="font-sans text-[11px] font-medium text-slate-600 dark:text-slate-300">
            Marked trade dates:
          </span>
          {[...mappedMarkers]
            .sort((a, b) => b.trade.date.localeCompare(a.trade.date))
            .slice(0, 6)
            .map((m) => (
              <span
                key={`summary-${m.trade.rowIndex}-${m.trade.date}-${m.trade.type}`}
                className={
                  m.trade.type === 'BUY'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-700 dark:text-rose-400'
                }
              >
                {m.trade.type === 'BUY' ? '▲ BUY' : '▼ SELL'} {m.trade.date} ({formatShares(m.trade.shares)} @{' '}
                {formatCurrency(m.yValue, currency)})
              </span>
            ))}
          {mappedMarkers.length > 6 && (
            <span className="text-slate-400">+{mappedMarkers.length - 6} more</span>
          )}
        </div>
      )}

      {/* Main Price + SMA50 + SMA200 + Avg Price Dotted Line + Buy/Sell Markers */}
      <div className="mt-4 w-full" style={{ height: priceHeight }}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={enrichedRows}
            syncId={syncId}
            margin={{ top: 22, right: 8, left: 0, bottom: 0 }}
          >
            <defs>
              <linearGradient id={`priceGrad-${chartData.symbol}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={strokeColor} stopOpacity={0.22} />
                <stop offset="95%" stopColor={strokeColor} stopOpacity={0.0} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
            <XAxis
              dataKey="isoDate"
              tickFormatter={(iso: string) => formatIsoAxisTick(iso, chartData.range)}
              tick={{ fill: axisColor, fontSize: 11, fontFamily: 'IBM Plex Mono' }}
              tickLine={false}
              axisLine={false}
              minTickGap={38}
            />
            <YAxis
              domain={yDomain}
              orientation="right"
              tick={{ fill: axisColor, fontSize: 11, fontFamily: 'IBM Plex Mono' }}
              tickLine={false}
              axisLine={false}
              width={78}
              tickFormatter={(v: number | string) => formatAxisCurrency(Number(v), currency)}
            />
            <ReferenceLine
              y={chartData.previousClose}
              stroke={axisColor}
              strokeDasharray="3 3"
              strokeOpacity={0.45}
            />
            {showAvgLine && holding && holding.avgCost > 0 && (
              <ReferenceLine
                y={holding.avgCost}
                stroke={avgColor}
                strokeWidth={1.6}
                strokeDasharray="4 4"
                label={{
                  value: `Avg ${formatCurrency(holding.avgCost, holding.currency)}`,
                  position: 'insideTopLeft',
                  fill: avgColor,
                  fontSize: 11,
                  fontFamily: 'IBM Plex Mono',
                }}
              />
            )}
            <Tooltip
              content={({ active, payload }) => {
                if (!active || !payload || payload.length === 0) return null;
                const row = payload[0]?.payload as EnrichedChartRow | undefined;
                if (!row) return null;

                return (
                  <div className="min-w-[210px] rounded-md border border-slate-200 bg-white p-3 font-mono text-xs shadow-lg dark:border-slate-700 dark:bg-slate-950">
                    <div className="flex items-center justify-between gap-4 border-b border-slate-200 pb-1.5 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                      <span>{formatIsoAxisTick(row.isoDate, chartData.range) || row.date}</span>
                      <span>{row.isoDate}</span>
                    </div>
                    <div className="mt-2 space-y-1 tabular-nums">
                      <div className="flex justify-between gap-4">
                        <span className="text-slate-500 dark:text-slate-400">Close</span>
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {formatCurrency(row.close, currency)}
                        </span>
                      </div>
                      <div className="flex justify-between gap-4 text-[11px]">
                        <span className="text-slate-500 dark:text-slate-400">O / H / L</span>
                        <span className="text-slate-700 dark:text-slate-300">
                          {row.open.toFixed(2)} / {row.high.toFixed(2)} / {row.low.toFixed(2)}
                        </span>
                      </div>
                      {showSma50 && row.sma50 !== null && (
                        <div className="flex justify-between gap-4 text-[11px]">
                          <span className="text-amber-600 dark:text-amber-400">SMA 50</span>
                          <span className="text-slate-800 dark:text-slate-200">
                            {formatCurrency(row.sma50, currency)}
                          </span>
                        </div>
                      )}
                      {showSma200 && row.sma200 !== null && (
                        <div className="flex justify-between gap-4 text-[11px]">
                          <span className="text-violet-600 dark:text-violet-400">SMA 200</span>
                          <span className="text-slate-800 dark:text-slate-200">
                            {formatCurrency(row.sma200, currency)}
                          </span>
                        </div>
                      )}
                      {row.rsi14 !== null && (
                        <div className="flex justify-between gap-4 text-[11px]">
                          <span className="text-sky-600 dark:text-sky-400">RSI 14</span>
                          <span className="text-slate-800 dark:text-slate-200">
                            {row.rsi14.toFixed(1)}
                          </span>
                        </div>
                      )}
                      {showMacd && row.macd !== null && (
                        <div className="flex justify-between gap-4 text-[11px]">
                          <span className="text-indigo-600 dark:text-indigo-400">MACD / Sig</span>
                          <span className="text-slate-800 dark:text-slate-200">
                            {row.macd.toFixed(2)} / {row.macdSignal !== null ? row.macdSignal.toFixed(2) : '—'}
                          </span>
                        </div>
                      )}
                      {holding && (
                        <div className="flex justify-between gap-4 text-[11px]">
                          <span className="text-blue-600 dark:text-blue-400">Avg Holding</span>
                          <span className="text-slate-800 dark:text-slate-200">
                            {formatCurrency(holding.avgCost, holding.currency)}
                          </span>
                        </div>
                      )}
                    </div>

                    {row.tradesOnBar.length > 0 && (
                      <div className="mt-2 space-y-1 border-t border-slate-200 pt-2 dark:border-slate-800">
                        <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                          Executed Trades
                        </div>
                        {row.tradesOnBar.map((tr) => (
                          <div
                            key={`${tr.rowIndex}-${tr.type}`}
                            className={`flex items-center justify-between gap-3 text-[11px] font-medium ${
                              tr.type === 'BUY'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            <span>
                              {tr.type === 'BUY' ? '▲ BUY' : '▼ SELL'} {formatShares(tr.shares)}
                            </span>
                            <span>@ {formatCurrency(tr.price, currency)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              }}
            />
            <Area
              type="monotone"
              dataKey="close"
              stroke={strokeColor}
              strokeWidth={2}
              fill={`url(#priceGrad-${chartData.symbol})`}
              isAnimationActive={false}
            />
            {showSma50 && (
              <Line
                type="monotone"
                dataKey="sma50"
                stroke="#f59e0b"
                strokeWidth={1.5}
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
            )}
            {showSma200 && (
              <Line
                type="monotone"
                dataKey="sma200"
                stroke="#8b5cf6"
                strokeWidth={1.5}
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
            )}
            {showTrades &&
              dateLines.map((line) => (
                <ReferenceLine
                  key={`line-${line.barIsoDate}`}
                  x={line.barIsoDate}
                  stroke={line.stroke}
                  strokeDasharray="3 3"
                  strokeWidth={1.25}
                  strokeOpacity={0.75}
                  label={{
                    value: line.displayLabel,
                    position: 'top',
                    fill: line.stroke,
                    fontSize: 10,
                    fontFamily: 'IBM Plex Mono',
                    fontWeight: 600,
                  }}
                />
              ))}
            {showTrades &&
              mappedMarkers.map((m) => (
                <ReferenceDot
                  key={`${m.trade.rowIndex}-${m.trade.type}-${m.barIsoDate}`}
                  x={m.barIsoDate}
                  y={m.yValue}
                  shape={renderTradeDot(m.trade.type)}
                  ifOverflow="extendDomain"
                />
              ))}
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      {/* Synchronized RSI(14) Oscillator Sub-Panel */}
      {showRsi && (
        <div className="mt-4 border-t border-slate-200 pt-3 dark:border-slate-800">
          <div className="mb-1 flex items-center justify-between text-[11px]">
            <span className="font-medium text-slate-500 dark:text-slate-400">
              RSI (14) · Relative Strength Index
            </span>
            <span
              className={`rounded px-1.5 py-0.5 font-mono font-medium tabular-nums ${
                rsiHighlightClass || rsiStatusColor
              }`}
            >
              {latestRsi !== null ? `${latestRsi.toFixed(1)} · ${rsiStatus}` : 'Insufficient bars'}
            </span>
          </div>
          <div className="h-[104px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={enrichedRows}
                syncId={syncId}
                margin={{ top: 6, right: 8, left: 0, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                <XAxis dataKey="isoDate" hide />
                <YAxis
                  domain={[0, 100]}
                  ticks={[30, 50, 70]}
                  orientation="right"
                  width={78}
                  tick={{ fill: axisColor, fontSize: 10, fontFamily: 'IBM Plex Mono' }}
                  tickLine={false}
                  axisLine={false}
                />
                <ReferenceLine y={70} stroke="#f43f5e" strokeDasharray="3 3" strokeOpacity={0.65} />
                <ReferenceLine y={30} stroke="#10b981" strokeDasharray="3 3" strokeOpacity={0.65} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: darkMode ? '#0f172a' : '#ffffff',
                    borderColor: darkMode ? '#334155' : '#e2e8f0',
                    borderRadius: '6px',
                    fontSize: '12px',
                    fontFamily: 'IBM Plex Mono',
                    color: darkMode ? '#f1f5f9' : '#0f172a',
                  }}
                  labelFormatter={(iso: any) => formatIsoTooltipDate(String(iso))}
                  formatter={(val: any) => [
                    typeof val === 'number' ? val.toFixed(2) : '—',
                    'RSI (14)',
                  ]}
                />
                <Line
                  type="monotone"
                  dataKey="rsi14"
                  stroke="#0ea5e9"
                  strokeWidth={1.6}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Synchronized MACD (12, 26, 9) Sub-Panel */}
      {showMacd && (
        <div className="mt-4 border-t border-slate-200 pt-3 dark:border-slate-800">
          <div className="mb-1 flex items-center justify-between text-[11px]">
            <span className="font-medium text-slate-500 dark:text-slate-400">
              MACD (12, 26, 9) · Moving Average Convergence Divergence
            </span>
            <span className="font-mono font-medium tabular-nums text-indigo-500">
              {chartData.latestMacd !== null && chartData.latestMacd !== undefined
                ? `MACD: ${chartData.latestMacd.toFixed(2)} | Sig: ${chartData.latestMacdSignal !== null && chartData.latestMacdSignal !== undefined ? chartData.latestMacdSignal.toFixed(2) : '—'} | Hist: ${chartData.latestMacdHist !== null && chartData.latestMacdHist !== undefined ? chartData.latestMacdHist.toFixed(2) : '—'}`
                : 'Insufficient bars'}
            </span>
          </div>
          <div className="h-[104px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={enrichedRows}
                syncId={syncId}
                margin={{ top: 6, right: 8, left: 0, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                <XAxis dataKey="isoDate" hide />
                <YAxis
                  orientation="right"
                  width={78}
                  tick={{ fill: axisColor, fontSize: 10, fontFamily: 'IBM Plex Mono' }}
                  tickLine={false}
                  axisLine={false}
                />
                <ReferenceLine y={0} stroke={axisColor} strokeDasharray="3 3" strokeOpacity={0.6} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: darkMode ? '#0f172a' : '#ffffff',
                    borderColor: darkMode ? '#334155' : '#e2e8f0',
                    borderRadius: '6px',
                    fontSize: '12px',
                    fontFamily: 'IBM Plex Mono',
                    color: darkMode ? '#f1f5f9' : '#0f172a',
                  }}
                  labelFormatter={(iso: any) => formatIsoTooltipDate(String(iso))}
                  formatter={(val: any, name: any) => [
                    typeof val === 'number' ? val.toFixed(2) : '—',
                    String(name) === 'macd' ? 'MACD' : String(name) === 'macdSignal' ? 'Signal' : 'Histogram',
                  ]}
                />
                <Bar
                  dataKey="macdHist"
                  fill="#6366f1"
                  opacity={0.65}
                  radius={[1, 1, 0, 0]}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="macd"
                  stroke="#3b82f6"
                  strokeWidth={1.6}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="macdSignal"
                  stroke="#f97316"
                  strokeWidth={1.5}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Synchronized Volume Sub-Panel */}
      {showVolume && enrichedRows.some((p) => p.volume > 0) && (
        <div className="mt-4 border-t border-slate-200 pt-3 dark:border-slate-800">
          <div className="mb-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Trading Volume
          </div>
          <div className="h-[74px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={enrichedRows}
                syncId={syncId}
                margin={{ top: 4, right: 8, left: 0, bottom: 0 }}
              >
                <XAxis dataKey="isoDate" hide />
                <YAxis
                  orientation="right"
                  width={78}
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
                  labelFormatter={(iso: any) => formatIsoTooltipDate(String(iso))}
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
    </div>
  );
}
