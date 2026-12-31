import { useEffect, useMemo, useState } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { Plus } from 'lucide-react';
import {
  FundHolding,
  Holding,
  NavSection,
  PortfolioSummary,
} from '../types/portfolio';
import { ensureDirectoryLoaded, getDirectorySector } from '../services/marketApi';
import { convertAmount } from '../utils/fundMath';
import {
  formatCurrency,
  inferCountryForTicker,
  resolveWatchlistSector,
} from '../utils/portfolioMath';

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

const BREAKDOWN_COLORS = [
  '#2563eb',
  '#10b981',
  '#f59e0b',
  '#6366f1',
  '#06b6d4',
  '#ec4899',
  '#84cc16',
  '#a855f7',
  '#f97316',
  '#14b8a6',
];

type AnalysisScope = 'all' | 'stocks' | 'etfs' | 'mutual_funds';

interface NormalizedPosition {
  ticker: string;
  name: string;
  assetType: 'STOCK' | 'ETF' | 'MUTUAL_FUND';
  currency: string;
  marketValue: number;
  baseValue: number;
}

interface HoldingsAnalysisViewProps {
  summary: PortfolioSummary;
  holdings: Holding[];
  etfHoldings?: FundHolding[];
  mutualFundHoldings?: FundHolding[];
  fxRatesToSek?: Record<string, number>;
  loadingSheet: boolean;
  darkMode: boolean;
  onNavigate: (section: NavSection) => void;
  onInspectTicker: (ticker: string) => void;
  onOpenNewTrade: (ticker?: string) => void;
}

