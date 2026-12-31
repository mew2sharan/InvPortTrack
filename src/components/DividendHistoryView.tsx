import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Calendar,
  CheckCircle2,
  DollarSign,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import {
  ConnectedSheet,
  DividendInfo,
  DividendRecord,
  Holding,
  Trade,
} from '../types/portfolio';
import { fetchDividendInfo, fetchFxRates } from '../services/marketApi';
import {
  computeMissingHistoricalDividends,
  defaultWithholdingRate,
} from '../utils/dividendMath';
import { formatCurrency, formatShares } from '../utils/portfolioMath';

interface DividendHistoryViewProps {
  dividends: DividendRecord[];
  holdings: Holding[];
  trades: Trade[];
  loading: boolean;
  connectedSheet: ConnectedSheet | null;
  hasDividendsTab: boolean;
  onEnsureDividendsTab: () => void;
  onAutoSyncDividends: (records: Array<Omit<DividendRecord, 'rowIndex'>>) => Promise<void>;
  onDeleteDividend: (dividend: DividendRecord) => void;
  onRequestConfirm: (request: any) => void;
}

type ChartTab = 'combined24m' | 'monthly' | 'yearly';

function frequencyLabel(freq: number): string {
  if (freq >= 12) return 'Monthly';
  if (freq === 4) return 'Quarterly';
  if (freq === 2) return 'Semi-Annual';
  if (freq === 1) return 'Annual';
  return '—';
}

function addMonths(base: Date, offset: number): Date {
  return new Date(base.getFullYear(), base.getMonth() + offset, 1);
}

function formatMonthKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
}

interface ProjectedPayoutItem {
  ticker: string;
  monthKey: string;
  perShare: number;
  netAmount: number;
  currency: string;
}

