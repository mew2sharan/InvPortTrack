import { useCallback, useEffect, useMemo, useState } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { Activity, Info, Layers, Plus, RefreshCw, ShieldAlert, Star } from 'lucide-react';
import {
  ChartRange,
  FundAnalysisMetric,
  FundHolding,
  Holding,
  MarketChartData,
  NavSection,
  PortfolioSummary,
  Trade,
} from '../types/portfolio';
import {
  ensureDirectoryLoaded,
  fetchFundAnalysisMetrics,
  fetchMarketChart,
  getDirectorySector,
} from '../services/marketApi';
import { convertAmount } from '../utils/fundMath';
import {
  formatCurrency,
  inferCountryForTicker,
  resolveWatchlistSector,
} from '../utils/portfolioMath';
import {
  computeFundsAggregateMetrics,
  computePortfolioAnalytics,
} from '../utils/portfolioAnalytics';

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

const ANALYTICS_BENCHMARKS: Array<{ symbol: string; name: string }> = [
  { symbol: '^GSPC', name: 'S&P 500' },
  { symbol: '^OMX', name: 'OMX Stockholm 30' },
  { symbol: '^IXIC', name: 'NASDAQ Composite' },
  { symbol: '^GDAXI', name: 'DAX Index' },
  { symbol: '^RUT', name: 'Russell 2000' },
  { symbol: '^NSEI', name: 'NIFTY 50' },
];

const HORIZON_OPTIONS: Array<{ range: ChartRange; label: string }> = [
  { range: '3mo', label: '3M' },
  { range: '6mo', label: '6M' },
  { range: '1y', label: '1Y' },
  { range: '5y', label: '5Y' },
];

const RISK_FREE_OPTIONS = [0, 2, 3, 4];

type AnalysisScope = 'all' | 'stocks' | 'etfs' | 'mutual_funds';
type FundScope = 'all' | 'mutual_funds' | 'etfs';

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
  trades?: Trade[];
  fxRatesToSek?: Record<string, number>;
  loadingSheet: boolean;
  darkMode: boolean;
  onNavigate: (section: NavSection) => void;
  onInspectTicker: (ticker: string) => void;
  onOpenNewTrade: (ticker?: string) => void;
}

function fmtSignedPct(val: number | null, decimals = 2): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return `${val > 0 ? '+' : ''}${val.toFixed(decimals)}%`;
}

function fmtNum(val: number | null, decimals = 2): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return val.toFixed(decimals);
}

function renderStars(rating: number | null) {
  if (rating === null || !Number.isFinite(rating)) return null;
  const rounded = Math.round(rating);
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${rating.toFixed(1)} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          className={`h-3.5 w-3.5 ${
            i <= rounded
              ? 'fill-amber-400 text-amber-400'
              : 'fill-slate-200 text-slate-200 dark:fill-slate-800 dark:text-slate-700'
          }`}
        />
      ))}
    </span>
  );
}

function getRiskLabel(risk: number | null): { text: string; tone: string } | null {
  if (risk === null || !Number.isFinite(risk)) return null;
  if (risk <= 2.5) return { text: 'Low Risk', tone: 'text-emerald-600 dark:text-emerald-400' };
  if (risk <= 4.5) return { text: 'Moderate Risk', tone: 'text-blue-600 dark:text-blue-400' };
  if (risk <= 5.5) return { text: 'Balanced-Growth', tone: 'text-amber-600 dark:text-amber-400' };
  return { text: 'High Risk', tone: 'text-rose-600 dark:text-rose-400' };
}

function getSharpeTag(sharpe: number | null): { text: string; tone: string } | null {
  if (sharpe === null || !Number.isFinite(sharpe)) return null;
  if (sharpe >= 1.5) return { text: 'Strong', tone: 'text-emerald-600 dark:text-emerald-400' };
  if (sharpe >= 1.0) return { text: 'Good', tone: 'text-emerald-600 dark:text-emerald-400' };
  if (sharpe >= 0.5) return { text: 'Moderate', tone: 'text-amber-600 dark:text-amber-400' };
  if (sharpe >= 0) return { text: 'Sub-par', tone: 'text-slate-500 dark:text-slate-400' };
  return { text: 'Negative', tone: 'text-rose-600 dark:text-rose-400' };
}