export function HoldingsAnalysisView({
  summary,
  holdings,
  etfHoldings = [],
  mutualFundHoldings = [],
  fxRatesToSek,
  loadingSheet,
  darkMode,
  onNavigate,
  onInspectTicker,
  onOpenNewTrade,
}: HoldingsAnalysisViewProps) {
  const [scope, setScope] = useState<AnalysisScope>('all');
  const [directoryReadyTick, setDirectoryReadyTick] = useState(0);

  useEffect(() => {
    let active = true;
    void ensureDirectoryLoaded().then((loaded) => {
      if (active && loaded) {
        setDirectoryReadyTick((n) => n + 1);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const activeFx = useMemo(() => fxRatesToSek || { SEK: 1 }, [fxRatesToSek]);

  const scopedPositions = useMemo<NormalizedPosition[]>(() => {
    const list: NormalizedPosition[] = [];

    if (scope === 'all' || scope === 'stocks') {
      for (const h of holdings) {
        const baseValue = convertAmount(h.marketValue, h.currency, summary.currency, activeFx);
        list.push({
          ticker: h.ticker,
          name: h.name,
          assetType: 'STOCK',
          currency: h.currency,
          marketValue: h.marketValue,
          baseValue,
        });
      }
    }

    if (scope === 'all' || scope === 'etfs') {
      for (const h of etfHoldings) {
        const baseValue = convertAmount(h.marketValue, h.currency, summary.currency, activeFx);
        list.push({
          ticker: h.ticker,
          name: h.name,
          assetType: 'ETF',
          currency: h.currency,
          marketValue: h.marketValue,
          baseValue,
        });
      }
    }

    if (scope === 'all' || scope === 'mutual_funds') {
      for (const h of mutualFundHoldings) {
        const baseValue = convertAmount(h.marketValue, h.currency, summary.currency, activeFx);
        list.push({
          ticker: h.ticker,
          name: h.name,
          assetType: 'MUTUAL_FUND',
          currency: h.currency,
          marketValue: h.marketValue,
          baseValue,
        });
      }
    }

    return list.sort((a, b) => b.baseValue - a.baseValue);
  }, [scope, holdings, etfHoldings, mutualFundHoldings, summary.currency, activeFx]);

  const totalScopedValue = useMemo(
    () => scopedPositions.reduce((acc, p) => acc + p.baseValue, 0),
    [scopedPositions]
  );

  const allocationData = useMemo(() => {
    if (scopedPositions.length === 0) return [];
    const total = totalScopedValue > 0 ? totalScopedValue : 1;
    const top = scopedPositions.slice(0, 7).map((p, i) => ({
      name: p.ticker,
      fullName: p.name,
      value: Number(p.baseValue.toFixed(2)),
      weight: totalScopedValue > 0 ? (p.baseValue / total) * 100 : 0,
      color: ALLOCATION_COLORS[i % ALLOCATION_COLORS.length],
    }));
    if (scopedPositions.length > 7) {
      const restVal = scopedPositions.slice(7).reduce((acc, p) => acc + p.baseValue, 0);
      top.push({
        name: 'Other',
        fullName: `${scopedPositions.length - 7} smaller positions`,
        value: Number(restVal.toFixed(2)),
        weight: totalScopedValue > 0 ? (restVal / total) * 100 : 0,
        color: ALLOCATION_COLORS[7],
      });
    }
    return top;
  }, [scopedPositions, totalScopedValue]);

  const sectorData = useMemo(() => {
    if (scopedPositions.length === 0) return [];
    const map = new Map<string, number>();
    let totalVal = 0;
    for (const p of scopedPositions) {
      const sector = resolveWatchlistSector({
        ticker: p.ticker,
        name: p.name,
        assetType: p.assetType,
        liveSector: getDirectorySector(p.ticker),
      });
      map.set(sector, (map.get(sector) || 0) + p.baseValue);
      totalVal += p.baseValue;
    }
    return Array.from(map.entries())
      .map(([name, value], i) => ({
        name,
        value: Number(value.toFixed(2)),
        weight: totalVal > 0 ? (value / totalVal) * 100 : 0,
        color: BREAKDOWN_COLORS[i % BREAKDOWN_COLORS.length],
      }))
      .sort((a, b) => b.value - a.value);
  }, [scopedPositions, directoryReadyTick]);

  const countryData = useMemo(() => {
    if (scopedPositions.length === 0) return [];
    const map = new Map<string, number>();
    let totalVal = 0;
    for (const p of scopedPositions) {
      const country = inferCountryForTicker(p.ticker, p.currency);
      map.set(country, (map.get(country) || 0) + p.baseValue);
      totalVal += p.baseValue;
    }
    return Array.from(map.entries())
      .map(([name, value], i) => ({
        name,
        value: Number(value.toFixed(2)),
        weight: totalVal > 0 ? (value / totalVal) * 100 : 0,
        color: BREAKDOWN_COLORS[i % BREAKDOWN_COLORS.length],
      }))
      .sort((a, b) => b.value - a.value);
  }, [scopedPositions]);

  const scopeOptions: { id: AnalysisScope; label: string; count: number }[] = [
    {
      id: 'all',
      label: 'All Holdings',
      count: holdings.length + etfHoldings.length + mutualFundHoldings.length,
    },
    { id: 'stocks', label: 'Stocks', count: holdings.length },
    { id: 'etfs', label: 'ETFs', count: etfHoldings.length },
    { id: 'mutual_funds', label: 'Mutual Funds', count: mutualFundHoldings.length },
  ];

  return (
    <div className="space-y-6">
      {/* Header & Asset Scope Switcher */}
      <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-[#09090b]">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Holdings Analysis
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Allocation, sector exposure, and geographic breakdown across{' '}
            {scopedPositions.length} open position{scopedPositions.length === 1 ? '' : 's'} ·{' '}
            <span className="font-mono font-medium text-slate-700 dark:text-slate-300">
              {formatCurrency(totalScopedValue, summary.currency)}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-md border border-slate-200 bg-slate-50 p-1 dark:border-slate-800 dark:bg-slate-900">
          {scopeOptions.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setScope(opt.id)}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                scope === opt.id
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <span>{opt.label}</span>
              <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                {opt.count}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* 3-Column Breakdown Row: Allocation, Sector Breakdown, Country Breakdown */}
      {loadingSheet && scopedPositions.length === 0 ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div
              key={i}
              className="flex h-[420px] flex-col justify-between rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]"
            >
              <div className="h-5 w-32 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
              <div className="mx-auto h-40 w-40 animate-pulse rounded-full bg-slate-100 dark:bg-slate-900" />
              <div className="space-y-2">
                <div className="h-4 w-full animate-pulse rounded bg-slate-100 dark:bg-slate-900" />
                <div className="h-4 w-5/6 animate-pulse rounded bg-slate-100 dark:bg-slate-900" />
                <div className="h-4 w-2/3 animate-pulse rounded bg-slate-100 dark:bg-slate-900" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-3">
          {/* Portfolio Allocation */}
          <section className="flex flex-col rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Allocation
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Weight by current market value
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('holdings')}
                className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400 whitespace-nowrap shrink-0"
              >
                View All
              </button>
            </div>

            {allocationData.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center py-10 text-center">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  No open holdings yet
                </p>
                <p className="mt-1 max-w-[230px] text-xs text-slate-500 dark:text-slate-400">
                  Log your first buy trade to visualize real-time portfolio allocation weights.
                </p>
                <button
                  type="button"
                  onClick={() => onOpenNewTrade()}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Log First Trade
                </button>
              </div>
            ) : (
              <div className="mt-4 flex flex-1 flex-col justify-between">
                <div className="mx-auto h-[175px] w-full max-w-[220px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={allocationData}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={52}
                        outerRadius={78}
                        paddingAngle={2}
                        stroke="none"
                        isAnimationActive={false}
                      >
                        {allocationData.map((entry) => (
                          <Cell key={entry.name} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip
                        contentStyle={{
                          backgroundColor: darkMode ? '#0f172a' : '#ffffff',
                          borderColor: darkMode ? '#334155' : '#e2e8f0',
                          borderRadius: '6px',
                          fontSize: '12px',
                          fontFamily: 'IBM Plex Mono',
                          color: darkMode ? '#f1f5f9' : '#0f172a',
                        }}
                        formatter={(val: any) => [
                          formatCurrency(Number(val), summary.currency),
                          'Value',
                        ]}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>

                <div className="mt-4 space-y-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
                  {allocationData.map((item) => {
                    const clickable = item.name !== 'Other';
                    return (
                      <div key={item.name} className="flex items-center justify-between text-xs">
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-xs"
                            style={{ backgroundColor: item.color }}
                          />
                          {clickable ? (
                            <button
                              type="button"
                              onClick={() => onInspectTicker(item.name)}
                              title={item.fullName}
                              className="truncate font-mono font-semibold text-slate-900 hover:text-blue-600 dark:text-slate-100 dark:hover:text-blue-400"
                            >
                              {item.name}
                            </button>
                          ) : (
                            <span
                              title={item.fullName}
                              className="font-mono font-semibold text-slate-900 dark:text-slate-100"
                            >
                              {item.name}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 font-mono tabular-nums">
                          <span className="text-slate-500 dark:text-slate-400">
                            {formatCurrency(item.value, summary.currency)}
                          </span>
                          <span className="w-12 text-right font-medium text-slate-900 dark:text-slate-100">
                            {item.weight.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* Sector Breakdown */}
          <section className="flex flex-col rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Sector Breakdown
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Exposure by GICS sector
                </p>
              </div>
            </div>

            {sectorData.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center py-10 text-center">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  No sector exposure
                </p>
              </div>
            ) : (
              <div className="mt-4 flex flex-1 flex-col justify-between">
                <div className="mx-auto h-[175px] w-full max-w-[220px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={sectorData}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={52}
                        outerRadius={78}
                        paddingAngle={2}
                        stroke="none"
                        isAnimationActive={false}
                      >
                        {sectorData.map((entry) => (
                          <Cell key={entry.name} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip
                        contentStyle={{
                          backgroundColor: darkMode ? '#0f172a' : '#ffffff',
                          borderColor: darkMode ? '#334155' : '#e2e8f0',
                          borderRadius: '6px',
                          fontSize: '12px',
                          fontFamily: 'IBM Plex Mono',
                          color: darkMode ? '#f1f5f9' : '#0f172a',
                        }}
                        formatter={(val: any) => [
                          formatCurrency(Number(val), summary.currency),
                          'Value',
                        ]}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>

                <div className="mt-4 max-h-60 space-y-2.5 overflow-y-auto border-t border-slate-200 pt-4 pr-1 dark:border-slate-800">
                  {sectorData.map((item) => (
                    <div key={item.name} className="flex items-center justify-between text-xs">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-xs"
                          style={{ backgroundColor: item.color }}
                        />
                        <span className="truncate font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {item.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 font-mono tabular-nums">
                        <span className="text-slate-500 dark:text-slate-400">
                          {formatCurrency(item.value, summary.currency)}
                        </span>
                        <span className="w-10 text-right font-medium text-slate-900 dark:text-slate-100">
                          {item.weight.toFixed(1)}%
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Country Breakdown */}
          <section className="flex flex-col rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Country Breakdown
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Exposure by geography
                </p>
              </div>
            </div>

            {countryData.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center py-10 text-center">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  No country exposure
                </p>
              </div>
            ) : (
              <div className="mt-4 flex flex-1 flex-col justify-between">
                <div className="mx-auto h-[175px] w-full max-w-[220px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={countryData}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={52}
                        outerRadius={78}
                        paddingAngle={2}
                        stroke="none"
                        isAnimationActive={false}
                      >
                        {countryData.map((entry) => (
                          <Cell key={entry.name} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip
                        contentStyle={{
                          backgroundColor: darkMode ? '#0f172a' : '#ffffff',
                          borderColor: darkMode ? '#334155' : '#e2e8f0',
                          borderRadius: '6px',
                          fontSize: '12px',
                          fontFamily: 'IBM Plex Mono',
                          color: darkMode ? '#f1f5f9' : '#0f172a',
                        }}
                        formatter={(val: any) => [
                          formatCurrency(Number(val), summary.currency),
                          'Value',
                        ]}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>

                <div className="mt-4 max-h-60 space-y-2.5 overflow-y-auto border-t border-slate-200 pt-4 pr-1 dark:border-slate-800">
                  {countryData.map((item) => (
                    <div key={item.name} className="flex items-center justify-between text-xs">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-xs"
                          style={{ backgroundColor: item.color }}
                        />
                        <span className="truncate font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {item.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 font-mono tabular-nums">
                        <span className="text-slate-500 dark:text-slate-400">
                          {formatCurrency(item.value, summary.currency)}
                        </span>
                        <span className="w-10 text-right font-medium text-slate-900 dark:text-slate-100">
                          {item.weight.toFixed(1)}%
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
