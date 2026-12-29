import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Search, X } from 'lucide-react';
import {
  AssetCategory,
  FundRecord,
  MarketQuote,
  TickerSearchResult,
  TradeType,
} from '../types/portfolio';
import { fetchMarketQuotes, QuoteSource, searchMarketTickers } from '../services/marketApi';
import { getPresetsForCategory, lookupPresetExpenseRatio } from '../utils/fundMath';
import { inferCurrencyFromTicker } from '../utils/avanzaFees';
import { formatCurrency } from '../utils/portfolioMath';
import { resolveAliasTicker, resolveCanonicalStockName } from '../utils/stockNameResolver';

interface FundTradeModalProps {
  open: boolean;
  category: AssetCategory;
  editingRecord: FundRecord | null;
  defaultTicker?: string;
  sheetLabel: string;
  existingQuotes: Record<string, MarketQuote>;
  onQuoteFetched?: (quote: MarketQuote) => void;
  onClose: () => void;
  onSubmit: (record: Omit<FundRecord, 'rowIndex'>, editingRowIndex?: number) => void;
}

const LIVE_QUOTE_MAX_AGE_MS = 10_000;
const CURRENCY_OPTIONS = ['USD', 'SEK', 'EUR', 'GBP', 'INR', 'NOK', 'DKK', 'CHF', 'CAD', 'JPY', 'HKD', 'SGD', 'AUD'];

function formatQuoteTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function FundTradeModal({
  open,
  category,
  editingRecord,
  defaultTicker = '',
  sheetLabel,
  existingQuotes,
  onQuoteFetched,
  onClose,
  onSubmit,
}: FundTradeModalProps) {
  const isMutualFund = category === 'MUTUAL_FUND';
  const labelSingular = isMutualFund ? 'Mutual Fund' : 'ETF';
  const priceLabel = isMutualFund ? 'NAV per Unit' : 'Price per Share';
  const unitLabel = isMutualFund ? 'Units' : 'Shares';
  const presets = useMemo(() => getPresetsForCategory(category), [category]);

  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [ticker, setTicker] = useState('');
  const [name, setName] = useState('');
  const [type, setType] = useState<TradeType>('BUY');
  const [units, setUnits] = useState('');
  const [price, setPrice] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [expenseRatio, setExpenseRatio] = useState('');
  const [fees, setFees] = useState('0');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);

  const [searchResults, setSearchResults] = useState<TickerSearchResult[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [liveQuote, setLiveQuote] = useState<MarketQuote | null>(null);
  const [quoteSource, setQuoteSource] = useState<QuoteSource | null>(null);
  const [quoteFetchedAt, setQuoteFetchedAt] = useState<number | null>(null);
  const [loadingQuote, setLoadingQuote] = useState(false);
  const [submittingLive, setSubmittingLive] = useState(false);

  const quoteReqIdRef = useRef(0);
  const priceManuallyEditedRef = useRef(false);
  const lastLookedUpTickerRef = useRef('');
  const editingRef = useRef<FundRecord | null>(editingRecord);
  const onQuoteFetchedRef = useRef(onQuoteFetched);
  const existingQuotesRef = useRef(existingQuotes);

  editingRef.current = editingRecord;
  onQuoteFetchedRef.current = onQuoteFetched;
  existingQuotesRef.current = existingQuotes;

  const lookupQuote = useCallback(
    async (
      sym: string,
      opts?: { applyPrice?: boolean; forceApplyPrice?: boolean; presetName?: string; presetEr?: number }
    ): Promise<{ quote: MarketQuote | null; source: QuoteSource | null }> => {
      const rawClean = sym.trim().toUpperCase();
      if (!rawClean) return { quote: null, source: null };
      const clean = resolveAliasTicker(rawClean) || rawClean;

      const reqId = ++quoteReqIdRef.current;
      lastLookedUpTickerRef.current = clean;
      setLoadingQuote(true);

      const canonicalPresetName = opts?.presetName || resolveCanonicalStockName(clean);
      if (opts?.presetName || (canonicalPresetName && canonicalPresetName !== clean)) {
        setName(canonicalPresetName);
      }
      if (typeof opts?.presetEr === 'number') {
        setExpenseRatio(String(opts.presetEr));
      } else {
        const knownEr = lookupPresetExpenseRatio(clean);
        if (typeof knownEr === 'number') {
          setExpenseRatio((prev) => (prev ? prev : String(knownEr)));
        }
      }

      try {
        const res = await fetchMarketQuotes([clean], { forceLive: true });
        if (reqId !== quoteReqIdRef.current) return { quote: null, source: null };

        const q = res.quotes[clean] || null;
        const src = res.sources[clean] || res.source || null;
        const fetchedAt = res.fetchedAt || Date.now();

        setLiveQuote(q);
        setQuoteSource(src);
        setQuoteFetchedAt(fetchedAt);

        if (q && src !== 'fallback') {
          const resolvedSym = (q.symbol || clean).trim().toUpperCase();
          onQuoteFetchedRef.current?.(q);
          setCurrency(inferCurrencyFromTicker(resolvedSym, q.currency));
          setName((prev) => {
            if (prev && prev !== rawClean && prev !== clean && prev !== resolvedSym) return prev;
            return opts?.presetName || resolveCanonicalStockName(resolvedSym, { candidateName: q.name }) || q.name || resolvedSym;
          });
        }

        const shouldApply =
          Boolean(q && src !== 'fallback') &&
          (opts?.forceApplyPrice ||
            (opts?.applyPrice !== false && !editingRef.current && !priceManuallyEditedRef.current));

        if (shouldApply && q) {
          setPrice(q.price.toFixed(2));
        }

        return { quote: q, source: src };
      } catch {
        if (reqId === quoteReqIdRef.current) {
          setLiveQuote(null);
          setQuoteSource(null);
          setQuoteFetchedAt(null);
        }
        return { quote: null, source: null };
      } finally {
        if (reqId === quoteReqIdRef.current) {
          setLoadingQuote(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (!open) {
      quoteReqIdRef.current += 1;
      return;
    }

    setError(null);
    setSubmittingLive(false);
    setSearchResults([]);
    setShowDropdown(false);
    priceManuallyEditedRef.current = false;
    setQuoteSource(null);
    setQuoteFetchedAt(null);

    if (editingRecord) {
      const sym = editingRecord.ticker.trim().toUpperCase();
      setDate(editingRecord.date);
      setTicker(sym);
      setName(editingRecord.name);
      setType(editingRecord.type);
      setUnits(String(editingRecord.units));
      setPrice(String(editingRecord.price));
      setCurrency(editingRecord.currency || 'USD');
      setExpenseRatio(editingRecord.expenseRatio > 0 ? String(editingRecord.expenseRatio) : '');
      setFees(String(editingRecord.fees || 0));
      setNotes(editingRecord.notes);
      setLiveQuote(existingQuotesRef.current[sym] || null);
      lastLookedUpTickerRef.current = sym;
      void lookupQuote(sym, { applyPrice: false });
    } else {
      const initTicker = (defaultTicker || '').trim().toUpperCase();
      const preset = presets.find((p) => p.ticker === initTicker);
      setDate(new Date().toISOString().slice(0, 10));
      setTicker(initTicker);
      setName(preset?.name || '');
      setType('BUY');
      setUnits('');
      setPrice('');
      setCurrency(preset?.currency || inferCurrencyFromTicker(initTicker || 'VOO'));
      setExpenseRatio(preset ? String(preset.expenseRatio) : '');
      setFees('0');
      setNotes('');
      setLiveQuote(null);
      lastLookedUpTickerRef.current = '';
      if (initTicker) {
        void lookupQuote(initTicker, {
          applyPrice: true,
          presetName: preset?.name,
          presetEr: preset?.expenseRatio,
        });
      }
    }
  }, [open, editingRecord, defaultTicker, presets, lookupQuote]);

  useEffect(() => {
    if (!open) return;
    const clean = ticker.trim();
    if (clean.length < 1) {
      setSearchResults([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      const results = await searchMarketTickers(clean);
      setSearchResults(results);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [ticker, open]);

  if (!open) return null;

  const numUnits = Number.parseFloat(units) || 0;
  const numPrice = Number.parseFloat(price) || 0;
  const numFees = Math.max(0, Number.parseFloat(fees) || 0);
  const numEr = Math.max(0, Number.parseFloat(expenseRatio) || 0);
  const notional = numUnits * numPrice;
  const netTotal = type === 'BUY' ? notional + numFees : Math.max(0, notional - numFees);
  const priceDiffersFromQuote =
    Boolean(liveQuote && quoteSource !== 'fallback') &&
    Math.abs(numPrice - (liveQuote?.price ?? 0)) > 0.005;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const rawTicker = ticker.trim().toUpperCase();
    const cleanTicker = resolveAliasTicker(rawTicker) || rawTicker;
    if (!cleanTicker || !/^[A-Z0-9.^=-]{1,22}$/.test(cleanTicker)) {
      setError(`Enter a valid ${labelSingular} ticker or ISIN.`);
      return;
    }
    if (!date) {
      setError('Select a valid transaction date.');
      return;
    }
    if (!(numUnits > 0)) {
      setError(`${unitLabel} must be greater than zero.`);
      return;
    }

    let resolvedTicker = cleanTicker;
    let resolvedPrice = numPrice;
    let resolvedCurrency = currency;
    let resolvedName = resolveCanonicalStockName(cleanTicker, {
      candidateName: name.trim() && name.trim() !== rawTicker ? name.trim() : undefined,
    });

    const isGitHubPages =
      typeof window !== 'undefined' && window.location.hostname.includes('github.io');
    const quoteMatchesTicker =
      liveQuote &&
      (liveQuote.symbol.toUpperCase() === cleanTicker || liveQuote.symbol.toUpperCase() === rawTicker) &&
      quoteSource !== 'fallback';
    const quoteIsStale =
      !quoteFetchedAt || Date.now() - quoteFetchedAt > LIVE_QUOTE_MAX_AGE_MS;
    const shouldRefreshBeforeSubmit =
      !editingRecord &&
      (!priceManuallyEditedRef.current || !(resolvedPrice > 0)) &&
      (!quoteMatchesTicker || loadingQuote || (!isGitHubPages && quoteIsStale));

    if (shouldRefreshBeforeSubmit) {
      setSubmittingLive(true);
      try {
        const fresh = await lookupQuote(cleanTicker, {
          applyPrice: !priceManuallyEditedRef.current || !(resolvedPrice > 0),
        });
        if (fresh.quote && fresh.source !== 'fallback') {
          resolvedTicker = (fresh.quote.symbol || cleanTicker).trim().toUpperCase();
          resolvedPrice = Number(fresh.quote.price.toFixed(2));
          resolvedCurrency = inferCurrencyFromTicker(resolvedTicker, fresh.quote.currency);
          if (!name.trim() || name.trim() === rawTicker || name.trim() === cleanTicker) {
            resolvedName = resolveCanonicalStockName(resolvedTicker, { candidateName: fresh.quote.name }) || fresh.quote.name || resolvedTicker;
          }
        }
      } finally {
        setSubmittingLive(false);
      }
    } else if (quoteMatchesTicker && liveQuote?.symbol) {
      resolvedTicker = liveQuote.symbol.trim().toUpperCase();
      resolvedCurrency = inferCurrencyFromTicker(resolvedTicker, liveQuote.currency || currency);
    }

    if (!(resolvedPrice > 0)) {
      setError(`${priceLabel} must be greater than zero.`);
      return;
    }

    onSubmit(
      {
        date,
        ticker: resolvedTicker,
        name: resolvedName,
        category,
        type,
        units: numUnits,
        price: resolvedPrice,
        currency: resolvedCurrency,
        expenseRatio: numEr,
        fees: numFees,
        notes: notes.trim(),
      },
      editingRecord?.rowIndex
    );
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="fund-modal-title"
    >
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-lg border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-[#09090b]">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div>
            <h2
              id="fund-modal-title"
              className="font-display text-base font-semibold text-slate-900 dark:text-white"
            >
              {editingRecord
                ? `Edit ${labelSingular} Row #${editingRecord.rowIndex}`
                : `Log ${labelSingular} Transaction`}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Syncs to {sheetLabel} · Currency ({currency})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Close ${labelSingular} dialog`}
            className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {error && (
            <div className="rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
              {error}
            </div>
          )}

          {/* Segmented Buy/Sell selector */}
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Order Side
            </label>
            <div className="mt-1.5 grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setType('BUY')}
                className={`rounded py-2 text-xs font-semibold transition-colors ${
                  type === 'BUY'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Buy {labelSingular}
              </button>
              <button
                type="button"
                onClick={() => setType('SELL')}
                className={`rounded py-2 text-xs font-semibold transition-colors ${
                  type === 'SELL'
                    ? 'bg-rose-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Sell {labelSingular}
              </button>
            </div>
          </div>

          {/* Quick-pick presets for new entries */}
          {!editingRecord && (
            <div>
              <div className="mb-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Popular {labelSingular}s
              </div>
              <div className="flex flex-wrap gap-1.5">
                {presets.slice(0, 6).map((preset) => (
                  <button
                    key={preset.ticker}
                    type="button"
                    onClick={() => {
                      priceManuallyEditedRef.current = false;
                      setTicker(preset.ticker);
                      setName(preset.name);
                      setCurrency(preset.currency);
                      setExpenseRatio(String(preset.expenseRatio));
                      setPrice('');
                      setShowDropdown(false);
                      void lookupQuote(preset.ticker, {
                        applyPrice: true,
                        presetName: preset.name,
                        presetEr: preset.expenseRatio,
                      });
                    }}
                    className={`rounded border px-2 py-1 font-mono text-[11px] transition-colors ${
                      ticker.trim().toUpperCase() === preset.ticker
                        ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-300'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    {/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(preset.ticker) ? preset.name : preset.ticker}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* Ticker with live autocomplete */}
            <div className="relative">
              <label
                htmlFor="fund-ticker"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Ticker Symbol
              </label>
              <div className="relative mt-1.5">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  id="fund-ticker"
                  type="text"
                  value={ticker}
                  onFocus={() => setShowDropdown(true)}
                  onChange={(e) => {
                    const next = e.target.value.toUpperCase();
                    setTicker(next);
                    setShowDropdown(true);
                    if (!editingRecord && next.trim() !== lastLookedUpTickerRef.current) {
                      priceManuallyEditedRef.current = false;
                      setLiveQuote(null);
                      setQuoteSource(null);
                      setQuoteFetchedAt(null);
                      setPrice('');
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && ticker.trim()) {
                      e.preventDefault();
                      setShowDropdown(false);
                      void lookupQuote(ticker, { applyPrice: !editingRecord });
                    }
                  }}
                  onBlur={() => {
                    window.setTimeout(() => setShowDropdown(false), 180);
                    const clean = ticker.trim().toUpperCase();
                    if (clean && clean !== lastLookedUpTickerRef.current) {
                      void lookupQuote(clean, { applyPrice: !editingRecord });
                    }
                  }}
                  placeholder={isMutualFund ? 'Avanza Global, SE0011527613, VFIAX' : 'XACTHDIV.ST, EUNL.DE, VOO'}
                  autoComplete="off"
                  className="w-full rounded-md border border-slate-300 bg-white py-2 pr-3 pl-8 font-mono text-sm uppercase text-slate-900 placeholder:normal-case placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>

              {showDropdown && searchResults.length > 0 && (
                <div className="absolute z-20 mt-1 max-h-56 w-full sm:w-96 overflow-y-auto rounded-md border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-900">
                  {searchResults.map((item) => (
                    <button
                      key={`${item.symbol}-${item.exchange}`}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        const sym = item.symbol.toUpperCase();
                        setTicker(sym);
                        setName(item.name || sym);
                        if (item.currency) setCurrency(item.currency.toUpperCase());
                        if (typeof item.fee === 'number') setExpenseRatio(String(item.fee));
                        setShowDropdown(false);
                        if (!editingRecord) {
                          priceManuallyEditedRef.current = false;
                          setLiveQuote(null);
                          setQuoteSource(null);
                          setQuoteFetchedAt(null);
                          setPrice('');
                        }
                        void lookupQuote(sym, {
                          applyPrice: !editingRecord,
                          presetName: item.name,
                          presetEr: typeof item.fee === 'number' ? item.fee : undefined,
                        });
                      }}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-slate-900 dark:text-slate-100">
                          {item.name}
                        </div>
                        <div className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          {item.symbol}
                          {item.isin && item.isin !== item.symbol ? ` · ${item.isin}` : ''}
                          {typeof item.fee === 'number' ? ` · Fee ${item.fee.toFixed(2)}%` : ''}
                          {item.currency ? ` · ${item.currency}` : ''}
                        </div>
                      </div>
                      <span className="shrink-0 font-mono text-[10px] text-slate-400">
                        {item.exchange}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label
                htmlFor="fund-date"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Execution Date
              </label>
              <input
                id="fund-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="fund-name"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400"
            >
              {labelSingular} Name
            </label>
            <input
              id="fund-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={
                isMutualFund
                  ? 'Vanguard 500 Index Fund Admiral'
                  : 'Vanguard S&P 500 ETF'
              }
              className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          {(liveQuote || loadingQuote) && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-y border-slate-200 py-2 text-xs dark:border-slate-800">
              <div className="min-w-0 flex-1 truncate text-slate-600 dark:text-slate-400">
                {liveQuote ? (
                  <>
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-200">
                      {liveQuote.symbol}
                    </span>
                    {' · '}
                    <span className="font-mono">{liveQuote.currency}</span>
                    {quoteSource === 'live' && quoteFetchedAt && (
                      <span className="ml-2 font-mono text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                        Live · {formatQuoteTime(quoteFetchedAt)}
                      </span>
                    )}
                    {quoteSource === 'snapshot' && quoteFetchedAt && (
                      <span className="ml-2 font-mono text-[11px] font-medium text-amber-600 dark:text-amber-400">
                        Snapshot · {formatQuoteTime(quoteFetchedAt)}
                      </span>
                    )}
                    {quoteSource === 'fallback' && (
                      <span className="ml-2 font-mono text-[11px] font-medium text-rose-600 dark:text-rose-400">
                        Live quote unavailable
                      </span>
                    )}
                  </>
                ) : (
                  <span className="text-slate-500 dark:text-slate-400">
                    Fetching live market price...
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {liveQuote &&
                  quoteSource !== 'fallback' &&
                  (priceDiffersFromQuote || Boolean(editingRecord)) && (
                    <button
                      type="button"
                      onClick={() => {
                        priceManuallyEditedRef.current = false;
                        setPrice(liveQuote.price.toFixed(2));
                      }}
                      className="font-mono font-medium text-blue-600 hover:underline dark:text-blue-400"
                    >
                      Use {formatCurrency(liveQuote.price, liveQuote.currency)}
                    </button>
                  )}
                <button
                  type="button"
                  disabled={loadingQuote || !ticker.trim()}
                  onClick={() => {
                    if (!editingRecord) priceManuallyEditedRef.current = false;
                    void lookupQuote(ticker, {
                      applyPrice: !editingRecord,
                      forceApplyPrice: !editingRecord,
                    });
                  }}
                  title="Refresh live price"
                  className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-0.5 font-mono text-[11px] text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingQuote ? 'animate-spin' : ''}`} />
                  {loadingQuote ? 'Fetching' : 'Refresh'}
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="fund-units"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                {unitLabel}
              </label>
              <input
                id="fund-units"
                type="number"
                step="any"
                min="0"
                value={units}
                onChange={(e) => setUnits(e.target.value)}
                placeholder="10"
                className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="fund-price"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                {priceLabel} ({currency})
              </label>
              <input
                id="fund-price"
                type="number"
                step="any"
                min="0"
                value={price}
                onChange={(e) => {
                  priceManuallyEditedRef.current = true;
                  setPrice(e.target.value);
                }}
                placeholder={loadingQuote ? 'Fetching live price...' : '100.00'}
                className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label
                htmlFor="fund-currency"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Currency
              </label>
              <select
                id="fund-currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                {CURRENCY_OPTIONS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="fund-er"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Expense Ratio (%)
              </label>
              <input
                id="fund-er"
                type="number"
                step="any"
                min="0"
                value={expenseRatio}
                onChange={(e) => setExpenseRatio(e.target.value)}
                placeholder={isMutualFund ? '0.04' : '0.03'}
                className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="fund-fees"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Trade Fee ({currency})
              </label>
              <input
                id="fund-fees"
                type="number"
                step="any"
                min="0"
                value={fees}
                onChange={(e) => setFees(e.target.value)}
                placeholder="0.00"
                className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="fund-notes"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400"
            >
              Notes (Optional)
            </label>
            <input
              id="fund-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Monthly SIP contribution, rebalance..."
              className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-4 py-3 dark:border-slate-800 dark:bg-slate-900/60">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              {type === 'BUY' ? 'Total Investment (incl. fee)' : 'Net Proceeds (after fee)'}
            </span>
            <span className="font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-white">
              {formatCurrency(netTotal, currency)}
            </span>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submittingLive}
              className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {submittingLive
                ? 'Fetching Live Price...'
                : editingRecord
                  ? 'Review Update'
                  : 'Review & Save to Sheet'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
