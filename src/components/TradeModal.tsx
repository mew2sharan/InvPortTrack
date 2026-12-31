import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Search, X } from 'lucide-react';
import {
  AvanzaCourtageClass,
  MarketQuote,
  TickerSearchResult,
  Trade,
  TradeLiveMetrics,
  TradeType,
} from '../types/portfolio';
import {
  fetchLiveTradeMetrics,
  fetchMarketQuotes,
  QuoteSource,
  searchMarketTickers,
} from '../services/marketApi';
import {
  AVANZA_COURTAGE_CLASSES,
  calculateAvanzaFee,
  inferCurrencyFromTicker,
  resolveSecurityCurrency,
} from '../utils/avanzaFees';
import { formatCurrency, getRsi14HighlightClass } from '../utils/portfolioMath';
import {
  registerCanonicalStockName,
  resolveCanonicalStockName,
} from '../utils/stockNameResolver';

interface TradeModalProps {
  open: boolean;
  editingTrade: Trade | null;
  defaultTicker?: string;
  sheetLabel: string;
  avanzaClass: AvanzaCourtageClass;
  onChangeAvanzaClass: (next: AvanzaCourtageClass) => void;
  existingQuotes: Record<string, MarketQuote>;
  existingTrades?: Trade[];
  onQuoteFetched?: (quote: MarketQuote) => void;
  onClose: () => void;
  onSubmitTrade: (
    trade: Omit<Trade, 'rowIndex'>,
    currency: string,
    editingRowIndex?: number
  ) => void;
}

const LIVE_QUOTE_MAX_AGE_MS = 10_000;

function formatQuoteTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function TradeModal({
  open,
  editingTrade,
  defaultTicker = '',
  sheetLabel,
  avanzaClass,
  onChangeAvanzaClass,
  existingQuotes,
  existingTrades,
  onQuoteFetched,
  onClose,
  onSubmitTrade,
}: TradeModalProps) {
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [ticker, setTicker] = useState('');
  const [type, setType] = useState<TradeType>('BUY');
  const [shares, setShares] = useState('');
  const [price, setPrice] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);

  const [searchResults, setSearchResults] = useState<TickerSearchResult[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [liveQuote, setLiveQuote] = useState<MarketQuote | null>(null);
  const [quoteSource, setQuoteSource] = useState<QuoteSource | null>(null);
  const [quoteFetchedAt, setQuoteFetchedAt] = useState<number | null>(null);
  const [loadingQuote, setLoadingQuote] = useState(false);
  const [liveMetrics, setLiveMetrics] = useState<TradeLiveMetrics | null>(null);
  const [loadingMetrics, setLoadingMetrics] = useState(false);
  const [submittingLive, setSubmittingLive] = useState(false);
  const [selectedName, setSelectedName] = useState<string>('');

  const quoteReqIdRef = useRef(0);
  const priceManuallyEditedRef = useRef(false);
  const lastLookedUpTickerRef = useRef('');
  const editingTradeRef = useRef<Trade | null>(editingTrade);
  const onQuoteFetchedRef = useRef(onQuoteFetched);
  const existingQuotesRef = useRef(existingQuotes);

  editingTradeRef.current = editingTrade;
  onQuoteFetchedRef.current = onQuoteFetched;
  existingQuotesRef.current = existingQuotes;

  const lookupQuote = useCallback(
    async (
      sym: string,
      opts?: { applyPrice?: boolean; forceApplyPrice?: boolean }
    ): Promise<{ quote: MarketQuote | null; source: QuoteSource | null; fetchedAt: number | null }> => {
      const clean = sym.trim().toUpperCase();
      if (!clean) {
        return { quote: null, source: null, fetchedAt: null };
      }

      const reqId = ++quoteReqIdRef.current;
      lastLookedUpTickerRef.current = clean;
      setLoadingQuote(true);
      setLoadingMetrics(true);

      try {
        const [res, metrics] = await Promise.all([
          fetchMarketQuotes([clean], { forceLive: true }),
          fetchLiveTradeMetrics(clean).catch(() => null),
        ]);
        if (reqId !== quoteReqIdRef.current) {
          return { quote: null, source: null, fetchedAt: null };
        }

        const q = res.quotes[clean] || null;
        const src = res.sources[clean] || res.source || null;
        const fetchedAt = res.fetchedAt || Date.now();

        setLiveQuote(q);
        setQuoteSource(src);
        setQuoteFetchedAt(fetchedAt);
        setLiveMetrics(metrics);

        if (q && src !== 'fallback') {
          onQuoteFetchedRef.current?.(q);
        }

        const shouldApply =
          Boolean(q && src !== 'fallback') &&
          (opts?.forceApplyPrice ||
            (opts?.applyPrice !== false &&
              !editingTradeRef.current &&
              !priceManuallyEditedRef.current));

        if (shouldApply && q) {
          setPrice(q.price.toFixed(2));
        }

        return { quote: q, source: src, fetchedAt };
      } catch {
        if (reqId === quoteReqIdRef.current) {
          setLiveQuote(null);
          setQuoteSource(null);
          setQuoteFetchedAt(null);
          setLiveMetrics(null);
        }
        return { quote: null, source: null, fetchedAt: null };
      } finally {
        if (reqId === quoteReqIdRef.current) {
          setLoadingQuote(false);
          setLoadingMetrics(false);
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
    setLiveMetrics(null);

    if (editingTrade) {
      const sym = editingTrade.ticker.trim().toUpperCase();
      setDate(editingTrade.date);
      setTicker(sym);
      setType(editingTrade.type);
      setShares(String(editingTrade.shares));
      setPrice(String(editingTrade.price));
      setNotes(editingTrade.notes);
      setSelectedName(editingTrade.stockName || '');
      setLiveQuote(existingQuotesRef.current[sym] || null);
      lastLookedUpTickerRef.current = sym;
      // Fetch current live quote & metrics for reference without overwriting historical recorded price
      void lookupQuote(sym, { applyPrice: false });
    } else {
      const initTicker = (defaultTicker || '').trim().toUpperCase();
      setDate(new Date().toISOString().slice(0, 10));
      setTicker(initTicker);
      setType('BUY');
      setShares('');
      setNotes('');
      setSelectedName('');
      setLiveQuote(null);
      setPrice('');
      lastLookedUpTickerRef.current = '';
      if (initTicker) {
        void lookupQuote(initTicker, { applyPrice: true });
      }
    }
  }, [open, editingTrade, defaultTicker, lookupQuote]);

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

  const localCurrency = useMemo(() => {
    const clean = ticker.trim().toUpperCase();
    const q = liveQuote || existingQuotes[clean];
    return resolveSecurityCurrency(clean || 'AAPL', q, editingTrade?.currency);
  }, [ticker, liveQuote, existingQuotes, editingTrade?.currency]);

  const canonicalStockName = useMemo(() => {
    const clean = ticker.trim().toUpperCase();
    if (!clean) return '';
    return resolveCanonicalStockName(clean, {
      candidateName: liveQuote?.name || selectedName || editingTrade?.stockName,
      existingTrades,
      quotes: existingQuotes,
    });
  }, [ticker, liveQuote, selectedName, editingTrade, existingTrades, existingQuotes]);

  const numShares = Number.parseFloat(shares) || 0;
  const numPrice = Number.parseFloat(price) || 0;

  const avanzaBreakdown = useMemo(
    () =>
      calculateAvanzaFee({
        ticker: ticker.trim().toUpperCase() || 'AAPL',
        currency: localCurrency,
        shares: numShares,
        price: numPrice,
        courtageClass: avanzaClass,
      }),
    [ticker, localCurrency, numShares, numPrice, avanzaClass]
  );

  if (!open) return null;

  const orderNotional = numShares * numPrice;
  const autoFee = avanzaBreakdown.totalFee;
  const netTotal = type === 'BUY' ? orderNotional + autoFee : Math.max(0, orderNotional - autoFee);
  const priceDiffersFromQuote =
    Boolean(liveQuote && quoteSource !== 'fallback') &&
    Math.abs((Number.parseFloat(price) || 0) - (liveQuote?.price ?? 0)) > 0.005;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanTicker = ticker.trim().toUpperCase();
    if (!cleanTicker || !/^[A-Z0-9.^=-]{1,16}$/.test(cleanTicker)) {
      setError('Enter a valid ticker symbol (e.g., VOLV-B.ST, AAPL, ASML.AS).');
      return;
    }
    if (!date) {
      setError('Select a valid trade execution date.');
      return;
    }
    if (!(numShares > 0)) {
      setError('Share quantity must be greater than zero.');
      return;
    }

    let resolvedPrice = numPrice;
    let resolvedCurrency = localCurrency;
    let resolvedMetrics = liveMetrics && liveMetrics.symbol === cleanTicker ? liveMetrics : null;

    // For new Buy/Sell orders using live pricing (not manually overridden), always ensure a fresh quote & metrics
    const isGitHubPages =
      typeof window !== 'undefined' && window.location.hostname.includes('github.io');
    const quoteMatchesTicker =
      liveQuote && liveQuote.symbol.toUpperCase() === cleanTicker && quoteSource !== 'fallback';
    const quoteIsStale =
      !quoteFetchedAt || Date.now() - quoteFetchedAt > LIVE_QUOTE_MAX_AGE_MS;
    const needsMetricsRefresh =
      !editingTrade &&
      (!resolvedMetrics || loadingMetrics || (!isGitHubPages && quoteIsStale));
    const shouldRefreshBeforeSubmit =
      !editingTrade &&
      ((!priceManuallyEditedRef.current || !(resolvedPrice > 0)) &&
        (!quoteMatchesTicker || loadingQuote || (!isGitHubPages && quoteIsStale)) ||
        needsMetricsRefresh);

    if (shouldRefreshBeforeSubmit) {
      setSubmittingLive(true);
      try {
        const [fresh, freshMetrics] = await Promise.all([
          lookupQuote(cleanTicker, {
            applyPrice: !priceManuallyEditedRef.current || !(resolvedPrice > 0),
          }),
          fetchLiveTradeMetrics(cleanTicker, resolvedPrice > 0 ? resolvedPrice : undefined, resolvedCurrency).catch(
            () => null
          ),
        ]);
        if (
          !priceManuallyEditedRef.current &&
          fresh.quote &&
          fresh.source !== 'fallback'
        ) {
          resolvedPrice = Number(fresh.quote.price.toFixed(2));
          resolvedCurrency = inferCurrencyFromTicker(cleanTicker, fresh.quote.currency);
        }
        if (freshMetrics) {
          resolvedMetrics = freshMetrics;
          setLiveMetrics(freshMetrics);
        }
      } finally {
        setSubmittingLive(false);
      }
    }

    if (!(resolvedPrice > 0)) {
      setError('Execution price per share must be greater than zero.');
      return;
    }

    const finalStockName = resolveCanonicalStockName(cleanTicker, {
      candidateName: liveQuote?.name || selectedName || editingTrade?.stockName,
      existingTrades,
      quotes: existingQuotes,
    });
    if (finalStockName && finalStockName.toUpperCase() !== cleanTicker) {
      registerCanonicalStockName(cleanTicker, finalStockName);
    }

    const fxToSek =
      resolvedCurrency === 'SEK'
        ? 1
        : resolvedMetrics?.fxToSek && resolvedMetrics.fxToSek > 0
          ? resolvedMetrics.fxToSek
          : undefined;
    const computedPriceSek =
      resolvedCurrency === 'SEK'
        ? Number(resolvedPrice.toFixed(2))
        : fxToSek
          ? Number((resolvedPrice * fxToSek).toFixed(2))
          : editingTrade?.priceSek;

    const finalPe =
      editingTrade && editingTrade.pe !== undefined && editingTrade.pe !== null
        ? editingTrade.pe
        : resolvedMetrics?.pe ?? null;
    const finalRsi14 =
      editingTrade && editingTrade.rsi14 !== undefined && editingTrade.rsi14 !== null
        ? editingTrade.rsi14
        : resolvedMetrics?.rsi14 ?? null;

    const finalFee = calculateAvanzaFee({
      ticker: cleanTicker,
      currency: resolvedCurrency,
      shares: numShares,
      price: resolvedPrice,
      courtageClass: avanzaClass,
    }).totalFee;

    onSubmitTrade(
      {
        date,
        ticker: cleanTicker,
        stockName: finalStockName || cleanTicker,
        type,
        shares: numShares,
        price: resolvedPrice,
        priceSek: computedPriceSek,
        currency: resolvedCurrency,
        pe: finalPe,
        rsi14: finalRsi14,
        fees: finalFee,
        notes: notes.trim(),
      },
      resolvedCurrency,
      editingTrade?.rowIndex
    );
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="trade-modal-title"
    >
      <div className="w-full max-w-lg rounded-lg border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-[#09090b]">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div>
            <h2
              id="trade-modal-title"
              className="font-display text-base font-semibold text-slate-900 dark:text-white"
            >
              {editingTrade ? `Edit Trade Row #${editingTrade.rowIndex}` : 'Log Stock Transaction'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Syncs to {sheetLabel} · Local currency ({localCurrency}) · Automatic Avanza fees
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close trade dialog"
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
                Buy Stock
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
                Sell Stock
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* Ticker with live autocomplete */}
            <div className="relative">
              <label
                htmlFor="trade-ticker"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Ticker Symbol
              </label>
              <div className="relative mt-1.5">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  id="trade-ticker"
                  type="text"
                  value={ticker}
                  onFocus={() => setShowDropdown(true)}
                  onChange={(e) => {
                    const next = e.target.value.toUpperCase();
                    setTicker(next);
                    setShowDropdown(true);
                    if (!editingTrade && next.trim() !== lastLookedUpTickerRef.current) {
                      priceManuallyEditedRef.current = false;
                      setLiveQuote(null);
                      setQuoteSource(null);
                      setQuoteFetchedAt(null);
                      setSelectedName('');
                      setPrice('');
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && ticker.trim()) {
                      e.preventDefault();
                      setShowDropdown(false);
                      void lookupQuote(ticker, { applyPrice: !editingTrade });
                    }
                  }}
                  onBlur={() => {
                    window.setTimeout(() => setShowDropdown(false), 180);
                    const clean = ticker.trim().toUpperCase();
                    if (clean && clean !== lastLookedUpTickerRef.current) {
                      void lookupQuote(clean, { applyPrice: !editingTrade });
                    }
                  }}
                  placeholder="VOLV-B.ST, AAPL, NVDA"
                  autoComplete="off"
                  className="w-full rounded-md border border-slate-300 bg-white py-2 pr-3 pl-8 font-mono text-sm uppercase text-slate-900 placeholder:normal-case placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>

              {showDropdown && searchResults.length > 0 && (
                <div className="absolute z-20 mt-1 max-h-48 w-full overflow-y-auto rounded-md border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-900">
                  {searchResults.map((item) => (
                    <button
                      key={`${item.symbol}-${item.exchange}`}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        const sym = item.symbol.toUpperCase();
                        setTicker(sym);
                        setSelectedName(item.name || '');
                        setShowDropdown(false);
                        if (!editingTrade) {
                          priceManuallyEditedRef.current = false;
                          setLiveQuote(null);
                          setQuoteSource(null);
                          setQuoteFetchedAt(null);
                          setPrice('');
                        }
                        void lookupQuote(sym, { applyPrice: !editingTrade });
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

            <div>
              <label
                htmlFor="trade-date"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Execution Date
              </label>
              <input
                id="trade-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {(liveQuote || loadingQuote) && (
            <div className="space-y-2 border-y border-slate-200 py-2.5 text-xs dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1 truncate text-slate-600 dark:text-slate-400">
                  {liveQuote ? (
                    <>
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {canonicalStockName || liveQuote.name}
                      </span>
                      {' · '}
                      <span className="font-mono text-slate-500 dark:text-slate-400">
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
                      Fetching live market quote...
                    </span>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {liveQuote &&
                    quoteSource !== 'fallback' &&
                    (priceDiffersFromQuote || Boolean(editingTrade)) && (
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
                      if (!editingTrade) priceManuallyEditedRef.current = false;
                      void lookupQuote(ticker, {
                        applyPrice: !editingTrade,
                        forceApplyPrice: !editingTrade,
                      });
                    }}
                    title="Refresh live market price, SEK rate, P/E, and RSI14"
                    className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-0.5 font-mono text-[11px] text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    <RefreshCw className={`h-3 w-3 ${loadingQuote ? 'animate-spin' : ''}`} />
                    {loadingQuote ? 'Fetching' : 'Refresh'}
                  </button>
                </div>
              </div>

              {/* Live sheet snapshot metrics (Price SEK, P/E, RSI14) */}
              <div className="grid grid-cols-3 gap-2 border-t border-slate-100 pt-2 font-mono text-[11px] tabular-nums dark:border-slate-800/80">
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Price (SEK): </span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {localCurrency === 'SEK'
                      ? numPrice > 0
                        ? formatCurrency(numPrice, 'SEK')
                        : '—'
                      : liveMetrics?.fxToSek && numPrice > 0
                        ? formatCurrency(numPrice * liveMetrics.fxToSek, 'SEK')
                        : loadingMetrics
                          ? '...'
                          : '—'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Live P/E: </span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {liveMetrics?.pe !== null && liveMetrics?.pe !== undefined
                      ? liveMetrics.pe.toFixed(2)
                      : loadingMetrics
                        ? '...'
                        : 'N/A'}
                  </span>
                </div>
                <div
                  className={`rounded px-1.5 py-0.5 transition-colors ${
                    getRsi14HighlightClass(liveMetrics?.rsi14)
                  }`}
                >
                  <span
                    className={
                      getRsi14HighlightClass(liveMetrics?.rsi14)
                        ? 'opacity-80'
                        : 'text-slate-500 dark:text-slate-400'
                    }
                  >
                    RSI14:{' '}
                  </span>
                  <span
                    className={`font-semibold ${
                      getRsi14HighlightClass(liveMetrics?.rsi14)
                        ? ''
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {liveMetrics?.rsi14 !== null && liveMetrics?.rsi14 !== undefined
                      ? liveMetrics.rsi14.toFixed(2)
                      : loadingMetrics
                        ? '...'
                        : 'N/A'}
                  </span>
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="trade-shares"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Shares
              </label>
              <input
                id="trade-shares"
                type="number"
                step="any"
                min="0"
                value={shares}
                onChange={(e) => setShares(e.target.value)}
                placeholder="10"
                className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="trade-price"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Price per Share ({localCurrency})
              </label>
              <input
                id="trade-price"
                type="number"
                step="any"
                min="0"
                value={price}
                onChange={(e) => {
                  priceManuallyEditedRef.current = true;
                  setPrice(e.target.value);
                }}
                placeholder={loadingQuote ? 'Fetching live price...' : '185.50'}
                className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {/* Automatic Avanza Fee Breakdown (replaces manual Fees/Comm input) */}
          <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-900/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Automatic Avanza Fees · {avanzaBreakdown.marketLabel}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Calculated automatically in {localCurrency} from Avanza courtage schedule
                </div>
              </div>
              <select
                aria-label="Avanza courtage class"
                value={avanzaClass}
                onChange={(e) => onChangeAvanzaClass(e.target.value as AvanzaCourtageClass)}
                className="rounded border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                {AVANZA_COURTAGE_CLASSES.map((c) => (
                  <option key={c.id} value={c.id}>
                    Avanza {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="mt-3 space-y-1 border-t border-slate-200 pt-2.5 font-mono text-xs tabular-nums dark:border-slate-800">
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>
                  Courtage ({avanzaBreakdown.courtageRatePercent}% · min{' '}
                  {formatCurrency(avanzaBreakdown.minCourtage, localCurrency)})
                </span>
                <span>{formatCurrency(avanzaBreakdown.courtageFee, localCurrency)}</span>
              </div>
              {avanzaBreakdown.fxRatePercent > 0 && (
                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                  <span>FX Spread (Valutaväxling {avanzaBreakdown.fxRatePercent}%)</span>
                  <span>{formatCurrency(avanzaBreakdown.fxFee, localCurrency)}</span>
                </div>
              )}
              <div className="flex justify-between pt-1 font-semibold text-slate-900 dark:text-white">
                <span>Total Avanza Fee</span>
                <span>{formatCurrency(avanzaBreakdown.totalFee, localCurrency)}</span>
              </div>
            </div>
          </div>

          <div>
            <label
              htmlFor="trade-notes"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400"
            >
              Notes (Optional)
            </label>
            <input
              id="trade-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Earnings pullback entry, rebalance trim..."
              className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-4 py-3 dark:border-slate-800 dark:bg-slate-900/60">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              {type === 'BUY' ? 'Total Buy Cost (incl. Avanza fee)' : 'Net Sell Proceeds (after Avanza fee)'}
            </span>
            <span className="font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-white">
              {formatCurrency(netTotal, localCurrency)}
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
                : editingTrade
                  ? 'Review Update'
                  : 'Review & Save to Sheet'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