function getBetaTag(beta: number | null): string | null {
  if (beta === null || !Number.isFinite(beta)) return null;
  if (beta < 0.85) return 'Defensive (<0.85)';
  if (beta <= 1.15) return 'Market-like';
  return 'Aggressive (>1.15)';
}

export function HoldingsAnalysisView({
  summary,
  holdings,
  etfHoldings = [],
  mutualFundHoldings = [],
  trades = [],
  fxRatesToSek,
  loadingSheet,
  darkMode,
  onNavigate,
  onInspectTicker,
  onOpenNewTrade,
}: HoldingsAnalysisViewProps) {
  const [scope, setScope] = useState<AnalysisScope>('all');
  const [fundScope, setFundScope] = useState<FundScope>('all');
  const [directoryReadyTick, setDirectoryReadyTick] = useState(0);

  // Portfolio quantitative analytics state
  const [range, setRange] = useState<ChartRange>('1y');
  const [benchmarkSym, setBenchmarkSym] = useState<string>('^GSPC');
  const [riskFreePct, setRiskFreePct] = useState<number>(3);
  const [assetCharts, setAssetCharts] = useState<Record<string, MarketChartData | null>>({});
  const [benchmarkChart, setBenchmarkChart] = useState<MarketChartData | null>(null);
  const [loadingPortfolioAnalytics, setLoadingPortfolioAnalytics] = useState(false);

  // Funds metrics state
  const [fundMetrics, setFundMetrics] = useState<Record<string, FundAnalysisMetric>>({});
  const [loadingFundMetrics, setLoadingFundMetrics] = useState(false);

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

  const allPositionTickers = useMemo(() => {
    const syms = new Set<string>();
    holdings.forEach((h) => syms.add(h.ticker.trim().toUpperCase()));
    etfHoldings.forEach((h) => syms.add(h.ticker.trim().toUpperCase()));
    mutualFundHoldings.forEach((h) => syms.add(h.ticker.trim().toUpperCase()));
    return Array.from(syms).sort();
  }, [holdings, etfHoldings, mutualFundHoldings]);

  const allFundTickers = useMemo(() => {
    const syms = new Set<string>();
    etfHoldings.forEach((h) => syms.add(h.ticker.trim().toUpperCase()));
    mutualFundHoldings.forEach((h) => syms.add(h.ticker.trim().toUpperCase()));
    return Array.from(syms).sort();
  }, [etfHoldings, mutualFundHoldings]);

  const loadPortfolioCharts = useCallback(
    async (force = false) => {
      if (allPositionTickers.length === 0) {
        setAssetCharts({});
        setBenchmarkChart(null);
        return;
      }
      setLoadingPortfolioAnalytics(true);
      try {
        const nextCharts: Record<string, MarketChartData | null> = {};
        const batchSize = 8;
        const [benchRes] = await Promise.all([
          fetchMarketChart(benchmarkSym, range, force).catch(() => null),
          (async () => {
            for (let i = 0; i < allPositionTickers.length; i += batchSize) {
              const batch = allPositionTickers.slice(i, i + batchSize);
              const res = await Promise.all(
                batch.map((sym) => fetchMarketChart(sym, range, force).catch(() => null))
              );
              batch.forEach((sym, idx) => {
                nextCharts[sym] = res[idx];
              });
            }
          })(),
        ]);
        setAssetCharts(nextCharts);
        setBenchmarkChart(benchRes);
      } finally {
        setLoadingPortfolioAnalytics(false);
      }
    },
    [allPositionTickers, benchmarkSym, range]
  );

  const loadFundsData = useCallback(
    async (force = false) => {
      if (allFundTickers.length === 0) {
        setFundMetrics({});
        return;
      }
      setLoadingFundMetrics(true);
      try {
        const data = await fetchFundAnalysisMetrics(allFundTickers, force);
        setFundMetrics(data);
      } finally {
        setLoadingFundMetrics(false);
      }
    },
    [allFundTickers]
  );

  useEffect(() => {
    void loadPortfolioCharts(false);
  }, [loadPortfolioCharts]);

  useEffect(() => {
    void loadFundsData(false);
  }, [loadFundsData]);

  const benchmarkName = useMemo(
    () => ANALYTICS_BENCHMARKS.find((b) => b.symbol === benchmarkSym)?.name || benchmarkSym,
    [benchmarkSym]
  );

  const portfolioAnalytics = useMemo(
    () =>
      computePortfolioAnalytics({
        holdings,
        etfHoldings,
        mutualFundHoldings,
        summary,
        trades,
        assetCharts,
        benchmarkChart,
        benchmarkSymbol: benchmarkSym,
        benchmarkName,
        fxRatesToSek: activeFx,
        riskFreeRatePct: riskFreePct,
      }),
    [
      holdings,
      etfHoldings,
      mutualFundHoldings,
      summary,
      trades,
      assetCharts,
      benchmarkChart,
      benchmarkSym,
      benchmarkName,
      activeFx,
      riskFreePct,
    ]
  );

  const fundsAggregate = useMemo(() => {
    const mf = fundScope === 'etfs' ? [] : mutualFundHoldings;
    const etf = fundScope === 'mutual_funds' ? [] : etfHoldings;
    return computeFundsAggregateMetrics(
      mf,
      etf,
      fundMetrics,
      summary.currency,
      summary.totalValue,
      activeFx
    );
  }, [
    fundScope,
    mutualFundHoldings,
    etfHoldings,
    fundMetrics,
    summary.currency,
    summary.totalValue,
    activeFx,
  ]);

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

  const sharpeTag = getSharpeTag(portfolioAnalytics.sharpeRatio);
  const betaTag = getBetaTag(portfolioAnalytics.beta);
  const riskBand = getRiskLabel(fundsAggregate.weightedRisk);
  const totalHeldFunds = mutualFundHoldings.length + etfHoldings.length;

  return (
    <div className="space-y-6">
      {/* 1. Entire Portfolio Risk & Return Analytics */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
        <div className="flex flex-col gap-4 border-b border-slate-200 pb-4 lg:flex-row lg:items-center lg:justify-between dark:border-slate-800">
          <div>
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Portfolio Risk &amp; Return Metrics
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Quantitative risk-adjusted performance across your entire portfolio vs{' '}
              <span className="font-medium text-slate-700 dark:text-slate-300">{benchmarkName}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Benchmark Select */}
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <span>Benchmark</span>
              <select
                value={benchmarkSym}
                onChange={(e) => setBenchmarkSym(e.target.value)}
                className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-900 outline-none focus:border-blue-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
              >
                {ANALYTICS_BENCHMARKS.map((b) => (
                  <option key={b.symbol} value={b.symbol}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>

            {/* Risk-free rate Select */}
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <span>Rf</span>
              <select
                value={riskFreePct}
                onChange={(e) => setRiskFreePct(Number(e.target.value))}
                className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono text-xs font-medium text-slate-900 outline-none focus:border-blue-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
              >
                {RISK_FREE_OPTIONS.map((rf) => (
                  <option key={rf} value={rf}>
                    {rf}%
                  </option>
                ))}
              </select>
            </label>

            {/* Horizon Switcher */}
            <div className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-900">
              {HORIZON_OPTIONS.map((opt) => (
                <button
                  key={opt.range}
                  type="button"
                  onClick={() => setRange(opt.range)}
                  className={`rounded px-2.5 py-1 font-mono text-xs font-medium transition-colors ${
                    range === opt.range
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                void loadPortfolioCharts(true);
                void loadFundsData(true);
              }}
              disabled={loadingPortfolioAnalytics || loadingFundMetrics}
              title="Refresh market analytics"
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loadingPortfolioAnalytics || loadingFundMetrics ? 'animate-spin' : ''}`}
              />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {allPositionTickers.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-10 text-center">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              No active positions to analyze
            </p>
            <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
              Log trades across stocks, ETFs, or mutual funds to compute Sharpe ratio, volatility, CAGR, Beta, and Alpha.
            </p>
          </div>
        ) : (
          <div className="mt-5 space-y-5">
            {/* Primary 5 Core Quantitative Cards */}
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
              {/* Sharpe Ratio */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Sharpe Ratio
                  </span>
                  {sharpeTag && (
                    <span className={`text-[11px] font-semibold ${sharpeTag.tone}`}>
                      {sharpeTag.text}
                    </span>
                  )}
                </div>
                <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                  {loadingPortfolioAnalytics && portfolioAnalytics.observations === 0 ? (
                    <span className="inline-block h-7 w-16 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                  ) : (
                    fmtNum(portfolioAnalytics.sharpeRatio, 2)
                  )}
                </div>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Excess return / std dev (Rf {riskFreePct}%)
                </p>
              </div>

              {/* Standard Deviation */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Std Deviation
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">Ann. Vol</span>
                </div>
                <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                  {loadingPortfolioAnalytics && portfolioAnalytics.observations === 0 ? (
                    <span className="inline-block h-7 w-20 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                  ) : portfolioAnalytics.stdDevPct !== null ? (
                    `${portfolioAnalytics.stdDevPct.toFixed(2)}%`
                  ) : (
                    '—'
                  )}
                </div>
                <p className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  Benchmark:{' '}
                  {portfolioAnalytics.benchmarkStdDevPct !== null
                    ? `${portfolioAnalytics.benchmarkStdDevPct.toFixed(2)}%`
                    : '—'}
                </p>
              </div>

              {/* CAGR */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    CAGR ({HORIZON_OPTIONS.find((h) => h.range === range)?.label})
                  </span>
                  {portfolioAnalytics.sinceInceptionCagrPct !== null && (
                    <span
                      title={`Portfolio total return CAGR since first logged trade (${portfolioAnalytics.inceptionYears} yrs)`}
                      className="font-mono text-[11px] text-slate-500 dark:text-slate-400"
                    >
                      Itd: {fmtSignedPct(portfolioAnalytics.sinceInceptionCagrPct, 1)}
                    </span>
                  )}
                </div>
                <div
                  className={`mt-2 font-mono text-2xl font-bold tabular-nums ${
                    portfolioAnalytics.cagrPct === null
                      ? 'text-slate-900 dark:text-white'
                      : portfolioAnalytics.cagrPct >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {loadingPortfolioAnalytics && portfolioAnalytics.observations === 0 ? (
                    <span className="inline-block h-7 w-20 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                  ) : (
                    fmtSignedPct(portfolioAnalytics.cagrPct, 2)
                  )}
                </div>
                <p className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  Benchmark: {fmtSignedPct(portfolioAnalytics.benchmarkCagrPct, 2)}
                </p>
              </div>

              {/* Beta */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Beta
                  </span>
                  {betaTag && (
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">{betaTag}</span>
                  )}
                </div>
                <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                  {loadingPortfolioAnalytics && portfolioAnalytics.observations === 0 ? (
                    <span className="inline-block h-7 w-16 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                  ) : (
                    fmtNum(portfolioAnalytics.beta, 2)
                  )}
                </div>
                <p className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  Corr (r): {fmtNum(portfolioAnalytics.correlation, 2)}
                </p>
              </div>

              {/* Alpha (Jensen's) */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Alpha (Jensen&apos;s)
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">Ann. CAPM</span>
                </div>
                <div
                  className={`mt-2 font-mono text-2xl font-bold tabular-nums ${
                    portfolioAnalytics.alphaPct === null
                      ? 'text-slate-900 dark:text-white'
                      : portfolioAnalytics.alphaPct >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {loadingPortfolioAnalytics && portfolioAnalytics.observations === 0 ? (
                    <span className="inline-block h-7 w-20 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                  ) : (
                    fmtSignedPct(portfolioAnalytics.alphaPct, 2)
                  )}
                </div>
                <p className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  Active spread: {fmtSignedPct(portfolioAnalytics.excessCagrPct, 2)}
                </p>
              </div>
            </div>

            {/* Secondary Portfolio Risk & Efficiency Metrics Grid */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-md border border-slate-200/80 px-3.5 py-2.5 dark:border-slate-800/80">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Sortino Ratio
                </div>
                <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-white">
                  {fmtNum(portfolioAnalytics.sortinoRatio, 2)}
                </div>
                <div className="text-[10px] text-slate-400 dark:text-slate-500">
                  Downside risk-adjusted return
                </div>
              </div>

              <div className="rounded-md border border-slate-200/80 px-3.5 py-2.5 dark:border-slate-800/80">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Treynor Ratio
                </div>
                <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-white">
                  {portfolioAnalytics.treynorRatio !== null
                    ? `${portfolioAnalytics.treynorRatio.toFixed(2)}%`
                    : '—'}
                </div>
                <div className="text-[10px] text-slate-400 dark:text-slate-500">
                  Excess return per unit Beta
                </div>
              </div>

              <div className="rounded-md border border-slate-200/80 px-3.5 py-2.5 dark:border-slate-800/80">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Max Drawdown
                </div>
                <div className="mt-1 font-mono text-base font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                  {portfolioAnalytics.maxDrawdownPct !== null
                    ? `${portfolioAnalytics.maxDrawdownPct.toFixed(2)}%`
                    : '—'}
                </div>
                <div className="font-mono text-[10px] text-slate-400 dark:text-slate-500">
                  Curr: {fmtSignedPct(portfolioAnalytics.currentDrawdownPct, 1)} · Bench:{' '}
                  {fmtSignedPct(portfolioAnalytics.benchmarkMaxDrawdownPct, 1)}
                </div>
              </div>

              <div className="rounded-md border border-slate-200/80 px-3.5 py-2.5 dark:border-slate-800/80">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  R-Squared (R²)
                </div>
                <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-white">
                  {portfolioAnalytics.rSquared !== null
                    ? `${(portfolioAnalytics.rSquared * 100).toFixed(1)}%`
                    : '—'}
                </div>
                <div className="text-[10px] text-slate-400 dark:text-slate-500">
                  Variance explained by {benchmarkSym}
                </div>
              </div>

              <div className="rounded-md border border-slate-200/80 px-3.5 py-2.5 dark:border-slate-800/80">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Information Ratio
                </div>
                <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-white">
                  {fmtNum(portfolioAnalytics.informationRatio, 2)}
                </div>
                <div className="font-mono text-[10px] text-slate-400 dark:text-slate-500">
                  Tracking error:{' '}
                  {portfolioAnalytics.trackingErrorPct !== null
                    ? `${portfolioAnalytics.trackingErrorPct.toFixed(2)}%`
                    : '—'}
                </div>
              </div>

              <div className="rounded-md border border-slate-200/80 px-3.5 py-2.5 dark:border-slate-800/80">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Calmar Ratio
                </div>
                <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-white">
                  {fmtNum(portfolioAnalytics.calmarRatio, 2)}
                </div>
                <div className="text-[10px] text-slate-400 dark:text-slate-500">
                  CAGR / |Max Drawdown|
                </div>
              </div>

              <div className="rounded-md border border-slate-200/80 px-3.5 py-2.5 dark:border-slate-800/80">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  95% Daily VaR
                </div>
                <div className="mt-1 font-mono text-base font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                  {portfolioAnalytics.var95DailyPct !== null
                    ? `${portfolioAnalytics.var95DailyPct.toFixed(2)}%`
                    : '—'}
                </div>
                <div className="text-[10px] text-slate-400 dark:text-slate-500">
                  5th percentile 1-day loss
                </div>
              </div>

              <div className="rounded-md border border-slate-200/80 px-3.5 py-2.5 dark:border-slate-800/80">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Daily Win Rate
                </div>
                <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-white">
                  {portfolioAnalytics.winRatePct !== null
                    ? `${portfolioAnalytics.winRatePct.toFixed(1)}%`
                    : '—'}
                </div>
                <div className="font-mono text-[10px] text-slate-400 dark:text-slate-500">
                  Best {fmtSignedPct(portfolioAnalytics.bestDayPct, 1)} · Worst{' '}
                  {fmtSignedPct(portfolioAnalytics.worstDayPct, 1)}
                </div>
              </div>
            </div>

            {/* Methodology / Coverage Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-[11px] text-slate-500 dark:border-slate-800/70 dark:text-slate-400">
              <div className="flex items-center gap-1.5">
                <Info className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                <span>
                  Computed over{' '}
                  <span className="font-mono font-medium text-slate-700 dark:text-slate-300">
                    {portfolioAnalytics.observations}
                  </span>{' '}
                  aligned trading sessions ({portfolioAnalytics.coveredPositions}/
                  {portfolioAnalytics.totalPositions} positions ·{' '}
                  <span className="font-mono font-medium text-slate-700 dark:text-slate-300">
                    {portfolioAnalytics.coveredWeightPct.toFixed(1)}%
                  </span>{' '}
                  of portfolio value).
                </span>
              </div>
              {portfolioAnalytics.uncoveredTickers.length > 0 && (
                <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500">
                  No daily chart history: {portfolioAnalytics.uncoveredTickers.slice(0, 4).join(', ')}
                  {portfolioAnalytics.uncoveredTickers.length > 4
                    ? ` +${portfolioAnalytics.uncoveredTickers.length - 4}`
                    : ''}
                </span>
              )}
            </div>
          </div>
        )}
      </section>

      {/* 2. Funds Analysis: Average Return, Risk, Average Fees, Average Rating */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
        <div className="flex flex-col gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
          <div>
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Funds Analysis
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Value-weighted average return, SRRI risk score, fees, and Morningstar rating across{' '}
              {fundsAggregate.totalFundCount} fund{fundsAggregate.totalFundCount === 1 ? '' : 's'} ·{' '}
              <span className="font-mono font-medium text-slate-700 dark:text-slate-300">
                {formatCurrency(fundsAggregate.totalBaseValue, summary.currency)}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1 rounded-md border border-slate-200 bg-slate-50 p-1 dark:border-slate-800 dark:bg-slate-900">
            {[
              { id: 'all' as FundScope, label: 'All Funds', count: totalHeldFunds },
              {
                id: 'mutual_funds' as FundScope,
                label: 'Mutual Funds',
                count: mutualFundHoldings.length,
              },
              { id: 'etfs' as FundScope, label: 'ETFs', count: etfHoldings.length },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFundScope(opt.id)}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  fundScope === opt.id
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

        {fundsAggregate.totalFundCount === 0 ? (
          <div className="flex flex-col items-center justify-center py-10 text-center">
            <ShieldAlert className="h-7 w-7 text-slate-300 dark:text-slate-700" />
            <p className="mt-2 text-sm font-medium text-slate-700 dark:text-slate-300">
              No mutual funds or ETFs in this view
            </p>
            <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
              Add Mutual Fund or ETF holdings to analyze weighted fees, Morningstar ratings, SRRI risk scores, and returns.
            </p>
          </div>
        ) : (
          <div className="mt-5 space-y-5">
            {/* 4 Requested Fund Summary Cards */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {/* Average Return */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Average Return
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Cost-weighted
                  </span>
                </div>
                <div
                  className={`mt-2 font-mono text-2xl font-bold tabular-nums ${
                    fundsAggregate.totalHeldReturnPct === null
                      ? 'text-slate-900 dark:text-white'
                      : fundsAggregate.totalHeldReturnPct >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {fmtSignedPct(fundsAggregate.totalHeldReturnPct, 2)}
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>1Y Fund Trailing:</span>
                  <span
                    className={`font-mono font-semibold ${
                      fundsAggregate.weightedReturn1y !== null &&
                      fundsAggregate.weightedReturn1y >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : fundsAggregate.weightedReturn1y !== null
                          ? 'text-rose-600 dark:text-rose-400'
                          : ''
                    }`}
                  >
                    {fmtSignedPct(fundsAggregate.weightedReturn1y, 2)}
                  </span>
                </div>
              </div>

              {/* Risk */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Average Risk
                  </span>
                  {riskBand && (
                    <span className={`text-[11px] font-semibold ${riskBand.tone}`}>
                      {riskBand.text}
                    </span>
                  )}
                </div>
                <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                  {loadingFundMetrics && fundsAggregate.riskCoveredCount === 0 ? (
                    <span className="inline-block h-7 w-20 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                  ) : fundsAggregate.weightedRisk !== null ? (
                    `${fundsAggregate.weightedRisk.toFixed(1)} / 7`
                  ) : (
                    '—'
                  )}
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>
                    Std Dev:{' '}
                    <span className="font-mono font-medium text-slate-700 dark:text-slate-300">
                      {fundsAggregate.weightedStdDev !== null
                        ? `${fundsAggregate.weightedStdDev.toFixed(1)}%`
                        : '—'}
                    </span>
                  </span>
                  <span>
                    Sharpe:{' '}
                    <span className="font-mono font-medium text-slate-700 dark:text-slate-300">
                      {fmtNum(fundsAggregate.weightedSharpe, 2)}
                    </span>
                  </span>
                </div>
              </div>

              {/* Average Fees */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Average Fees
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">Weighted TER</span>
                </div>
                <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                  {fundsAggregate.weightedExpenseRatio !== null
                    ? `${fundsAggregate.weightedExpenseRatio.toFixed(2)}%`
                    : '—'}
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>
                    Est. Annual:{' '}
                    <span className="font-mono font-medium text-slate-700 dark:text-slate-300">
                      {formatCurrency(fundsAggregate.estimatedAnnualFee, summary.currency)}
                    </span>
                  </span>
                  <span>
                    Avg:{' '}
                    <span className="font-mono font-medium text-slate-700 dark:text-slate-300">
                      {fundsAggregate.equalAvgExpenseRatio !== null
                        ? `${fundsAggregate.equalAvgExpenseRatio.toFixed(2)}%`
                        : '—'}
                    </span>
                  </span>
                </div>
              </div>

              {/* Average Rating */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Average Rating
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">Morningstar</span>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <span className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                    {loadingFundMetrics && fundsAggregate.ratingCoveredCount === 0 ? (
                      <span className="inline-block h-7 w-16 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                    ) : fundsAggregate.weightedRating !== null ? (
                      `${fundsAggregate.weightedRating.toFixed(1)}`
                    ) : (
                      '—'
                    )}
                  </span>
                  {renderStars(fundsAggregate.weightedRating)}
                </div>
                <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  {fundsAggregate.ratingCoveredCount}/{fundsAggregate.totalFundCount} funds rated
                  {fundsAggregate.equalAvgRating !== null
                    ? ` · Simple avg ${fundsAggregate.equalAvgRating.toFixed(1)}★`
                    : ''}
                </p>
              </div>
            </div>

            {/* Per-Fund Breakdown Table */}
            <div className="overflow-x-auto rounded-md border border-slate-200 dark:border-slate-800">
              <table className="w-full min-w-[780px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                    <th className="px-3.5 py-2.5">Fund / ETF</th>
                    <th className="px-3 py-2.5">Type</th>
                    <th className="px-3 py-2.5 text-right">Weight</th>
                    <th className="px-3 py-2.5 text-right">Value</th>
                    <th className="px-3 py-2.5 text-right">Held Return</th>
                    <th className="px-3 py-2.5 text-right">1Y Return</th>
                    <th className="px-3 py-2.5 text-right">Risk (1-7)</th>
                    <th className="px-3 py-2.5 text-right">Std Dev</th>
                    <th className="px-3 py-2.5 text-right">Sharpe</th>
                    <th className="px-3 py-2.5 text-right">Fee (TER)</th>
                    <th className="px-3.5 py-2.5 text-right">Rating</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {fundsAggregate.rows.map((r) => (
                    <tr
                      key={r.ticker}
                      className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-900/40"
                    >
                      <td className="px-3.5 py-2.5">
                        <button
                          type="button"
                          onClick={() => onInspectTicker(r.ticker)}
                          className="group text-left"
                        >
                          <div className="font-mono font-semibold text-slate-900 group-hover:text-blue-600 dark:text-slate-100 dark:group-hover:text-blue-400">
                            {r.ticker}
                          </div>
                          <div className="max-w-[210px] truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {r.name}
                          </div>
                        </button>
                      </td>
                      <td className="px-3 py-2.5 text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        {r.category === 'MUTUAL_FUND' ? 'Mutual Fund' : 'ETF'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {r.fundWeightPct.toFixed(1)}%
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {formatCurrency(r.baseValue, summary.currency)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono font-medium tabular-nums ${
                          r.totalReturnPct >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {fmtSignedPct(r.totalReturnPct, 2)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono tabular-nums ${
                          r.return1y === null
                            ? 'text-slate-400 dark:text-slate-500'
                            : r.return1y >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {fmtSignedPct(r.return1y, 2)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {r.risk !== null ? `${r.risk.toFixed(0)} / 7` : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {r.stdDev !== null ? `${r.stdDev.toFixed(1)}%` : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {fmtNum(r.sharpeRatio, 2)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {r.expenseRatio !== null ? `${r.expenseRatio.toFixed(2)}%` : '—'}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono tabular-nums">
                        {r.rating !== null ? (
                          <span className="inline-flex items-center justify-end gap-1 text-amber-500">
                            <span className="font-semibold text-slate-900 dark:text-slate-100">
                              {r.rating.toFixed(0)}
                            </span>
                            <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                          </span>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-500">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* 3. Asset Scope Switcher & Allocation / Sector / Country Breakdown */}
      <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-[#09090b]">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Exposure Breakdown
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
