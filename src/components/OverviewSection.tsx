import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import { ArrowRight, Plus, RefreshCw, TrendingDown, TrendingUp } from 'lucide-react';
import {
  ChartRange,
  DividendRecord,
  Holding,
  MarketChartData,
  MarketQuote,
  NavSection,
  PortfolioSummary,
  Trade,
  WatchlistItem,
} from '../types/portfolio';
import {
  ensureDirectoryLoaded,
  fetchFxRates,
  fetchMarketChart,
  fetchSmaCrossSignals,
  getDirectorySector,
  SmaCrossSignal,
} from '../services/marketApi';
import { convertAmount } from '../utils/fundMath';
import {
  formatCurrency,
  formatPercent,
  formatShares,
  formatSignedCurrency,
  inferCountryForTicker,
  resolveWatchlistSector,
} from '../utils/portfolioMath';
import { StockTechnicalChart } from './StockTechnicalChart';
import { PortfolioVsIndexChart } from './PortfolioVsIndexChart';
import { getBenchmarkBySymbol } from '../constants/benchmarks';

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

interface OverviewSectionProps {
  summary: PortfolioSummary;
  holdings: Holding[];
  watchlist?: WatchlistItem[];
  trades: Trade[];
  quotes: Record<string, MarketQuote>;
  fxRatesToSek?: Record<string, number>;
  dividends?: DividendRecord[];
  loadingSheet: boolean;
  darkMode: boolean;
  onNavigate: (section: NavSection) => void;
  onInspectTicker: (ticker: string) => void;
  onOpenNewTrade: (ticker?: string) => void;
}

