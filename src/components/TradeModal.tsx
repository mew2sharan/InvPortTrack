import { useEffect, useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import {
  AvanzaCourtageClass,
  MarketQuote,
  TickerSearchResult,
  Trade,
  TradeType,
} from '../types/portfolio';
import { fetchMarketQuotes, searchMarketTickers } from '../services/marketApi';
import {
  AVANZA_COURTAGE_CLASSES,
  calculateAvanzaFee,
  inferCurrencyFromTicker,
} from '../utils/avanzaFees';
import { formatCurrency } from '../utils/portfolioMath';

interface TradeModalProps {
  open: boolean;
  editingTrade: Trade | null;
  defaultTicker?: string;
  sheetLabel: string;
  avanzaClass: AvanzaCourtageClass;
  onChangeAvanzaClass: (next: AvanzaCourtageClass) => void;
  existingQuotes: Record<string, MarketQuote>;
  onClose: () => void;
  onSubmitTrade: (
    trade: Omit<Trade, 'rowIndex'>,
    currency: string,
    editingRowIndex?: number
  ) => void;
}

export function TradeModal({
  open,
  editingTrade,
  defaultTicker = '',
  sheetLabel,
  avanzaClass,
  onChangeAvanzaClass,
  existingQuotes,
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
  const [loadingQuote, setLoadingQuote] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (editingTrade) {
      setDate(editingTrade.date);
      setTicker(editingTrade.ticker);
      setType(editingTrade.type);
      setShares(String(editingTrade.shares));
      setPrice(String(editingTrade.price));
      setNotes(editingTrade.notes);
      setLiveQuote(existingQuotes[editingTrade.ticker] || null);
    } else {
      const initTicker = defaultTicker.toUpperCase();
      setDate(new Date().toISOString().slice(0, 10));
      setTicker(initTicker);
      setType('BUY');
      setShares('');
      const q = existingQuotes[initTicker] || null;
      setLiveQuote(q);
      setPrice(q ? q.price.toFixed(2) : '');
      setNotes('');
    }
    setSearchResults([]);
    setShowDropdown(false);
  }, [open, editingTrade, defaultTicker, existingQuotes]);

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

  const lookupQuote = async (sym: string) => {
    const clean = sym.trim().toUpperCase();
    if (!clean) return;
    setLoadingQuote(true);
    try {
      const res = await fetchMarketQuotes([clean]);
      const q = res.quotes[clean] || null;
      setLiveQuote(q);
      if (q && !price && !editingTrade) {
        setPrice(q.price.toFixed(2));
      }
    } catch {
      setLiveQuote(null);
    } finally {
      setLoadingQuote(false);
    }
  };

  const localCurrency = useMemo(() => {
    const clean = ticker.trim().toUpperCase();
    const q = liveQuote || existingQuotes[clean];
    return inferCurrencyFromTicker(clean || 'AAPL', q?.currency);
  }, [ticker, liveQuote, existingQuotes]);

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

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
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
    if (!(numPrice > 0)) {
      setError('Execution price per share must be greater than zero.');
      return;
    }

    onSubmitTrade(
      {
        date,
        ticker: cleanTicker,
        type,
        shares: numShares,
        price: numPrice,
        fees: autoFee,
        notes: notes.trim(),
      },
      localCurrency,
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
      <div className="w-full max-w-lg rounded-lg border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-[#111722]">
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
                    setTicker(e.target.value.toUpperCase());
                    setShowDropdown(true);
                  }}
                  onBlur={() => {
                    window.setTimeout(() => setShowDropdown(false), 180);
                    if (ticker.trim()) lookupQuote(ticker);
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
                        setTicker(item.symbol.toUpperCase());
                        setShowDropdown(false);
                        lookupQuote(item.symbol);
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

          {liveQuote && (
            <div className="flex items-center justify-between border-y border-slate-200 py-2 text-xs dark:border-slate-800">
              <div className="truncate text-slate-600 dark:text-slate-400">
                <span className="font-mono font-semibold text-slate-900 dark:text-slate-200">
                  {liveQuote.symbol}
                </span>
                {' · '}
                {liveQuote.name}
                {' · '}
                <span className="font-mono">{liveQuote.currency}</span>
              </div>
              <button
                type="button"
                onClick={() => setPrice(liveQuote.price.toFixed(2))}
                className="ml-3 shrink-0 font-mono font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                Use {formatCurrency(liveQuote.price, liveQuote.currency)}
              </button>
            </div>
          )}

          {loadingQuote && !liveQuote && (
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Checking live market quote & local currency...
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
                onChange={(e) => setPrice(e.target.value)}
                placeholder="185.50"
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
              className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
            >
              {editingTrade ? 'Review Update' : 'Review & Save to Sheet'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