export function DividendHistoryView({
  dividends,
  holdings,
  trades,
  loading,
  connectedSheet,
  hasDividendsTab,
  onEnsureDividendsTab,
  onAutoSyncDividends,
  onDeleteDividend,
  onRequestConfirm,
}: DividendHistoryViewProps) {
  const [chartTab, setChartTab] = useState<ChartTab>('combined24m');
  const [search, setSearch] = useState('');
  const [selectedTickerFilter, setSelectedTickerFilter] = useState<string>('ALL');

  // Publicly known dividend schedules & FX
  const [dividendInfoMap, setDividendInfoMap] = useState<Record<string, DividendInfo>>({});
  const [fxToSek, setFxToSek] = useState<Record<string, number>>({ SEK: 1, USD: 10.5 });
  const [loadingSchedules, setLoadingSchedules] = useState(false);
  const [syncingSheet, setSyncingSheet] = useState(false);
  const [lastSyncedCount, setLastSyncedCount] = useState<number | null>(null);
  const [scheduleRefreshTick, setScheduleRefreshTick] = useState(0);

  // Track which spreadsheet+key snapshot we already auto-synced so we never loop
  const autoSyncedSignatureRef = useRef<string>('');

  const allTradeTickersKey = useMemo(
    () =>
      Array.from(new Set(trades.map((t) => t.ticker.trim().toUpperCase()).filter(Boolean)))
        .sort()
        .join(','),
    [trades]
  );

  const currenciesKey = useMemo(
    () =>
      Array.from(
        new Set([
          ...holdings.map((h) => h.currency.toUpperCase()),
          ...dividends.map((d) => d.currency.toUpperCase()),
          'USD',
          'SEK',
        ])
      )
        .sort()
        .join(','),
    [holdings, dividends]
  );

  const baseCurrency = useMemo(() => {
    if (holdings.some((h) => h.currency.toUpperCase() === 'SEK')) return 'SEK';
    if (dividends.some((d) => d.currency.toUpperCase() === 'SEK')) return 'SEK';
    return holdings[0]?.currency?.toUpperCase() || dividends[0]?.currency?.toUpperCase() || 'USD';
  }, [holdings, dividends]);

  useEffect(() => {
    let active = true;
    const loadFx = async () => {
      try {
        const rates = await fetchFxRates(currenciesKey.split(',').filter(Boolean));
        if (active && rates) setFxToSek((prev) => ({ ...prev, ...rates }));
      } catch {
        // Keep existing FX fallback
      }
    };
    void loadFx();
    return () => {
      active = false;
    };
  }, [currenciesKey]);

  const toBaseCurrency = (val: number, ccy: string): number => {
    const code = (ccy || 'USD').toUpperCase();
    if (code === baseCurrency) return val;
    const inSek = val * (fxToSek[code] || 1);
    const baseRate = fxToSek[baseCurrency] || 1;
    return baseRate > 0 ? inSek / baseRate : val;
  };

  // Load publicly known dividend release history for all traded/held tickers
  useEffect(() => {
    const tickers = allTradeTickersKey ? allTradeTickersKey.split(',') : [];
    if (tickers.length === 0) {
      setDividendInfoMap({});
      return;
    }
    let active = true;
    const load = async () => {
      setLoadingSchedules(true);
      try {
        const info = await fetchDividendInfo(tickers);
        if (active) setDividendInfoMap(info);
      } catch {
        // Non-fatal
      } finally {
        if (active) setLoadingSchedules(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [allTradeTickersKey, scheduleRefreshTick]);

  // Only treat historical / received records as received dividends (ignore any legacy forecast rows)
  const receivedRecords = useMemo(() => {
    const todayIso = new Date().toISOString().slice(0, 10);
    return dividends.filter((d) => (d.status || 'RECEIVED') === 'RECEIVED' && d.date <= todayIso);
  }, [dividends]);

  // Compute missing current & historical dividends earned from publicly known ex-dates
  const missingHistoricalDividends = useMemo(
    () => computeMissingHistoricalDividends(trades, receivedRecords, dividendInfoMap),
    [trades, receivedRecords, dividendInfoMap]
  );

  // Automatically sync missing publicly known historical dividends into the "Dividends" tab (once tab exists)
  useEffect(() => {
    if (
      !connectedSheet ||
      !hasDividendsTab ||
      loading ||
      loadingSchedules ||
      syncingSheet ||
      missingHistoricalDividends.length === 0
    ) {
      return;
    }

    const signature = `${connectedSheet.spreadsheetId}::${missingHistoricalDividends
      .map((r) => `${r.ticker}:${r.date}`)
      .join(',')}`;
    if (autoSyncedSignatureRef.current === signature) return;
    autoSyncedSignatureRef.current = signature;

    let cancelled = false;
    const runAutoSync = async () => {
      setSyncingSheet(true);
      try {
        await onAutoSyncDividends(missingHistoricalDividends);
        if (!cancelled) setLastSyncedCount(missingHistoricalDividends.length);
      } catch {
        // Reset signature on error so manual sync can retry
        autoSyncedSignatureRef.current = '';
      } finally {
        if (!cancelled) setSyncingSheet(false);
      }
    };
    void runAutoSync();
    return () => {
      cancelled = true;
    };
  }, [
    connectedSheet,
    hasDividendsTab,
    loading,
    loadingSchedules,
    syncingSheet,
    missingHistoricalDividends,
    onAutoSyncDividends,
  ]);

  const handleManualSync = async () => {
    if (!connectedSheet) return;
    if (!hasDividendsTab) {
      setSyncingSheet(true);
      try {
        if (missingHistoricalDividends.length > 0) {
          await onAutoSyncDividends(missingHistoricalDividends);
          setLastSyncedCount(missingHistoricalDividends.length);
        } else {
          onEnsureDividendsTab();
        }
      } finally {
        setSyncingSheet(false);
      }
      return;
    }
    if (missingHistoricalDividends.length === 0) {
      setScheduleRefreshTick((t) => t + 1);
      return;
    }
    setSyncingSheet(true);
    try {
      await onAutoSyncDividends(missingHistoricalDividends);
      setLastSyncedCount(missingHistoricalDividends.length);
    } finally {
      setSyncingSheet(false);
    }
  };

  // Combine stored received rows + any not-yet-synced historical rows for immediate UI accuracy
  const effectiveHistorical = useMemo(() => {
    const merged: Array<DividendRecord | (Omit<DividendRecord, 'rowIndex'> & { rowIndex: number })> = [
      ...receivedRecords,
    ];
    if (!hasDividendsTab && missingHistoricalDividends.length > 0) {
      missingHistoricalDividends.forEach((m, i) => {
        merged.push({ ...m, rowIndex: -(i + 1) });
      });
    }
    return merged;
  }, [receivedRecords, hasDividendsTab, missingHistoricalDividends]);

  // All-Time Received & Trailing 12M Received
  const totalReceivedAllTime = useMemo(
    () => effectiveHistorical.reduce((acc, d) => acc + toBaseCurrency(d.netAmount, d.currency), 0),
    [effectiveHistorical, fxToSek, baseCurrency]
  );

  const trailing12MCutoff = useMemo(() => {
    const d = new Date();
    d.setFullYear(d.getFullYear() - 1);
    return d.toISOString().slice(0, 10);
  }, []);

  const totalTrailing12M = useMemo(
    () =>
      effectiveHistorical
        .filter((d) => d.date >= trailing12MCutoff)
        .reduce((acc, d) => acc + toBaseCurrency(d.netAmount, d.currency), 0),
    [effectiveHistorical, trailing12MCutoff, fxToSek, baseCurrency]
  );

  const receivedByTicker = useMemo(() => {
    const map = new Map<string, { allTimeLocal: number; ttmLocal: number; count: number }>();
    for (const d of effectiveHistorical) {
      const t = d.ticker.toUpperCase();
      const prev = map.get(t) || { allTimeLocal: 0, ttmLocal: 0, count: 0 };
      prev.allTimeLocal += d.netAmount;
      if (d.date >= trailing12MCutoff) prev.ttmLocal += d.netAmount;
      prev.count += 1;
      map.set(t, prev);
    }
    return map;
  }, [effectiveHistorical, trailing12MCutoff]);

  // Next 12 Months Forecast (computed live in UI, NOT stored in sheet)
  const { holdingForecasts, projectedPayouts } = useMemo(() => {
    const now = new Date();
    const todayIso = now.toISOString().slice(0, 10);
    const next12Keys: string[] = [];
    for (let i = 1; i <= 12; i++) {
      next12Keys.push(formatMonthKey(addMonths(now, i)));
    }
    const next12Set = new Set(next12Keys);

    const forecasts = holdings.map((h) => {
      const info = dividendInfoMap[h.ticker.toUpperCase()];
      const annualDps = info?.annualDps || 0;
      const freq = info?.frequency || 0;
      const yieldPct = info?.yieldPercent || 0;
      const taxRate = defaultWithholdingRate(h.ticker, h.currency);
      const localGross12M = h.shares * annualDps;
      const localNet12M = Math.max(0, localGross12M * (1 - taxRate));
      const rec = receivedByTicker.get(h.ticker.toUpperCase());

      const projectedEvents: ProjectedPayoutItem[] = [];
      if (info && info.payouts.length > 0 && annualDps > 0) {
        const oneYearAgo = new Date(now.getTime() - 365 * 24 * 3600 * 1000).toISOString().slice(0, 10);
        const ttmEvents = info.payouts.filter((p) => p.date >= oneYearAgo);
        const sourceEvents = ttmEvents.length > 0 ? ttmEvents : info.payouts.slice(-Math.max(1, freq || 1));

        sourceEvents.forEach((ev) => {
          const [y, m, day] = ev.date.split('-').map(Number);
          if (!y || !m || !day) return;
          let projDate = new Date(y + 1, m - 1, Math.min(day, 28));
          if (projDate.toISOString().slice(0, 10) <= todayIso) {
            projDate = new Date(y + 2, m - 1, Math.min(day, 28));
          }
          const mk = formatMonthKey(projDate);
          if (!next12Set.has(mk)) return;

          const net = Math.max(0, Number((h.shares * ev.amount * (1 - taxRate)).toFixed(2)));
          if (net > 0) {
            projectedEvents.push({
              ticker: h.ticker,
              monthKey: mk,
              perShare: ev.amount,
              netAmount: net,
              currency: info.currency || h.currency,
            });
          }
        });
      }

      return {
        holding: h,
        info,
        annualDps,
        frequency: freq,
        yieldPercent: yieldPct,
        taxRate,
        localGross12M,
        localNet12M,
        baseNet12M: toBaseCurrency(localNet12M, h.currency),
        allTimeLocal: rec?.allTimeLocal || 0,
        ttmLocal: rec?.ttmLocal || 0,
        projectedEvents,
      };
    });

    return {
      holdingForecasts: forecasts.sort((a, b) => b.baseNet12M - a.baseNet12M),
      projectedPayouts: forecasts.flatMap((f) => f.projectedEvents),
    };
  }, [holdings, dividendInfoMap, receivedByTicker, fxToSek, baseCurrency]);

  const totalExpectedNext12M = useMemo(
    () => holdingForecasts.reduce((acc, f) => acc + f.baseNet12M, 0),
    [holdingForecasts]
  );
  const avgMonthlyNext12M = totalExpectedNext12M / 12;
  const totalPortfolioBaseValue = useMemo(
    () => holdings.reduce((acc, h) => acc + toBaseCurrency(h.marketValue, h.currency), 0),
    [holdings, fxToSek, baseCurrency]
  );
  const forwardYieldPercent =
    totalPortfolioBaseValue > 0 ? (totalExpectedNext12M / totalPortfolioBaseValue) * 100 : 0;

  // 1) Combined 24M Timeline: Trailing 12M (emerald) + Next 12M Forecast (blue)
  const { combined24mData, dividerLabel } = useMemo(() => {
    const now = new Date();
    const trailingKeys: string[] = [];
    const forecastKeys: string[] = [];

    for (let i = -11; i <= 0; i++) {
      trailingKeys.push(formatMonthKey(addMonths(now, i)));
    }
    for (let i = 1; i <= 12; i++) {
      forecastKeys.push(formatMonthKey(addMonths(now, i)));
    }

    const trailingTotals = new Map<string, number>();
    effectiveHistorical.forEach((d) => {
      const mk = d.date.slice(0, 7);
      trailingTotals.set(mk, (trailingTotals.get(mk) || 0) + toBaseCurrency(d.netAmount, d.currency));
    });

    const forecastTotals = new Map<string, number>();
    projectedPayouts.forEach((p) => {
      forecastTotals.set(
        p.monthKey,
        (forecastTotals.get(p.monthKey) || 0) + toBaseCurrency(p.netAmount, p.currency)
      );
    });

    const rows = [
      ...trailingKeys.map((mk) => ({
        monthKey: mk,
        label: formatMonthLabel(mk),
        amount: Number((trailingTotals.get(mk) || 0).toFixed(2)),
        kind: 'trailing' as const,
      })),
      ...forecastKeys.map((mk) => ({
        monthKey: mk,
        label: formatMonthLabel(mk),
        amount: Number((forecastTotals.get(mk) || 0).toFixed(2)),
        kind: 'forecast' as const,
      })),
    ];

    return {
      combined24mData: rows,
      dividerLabel: formatMonthLabel(trailingKeys[trailingKeys.length - 1]),
    };
  }, [effectiveHistorical, projectedPayouts, fxToSek, baseCurrency]);

  // 2) Month-wise Received History
  const monthlyReceivedData = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of effectiveHistorical) {
      if (!d.date || d.date.length < 7) continue;
      const mk = d.date.slice(0, 7);
      map.set(mk, (map.get(mk) || 0) + toBaseCurrency(d.netAmount, d.currency));
    }
    return Array.from(map.entries())
      .map(([mk, total]) => ({
        monthKey: mk,
        label: formatMonthLabel(mk),
        total: Number(total.toFixed(2)),
      }))
      .sort((a, b) => a.monthKey.localeCompare(b.monthKey));
  }, [effectiveHistorical, fxToSek, baseCurrency]);

  // 3) Year-wise Received History
  const yearlyReceivedData = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of effectiveHistorical) {
      const year = d.date.slice(0, 4) || 'Unknown';
      map.set(year, (map.get(year) || 0) + toBaseCurrency(d.netAmount, d.currency));
    }
    return Array.from(map.entries())
      .map(([year, total]) => ({ year, total: Number(total.toFixed(2)) }))
      .sort((a, b) => a.year.localeCompare(b.year));
  }, [effectiveHistorical, fxToSek, baseCurrency]);

  // Filtered ledger rows (only current & historical dividends stored in sheet)
  const filteredDividends = useMemo(() => {
    let list = [...receivedRecords];
    if (selectedTickerFilter !== 'ALL') {
      list = list.filter((d) => d.ticker.toUpperCase() === selectedTickerFilter.toUpperCase());
    }
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (d) =>
          d.ticker.toLowerCase().includes(q) ||
          d.notes.toLowerCase().includes(q) ||
          d.date.includes(q)
      );
    }
    return list.sort((a, b) => b.date.localeCompare(a.date));
  }, [receivedRecords, selectedTickerFilter, search]);

  const allLoggedTickers = useMemo(() => {
    const set = new Set<string>();
    receivedRecords.forEach((d) => set.add(d.ticker.toUpperCase()));
    return Array.from(set).sort();
  }, [receivedRecords]);

  return (
    <div className="space-y-6">
      {/* 4-Metric Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Received So Far (All-Time)
            </span>
            <DollarSign className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
            {formatCurrency(totalReceivedAllTime, baseCurrency)}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Net across {effectiveHistorical.length} historical payouts
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Last 12M Received (Trailing)
            </span>
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {formatCurrency(totalTrailing12M, baseCurrency)}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Avg {formatCurrency(totalTrailing12M / 12, baseCurrency)} / month
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Expected Next 12M (Est. Net)
            </span>
            <TrendingUp className="h-4 w-4 text-blue-500" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-blue-600 dark:text-blue-400">
            {loadingSchedules && totalExpectedNext12M === 0 ? (
              <span className="inline-flex items-center gap-2 text-sm text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading...
              </span>
            ) : (
              formatCurrency(totalExpectedNext12M, baseCurrency)
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Avg {formatCurrency(avgMonthlyNext12M, baseCurrency)} / mo · {forwardYieldPercent.toFixed(2)}% yield
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Auto-Sync (&ldquo;Dividends&rdquo; Tab)
            </span>
            <FileSpreadsheet className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              {syncingSheet
                ? 'Syncing...'
                : hasDividendsTab
                  ? missingHistoricalDividends.length > 0
                    ? `${missingHistoricalDividends.length} new payouts ready`
                    : 'Up to date'
                  : 'Tab not created yet'}
            </span>
            <button
              type="button"
              onClick={() => void handleManualSync()}
              disabled={!connectedSheet || syncingSheet || loadingSchedules}
              className="inline-flex items-center gap-1 rounded bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
            >
              {syncingSheet ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <RefreshCw className="h-3 w-3" />
              )}
              {hasDividendsTab ? 'Sync' : 'Create & Sync'}
            </button>
          </div>
          <p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">
            {lastSyncedCount && lastSyncedCount > 0
              ? `Auto-added ${lastSyncedCount} historical payout${lastSyncedCount === 1 ? '' : 's'}`
              : 'Stores current & past payouts only (no forecast)'}
          </p>
        </div>
      </div>

      {/* Notice if Dividends tab hasn't been created yet */}
      {connectedSheet && !hasDividendsTab && (
        <div className="flex flex-col gap-3 rounded-lg border border-blue-200 bg-blue-50/70 px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-blue-900/60 dark:bg-blue-950/30">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Create &ldquo;Dividends&rdquo; Tab in {connectedSheet.title}
            </h3>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
              {missingHistoricalDividends.length > 0
                ? `Found ${missingHistoricalDividends.length} publicly known historical dividend payouts matching your trade dates. Create the "Dividends" tab to save them automatically.`
                : 'Create the "Dividends" tab to automatically record current & future dividends on their release dates.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleManualSync()}
            disabled={syncingSheet || loadingSchedules}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {syncingSheet ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSpreadsheet className="h-3.5 w-3.5" />}
            Create &ldquo;Dividends&rdquo; Tab &amp; Sync
          </button>
        </div>
      )}

      {/* Charts Panel: Trailing 12M + Next 12M | Received by Month | Received by Year */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              {chartTab === 'combined24m'
                ? 'Last Trailing 12M & Next 12M Forecast'
                : chartTab === 'monthly'
                  ? 'Received Dividend History (Month-wise)'
                  : 'Received Dividend History (Year-wise)'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {chartTab === 'combined24m'
                ? `Trailing 12M received (green) vs Next 12M projected (blue) in ${baseCurrency}`
                : chartTab === 'monthly'
                  ? `Net dividends received each month across all holdings (${baseCurrency})`
                  : `Total net dividends received each calendar year (${baseCurrency})`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-900 shrink-0">
            <button
              type="button"
              onClick={() => setChartTab('combined24m')}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                chartTab === 'combined24m'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Last 12M + Next 12M
            </button>
            <button
              type="button"
              onClick={() => setChartTab('monthly')}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                chartTab === 'monthly'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              By Month
            </button>
            <button
              type="button"
              onClick={() => setChartTab('yearly')}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                chartTab === 'yearly'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              By Year
            </button>
          </div>
        </div>

        <div className="h-72 w-full">
          {chartTab === 'combined24m' ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={combined24mData} margin={{ top: 14, right: 16, left: 4, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.2} vertical={false} />
                <XAxis
                  dataKey="label"
                  stroke="#94a3b8"
                  fontSize={10}
                  tickLine={false}
                  interval={1}
                />
                <YAxis
                  stroke="#94a3b8"
                  fontSize={11}
                  tickLine={false}
                  tickFormatter={(v) => `${Math.round(Number(v))}`}
                />
                <ReferenceLine
                  x={dividerLabel}
                  stroke="#94a3b8"
                  strokeDasharray="4 4"
                  label={{
                    value: 'Today',
                    position: 'top',
                    fill: '#94a3b8',
                    fontSize: 10,
                  }}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(148, 163, 184, 0.12)' }}
                  content={({ active, payload }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const row = payload[0]?.payload as
                      | { monthKey: string; label: string; amount: number; kind: 'trailing' | 'forecast' }
                      | undefined;
                    if (!row) return null;
                    const isTrailing = row.kind === 'trailing';
                    return (
                      <div className="rounded-md border border-slate-700 bg-[#09090b] px-3 py-2 font-mono text-xs text-slate-100 shadow-lg">
                        <div className="mb-1 flex items-center justify-between gap-3 font-medium text-slate-200">
                          <span>{row.label}</span>
                          {row.label === dividerLabel && (
                            <span className="text-[10px] text-slate-400">Current</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-xs ${
                              isTrailing ? 'bg-emerald-500' : 'bg-blue-500'
                            }`}
                          />
                          <span className={isTrailing ? 'text-emerald-400' : 'text-blue-400'}>
                            {isTrailing ? 'Trailing Received' : 'Projected Forecast'}:
                          </span>
                          <span className="font-semibold text-white">
                            {formatCurrency(Number(row.amount || 0), baseCurrency)}
                          </span>
                        </div>
                      </div>
                    );
                  }}
                />
                <Bar dataKey="amount" fill="#10b981" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                  {combined24mData.map((entry) => (
                    <Cell
                      key={entry.monthKey}
                      fill={entry.kind === 'trailing' ? '#10b981' : '#3b82f6'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : chartTab === 'monthly' ? (
            monthlyReceivedData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthlyReceivedData} margin={{ top: 10, right: 16, left: 4, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.2} vertical={false} />
                  <XAxis dataKey="label" stroke="#94a3b8" fontSize={11} tickLine={false} />
                  <YAxis stroke="#94a3b8" fontSize={11} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#09090b',
                      borderColor: '#334155',
                      borderRadius: '6px',
                      color: '#f8fafc',
                      fontSize: '12px',
                      fontFamily: 'IBM Plex Mono',
                    }}
                    formatter={(value: any) => [
                      formatCurrency(Number(value), baseCurrency),
                      'Net Received',
                    ]}
                  />
                  <Bar dataKey="total" fill="#10b981" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center rounded-md border border-dashed border-slate-200 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                No historical received dividends found for your trade dates yet.
              </div>
            )
          ) : yearlyReceivedData.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={yearlyReceivedData} margin={{ top: 10, right: 16, left: 4, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.2} vertical={false} />
                <XAxis dataKey="year" stroke="#94a3b8" fontSize={12} tickLine={false} />
                <YAxis stroke="#94a3b8" fontSize={11} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#09090b',
                    borderColor: '#334155',
                    borderRadius: '6px',
                    color: '#f8fafc',
                    fontSize: '12px',
                    fontFamily: 'IBM Plex Mono',
                  }}
                  formatter={(value: any) => [
                    formatCurrency(Number(value), baseCurrency),
                    'Net Received',
                  ]}
                />
                <Bar dataKey="total" fill="#10b981" radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="flex h-full items-center justify-center rounded-md border border-dashed border-slate-200 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
              No yearly dividend history available yet.
            </div>
          )}
        </div>

        {chartTab === 'combined24m' && (
          <div className="mt-3 flex flex-wrap items-center gap-5 text-xs text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-emerald-500" />
              Last Trailing 12M ({formatCurrency(totalTrailing12M, baseCurrency)})
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-blue-500" />
              Next 12M Forecast ({formatCurrency(totalExpectedNext12M, baseCurrency)})
            </span>
          </div>
        )}
      </section>

      {/* Holdings Trailing & Forecast Summary Table */}
      <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#09090b]">
        <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Holdings Dividend Breakdown
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Trailing 12M &amp; all-time received alongside live projected next 12M payouts (forecast is not saved to sheet)
          </p>
        </div>

        {holdings.length === 0 ? (
          <div className="px-5 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
            Connect a Google Sheet with active stock holdings to track dividends automatically.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="px-5 py-3 font-medium">Holding</th>
                  <th className="px-3 py-3 text-right font-medium">Shares</th>
                  <th className="px-3 py-3 font-medium">Frequency</th>
                  <th className="px-3 py-3 font-medium">Last Ex-Date</th>
                  <th className="px-3 py-3 text-right font-medium">TTM Div/Sh</th>
                  <th className="px-3 py-3 text-right font-medium">Yield</th>
                  <th className="px-3 py-3 text-right font-medium">Last 12M Rec.</th>
                  <th className="px-3 py-3 text-right font-medium">All-Time Rec.</th>
                  <th className="px-5 py-3 text-right font-medium">Next 12M (Est. Net)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums dark:divide-slate-800">
                {holdingForecasts.map((f) => (
                  <tr key={f.holding.ticker} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-3 font-sans">
                      <div className="font-mono font-semibold text-slate-900 dark:text-white">
                        {f.holding.ticker}
                      </div>
                      <div className="max-w-[160px] truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {f.holding.name}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right text-slate-700 dark:text-slate-300">
                      {formatShares(f.holding.shares)}
                    </td>
                    <td className="px-3 py-3 font-sans text-slate-600 dark:text-slate-300">
                      {frequencyLabel(f.frequency)}
                    </td>
                    <td className="px-3 py-3 text-slate-500 dark:text-slate-400">
                      {f.info?.lastExDate || '—'}
                    </td>
                    <td className="px-3 py-3 text-right text-slate-700 dark:text-slate-300">
                      {f.annualDps > 0 ? formatCurrency(f.annualDps, f.holding.currency) : '—'}
                    </td>
                    <td className="px-3 py-3 text-right text-slate-700 dark:text-slate-300">
                      {f.yieldPercent > 0 ? `${f.yieldPercent.toFixed(2)}%` : '—'}
                    </td>
                    <td className="px-3 py-3 text-right font-medium text-emerald-600 dark:text-emerald-400">
                      {f.ttmLocal > 0 ? formatCurrency(f.ttmLocal, f.holding.currency) : '—'}
                    </td>
                    <td className="px-3 py-3 text-right text-emerald-600/80 dark:text-emerald-400/80">
                      {f.allTimeLocal > 0 ? formatCurrency(f.allTimeLocal, f.holding.currency) : '—'}
                    </td>
                    <td className="px-5 py-3 text-right">
                      {f.localNet12M > 0 ? (
                        <div>
                          <div className="font-semibold text-blue-600 dark:text-blue-400">
                            {formatCurrency(f.localNet12M, f.holding.currency)}
                          </div>
                          {f.taxRate > 0 && (
                            <div className="text-[10px] text-slate-400">
                              Gross {formatCurrency(f.localGross12M, f.holding.currency)}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Historical Dividends Stored in Google Sheet */}
      <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#09090b]">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Recorded Dividend History (&ldquo;Dividends&rdquo; Sheet Tab)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Current and historical dividends automatically matched to publicly known ex-dates and your shares held
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedTickerFilter}
              onChange={(e) => setSelectedTickerFilter(e.target.value)}
              className="rounded-md border border-slate-300 bg-white py-1.5 px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="ALL">All Tickers ({receivedRecords.length})</option>
              {allLoggedTickers.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>

            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search date or notes..."
                className="w-44 rounded-md border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
        </div>

        {loading || syncingSheet ? (
          <div className="flex items-center justify-center gap-2 p-8 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            {syncingSheet ? 'Auto-syncing historical dividends to Google Sheet...' : 'Loading dividends...'}
          </div>
        ) : filteredDividends.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <Calendar className="mx-auto h-7 w-7 text-slate-400" />
            <p className="mt-3 text-sm font-medium text-slate-800 dark:text-slate-200">
              No historical dividends recorded in your &ldquo;Dividends&rdquo; tab yet
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Dividends are added automatically once your holdings pass a publicly announced ex-dividend date.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="px-5 py-3 font-medium">Ex / Release Date</th>
                  <th className="px-3 py-3 font-medium">Ticker</th>
                  <th className="px-3 py-3 text-right font-medium">Per Share</th>
                  <th className="px-3 py-3 text-right font-medium">Gross Amount</th>
                  <th className="px-3 py-3 text-right font-medium">Tax</th>
                  <th className="px-3 py-3 text-right font-medium">Net Amount</th>
                  <th className="px-3 py-3 font-medium">Details</th>
                  <th className="px-5 py-3 text-right font-medium">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums dark:divide-slate-800">
                {filteredDividends.map((div) => (
                  <tr
                    key={`${div.ticker}-${div.date}-${div.rowIndex}`}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <td className="px-5 py-3 font-medium text-slate-700 dark:text-slate-300">
                      {div.date}
                    </td>
                    <td className="px-3 py-3 font-semibold text-slate-900 dark:text-white">
                      {div.ticker}
                    </td>
                    <td className="px-3 py-3 text-right text-slate-500 dark:text-slate-400">
                      {div.perShare ? formatCurrency(div.perShare, div.currency) : '—'}
                    </td>
                    <td className="px-3 py-3 text-right text-slate-700 dark:text-slate-300">
                      {formatCurrency(div.amount, div.currency)}
                    </td>
                    <td className="px-3 py-3 text-right text-rose-600 dark:text-rose-400">
                      {div.withholdingTax > 0 ? `-${formatCurrency(div.withholdingTax, div.currency)}` : '—'}
                    </td>
                    <td className="px-3 py-3 text-right font-semibold text-emerald-600 dark:text-emerald-400">
                      {formatCurrency(div.netAmount, div.currency)}
                    </td>
                    <td className="max-w-[200px] truncate px-3 py-3 font-sans text-slate-500 dark:text-slate-400">
                      {div.notes || '—'}
                    </td>
                    <td className="px-5 py-3 text-right font-sans">
                      <button
                        type="button"
                        onClick={() => {
                          onRequestConfirm({
                            title: `Delete Dividend Record (#${div.rowIndex})`,
                            description: `Permanently delete this dividend entry for ${div.ticker} (${formatCurrency(div.netAmount, div.currency)}) from your Google Sheet?`,
                            confirmLabel: 'Delete Dividend',
                            variant: 'danger',
                            onConfirm: () => onDeleteDividend(div),
                          });
                        }}
                        className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50 dark:hover:text-rose-400"
                        title="Delete dividend record"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
