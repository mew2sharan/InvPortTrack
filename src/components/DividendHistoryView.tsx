import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Calendar,
  CheckCircle2,
  Clock,
  DollarSign,
  FileSpreadsheet,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  TrendingUp,
  UploadCloud,
} from 'lucide-react';
import {
  ConnectedSheet,
  DividendInfo,
  DividendRecord,
  DividendStatus,
  Holding,
} from '../types/portfolio';
import { fetchDividendInfo, fetchFxRates } from '../services/marketApi';
import { formatCurrency, formatShares } from '../utils/portfolioMath';

interface DividendHistoryViewProps {
  dividends: DividendRecord[];
  holdings: Holding[];
  loading: boolean;
  connectedSheet: ConnectedSheet | null;
  hasDividendsTab: boolean;
  onEnsureDividendsTab: () => void;
  onAppendDividend: (dividend: Omit<DividendRecord, 'rowIndex'>) => void;
  onAppendDividendsBatch: (dividends: Array<Omit<DividendRecord, 'rowIndex'>>) => void;
  onUpdateDividend: (dividend: DividendRecord) => void;
  onDeleteDividend: (dividend: DividendRecord) => void;
  onRequestConfirm: (request: any) => void;
}

type ChartTab = 'forecast' | 'received';
type LogFilter = 'ALL' | 'RECEIVED' | 'UPCOMING';

function frequencyLabel(freq: number): string {
  if (freq >= 12) return 'Monthly';
  if (freq === 4) return 'Quarterly';
  if (freq === 2) return 'Semi-Annual';
  if (freq === 1) return 'Annual';
  return '—';
}

function defaultWithholdingRate(ticker: string, currency: string): number {
  const upper = ticker.toUpperCase();
  if (upper.endsWith('.ST') || currency.toUpperCase() === 'SEK') return 0;
  return 0.15;
}

function addMonths(base: Date, offset: number): Date {
  const d = new Date(base.getFullYear(), base.getMonth() + offset, base.getDate());
  return d;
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
  date: string; // estimated payment date
  recordDate: string; // estimated ex-date
  perShare: number;
  grossAmount: number;
  withholdingTax: number;
  netAmount: number;
  currency: string;
}