export function OverviewSection({
  summary,
  holdings,
  watchlist = [],
  trades,
  quotes,
  fxRatesToSek: fxProp,
  dividends = [],
  loadingSheet,
  darkMode,
  onNavigate,
  onInspectTicker,
  onOpenNewTrade,
}: OverviewSectionProps) {
  const defaultSymbol = holdings[0]?.ticker || '^GSPC';
  const [selectedSymbol, setSelectedSymbol] = useState<string>(defaultSymbol);
  const [chartRange, setChartRange] = useState<ChartRange>('3mo');
  const [chartData, setChartData] = useState<MarketChartData | null>(null);
  const [loadingChart, setLoadingChart] = useState(false);
  const [chartRefreshTick, setChartRefreshTick] = useState(0);
  const hasAutoSelectedRef = useRef(false);

  // Sync selected symbol ONCE when portfolio first populates so user can click indexes freely
  useEffect(() => {
    if (!hasAutoSelectedRef.current && holdings.length > 0) {
      hasAutoSelectedRef.current = true;
      setSelectedSymbol(holdings[0].ticker);
    }
  }, [holdings]);

  const [portfolioVolatility, setPortfolioVolatility] = useState<number | null>(null);
  const [directoryReadyTick, setDirectoryReadyTick] = useState(0);
  const leadTicker = holdings[0]?.ticker || '^GSPC';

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

  const [fxRatesToSek, setFxRatesToSek] = useState<Record<string, number> | null>(fxProp ?? null);
  const [loadingFx, setLoadingFx] = useState(!fxProp);

  const fxSymbolsKey = useMemo(() => {
    const set = new Set<string>(['USD', 'EUR', 'INR']);
    holdings.forEach((h) => {
      if (h.currency) set.add(h.currency.toUpperCase());
    });
    if (summary.currency) set.add(summary.currency.toUpperCase());
    return Array.from(set).sort().join(',');
  }, [holdings, summary.currency]);

  useEffect(() => {
    if (fxProp) {
      setFxRatesToSek(fxProp);
      setLoadingFx(false);
    }
  }, [fxProp]);

  useEffect(() => {
    let active = true;
    const currencies = fxSymbolsKey.split(',').filter(Boolean);
    const loadFx = async () => {
      try {
        const rates = await fetchFxRates(currencies);
        if (active) setFxRatesToSek(rates);
      } catch {
        // Keep previous rates if transient error
      } finally {
        if (active) setLoadingFx(false);
      }
    };
    void loadFx();
    const id = window.setInterval(() => {
      void loadFx();
    }, 60_000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [fxSymbolsKey]);

  const activeFx = useMemo(
    () => fxRatesToSek || fxProp || { SEK: 1 },
    [fxRatesToSek, fxProp]
  );

  const fxPairs = useMemo(() => {
    const usdToSek = fxRatesToSek?.USD;
    const eurToSek = fxRatesToSek?.EUR;
    const inrToSek = fxRatesToSek?.INR;

    const sekToInr = inrToSek && inrToSek > 0 ? 1 / inrToSek : null;
    const usdToInr = usdToSek && inrToSek && inrToSek > 0 ? usdToSek / inrToSek : null;
    const sekToEur = eurToSek && eurToSek > 0 ? 1 / eurToSek : null;
    const usdToEur = usdToSek && eurToSek && eurToSek > 0 ? usdToSek / eurToSek : null;

    const fmt = (val: number | null | undefined, decimals: number) =>
      typeof val === 'number' && Number.isFinite(val) && val > 0 ? val.toFixed(decimals) : '—';

    return [
      { id: 'USD-SEK', label: 'USD → SEK', base: '1 USD', quote: 'SEK', value: fmt(usdToSek, 4) },
      { id: 'SEK-INR', label: 'SEK → INR', base: '1 SEK', quote: 'INR', value: fmt(sekToInr, 4) },
      { id: 'USD-INR', label: 'USD → INR', base: '1 USD', quote: 'INR', value: fmt(usdToInr, 2) },
      { id: 'SEK-EUR', label: 'SEK → EUR', base: '1 SEK', quote: 'EUR', value: fmt(sekToEur, 4) },
      { id: 'USD-EUR', label: 'USD → EUR', base: '1 USD', quote: 'EUR', value: fmt(usdToEur, 4) },
    ];
  }, [fxRatesToSek]);

  useEffect(() => {
    let active = true;
    const loadVol = async () => {
      try {
        const data = await fetchMarketChart(leadTicker, '1y');
        if (active && data?.points?.length > 1) {
          const returns: number[] = [];
          for (let i = 1; i < data.points.length; i++) {
            const prev = data.points[i - 1].close;
            const curr = data.points[i].close;
            if (prev > 0) returns.push((curr - prev) / prev);
          }
          if (returns.length > 0) {
            const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
            const variance = returns.reduce((acc, r) => acc + (r - mean) ** 2, 0) / (returns.length - 1 || 1);
            const vol = Math.sqrt(variance) * Math.sqrt(252) * 100;
            setPortfolioVolatility(vol);
          }
        }
      } catch {
        if (active) setPortfolioVolatility(null);
      }
    };
    loadVol();
    return () => {
      active = false;
    };
  }, [leadTicker]);

  const monthlyDistribution = useMemo(() => {
    if (!dividends || dividends.length === 0 || holdings.length === 0) return 0;
    const divMap = new Map<string, DividendRecord[]>();
    for (const d of dividends) {
      const t = d.ticker.toUpperCase();
      const list = divMap.get(t) || [];
      list.push(d);
      divMap.set(t, list);
    }

    let totalAnnualProjected = 0;
    for (const h of holdings) {
      const hDivs = divMap.get(h.ticker.toUpperCase()) || [];
      if (hDivs.length === 0) continue;
      hDivs.sort((a, b) => b.date.localeCompare(a.date));
      const latest = hDivs[0];
      const annualSum = hDivs.reduce(
        (acc, d) => acc + convertAmount(d.netAmount, d.currency || h.currency, summary.currency, activeFx),
        0
      );
      const frequency = hDivs.length >= 4 ? 4 : hDivs.length >= 12 ? 12 : hDivs.length >= 2 ? 2 : 1;
      const projectedAnnual = convertAmount(
        latest.netAmount * frequency,
        latest.currency || h.currency,
        summary.currency,
        activeFx
      );
      totalAnnualProjected += Math.max(annualSum, projectedAnnual);
    }
    return totalAnnualProjected / 12;
  }, [dividends, holdings, summary.currency, activeFx]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoadingChart(true);
      try {
        const data = await fetchMarketChart(selectedSymbol, chartRange, chartRefreshTick > 0);
        if (active) setChartData(data);
      } catch {
        if (active) setChartData(null);
      } finally {
        if (active) setLoadingChart(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [selectedSymbol, chartRange, chartRefreshTick]);

  const trackedCrossStocks = useMemo(() => {
    const map = new Map<
      string,
      {
        symbol: string;
        name: string;
        inHoldings: boolean;
        inWatchlist: boolean;
      }
    >();

    for (const h of holdings) {
      const sym = h.ticker.trim().toUpperCase();
      if (!sym) continue;
      const existing = map.get(sym);
      if (existing) {
        existing.inHoldings = true;
      } else {
        map.set(sym, {
          symbol: sym,
          name: h.name || sym,
          inHoldings: true,
          inWatchlist: false,
        });
      }
    }

    for (const w of watchlist) {
      if (w.assetType !== 'STOCK') continue;
      const sym = w.ticker.trim().toUpperCase();
      if (!sym) continue;
      const existing = map.get(sym);
      if (existing) {
        existing.inWatchlist = true;
        if ((!existing.name || existing.name === sym) && w.name) {
          existing.name = w.name;
        }
      } else {
        map.set(sym, {
          symbol: sym,
          name: w.name || sym,
          inHoldings: false,
          inWatchlist: true,
        });
      }
    }

    return Array.from(map.values());
  }, [holdings, watchlist]);

  const trackedCrossSymbolsKey = useMemo(
    () => trackedCrossStocks.map((s) => s.symbol).sort().join(','),
    [trackedCrossStocks]
  );

  const [crossSignals, setCrossSignals] = useState<Record<string, SmaCrossSignal>>({});
  const [loadingCrosses, setLoadingCrosses] = useState(false);
  const [crossRefreshTick, setCrossRefreshTick] = useState(0);
  const [crossWindowFilter, setCrossWindowFilter] = useState<'all' | 'recent'>('all');

  useEffect(() => {
    let active = true;
    const symbols = trackedCrossSymbolsKey ? trackedCrossSymbolsKey.split(',') : [];
    if (symbols.length === 0) {
      setCrossSignals({});
      setLoadingCrosses(false);
      return;
    }

    const loadCrosses = async () => {
      setLoadingCrosses(true);
      try {
        const result = await fetchSmaCrossSignals(symbols, crossRefreshTick > 0);
        if (active) setCrossSignals(result);
      } catch {
        if (active) setCrossSignals({});
      } finally {
        if (active) setLoadingCrosses(false);
      }
    };

    void loadCrosses();
    return () => {
      active = false;
    };
  }, [trackedCrossSymbolsKey, crossRefreshTick]);

  const { goldenCrossRows, deathCrossRows, recentCrossCount } = useMemo(() => {
    const golden: Array<{
      symbol: string;
      name: string;
      inHoldings: boolean;
      inWatchlist: boolean;
      signal: SmaCrossSignal;
    }> = [];
    const death: typeof golden = [];
    let recentCount = 0;

    for (const item of trackedCrossStocks) {
      const sig = crossSignals[item.symbol];
      if (!sig) continue;
      const isRecent = sig.calendarDaysAgo !== null && sig.calendarDaysAgo <= 30;
      if (isRecent) recentCount += 1;
      if (crossWindowFilter === 'recent' && !isRecent) continue;

      const entry = { ...item, signal: sig };
      if (sig.signal === 'GOLDEN') golden.push(entry);
      else death.push(entry);
    }

    const sortRows = (a: (typeof golden)[number], b: (typeof golden)[number]) => {
      const aDays = a.signal.calendarDaysAgo;
      const bDays = b.signal.calendarDaysAgo;
      if (aDays !== null && bDays !== null) {
        return aDays - bDays || Math.abs(b.signal.spreadPercent) - Math.abs(a.signal.spreadPercent);
      }
      if (aDays !== null) return -1;
      if (bDays !== null) return 1;
      return Math.abs(b.signal.spreadPercent) - Math.abs(a.signal.spreadPercent);
    };

    golden.sort(sortRows);
    death.sort(sortRows);

    return { goldenCrossRows: golden, deathCrossRows: death, recentCrossCount: recentCount };
  }, [trackedCrossStocks, crossSignals, crossWindowFilter]);

  const selectedHolding = useMemo(
    () => holdings.find((h) => h.ticker.toUpperCase() === selectedSymbol.toUpperCase()),
    [holdings, selectedSymbol]
  );
  const selectedTrades = useMemo(
    () => trades.filter((t) => t.ticker.toUpperCase() === selectedSymbol.toUpperCase()),
    [trades, selectedSymbol]
  );

  const allocationData = useMemo(() => {
    if (holdings.length === 0) return [];
    const top = holdings.slice(0, 7).map((h, i) => ({
      name: h.ticker,
      value: Number(convertAmount(h.marketValue, h.currency, summary.currency, activeFx).toFixed(2)),
      weight: h.weight,
      color: ALLOCATION_COLORS[i % ALLOCATION_COLORS.length],
    }));
    if (holdings.length > 7) {
      const restVal = holdings
        .slice(7)
        .reduce((acc, h) => acc + convertAmount(h.marketValue, h.currency, summary.currency, activeFx), 0);
      const restWeight = holdings.slice(7).reduce((acc, h) => acc + h.weight, 0);
      top.push({
        name: 'Other',
        value: Number(restVal.toFixed(2)),
        weight: restWeight,
        color: ALLOCATION_COLORS[7],
      });
    }
    return top;
  }, [holdings, summary.currency, activeFx]);

  const sectorData = useMemo(() => {
    if (holdings.length === 0) return [];
    const map = new Map<string, number>();
    let totalVal = 0;
    for (const h of holdings) {
      const sector = resolveWatchlistSector({
        ticker: h.ticker,
        name: h.name,
        assetType: 'STOCK',
        liveSector: getDirectorySector(h.ticker),
      });
      const val = convertAmount(h.marketValue, h.currency, summary.currency, activeFx);
      const prev = map.get(sector) || 0;
      map.set(sector, prev + val);
      totalVal += val;
    }
    const SECTOR_COLORS = [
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
    return Array.from(map.entries())
      .map(([name, value], i) => ({
        name,
        value: Number(value.toFixed(2)),
        weight: totalVal > 0 ? (value / totalVal) * 100 : 0,
        color: SECTOR_COLORS[i % SECTOR_COLORS.length],
      }))
      .sort((a, b) => b.value - a.value);
  }, [holdings, summary.currency, activeFx, directoryReadyTick]);

  const countryData = useMemo(() => {
    if (holdings.length === 0) return [];
    const map = new Map<string, number>();
    let totalVal = 0;
    for (const h of holdings) {
      const country = inferCountryForTicker(h.ticker, h.currency);
      const val = convertAmount(h.marketValue, h.currency, summary.currency, activeFx);
      const prev = map.get(country) || 0;
      map.set(country, prev + val);
      totalVal += val;
    }
    const COUNTRY_COLORS = [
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
    return Array.from(map.entries())
      .map(([name, value], i) => ({
        name,
        value: Number(value.toFixed(2)),
        weight: totalVal > 0 ? (value / totalVal) * 100 : 0,
        color: COUNTRY_COLORS[i % COUNTRY_COLORS.length],
      }))
      .sort((a, b) => b.value - a.value);
  }, [holdings, summary.currency, activeFx]);

  const isDayPositive = summary.dayChange >= 0;
  const isUnrealizedPositive = summary.unrealizedPnl >= 0;
  const isRealizedPositive = summary.realizedPnl >= 0;
  const isChartPositive = (chartData?.change ?? 0) >= 0;

  const chartSymbols = useMemo(() => {
    const base = holdings.slice(0, 5).map((h) => ({ symbol: h.ticker, label: h.ticker }));
    const benchmarks = [
      { symbol: '^GSPC', label: 'S&P 500' },
      { symbol: '^IXIC', label: 'NASDAQ' },
      { symbol: '^OMX', label: 'OMX Stockholm' },
    ];
    const existing = new Set(base.map((b) => b.symbol));
    benchmarks.forEach((bm) => {
      if (!existing.has(bm.symbol)) base.push(bm);
    });
    return base;
  }, [holdings]);

  return (
    <div className="space-y-6">
      {/* 4-Column Portfolio Summary Strip (Single elevation, hairline dividers) */}
      <section
        aria-label="Portfolio Summary"
        className="grid grid-cols-1 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-5 lg:divide-x dark:divide-slate-800 dark:border-slate-800 dark:bg-[#09090b]"
      >
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Portfolio Market Value
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums text-slate-900 dark:text-white">
            {loadingSheet ? (
              <div className="h-8 w-36 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
            ) : (
              formatCurrency(summary.totalValue, summary.currency)
            )}
          </div>
          <div className="mt-2 flex items-center gap-1.5 font-mono text-xs tabular-nums">
            <span
              className={
                isDayPositive
                  ? 'font-medium text-emerald-600 dark:text-emerald-400'
                  : 'font-medium text-rose-600 dark:text-rose-400'
              }
            >
              {isDayPositive ? '▲' : '▼'} {formatSignedCurrency(summary.dayChange, summary.currency)} (
              {formatPercent(summary.dayChangePercent)})
            </span>
            <span className="font-sans text-slate-500 dark:text-slate-400">today</span>
          </div>
        </div>

        <div className="border-t border-slate-200 p-5 sm:border-t-0 sm:border-l lg:border-l-0 dark:border-slate-800">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Unrealized Return
          </div>
          <div
            className={`mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums ${
              isUnrealizedPositive
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {loadingSheet ? (
              <div className="h-8 w-32 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
            ) : (
              formatSignedCurrency(summary.unrealizedPnl, summary.currency)
            )}
          </div>
          <div className="mt-2 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
            {isUnrealizedPositive ? '▲' : '▼'} {formatPercent(summary.unrealizedPnlPercent)}
            {' · '}Invested {formatCurrency(summary.totalCostBasis, summary.currency)}
          </div>
        </div>

        <div className="border-t border-slate-200 p-5 lg:border-t-0 dark:border-slate-800">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Realized P&L (Closed)
          </div>
          <div
            className={`mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums ${
              summary.realizedPnl === 0
                ? 'text-slate-900 dark:text-white'
                : isRealizedPositive
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {loadingSheet ? (
              <div className="h-8 w-28 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
            ) : (
              formatSignedCurrency(summary.realizedPnl, summary.currency)
            )}
          </div>
          <div className="mt-2 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
            Total fees logged: {formatCurrency(summary.totalFees, summary.currency)}
          </div>
        </div>

        <div className="border-t border-slate-200 p-5 sm:border-l lg:border-t-0 lg:border-l-0 dark:border-slate-800">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Portfolio Risk (12M Volatility)
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums text-slate-900 dark:text-white">
            {portfolioVolatility !== null ? `${portfolioVolatility.toFixed(1)}%` : '—'}
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Annualized std dev ({holdings[0]?.ticker || 'Market'} 1Y daily)
          </div>
        </div>

        <div className="border-t border-slate-200 p-5 lg:border-t-0 dark:border-slate-800">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Monthly Distribution
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums text-emerald-600 dark:text-emerald-400">
            {formatCurrency(monthlyDistribution, summary.currency)}
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Projected monthly passive income (run-rate)
          </div>
        </div>
      </section>

      {/* Today's FX Rates Strip */}
      <section
        aria-label="Today's Foreign Exchange Rates"
        className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#09090b]"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-2.5 dark:border-slate-800">
          <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
            FX Rates
          </span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Today&apos;s spot rate
          </span>
        </div>
        <div className="grid grid-cols-2 divide-y divide-slate-200 sm:grid-cols-3 sm:divide-y-0 lg:grid-cols-5 lg:divide-x dark:divide-slate-800">
          {fxPairs.map((pair, idx) => (
            <div
              key={pair.id}
              className={`px-5 py-3.5 ${
                idx > 0 ? 'sm:border-l lg:border-l-0 border-slate-200 dark:border-slate-800' : ''
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="font-medium text-slate-600 dark:text-slate-300">
                  {pair.label}
                </span>
                <span className="font-mono">{pair.base}</span>
              </div>
              <div className="mt-1 flex items-baseline gap-1.5 font-mono tabular-nums">
                {loadingFx && !fxRatesToSek ? (
                  <div className="h-5 w-20 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                ) : (
                  <>
                    <span className="text-base font-semibold text-slate-900 dark:text-white">
                      {pair.value}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {pair.quote}
                    </span>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Portfolio vs Indexes Comparison Chart */}
      <PortfolioVsIndexChart
        holdings={holdings}
        darkMode={darkMode}
        height={290}
        onViewIndexes={() => onNavigate('trends')}
      />

      {/* Real-Time Technical Chart (Full Width) */}
      <section className="flex flex-col rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
        <div className="flex flex-col gap-4 border-b border-slate-200 pb-4 sm:flex-row sm:items-start sm:justify-between dark:border-slate-800">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Price &amp; Technicals
              </h2>
              <span className="text-xs text-slate-400" aria-hidden="true">
                /
              </span>
              <span className="font-mono text-sm font-semibold text-blue-600 dark:text-blue-400">
                {getBenchmarkBySymbol(selectedSymbol)?.shortLabel || selectedSymbol}
              </span>
              {chartData?.name && (
                <span className="max-w-[240px] truncate text-xs text-slate-500 dark:text-slate-400">
                  · {chartData.name}
                </span>
              )}
            </div>

            {chartData ? (
              <div className="mt-2 flex flex-wrap items-baseline gap-3">
                <span className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
                  {formatCurrency(chartData.price, chartData.currency)}
                </span>
                <span
                  className={`font-mono text-xs font-medium tabular-nums ${
                    isChartPositive
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {isChartPositive ? '▲' : '▼'} {formatSignedCurrency(chartData.change, chartData.currency)} (
                  {formatPercent(chartData.changePercent)}) · {chartRange.toUpperCase()}
                </span>
              </div>
            ) : (
              <div className="mt-2 h-8 w-44 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-0.5 rounded-md bg-slate-100 p-1 dark:bg-slate-900">
              {QUICK_RANGES.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setChartRange(r.id)}
                  className={`rounded px-2.5 py-1 font-mono text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    chartRange === r.id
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
              onClick={() => setChartRefreshTick((t) => t + 1)}
              disabled={loadingChart}
              aria-label="Refresh chart"
              title="Refresh chart data"
              className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingChart ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => onInspectTicker(selectedSymbol)}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Full Chart
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Quick instrument switcher */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {chartSymbols.map((item) => {
            const active = selectedSymbol === item.symbol;
            const q = quotes[item.symbol];
            const pos = (q?.changePercent ?? 0) >= 0;
            return (
              <button
                key={item.symbol}
                type="button"
                onClick={() => setSelectedSymbol(item.symbol)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-xs transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-blue-600 bg-blue-600/10 font-semibold text-blue-700 dark:border-blue-500 dark:bg-blue-500/15 dark:text-blue-300'
                    : 'border-slate-200 bg-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900 dark:border-slate-800 dark:text-slate-400 dark:hover:border-slate-700 dark:hover:text-slate-200'
                }`}
              >
                <span>{item.label}</span>
                {q && (
                  <span
                    className={
                      pos
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }
                  >
                    {formatPercent(q.changePercent)}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="mt-1 w-full">
          {loadingChart && !chartData ? (
            <div className="mt-3 flex h-[280px] items-center justify-center rounded-md border border-dashed border-slate-200 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
              Loading market trend series & technical indicators...
            </div>
          ) : chartData && chartData.points.length > 0 ? (
            <StockTechnicalChart
              chartData={chartData}
              trades={selectedTrades}
              holding={selectedHolding}
              darkMode={darkMode}
              priceHeight={280}
              showVolume={false}
              showRsiPanel={false}
              showMacdPanel={false}
            />
          ) : (
            <div className="mt-3 flex h-[260px] flex-col items-center justify-center rounded-md border border-dashed border-slate-200 text-center dark:border-slate-800">
              <TrendingUp className="h-6 w-6 text-slate-400" />
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                No historical price data returned for {selectedSymbol}.
              </p>
              <button
                type="button"
                onClick={() => setChartRefreshTick((t) => t + 1)}
                className="mt-3 rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Retry
              </button>
            </div>
          )}
        </div>
      </section>

      {/* 3-Column Breakdown Row: Allocation, Sector Breakdown, Country Breakdown */}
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
                      formatter={(val: any) => [formatCurrency(Number(val), summary.currency), 'Value']}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>

              <div className="mt-4 space-y-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
                {allocationData.map((item) => (
                  <div key={item.name} className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-xs"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {item.name}
                      </span>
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
                ))}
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
                      formatter={(val: any) => [formatCurrency(Number(val), summary.currency), 'Value']}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>

              <div className="mt-4 space-y-2.5 border-t border-slate-200 pt-4 max-h-48 overflow-y-auto pr-1 dark:border-slate-800">
                {sectorData.map((item) => (
                  <div key={item.name} className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-xs"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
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
                      formatter={(val: any) => [formatCurrency(Number(val), summary.currency), 'Value']}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>

              <div className="mt-4 space-y-2.5 border-t border-slate-200 pt-4 max-h-48 overflow-y-auto pr-1 dark:border-slate-800">
                {countryData.map((item) => (
                  <div key={item.name} className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-xs"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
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

      {/* Golden Cross & Death Cross Signals */}
      <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#09090b]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Golden Cross &amp; Death Cross
              </h2>
              <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {goldenCrossRows.length} Golden · {deathCrossRows.length} Death
                {recentCrossCount > 0 ? ` · ${recentCrossCount} ≤30d` : ''}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              SMA50 vs SMA200 trend crossovers across your {trackedCrossStocks.length} Holdings &amp; Watchlist stocks
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setCrossWindowFilter('all')}
                className={`rounded px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  crossWindowFilter === 'all'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                All Active
              </button>
              <button
                type="button"
                onClick={() => setCrossWindowFilter('recent')}
                className={`rounded px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  crossWindowFilter === 'recent'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Recent ≤30d ({recentCrossCount})
              </button>
            </div>
            <button
              type="button"
              onClick={() => setCrossRefreshTick((t) => t + 1)}
              disabled={loadingCrosses || trackedCrossStocks.length === 0}
              aria-label="Refresh cross signals"
              title="Refresh SMA50 / SMA200 cross signals"
              className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingCrosses ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {trackedCrossStocks.length === 0 ? (
          <div className="px-5 py-4 text-xs text-slate-500 dark:text-slate-400">
            Add stocks to your Holdings or Watchlist to monitor Golden Cross and Death Cross signals.
          </div>
        ) : loadingCrosses && Object.keys(crossSignals).length === 0 ? (
          <div className="px-5 py-4 text-xs text-slate-500 dark:text-slate-400">
            Scanning daily SMA50 and SMA200 moving averages across {trackedCrossStocks.length} stocks...
          </div>
        ) : (
          <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-2 lg:divide-x lg:divide-y-0 dark:divide-slate-800">
            {/* Golden Cross Column */}
            <div className="flex flex-col">
              <div className="flex items-center justify-between border-b border-slate-100 bg-emerald-50/40 px-4 py-2 dark:border-slate-800/80 dark:bg-emerald-950/15">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  <TrendingUp className="h-3.5 w-3.5" />
                  <span>Golden Cross (SMA50 &gt; SMA200)</span>
                </div>
                <span className="font-mono text-[11px] tabular-nums text-emerald-700/80 dark:text-emerald-400/80">
                  {goldenCrossRows.length}
                </span>
              </div>
              {goldenCrossRows.length === 0 ? (
                <div className="px-4 py-4 text-xs text-slate-500 dark:text-slate-400">
                  {crossWindowFilter === 'recent'
                    ? 'No stocks crossed into Golden Cross within the last 30 days.'
                    : 'No tracked stocks are currently in a Golden Cross.'}
                </div>
              ) : (
                <div className="max-h-60 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800/60">
                  {goldenCrossRows.map(({ symbol, name, inHoldings, inWatchlist, signal }) => {
                    const isFresh =
                      signal.calendarDaysAgo !== null && signal.calendarDaysAgo <= 30;
                    const sourceLabel =
                      inHoldings && inWatchlist
                        ? 'Holding · Watchlist'
                        : inHoldings
                          ? 'Holding'
                          : 'Watchlist';
                    return (
                      <button
                        key={symbol}
                        type="button"
                        onClick={() => onInspectTicker(symbol)}
                        className="flex w-full items-center justify-between gap-3 px-4 py-2 text-left transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-900/50"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                              {symbol}
                            </span>
                            <span className="truncate text-xs text-slate-500 dark:text-slate-400">
                              {name}
                            </span>
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                            <span className="text-slate-400 dark:text-slate-500">
                              {sourceLabel}
                            </span>
                            <span className="text-slate-300 dark:text-slate-700">·</span>
                            {signal.crossIsoDate ? (
                              <span
                                className={
                                  isFresh
                                    ? 'font-medium text-emerald-600 dark:text-emerald-400'
                                    : 'text-slate-500 dark:text-slate-400'
                                }
                              >
                                {signal.calendarDaysAgo === 0
                                  ? `Crossed today (${signal.crossIsoDate})`
                                  : `Crossed ${signal.calendarDaysAgo}d ago (${signal.crossIsoDate})`}
                              </span>
                            ) : (
                              <span className="text-slate-400 dark:text-slate-500">
                                Established (&gt;1Y)
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="shrink-0 text-right font-mono tabular-nums">
                          <div className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                            +{signal.spreadPercent.toFixed(2)}%
                          </div>
                          <div className="text-[10px] text-slate-400 dark:text-slate-500">
                            {signal.sma50.toFixed(1)} / {signal.sma200.toFixed(1)}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Death Cross Column */}
            <div className="flex flex-col">
              <div className="flex items-center justify-between border-b border-slate-100 bg-rose-50/40 px-4 py-2 dark:border-slate-800/80 dark:bg-rose-950/15">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-400">
                  <TrendingDown className="h-3.5 w-3.5" />
                  <span>Death Cross (SMA50 &lt; SMA200)</span>
                </div>
                <span className="font-mono text-[11px] tabular-nums text-rose-700/80 dark:text-rose-400/80">
                  {deathCrossRows.length}
                </span>
              </div>
              {deathCrossRows.length === 0 ? (
                <div className="px-4 py-4 text-xs text-slate-500 dark:text-slate-400">
                  {crossWindowFilter === 'recent'
                    ? 'No stocks crossed into Death Cross within the last 30 days.'
                    : 'No tracked stocks are currently in a Death Cross.'}
                </div>
              ) : (
                <div className="max-h-60 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800/60">
                  {deathCrossRows.map(({ symbol, name, inHoldings, inWatchlist, signal }) => {
                    const isFresh =
                      signal.calendarDaysAgo !== null && signal.calendarDaysAgo <= 30;
                    const sourceLabel =
                      inHoldings && inWatchlist
                        ? 'Holding · Watchlist'
                        : inHoldings
                          ? 'Holding'
                          : 'Watchlist';
                    return (
                      <button
                        key={symbol}
                        type="button"
                        onClick={() => onInspectTicker(symbol)}
                        className="flex w-full items-center justify-between gap-3 px-4 py-2 text-left transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-900/50"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                              {symbol}
                            </span>
                            <span className="truncate text-xs text-slate-500 dark:text-slate-400">
                              {name}
                            </span>
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                            <span className="text-slate-400 dark:text-slate-500">
                              {sourceLabel}
                            </span>
                            <span className="text-slate-300 dark:text-slate-700">·</span>
                            {signal.crossIsoDate ? (
                              <span
                                className={
                                  isFresh
                                    ? 'font-medium text-rose-600 dark:text-rose-400'
                                    : 'text-slate-500 dark:text-slate-400'
                                }
                              >
                                {signal.calendarDaysAgo === 0
                                  ? `Crossed today (${signal.crossIsoDate})`
                                  : `Crossed ${signal.calendarDaysAgo}d ago (${signal.crossIsoDate})`}
                              </span>
                            ) : (
                              <span className="text-slate-400 dark:text-slate-500">
                                Established (&gt;1Y)
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="shrink-0 text-right font-mono tabular-nums">
                          <div className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                            {signal.spreadPercent.toFixed(2)}%
                          </div>
                          <div className="text-[10px] text-slate-400 dark:text-slate-500">
                            {signal.sma50.toFixed(1)} / {signal.sma200.toFixed(1)}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Holdings Summary Table */}
      <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#09090b]">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Portfolio Holdings
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Computed from your connected Google Sheet transactions with live market pricing
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('holdings')}
              className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Manage Positions
            </button>
            <button
              type="button"
              onClick={() => onOpenNewTrade()}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Log Trade
            </button>
          </div>
        </div>

        {loadingSheet ? (
          <div className="divide-y divide-slate-100 p-5 dark:divide-slate-800">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex items-center justify-between py-3">
                <div className="h-4 w-36 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                <div className="h-4 w-24 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                <div className="h-4 w-28 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
              </div>
            ))}
          </div>
        ) : holdings.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
              No active stock positions found in your connected sheet
            </p>
            <p className="mx-auto mt-1.5 max-w-md text-xs text-slate-500 dark:text-slate-400">
              Record your first buy execution to populate your portfolio holdings, or switch to a Google Sheet that already contains stock transactions.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => onOpenNewTrade()}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                Log First Trade
              </button>
              <button
                type="button"
                onClick={() => onNavigate('sheet')}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Choose Another Sheet
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
               <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="px-5 py-3 font-medium">Ticker</th>
                  <th className="px-4 py-3 text-right font-medium">Shares</th>
                  <th className="px-4 py-3 text-right font-medium">Avg Cost</th>
                  <th className="px-4 py-3 text-right font-medium">Last Price</th>
                  <th className="px-4 py-3 text-right font-medium">Day Change</th>
                  <th className="px-4 py-3 text-right font-medium">Market Value</th>
                  <th className="px-4 py-3 text-right font-medium">Total Return</th>
                  <th className="px-4 py-3 text-right font-medium">TTM Div Yield</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {holdings.slice(0, 8).map((h) => {
                  const dayPos = h.dayChange >= 0;
                  const retPos = h.totalReturn >= 0;
                  return (
                    <tr
                      key={h.ticker}
                      onClick={() => onInspectTicker(h.ticker)}
                      className="cursor-pointer transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                    >
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-1.5 font-mono text-xs">
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {h.ticker}
                          </span>
                          <span className="text-[10px] font-medium text-slate-400 dark:text-slate-500">
                            {h.currency}
                          </span>
                        </div>
                        <div className="max-w-[180px] truncate text-xs text-slate-500 dark:text-slate-400">
                          {h.name}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                        {formatShares(h.shares)}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                        {formatCurrency(h.avgCost, h.currency)}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-xs font-medium tabular-nums text-slate-900 dark:text-white">
                        {formatCurrency(h.currentPrice, h.currency)}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums">
                        <span
                          className={
                            dayPos
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }
                        >
                          {dayPos ? '▲' : '▼'} {formatPercent(h.dayChangePercent)}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-white">
                        {formatCurrency(h.marketValue, h.currency)}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums">
                        <div
                          className={
                            retPos
                              ? 'font-medium text-emerald-600 dark:text-emerald-400'
                              : 'font-medium text-rose-600 dark:text-rose-400'
                          }
                        >
                          {formatSignedCurrency(h.totalReturn, h.currency)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatPercent(h.totalReturnPercent)}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums">
                        <div className="font-semibold text-emerald-600 dark:text-emerald-400">
                          {formatPercent(h.dividendYieldOnCost)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatCurrency(h.dividendsReceived, h.currency)} rec.
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