export function DividendHistoryView({
  dividends,
  holdings,
  loading,
  connectedSheet,
  hasDividendsTab,
  onEnsureDividendsTab,
  onAppendDividend,
  onAppendDividendsBatch,
  onUpdateDividend,
  onDeleteDividend,
  onRequestConfirm,
}: DividendHistoryViewProps) {
  const [chartTab, setChartTab] = useState<ChartTab>('forecast');
  const [logFilter, setLogFilter] = useState<LogFilter>('ALL');
  const [search, setSearch] = useState('');
  const [selectedTickerFilter, setSelectedTickerFilter] = useState<string>('ALL');
  const [modalOpen, setModalOpen] = useState(false);

  // Live / snapshot dividend schedules for current holdings
  const [dividendInfoMap, setDividendInfoMap] = useState<Record<string, DividendInfo>>({});
  const [fxToSek, setFxToSek] = useState<Record<string, number>>({ SEK: 1, USD: 10.5 });
  const [loadingSchedules, setLoadingSchedules] = useState(false);
  const [scheduleRefreshTick, setScheduleRefreshTick] = useState(0);

  // Log Dividend modal state
  const [ticker, setTicker] = useState(holdings[0]?.ticker || '');
  const [status, setStatus] = useState<DividendStatus>('RECEIVED');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [recordDate, setRecordDate] = useState(new Date().toISOString().slice(0, 10));
  const [perShare, setPerShare] = useState('');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState(holdings[0]?.currency || 'USD');
  const [withholdingTax, setWithholdingTax] = useState('0');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);

  const holdingTickersKey = holdings.map((h) => h.ticker).join(',');
  const holdingCurrenciesKey = Array.from(
    new Set([
      ...holdings.map((h) => h.currency.toUpperCase()),
      ...dividends.map((d) => d.currency.toUpperCase()),
      'USD',
      'SEK',
    ])
  ).join(',');

  // Choose base display currency cleanly: SEK if any Swedish holding exists, else majority / USD
  const baseCurrency = useMemo(() => {
    if (holdings.some((h) => h.currency.toUpperCase() === 'SEK')) return 'SEK';
    if (dividends.some((d) => d.currency.toUpperCase() === 'SEK')) return 'SEK';
    return holdings[0]?.currency?.toUpperCase() || dividends[0]?.currency?.toUpperCase() || 'USD';
  }, [holdings, dividends]);

  useEffect(() => {
    let active = true;
    const loadFx = async () => {
      try {
        const rates = await fetchFxRates(holdingCurrenciesKey.split(',').filter(Boolean));
        if (active && rates) setFxToSek((prev) => ({ ...prev, ...rates }));
      } catch {
        // Keep existing FX fallback
      }
    };
    void loadFx();
    return () => {
      active = false;
    };
  }, [holdingCurrenciesKey]);

  const toBaseCurrency = (val: number, ccy: string): number => {
    const code = (ccy || 'USD').toUpperCase();
    if (code === baseCurrency) return val;
    const inSek = val * (fxToSek[code] || 1);
    const baseRate = fxToSek[baseCurrency] || 1;
    return baseRate > 0 ? inSek / baseRate : val;
  };

  // Load real trailing dividend schedules for all current holdings
  useEffect(() => {
    const tickers = holdings.map((h) => h.ticker).filter(Boolean);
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
  }, [holdingTickersKey, scheduleRefreshTick]);

  // Split logged sheet records into Received vs Upcoming
  const receivedRecords = useMemo(
    () => dividends.filter((d) => (d.status || 'RECEIVED') === 'RECEIVED'),
    [dividends]
  );
  const upcomingRecords = useMemo(
    () => dividends.filter((d) => d.status === 'UPCOMING'),
    [dividends]
  );

  const receivedByTickerLocal = useMemo(() => {
    const map = new Map<string, { totalNet: number; count: number; currency: string }>();
    for (const d of receivedRecords) {
      const t = d.ticker.toUpperCase();
      const prev = map.get(t) || { totalNet: 0, count: 0, currency: d.currency };
      prev.totalNet += d.netAmount;
      prev.count += 1;
      map.set(t, prev);
    }
    return map;
  }, [receivedRecords]);

  // Total Received So Far converted cleanly to base currency
  const totalReceivedSoFar = useMemo(
    () => receivedRecords.reduce((acc, d) => acc + toBaseCurrency(d.netAmount, d.currency), 0),
    [receivedRecords, fxToSek, baseCurrency]
  );

  const totalReceivedYtd = useMemo(() => {
    const yearPrefix = String(new Date().getFullYear());
    return receivedRecords
      .filter((d) => d.date.startsWith(yearPrefix))
      .reduce((acc, d) => acc + toBaseCurrency(d.netAmount, d.currency), 0);
  }, [receivedRecords, fxToSek, baseCurrency]);

  // Build projected next 12 months payouts based on real historical ex-dividend calendar for each holding
  const { holdingForecasts, projectedPayouts } = useMemo(() => {
    const now = new Date();
    const todayIso = now.toISOString().slice(0, 10);
    const next12Keys: string[] = [];
    for (let i = 0; i < 12; i++) {
      next12Keys.push(formatMonthKey(addMonths(new Date(now.getFullYear(), now.getMonth(), 1), i)));
    }
    const next12Set = new Set(next12Keys);

    const forecasts = holdings.map((h) => {
      const info = dividendInfoMap[h.ticker.toUpperCase()];
      const annualDps = info?.annualDps || 0;
      const freq = info?.frequency || 0;
      const yieldPct = info?.yieldPercent || 0;
      const taxRate = defaultWithholdingRate(h.ticker, h.currency);
      const localGross12M = h.shares * annualDps;
      const localTax12M = localGross12M * taxRate;
      const localNet12M = Math.max(0, localGross12M - localTax12M);
      const received = receivedByTickerLocal.get(h.ticker.toUpperCase());

      // Generate upcoming 12-month payout schedule using historical ex-div months from the prior year
      const projectedEvents: ProjectedPayoutItem[] = [];
      if (info && info.payouts.length > 0 && annualDps > 0) {
        const oneYearAgo = new Date(now.getTime() - 365 * 24 * 3600 * 1000).toISOString().slice(0, 10);
        const ttmEvents = info.payouts.filter((p) => p.date >= oneYearAgo);
        const sourceEvents = ttmEvents.length > 0 ? ttmEvents : info.payouts.slice(-Math.max(1, freq || 1));

        sourceEvents.forEach((ev) => {
          const [y, m, day] = ev.date.split('-').map(Number);
          if (!y || !m || !day) return;
          // Project forward 1 year from historical ex-date
          let projDate = new Date(y + 1, m - 1, Math.min(day, 28));
          if (projDate.toISOString().slice(0, 10) < todayIso) {
            projDate = new Date(y + 2, m - 1, Math.min(day, 28));
          }
          const monthKey = formatMonthKey(projDate);
          if (!next12Set.has(monthKey)) return;

          const exIso = projDate.toISOString().slice(0, 10);
          // Payment date typically ~10-14 days after ex-date
          const payDate = new Date(projDate.getTime() + 12 * 24 * 3600 * 1000);
          const payIso = payDate.toISOString().slice(0, 10);

          const gross = Number((h.shares * ev.amount).toFixed(2));
          const tax = Number((gross * taxRate).toFixed(2));
          const net = Math.max(0, Number((gross - tax).toFixed(2)));
          if (gross > 0) {
            projectedEvents.push({
              ticker: h.ticker,
              monthKey,
              date: payIso,
              recordDate: exIso,
              perShare: ev.amount,
              grossAmount: gross,
              withholdingTax: tax,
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
        localTax12M,
        localNet12M,
        baseNet12M: toBaseCurrency(localNet12M, h.currency),
        receivedLocal: received?.totalNet || 0,
        receivedCount: received?.count || 0,
        projectedEvents,
      };
    });

    const allProjected = forecasts
      .flatMap((f) => f.projectedEvents)
      .sort((a, b) => a.date.localeCompare(b.date));

    return {
      holdingForecasts: forecasts.sort((a, b) => b.baseNet12M - a.baseNet12M),
      projectedPayouts: allProjected,
    };
  }, [holdings, dividendInfoMap, receivedByTickerLocal, fxToSek, baseCurrency]);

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

  const activeDividendPayersCount = useMemo(
    () => holdingForecasts.filter((f) => f.annualDps > 0 || f.receivedCount > 0).length,
    [holdingForecasts]
  );

  // Next 12 Months chart data
  const forecastMonthlyData = useMemo(() => {
    const now = new Date();
    const months: Array<{ monthKey: string; label: string; projected: number; scheduled: number }> = [];
    for (let i = 0; i < 12; i++) {
      const mk = formatMonthKey(addMonths(new Date(now.getFullYear(), now.getMonth(), 1), i));
      months.push({
        monthKey: mk,
        label: formatMonthLabel(mk),
        projected: 0,
        scheduled: 0,
      });
    }
    const byKey = new Map(months.map((m) => [m.monthKey, m]));

    projectedPayouts.forEach((p) => {
      const bucket = byKey.get(p.monthKey);
      if (bucket) {
        bucket.projected = Number(
          (bucket.projected + toBaseCurrency(p.netAmount, p.currency)).toFixed(2)
        );
      }
    });

    upcomingRecords.forEach((d) => {
      const mk = d.date.slice(0, 7);
      const bucket = byKey.get(mk);
      if (bucket) {
        bucket.scheduled = Number(
          (bucket.scheduled + toBaseCurrency(d.netAmount, d.currency)).toFixed(2)
        );
      }
    });

    return months;
  }, [projectedPayouts, upcomingRecords, fxToSek, baseCurrency]);

  // Historical quarterly received chart data
  const quarterlyData = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of receivedRecords) {
      if (!d.date || d.date.length < 7) continue;
      const year = d.date.slice(0, 4);
      const month = Number.parseInt(d.date.slice(5, 7), 10);
      const q = Math.ceil(month / 3);
      const qKey = `${year}-Q${q}`;
      map.set(qKey, (map.get(qKey) || 0) + toBaseCurrency(d.netAmount, d.currency));
    }
    return Array.from(map.entries())
      .map(([quarter, total]) => ({ quarter, total: Number(total.toFixed(2)) }))
      .sort((a, b) => a.quarter.localeCompare(b.quarter));
  }, [receivedRecords, fxToSek, baseCurrency]);

  // Filtered sheet log records
  const filteredDividends = useMemo(() => {
    let list = dividends;
    if (logFilter !== 'ALL') {
      list = list.filter((d) => (d.status || 'RECEIVED') === logFilter);
    }
    if (selectedTickerFilter !== 'ALL') {
      list = list.filter((d) => d.ticker.toUpperCase() === selectedTickerFilter.toUpperCase());
    }
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (d) =>
          d.ticker.toLowerCase().includes(q) ||
          d.notes.toLowerCase().includes(q) ||
          d.date.includes(q) ||
          (d.recordDate && d.recordDate.includes(q))
      );
    }
    return [...list].sort((a, b) => b.date.localeCompare(a.date));
  }, [dividends, logFilter, selectedTickerFilter, search]);

  const allLoggedTickers = useMemo(() => {
    const set = new Set<string>();
    dividends.forEach((d) => set.add(d.ticker.toUpperCase()));
    return Array.from(set).sort();
  }, [dividends]);

  const groupedByYear = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of receivedRecords) {
      const year = d.date.slice(0, 4) || 'Unknown';
      map.set(year, (map.get(year) || 0) + toBaseCurrency(d.netAmount, d.currency));
    }
    return Array.from(map.entries())
      .map(([year, total]) => ({ year, total }))
      .sort((a, b) => b.year.localeCompare(a.year));
  }, [receivedRecords, fxToSek, baseCurrency]);

  const openLogModalForHolding = (h?: Holding, presetStatus: DividendStatus = 'RECEIVED') => {
    const chosen = h || holdings[0];
    const info = chosen ? dividendInfoMap[chosen.ticker.toUpperCase()] : undefined;
    const perSh = info?.lastAmount || 0;
    const estGross = chosen && perSh > 0 ? Number((chosen.shares * perSh).toFixed(2)) : 0;
    const taxRate = chosen ? defaultWithholdingRate(chosen.ticker, chosen.currency) : 0;
    const estTax = estGross > 0 ? Number((estGross * taxRate).toFixed(2)) : 0;

    setTicker(chosen?.ticker || '');
    setCurrency(chosen?.currency || 'USD');
    setStatus(presetStatus);
    setDate(new Date().toISOString().slice(0, 10));
    setRecordDate(info?.lastExDate || new Date().toISOString().slice(0, 10));
    setPerShare(perSh > 0 ? String(perSh) : '');
    setAmount(estGross > 0 ? String(estGross) : '');
    setWithholdingTax(String(estTax));
    setNotes(
      presetStatus === 'UPCOMING' && perSh > 0
        ? `Projected payout (${formatShares(chosen!.shares)} sh @ ${perSh})`
        : ''
    );
    setError(null);
    setModalOpen(true);
  };

  const handleSyncForecastToSheet = () => {
    if (!connectedSheet) return;
    // Skip any payout where the same ticker + month is already in the Dividends sheet
    const existingKeys = new Set(dividends.map((d) => `${d.ticker.toUpperCase()}:${d.date.slice(0, 7)}`));
    const toAdd: Array<Omit<DividendRecord, 'rowIndex'>> = projectedPayouts
      .filter((p) => !existingKeys.has(`${p.ticker.toUpperCase()}:${p.monthKey}`))
      .map((p) => ({
        date: p.date,
        recordDate: p.recordDate,
        ticker: p.ticker,
        amount: p.grossAmount,
        currency: p.currency,
        withholdingTax: p.withholdingTax,
        netAmount: p.netAmount,
        notes: 'Projected 12M forecast (based on TTM payout)',
        status: 'UPCOMING',
        perShare: p.perShare,
      }));

    if (toAdd.length === 0) {
      onRequestConfirm({
        title: 'Forecast Already Synced',
        description:
          projectedPayouts.length === 0
            ? 'No dividend-paying holdings with trailing payout schedules were found for the next 12 months.'
            : 'All projected payouts for the next 12 months are already saved in your "Dividends" tab.',
        confirmLabel: 'Close',
        variant: 'primary',
        onConfirm: () => {},
      });
      return;
    }

    const totalEstBase = toAdd.reduce((acc, r) => acc + toBaseCurrency(r.netAmount, r.currency), 0);
    onRequestConfirm({
      title: `Sync ${toAdd.length} Projected Payouts to "Dividends" Tab`,
      description: `This will ${hasDividendsTab ? 'append' : 'create the "Dividends" tab and save'} ${toAdd.length} upcoming 12-month dividend rows for your current holdings in "${connectedSheet.title}".`,
      details: [
        `Sheet Tab: Dividends`,
        `Rows to add: ${toAdd.length} upcoming payouts (duplicates skipped)`,
        `Estimated Net Total: ${formatCurrency(totalEstBase, baseCurrency)}`,
        `Tickers: ${Array.from(new Set(toAdd.map((r) => r.ticker))).join(', ')}`,
      ],
      confirmLabel: hasDividendsTab ? 'Save Forecast to Sheet' : 'Create Tab & Save Forecast',
      variant: 'primary',
      onConfirm: () => onAppendDividendsBatch(toAdd),
    });
  };

  const handleSubmitNewDividend = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTicker = ticker.trim().toUpperCase();
    if (!cleanTicker) {
      setError('Enter a valid stock ticker symbol.');
      return;
    }
    const grossNum = Number.parseFloat(amount);
    if (!(grossNum > 0)) {
      setError('Dividend gross amount must be greater than zero.');
      return;
    }
    const taxNum = Number.parseFloat(withholdingTax) || 0;
    const netNum = Math.max(0, Number((grossNum - taxNum).toFixed(2)));
    const psNum = Number.parseFloat(perShare);

    onAppendDividend({
      date,
      recordDate: recordDate || date,
      ticker: cleanTicker,
      amount: grossNum,
      currency: currency.toUpperCase(),
      withholdingTax: taxNum,
      netAmount: netNum,
      notes: notes.trim(),
      status,
      perShare: Number.isFinite(psNum) && psNum > 0 ? psNum : undefined,
    });

    setModalOpen(false);
    setAmount('');
    setPerShare('');
    setWithholdingTax('0');
    setNotes('');
    setError(null);
  };

  return (
    <div className="space-y-6">
      {/* 4-Metric Complete Dividend Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Received So Far (Net)
            </span>
            <DollarSign className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
            {formatCurrency(totalReceivedSoFar, baseCurrency)}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {formatCurrency(totalReceivedYtd, baseCurrency)} YTD · {receivedRecords.length} payouts logged
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Expected Next 12 Months
            </span>
            <TrendingUp className="h-4 w-4 text-blue-500" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {loadingSchedules && totalExpectedNext12M === 0 ? (
              <span className="inline-flex items-center gap-2 text-sm text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading...
              </span>
            ) : (
              formatCurrency(totalExpectedNext12M, baseCurrency)
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Est. net across {activeDividendPayersCount} paying holdings · {forwardYieldPercent.toFixed(2)}% yield
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Avg Monthly (Next 12M)
            </span>
            <Calendar className="h-4 w-4 text-indigo-500" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {formatCurrency(avgMonthlyNext12M, baseCurrency)}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {upcomingRecords.length} upcoming entries stored in sheet
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Google Sheet &ldquo;Dividends&rdquo; Tab
            </span>
            <FileSpreadsheet className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              {hasDividendsTab ? 'Tab Connected' : 'Not Created Yet'}
            </span>
            {!hasDividendsTab && connectedSheet && (
              <button
                type="button"
                onClick={onEnsureDividendsTab}
                className="rounded bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-700 whitespace-nowrap"
              >
                Create Tab
              </button>
            )}
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-2">
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">
              {connectedSheet?.title || 'No Spreadsheet'}
            </p>
            <button
              type="button"
              onClick={() => setScheduleRefreshTick((t) => t + 1)}
              disabled={loadingSchedules}
              title="Refresh dividend schedules"
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingSchedules ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      {/* Forecast & History Chart Panel */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-4">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              {chartTab === 'forecast'
                ? 'Projected Dividend Income (Next 12 Months)'
                : 'Received Dividend Income by Quarter'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {chartTab === 'forecast'
                ? `Estimated net monthly payouts in ${baseCurrency} based on current shares and TTM dividend history`
                : `Quarterly breakdown of logged net dividend payouts in ${baseCurrency}`}
            </p>
          </div>

          <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-900 shrink-0">
            <button
              type="button"
              onClick={() => setChartTab('forecast')}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                chartTab === 'forecast'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Next 12M Forecast
            </button>
            <button
              type="button"
              onClick={() => setChartTab('received')}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                chartTab === 'received'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Received History
            </button>
          </div>
        </div>

        <div className="h-64 w-full">
          {chartTab === 'forecast' ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={forecastMonthlyData} margin={{ top: 10, right: 16, left: 4, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.2} vertical={false} />
                <XAxis dataKey="label" stroke="#94a3b8" fontSize={11} tickLine={false} />
                <YAxis
                  stroke="#94a3b8"
                  fontSize={11}
                  tickLine={false}
                  tickFormatter={(v) => `${Math.round(Number(v))}`}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#09090b',
                    borderColor: '#334155',
                    borderRadius: '6px',
                    color: '#f8fafc',
                    fontSize: '12px',
                    fontFamily: 'IBM Plex Mono',
                  }}
                  formatter={(value: any, name: any) => [
                    formatCurrency(Number(value), baseCurrency),
                    name === 'projected' ? 'Projected Net' : 'Logged Upcoming',
                  ]}
                />
                <Bar dataKey="projected" fill="#3b82f6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : quarterlyData.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={quarterlyData} margin={{ top: 10, right: 16, left: 4, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.2} vertical={false} />
                <XAxis dataKey="quarter" stroke="#94a3b8" fontSize={11} tickLine={false} />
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
                  formatter={(value: any) => [formatCurrency(Number(value), baseCurrency), 'Net Received']}
                />
                <Bar dataKey="total" fill="#10b981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="flex h-full items-center justify-center rounded-md border border-dashed border-slate-200 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
              Log received dividends to see your quarterly payout history chart.
            </div>
          )}
        </div>
      </section>

      {/* Current Holdings 12-Month Dividend Forecast Table */}
      <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#09090b]">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Holdings Dividend Forecast (Next 12 Months)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Per-holding trailing dividend rate, yield, received total, and projected next 12-month payouts
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleSyncForecastToSheet}
              disabled={!connectedSheet || holdings.length === 0}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <UploadCloud className="h-3.5 w-3.5" />
              Sync 12M Forecast to &ldquo;Dividends&rdquo; Tab
            </button>
          </div>
        </div>

        {holdings.length === 0 ? (
          <div className="px-5 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
            Connect a Google Sheet with active stock holdings to calculate your 12-month dividend forecast.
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
                  <th className="px-3 py-3 text-right font-medium">Received</th>
                  <th className="px-3 py-3 text-right font-medium">Next 12M (Est. Net)</th>
                  <th className="px-5 py-3 text-right font-medium">Action</th>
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
                      {f.receivedLocal > 0 ? formatCurrency(f.receivedLocal, f.holding.currency) : '—'}
                    </td>
                    <td className="px-3 py-3 text-right">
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
                    <td className="px-5 py-3 text-right font-sans">
                      <button
                        type="button"
                        onClick={() => openLogModalForHolding(f.holding, 'RECEIVED')}
                        className="rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        + Log
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Main Received & Upcoming Sheet Log Section */}
      <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#09090b]">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 lg:flex-row lg:items-center lg:justify-between dark:border-slate-800">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Dividend Ledger (&ldquo;Dividends&rdquo; Sheet Tab)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Received payouts and scheduled upcoming dividends stored directly in your Google Sheet
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-0.5 rounded-md bg-slate-100 p-1 dark:bg-slate-900">
              {(['ALL', 'RECEIVED', 'UPCOMING'] as LogFilter[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setLogFilter(f)}
                  className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    logFilter === f
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {f === 'ALL' ? `All (${dividends.length})` : f === 'RECEIVED' ? `Received (${receivedRecords.length})` : `Upcoming (${upcomingRecords.length})`}
                </button>
              ))}
            </div>

            <select
              value={selectedTickerFilter}
              onChange={(e) => setSelectedTickerFilter(e.target.value)}
              className="rounded-md border border-slate-300 bg-white py-1.5 px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="ALL">All Tickers</option>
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
                placeholder="Search notes or dates..."
                className="w-44 rounded-md border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>

            <button
              type="button"
              onClick={() => openLogModalForHolding(undefined, 'RECEIVED')}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Log Dividend
            </button>
          </div>
        </div>

        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">Loading dividends...</div>
        ) : filteredDividends.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <DollarSign className="mx-auto h-7 w-7 text-slate-400" />
            <p className="mt-3 text-sm font-medium text-slate-800 dark:text-slate-200">
              No matching dividend records in your &ldquo;Dividends&rdquo; tab
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Log received payouts or click &ldquo;Sync 12M Forecast&rdquo; above to save upcoming projected dividends.
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => openLogModalForHolding(undefined, 'RECEIVED')}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
              >
                <Plus className="h-3.5 w-3.5" />
                Log Dividend
              </button>
              {projectedPayouts.length > 0 && connectedSheet && (
                <button
                  type="button"
                  onClick={handleSyncForecastToSheet}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <UploadCloud className="h-3.5 w-3.5" />
                  Sync 12M Forecast
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="px-5 py-3 font-medium">Payment Date</th>
                  <th className="px-3 py-3 font-medium">Ex / Record</th>
                  <th className="px-3 py-3 font-medium">Ticker</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="px-3 py-3 text-right font-medium">Per Share</th>
                  <th className="px-3 py-3 text-right font-medium">Gross</th>
                  <th className="px-3 py-3 text-right font-medium">Tax</th>
                  <th className="px-3 py-3 text-right font-medium">Net</th>
                  <th className="px-3 py-3 font-medium">Notes</th>
                  <th className="px-5 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums dark:divide-slate-800">
                {filteredDividends.map((div) => {
                  const isUpcoming = div.status === 'UPCOMING';
                  return (
                    <tr
                      key={`${div.ticker}-${div.date}-${div.rowIndex}`}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                    >
                      <td className="px-5 py-3 font-medium text-slate-700 dark:text-slate-300">
                        {div.date}
                      </td>
                      <td className="px-3 py-3 text-slate-500 dark:text-slate-400">
                        {div.recordDate || div.date}
                      </td>
                      <td className="px-3 py-3 font-semibold text-slate-900 dark:text-white">
                        {div.ticker}
                      </td>
                      <td className="px-3 py-3 font-sans">
                        {isUpcoming ? (
                          <span className="inline-flex items-center gap-1 rounded-sm bg-blue-500/10 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:text-blue-400">
                            <Clock className="h-3 w-3" /> Upcoming
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-sm bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="h-3 w-3" /> Received
                          </span>
                        )}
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
                      <td
                        className={`px-3 py-3 text-right font-semibold ${
                          isUpcoming
                            ? 'text-blue-600 dark:text-blue-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {formatCurrency(div.netAmount, div.currency)}
                      </td>
                      <td className="max-w-[180px] truncate px-3 py-3 font-sans text-slate-500 dark:text-slate-400">
                        {div.notes || '—'}
                      </td>
                      <td className="px-5 py-3 text-right font-sans">
                        <div className="inline-flex items-center gap-1.5">
                          {isUpcoming && (
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateDividend({
                                  ...div,
                                  status: 'RECEIVED',
                                  notes: div.notes || 'Marked received',
                                })
                              }
                              title="Mark as received in Google Sheet"
                              className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300 whitespace-nowrap"
                            >
                              Mark Received
                            </button>
                          )}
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

      {/* Annual Received Breakdown */}
      {groupedByYear.length > 0 && (
        <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
          <h3 className="mb-3 font-display text-sm font-semibold text-slate-900 dark:text-white">
            Annual Received Dividend Summary ({baseCurrency})
          </h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {groupedByYear.map((item) => (
              <div
                key={item.year}
                className="rounded-lg border border-slate-100 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-900"
              >
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Year {item.year}
                </span>
                <div className="mt-1 font-mono text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                  {formatCurrency(item.total, baseCurrency)}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Log Dividend Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#09090b]">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Log Dividend Entry
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Saved directly to the &ldquo;Dividends&rdquo; tab in your Google Sheet.
            </p>

            <form onSubmit={handleSubmitNewDividend} className="mt-4 space-y-4">
              {error && (
                <div className="rounded-md bg-rose-50 p-3 text-xs text-rose-600 dark:bg-rose-950/50 dark:text-rose-400">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Ticker Symbol
                  </label>
                  <input
                    type="text"
                    list="dividend-holdings-list"
                    value={ticker}
                    onChange={(e) => {
                      const t = e.target.value.toUpperCase();
                      setTicker(t);
                      const match = holdings.find((h) => h.ticker === t);
                      if (match) {
                        setCurrency(match.currency);
                        const info = dividendInfoMap[t];
                        if (info?.lastAmount) {
                          setPerShare(String(info.lastAmount));
                          const g = Number((match.shares * info.lastAmount).toFixed(2));
                          setAmount(String(g));
                          setWithholdingTax(
                            String(Number((g * defaultWithholdingRate(t, match.currency)).toFixed(2)))
                          );
                        }
                      }
                    }}
                    required
                    placeholder="e.g., AAPL, INVE-B.ST"
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <datalist id="dividend-holdings-list">
                    {holdings.map((h) => (
                      <option key={h.ticker} value={h.ticker} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Status
                  </label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as DividendStatus)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    <option value="RECEIVED">Received</option>
                    <option value="UPCOMING">Upcoming (Scheduled)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Payment Date
                  </label>
                  <input
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    required
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Ex / Record Date
                  </label>
                  <input
                    type="date"
                    value={recordDate}
                    onChange={(e) => setRecordDate(e.target.value)}
                    required
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Per Share
                  </label>
                  <input
                    type="number"
                    step="0.0001"
                    min="0"
                    value={perShare}
                    onChange={(e) => {
                      const val = e.target.value;
                      setPerShare(val);
                      const ps = Number.parseFloat(val);
                      const match = holdings.find((h) => h.ticker === ticker.toUpperCase());
                      if (match && Number.isFinite(ps) && ps > 0) {
                        const g = Number((match.shares * ps).toFixed(2));
                        setAmount(String(g));
                      }
                    }}
                    placeholder="0.00"
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Gross Amount
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    required
                    placeholder="0.00"
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Currency
                  </label>
                  <input
                    type="text"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                    required
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Withholding Tax
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={withholdingTax}
                    onChange={(e) => setWithholdingTax(e.target.value)}
                    placeholder="0.00"
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Notes
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g., Q4 Regular Dividend"
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs flex justify-between dark:border-slate-800 dark:bg-slate-900">
                <span className="text-slate-500 dark:text-slate-400">Net Amount</span>
                <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                  {formatCurrency(
                    Math.max(0, (Number.parseFloat(amount) || 0) - (Number.parseFloat(withholdingTax) || 0)),
                    currency
                  )}
                </span>
              </div>

              <div className="mt-5 flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
                >
                  Save to Dividends Tab
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
