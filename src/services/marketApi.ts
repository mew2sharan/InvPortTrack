import {
  ChartRange,
  DividendInfo,
  MarketChartData,
  MarketQuote,
  TickerSearchResult,
  TradeLiveMetrics,
  WatchlistMetrics,
} from '../types/portfolio';
import { inferCurrencyFromTicker, normalizeCurrencyCode } from '../utils/avanzaFees';
import {
  CANONICAL_STOCK_NAMES,
  COMPANY_NAME_ALIASES,
  looksLikeTicker,
  resolveAliasTicker,
  resolveTickerFromName,
} from '../utils/stockNameResolver';

// Fallback baseline prices used ONLY when neither backend nor snapshot is reachable
const BASELINE_PRICES: Record<string, { name: string; price: number; currency: string; exchange: string }> = {
  AAPL: { name: 'Apple Inc.', price: 345.67, currency: 'USD', exchange: 'NASDAQ' },
  MSFT: { name: 'Microsoft Corporation', price: 425.00, currency: 'USD', exchange: 'NASDAQ' },
  NVDA: { name: 'NVIDIA Corporation', price: 138.20, currency: 'USD', exchange: 'NASDAQ' },
  GOOGL: { name: 'Alphabet Inc.', price: 182.40, currency: 'USD', exchange: 'NASDAQ' },
  AMZN: { name: 'Amazon.com, Inc.', price: 198.50, currency: 'USD', exchange: 'NASDAQ' },
  TSLA: { name: 'Tesla, Inc.', price: 245.00, currency: 'USD', exchange: 'NASDAQ' },
  META: { name: 'Meta Platforms, Inc.', price: 560.00, currency: 'USD', exchange: 'NASDAQ' },
  SPY: { name: 'SPDR S&P 500 ETF Trust', price: 585.00, currency: 'USD', exchange: 'ARCA' },
  QQQ: { name: 'Invesco QQQ Trust', price: 502.10, currency: 'USD', exchange: 'NASDAQ' },
  BTC: { name: 'Bitcoin USD', price: 92400.00, currency: 'USD', exchange: 'CCY' },
  ETH: { name: 'Ethereum USD', price: 3450.00, currency: 'USD', exchange: 'CCY' },
  '^GSPC': { name: 'S&P 500', price: 7430.93, currency: 'USD', exchange: 'SNP' },
  '^IXIC': { name: 'NASDAQ Composite', price: 25187.15, currency: 'USD', exchange: 'NMS' },
  '^DJI': { name: 'Dow Jones Industrial Average', price: 50539.15, currency: 'USD', exchange: 'NYQ' },
  '^RUT': { name: 'Russell 2000', price: 2701.40, currency: 'USD', exchange: 'NYQ' },
  '^OMX': { name: 'OMX Stockholm 30 Index', price: 3364.91, currency: 'SEK', exchange: 'STO' },
  '^OMXC25': { name: 'OMX Copenhagen 25 Index', price: 2001.03, currency: 'DKK', exchange: 'CPH' },
  '^GDAXI': { name: 'DAX Index', price: 26305.62, currency: 'EUR', exchange: 'GER' },
  '^NSEI': { name: 'NIFTY 50', price: 25280.40, currency: 'INR', exchange: 'NSI' },
  '^HSI': { name: 'Hang Seng Index', price: 22697.41, currency: 'HKD', exchange: 'HKG' },
  '^STI': { name: 'Straits Times Index', price: 4825.70, currency: 'SGD', exchange: 'SES' },
  '^N225': { name: 'Nikkei 225', price: 60245.04, currency: 'JPY', exchange: 'OSA' },
  'GC=F': { name: 'Gold Futures', price: 3651.50, currency: 'USD', exchange: 'CMX' },
  GLD: { name: 'SPDR Gold Shares', price: 332.44, currency: 'USD', exchange: 'ARCA' },
  'INVE-B.ST': { name: 'Investor AB ser. B', price: 426.15, currency: 'SEK', exchange: 'STO' },
  'VOLV-B.ST': { name: 'Volvo AB ser. B', price: 265.20, currency: 'SEK', exchange: 'STO' },
  'VOLCAR-B.ST': { name: 'Volvo Car AB (publ.)', price: 24.50, currency: 'SEK', exchange: 'STO' },
  'EQT.ST': { name: 'EQT AB', price: 342.00, currency: 'SEK', exchange: 'STO' },
  'SAAB-B.ST': { name: 'Saab AB', price: 240.00, currency: 'SEK', exchange: 'STO' },
  'AZA.ST': { name: 'Avanza Bank Holding AB', price: 280.00, currency: 'SEK', exchange: 'STO' },
  'HEXA-B.ST': { name: 'Hexagon AB ser. B', price: 112.00, currency: 'SEK', exchange: 'STO' },
  'NIBE-B.ST': { name: 'NIBE Industrier AB ser. B', price: 48.00, currency: 'SEK', exchange: 'STO' },
  'BOL.ST': { name: 'Boliden AB', price: 330.00, currency: 'SEK', exchange: 'STO' },
  SPOT: { name: 'Spotify Technology S.A.', price: 460.00, currency: 'USD', exchange: 'NYSE' },
  'GBSE.MI': { name: 'WisdomTree Physical Gold - EUR Daily Hedged', price: 18.60, currency: 'EUR', exchange: 'MIL' },
  'GBSE.PA': { name: 'WisdomTree Physical Gold - EUR Daily Hedged', price: 18.62, currency: 'EUR', exchange: 'PAR' },
  'XACTHDIV.ST': { name: 'XACT Norden Högutdelande (UCITS ETF)', price: 184.18, currency: 'SEK', exchange: 'STO' },
};

interface SnapshotDividendEntry {
  currency: string;
  annualDps: number;
  frequency: number;
  yieldPercent: number;
  lastExDate: string | null;
  lastAmount: number;
  payouts: Array<[string, number]>;
}

interface SnapshotFundamentalsEntry {
  sma50?: number | null;
  sma200?: number | null;
  pe: number | null;
  trailingPE: number | null;
  forwardPE: number | null;
  avgPe: number | null;
  medianPe: number | null;
  peHistory: Array<{ year: string; pe: number }>;
  analystTargetPrice: number | null;
  analystTargetLow: number | null;
  analystTargetHigh: number | null;
  analystTargetMedian: number | null;
  analystCount: number | null;
  recommendationKey: string | null;
  netDebt: number | null;
  totalDebt: number | null;
  totalCash: number | null;
  ebitda: number | null;
  debtToEbitda: number | null;
  netDebtToEbitda: number | null;
  financialCurrency: string | null;
}

interface SnapshotIndex {
  updatedAt: number;
  updatedIso: string;
  fxToSek: Record<string, number>;
  quotes: Record<string, MarketQuote>;
  availableCharts: Record<string, string>;
  dividends?: Record<string, SnapshotDividendEntry>;
  fundamentals?: Record<string, SnapshotFundamentalsEntry>;
}

type CompactRow = [string, number, number, number, number, number]; // [isoDate, open, high, low, close, volume]

interface SnapshotChartFile {
  meta: MarketQuote;
  rows: CompactRow[];
}

type DirectoryEntry = [string, string, string, string]; // [symbol, name, exchange, 'E'|'F'|'M'|'I'|'C']

const CHART_CACHE_TTL_MS = 5 * 60 * 1000;
const QUOTE_CACHE_TTL_MS = 60 * 1000;

const clientChartCache = new Map<string, { data: MarketChartData; expiresAt: number }>();
const clientQuoteCache = new Map<string, { data: MarketQuote; expiresAt: number }>();
const snapshotRawRowsCache = new Map<string, SnapshotChartFile>();
let snapshotIndexPromise: Promise<SnapshotIndex | null> | null = null;
let snapshotDirectoryPromise: Promise<DirectoryEntry[] | null> | null = null;
let snapshotDirectoryMap: Map<string, DirectoryEntry> | null = null;

function getBaseUrl(): string {
  const base = (import.meta as any).env?.BASE_URL || '/';
  return base.endsWith('/') ? base : `${base}/`;
}

const SYMBOL_ALIASES: Record<string, string> = {
  BTC: 'BTC-USD',
  ETH: 'ETH-USD',
  VOLVOCARS: 'VOLCAR-B.ST',
  VOLVOCAR: 'VOLCAR-B.ST',
  NOVONORDISK: 'NOVO-B.CO',
  GBSE: 'GBSE.MI',
  JE00B8DFY052: 'GBSE.MI',
  XACTHDIV: 'XACTHDIV.ST',
  SE0009778954: 'XACTHDIV.ST',
};

function safeSymbolKey(symbol: string): string {
  return symbol.toUpperCase().replace(/[^A-Z0-9._-]/g, '_');
}

function resolveSnapshotSymbol(symbol: string): string {
  const upper = symbol.trim().toUpperCase();
  return SYMBOL_ALIASES[upper] || resolveAliasTicker(symbol) || upper;
}

function normalizeCurrency(raw: unknown, symbol?: string): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return symbol ? inferCurrencyFromTicker(symbol) : 'USD';
  return normalizeCurrencyCode(s);
}

function loadSnapshotIndex(forceReload = false): Promise<SnapshotIndex | null> {
  if (forceReload) {
    snapshotIndexPromise = null;
  }
  if (!snapshotIndexPromise) {
    snapshotIndexPromise = (async () => {
      try {
        const res = await fetch(`${getBaseUrl()}market-snapshot/index.json`, {
          cache: 'no-cache',
        });
        if (!res.ok) {
          snapshotIndexPromise = null;
          return null;
        }
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('text/html')) {
          snapshotIndexPromise = null;
          return null;
        }
        const parsed = (await res.json()) as SnapshotIndex;
        if (!parsed || typeof parsed !== 'object' || !parsed.quotes || !parsed.availableCharts) {
          snapshotIndexPromise = null;
          return null;
        }
        return parsed;
      } catch {
        snapshotIndexPromise = null;
        return null;
      }
    })();
  }
  return snapshotIndexPromise;
}

async function loadSnapshotChartFile(symbol: string, forceReload = false): Promise<SnapshotChartFile | null> {
  const upper = symbol.trim().toUpperCase();
  const snapSym = resolveSnapshotSymbol(upper);
  if (!forceReload && snapshotRawRowsCache.has(snapSym)) {
    return snapshotRawRowsCache.get(snapSym)!;
  }

  const index = await loadSnapshotIndex(forceReload);
  const key = index?.availableCharts?.[snapSym] || safeSymbolKey(snapSym);

  // Always attempt to fetch the chart JSON directly (even if an older cached index omitted it)
  try {
    const res = await fetch(`${getBaseUrl()}market-snapshot/charts/${encodeURIComponent(key)}.json`, {
      cache: forceReload ? 'no-cache' : 'default',
    });
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('text/html')) return null;
    const data = (await res.json()) as SnapshotChartFile;
    if (!data?.rows || data.rows.length < 2) return null;
    snapshotRawRowsCache.set(snapSym, data);
    return data;
  } catch {
    return null;
  }
}

async function loadSnapshotDirectory(): Promise<DirectoryEntry[] | null> {
  if (!snapshotDirectoryPromise) {
    snapshotDirectoryPromise = (async () => {
      try {
        const res = await fetch(`${getBaseUrl()}market-snapshot/directory.json`, {
          cache: 'default',
        });
        if (!res.ok) {
          snapshotDirectoryPromise = null;
          return null;
        }
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('text/html')) {
          snapshotDirectoryPromise = null;
          return null;
        }
        const parsed = (await res.json()) as DirectoryEntry[];
        if (!Array.isArray(parsed) || parsed.length === 0) {
          snapshotDirectoryPromise = null;
          return null;
        }
        const lookup = new Map<string, DirectoryEntry>();
        parsed.forEach((entry) => {
          if (Array.isArray(entry) && entry[0]) {
            lookup.set(String(entry[0]).toUpperCase(), entry);
          }
        });
        snapshotDirectoryMap = lookup;
        return parsed;
      } catch {
        snapshotDirectoryPromise = null;
        return null;
      }
    })();
  }
  return snapshotDirectoryPromise;
}

function directoryTypeToQuoteType(code?: string): string {
  if (code === 'F') return 'ETF';
  if (code === 'M') return 'MUTUALFUND';
  if (code === 'I') return 'INDEX';
  if (code === 'C') return 'CRYPTOCURRENCY';
  return 'EQUITY';
}

function generateFallbackQuote(symbol: string): MarketQuote {
  const upper = symbol.trim().toUpperCase();
  const known = BASELINE_PRICES[upper];
  const dirEntry = snapshotDirectoryMap?.get(upper);
  const basePrice = known?.price || 150.0;
  const currency = inferCurrencyFromTicker(upper, known?.currency);
  const exchange = known?.exchange || dirEntry?.[2] || (upper.endsWith('.ST') ? 'NASDAQ OMX' : 'NYSE');
  const name = CANONICAL_STOCK_NAMES[upper] || known?.name || dirEntry?.[1] || upper;

  return {
    symbol: upper,
    name,
    currency,
    exchange,
    price: basePrice,
    previousClose: basePrice,
    open: basePrice,
    dayHigh: basePrice,
    dayLow: basePrice,
    volume: 0,
    change: 0,
    changePercent: 0,
    marketTime: Date.now(),
    marketState: 'CLOSED',
    sparkline: [],
    isFallback: true,
  };
}

export type QuoteSource = 'live' | 'snapshot' | 'fallback';

export async function fetchMarketQuotes(
  symbols: string[],
  options?: { forceLive?: boolean }
): Promise<{
  quotes: Record<string, MarketQuote>;
  sources: Record<string, QuoteSource>;
  failed: string[];
  fetchedAt: number;
  source: QuoteSource;
}> {
  const unique = Array.from(new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean)));
  if (unique.length === 0) {
    return { quotes: {}, sources: {}, failed: [], fetchedAt: Date.now(), source: 'live' };
  }

  const forceLive = Boolean(options?.forceLive);
  const now = Date.now();
  const isGitHubPages = typeof window !== 'undefined' && window.location.hostname.includes('github.io');

  const quotes: Record<string, MarketQuote> = {};
  const sources: Record<string, QuoteSource> = {};
  const failed: string[] = [];
  let fetchedAt = now;

  // 1. Live backend API on hosted server / localhost
  if (!isGitHubPages) {
    try {
      const qs = new URLSearchParams({ symbols: unique.join(',') });
      if (forceLive) {
        qs.set('fresh', '1');
        qs.set('_', String(now));
      }
      const res = await fetch(`/api/market/quotes?${qs.toString()}`, {
        cache: forceLive ? 'no-store' : 'default',
      });
      if (res.ok) {
        const data = (await res.json()) as {
          quotes?: Record<string, MarketQuote>;
          failed?: string[];
          fetchedAt?: number;
        };
        if (data?.quotes) {
          fetchedAt = data.fetchedAt || now;
          Object.entries(data.quotes).forEach(([sym, q]) => {
            const upper = sym.toUpperCase();
            quotes[upper] = q;
            sources[upper] = 'live';
            clientQuoteCache.set(upper, { data: q, expiresAt: now + QUOTE_CACHE_TTL_MS });
          });
          // Return immediately if all requested symbols came back live
          if (unique.every((sym) => Boolean(quotes[sym]))) {
            return { quotes, sources, failed: [], fetchedAt, source: 'live' };
          }
        }
      }
    } catch {
      // Fall through to snapshot for missing symbols
    }
  }

  // 2. Real static market snapshot for any symbols not returned live (GitHub Pages / offline fallback)
  const missing = unique.filter((sym) => !quotes[sym]);
  const snapshot = missing.length > 0 ? await loadSnapshotIndex(forceLive) : null;
  if (Object.keys(quotes).length === 0 && snapshot?.updatedAt) {
    fetchedAt = snapshot.updatedAt;
  }

  missing.forEach((sym) => {
    const snapSym = resolveSnapshotSymbol(sym);
    const snapQ = snapshot?.quotes?.[snapSym];
    const cached = clientQuoteCache.get(sym);
    if (snapQ) {
      quotes[sym] = sym === snapSym ? snapQ : { ...snapQ, symbol: sym };
      sources[sym] = 'snapshot';
      clientQuoteCache.set(sym, { data: quotes[sym], expiresAt: now + QUOTE_CACHE_TTL_MS });
    } else if (cached) {
      quotes[sym] = cached.data;
      sources[sym] = 'snapshot';
    } else {
      quotes[sym] = generateFallbackQuote(sym);
      sources[sym] = 'fallback';
      failed.push(sym);
    }
  });

  const allValues = Object.values(sources);
  const overallSource: QuoteSource = allValues.every((s) => s === 'live')
    ? 'live'
    : allValues.some((s) => s === 'snapshot' || s === 'live')
      ? 'snapshot'
      : 'fallback';

  return { quotes, sources, failed, fetchedAt, source: overallSource };
}

export async function fetchFxRates(currencies: string[]): Promise<Record<string, number>> {
  const unique = Array.from(new Set(currencies.map((c) => c.trim().toUpperCase()).filter(Boolean)));
  const isGitHubPages = typeof window !== 'undefined' && window.location.hostname.includes('github.io');

  if (!isGitHubPages) {
    try {
      const res = await fetch(`/api/market/fx?currencies=${encodeURIComponent(unique.join(','))}`);
      if (res.ok) {
        const data = (await res.json()) as { ratesToSek?: Record<string, number> };
        if (data?.ratesToSek) return data.ratesToSek;
      }
    } catch {
      // Fall through to snapshot
    }
  }

  const snapshot = await loadSnapshotIndex();
  const fallbackRates: Record<string, number> = {
    SEK: 1,
    USD: 10.50,
    EUR: 11.23,
    INR: 0.113,
    GBP: 13.42,
    NOK: 1.05,
    DKK: 1.50,
    CAD: 7.31,
    CHF: 12.16,
    JPY: 0.065,
    HKD: 1.34,
    SGD: 8.08,
    AUD: 6.70,
  };
  const result: Record<string, number> = { SEK: 1 };
  unique.forEach((c) => {
    result[c] = snapshot?.fxToSek?.[c] || fallbackRates[c] || 10.50;
  });
  return result;
}

export async function fetchLiveTradeMetrics(
  symbol: string,
  fallbackPrice?: number,
  fallbackCurrency?: string
): Promise<TradeLiveMetrics> {
  const clean = symbol.trim().toUpperCase();
  const now = Date.now();
  const isGitHubPages = typeof window !== 'undefined' && window.location.hostname.includes('github.io');

  if (!isGitHubPages && clean) {
    try {
      const qs = new URLSearchParams({ symbol: clean, fresh: '1', _: String(now) });
      const res = await fetch(`/api/market/metrics?${qs.toString()}`, { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as Partial<TradeLiveMetrics>;
        if (typeof data?.price === 'number' && data.price >= 0) {
          const currency = normalizeCurrency(data.currency || fallbackCurrency, clean);
          const fxToSek = currency === 'SEK' ? 1 : typeof data.fxToSek === 'number' && data.fxToSek > 0 ? data.fxToSek : 1;
          const price = data.price > 0 ? data.price : fallbackPrice || 0;
          return {
            symbol: clean,
            price,
            currency,
            fxToSek,
            priceSek: price > 0 ? Number((price * fxToSek).toFixed(2)) : 0,
            pe: typeof data.pe === 'number' && Number.isFinite(data.pe) ? Number(data.pe.toFixed(2)) : null,
            trailingPE: typeof data.trailingPE === 'number' && Number.isFinite(data.trailingPE) ? Number(data.trailingPE.toFixed(2)) : null,
            forwardPE: typeof data.forwardPE === 'number' && Number.isFinite(data.forwardPE) ? Number(data.forwardPE.toFixed(2)) : null,
            rsi14: typeof data.rsi14 === 'number' && Number.isFinite(data.rsi14) ? Number(data.rsi14.toFixed(2)) : null,
            fetchedAt: data.fetchedAt || now,
            source: 'live',
          };
        }
      }
    } catch {
      // Fall through to snapshot / chart fallback
    }
  }

  // Fallback (e.g., static GitHub Pages host): compute RSI14, FX-to-SEK & P/E from snapshot/chart
  const [chart, fxMap, snapshot] = await Promise.all([
    fetchMarketChart(clean, '3mo').catch(() => null),
    fetchFxRates([inferCurrencyFromTicker(clean, fallbackCurrency)]).catch(() => ({ SEK: 1 } as Record<string, number>)),
    loadSnapshotIndex().catch(() => null),
  ]);
  const currency = normalizeCurrency(chart?.currency || fallbackCurrency, clean);
  const fxRates = currency === 'SEK' ? fxMap : await fetchFxRates([currency]).catch(() => fxMap);
  const fxToSek = currency === 'SEK' ? 1 : fxRates[currency] || 1;
  const price = fallbackPrice && fallbackPrice > 0 ? fallbackPrice : chart?.price || 0;
  const rsi14 =
    typeof chart?.latestRsi14 === 'number' && Number.isFinite(chart.latestRsi14)
      ? Number(chart.latestRsi14.toFixed(2))
      : null;
  const snapFund = snapshot?.fundamentals?.[resolveSnapshotSymbol(clean)];

  return {
    symbol: clean,
    price,
    currency,
    fxToSek,
    priceSek: price > 0 ? Number((price * fxToSek).toFixed(2)) : 0,
    pe: snapFund?.pe ?? null,
    trailingPE: snapFund?.trailingPE ?? null,
    forwardPE: snapFund?.forwardPE ?? null,
    rsi14,
    fetchedAt: now,
    source: chart || snapFund ? 'snapshot' : 'fallback',
  };
}

export async function fetchWatchlistMetrics(
  symbols: string[],
  options?: { forceLive?: boolean }
): Promise<{
  metrics: Record<string, WatchlistMetrics>;
  fetchedAt: number;
  source: QuoteSource;
}> {
  const unique = Array.from(new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean)));
  const now = Date.now();
  if (unique.length === 0) {
    return { metrics: {}, fetchedAt: now, source: 'live' };
  }

  const forceLive = Boolean(options?.forceLive);
  const isGitHubPages = typeof window !== 'undefined' && window.location.hostname.includes('github.io');
  const metrics: Record<string, WatchlistMetrics> = {};
  let fetchedAt = now;

  if (!isGitHubPages) {
    try {
      const qs = new URLSearchParams({ symbols: unique.join(',') });
      if (forceLive) {
        qs.set('fresh', '1');
        qs.set('_', String(now));
      }
      const res = await fetch(`/api/market/watchlist?${qs.toString()}`, {
        cache: forceLive ? 'no-store' : 'default',
      });
      if (res.ok) {
        const data = (await res.json()) as {
          metrics?: Record<string, WatchlistMetrics>;
          fetchedAt?: number;
        };
        if (data?.metrics) {
          fetchedAt = data.fetchedAt || now;
          Object.entries(data.metrics).forEach(([sym, item]) => {
            metrics[sym.toUpperCase()] = { ...item, source: 'live' };
          });
          if (unique.every((s) => Boolean(metrics[s]))) {
            return { metrics, fetchedAt, source: 'live' };
          }
        }
      }
    } catch {
      // Fall through to snapshot fallback for missing symbols
    }
  }

  const needsSnapshotOverlay = unique.some((s) => {
    const m = metrics[s];
    return !m || m.analystTargetPrice === null || m.pe === null || m.netDebt === null;
  });
  const snapshot = needsSnapshotOverlay ? await loadSnapshotIndex(forceLive).catch(() => null) : null;

  // Overlay any missing fundamental fields returned null by backend with snapshot fundamentals
  if (snapshot?.fundamentals) {
    unique.forEach((sym) => {
      const m = metrics[sym];
      if (!m) return;
      const sf = snapshot.fundamentals?.[resolveSnapshotSymbol(sym)];
      if (!sf) return;
      metrics[sym] = {
        ...m,
        sma50: m.sma50 ?? sf.sma50 ?? null,
        sma200: m.sma200 ?? sf.sma200 ?? null,
        pe: m.pe ?? sf.pe ?? null,
        trailingPE: m.trailingPE ?? sf.trailingPE ?? null,
        forwardPE: m.forwardPE ?? sf.forwardPE ?? null,
        avgPe: m.avgPe ?? sf.avgPe ?? null,
        medianPe: m.medianPe ?? sf.medianPe ?? null,
        peHistory: m.peHistory.length > 0 ? m.peHistory : sf.peHistory || [],
        analystTargetPrice: m.analystTargetPrice ?? sf.analystTargetPrice ?? null,
        analystTargetLow: m.analystTargetLow ?? sf.analystTargetLow ?? null,
        analystTargetHigh: m.analystTargetHigh ?? sf.analystTargetHigh ?? null,
        analystTargetMedian: m.analystTargetMedian ?? sf.analystTargetMedian ?? null,
        analystCount: m.analystCount ?? sf.analystCount ?? null,
        recommendationKey: m.recommendationKey ?? sf.recommendationKey ?? null,
        netDebt: m.netDebt ?? sf.netDebt ?? null,
        totalDebt: m.totalDebt ?? sf.totalDebt ?? null,
        totalCash: m.totalCash ?? sf.totalCash ?? null,
        ebitda: m.ebitda ?? sf.ebitda ?? null,
        debtToEbitda: m.debtToEbitda ?? sf.debtToEbitda ?? null,
        netDebtToEbitda: m.netDebtToEbitda ?? sf.netDebtToEbitda ?? null,
        financialCurrency: m.financialCurrency ?? sf.financialCurrency ?? null,
      };
    });
  }

  const missing = unique.filter((s) => !metrics[s]);
  if (missing.length > 0 && Object.keys(metrics).length === 0 && snapshot?.updatedAt) {
    fetchedAt = snapshot.updatedAt;
  }

  await Promise.all(
    missing.map(async (sym) => {
      const snapSym = resolveSnapshotSymbol(sym);
      const sf = snapshot?.fundamentals?.[snapSym];
      const snapQ = snapshot?.quotes?.[snapSym];
      const chart = await fetchMarketChart(sym, '1y', forceLive).catch(() => null);
      if (chart && chart.points.length > 0) {
        metrics[sym] = {
          symbol: sym,
          name: chart.name,
          currency: normalizeCurrency(chart.currency),
          exchange: chart.exchange,
          price: chart.price,
          previousClose: chart.previousClose,
          change: chart.change,
          changePercent: chart.changePercent,
          sma50:
            chart.latestSma50 !== null
              ? Number(chart.latestSma50.toFixed(2))
              : sf?.sma50 ?? null,
          sma200:
            chart.latestSma200 !== null
              ? Number(chart.latestSma200.toFixed(2))
              : sf?.sma200 ?? null,
          rsi14: chart.latestRsi14 !== null ? Number(chart.latestRsi14.toFixed(2)) : null,
          pe: sf?.pe ?? null,
          trailingPE: sf?.trailingPE ?? null,
          forwardPE: sf?.forwardPE ?? null,
          avgPe: sf?.avgPe ?? null,
          medianPe: sf?.medianPe ?? null,
          peHistory: sf?.peHistory || [],
          analystTargetPrice: sf?.analystTargetPrice ?? null,
          analystTargetLow: sf?.analystTargetLow ?? null,
          analystTargetHigh: sf?.analystTargetHigh ?? null,
          analystTargetMedian: sf?.analystTargetMedian ?? null,
          analystCount: sf?.analystCount ?? null,
          recommendationKey: sf?.recommendationKey ?? null,
          netDebt: sf?.netDebt ?? null,
          totalDebt: sf?.totalDebt ?? null,
          totalCash: sf?.totalCash ?? null,
          ebitda: sf?.ebitda ?? null,
          debtToEbitda: sf?.debtToEbitda ?? null,
          netDebtToEbitda: sf?.netDebtToEbitda ?? null,
          financialCurrency: sf?.financialCurrency ?? null,
          fetchedAt: snapshot?.updatedAt || now,
          source: 'snapshot',
        };
      } else if (snapQ || sf) {
        const baseQ = snapQ || generateFallbackQuote(sym);
        metrics[sym] = {
          symbol: sym,
          name: baseQ.name,
          currency: normalizeCurrency(baseQ.currency),
          exchange: baseQ.exchange,
          price: baseQ.price,
          previousClose: baseQ.previousClose,
          change: baseQ.change,
          changePercent: baseQ.changePercent,
          sma50: sf?.sma50 ?? null,
          sma200: sf?.sma200 ?? null,
          rsi14: null,
          pe: sf?.pe ?? null,
          trailingPE: sf?.trailingPE ?? null,
          forwardPE: sf?.forwardPE ?? null,
          avgPe: sf?.avgPe ?? null,
          medianPe: sf?.medianPe ?? null,
          peHistory: sf?.peHistory || [],
          analystTargetPrice: sf?.analystTargetPrice ?? null,
          analystTargetLow: sf?.analystTargetLow ?? null,
          analystTargetHigh: sf?.analystTargetHigh ?? null,
          analystTargetMedian: sf?.analystTargetMedian ?? null,
          analystCount: sf?.analystCount ?? null,
          recommendationKey: sf?.recommendationKey ?? null,
          netDebt: sf?.netDebt ?? null,
          totalDebt: sf?.totalDebt ?? null,
          totalCash: sf?.totalCash ?? null,
          ebitda: sf?.ebitda ?? null,
          debtToEbitda: sf?.debtToEbitda ?? null,
          netDebtToEbitda: sf?.netDebtToEbitda ?? null,
          financialCurrency: sf?.financialCurrency ?? null,
          fetchedAt: snapshot?.updatedAt || now,
          source: 'snapshot',
        };
      } else {
        const fb = generateFallbackQuote(sym);
        metrics[sym] = {
          symbol: sym,
          name: fb.name,
          currency: fb.currency,
          exchange: fb.exchange,
          price: fb.price,
          previousClose: fb.previousClose,
          change: 0,
          changePercent: 0,
          sma50: null,
          sma200: null,
          rsi14: null,
          pe: null,
          trailingPE: null,
          forwardPE: null,
          avgPe: null,
          medianPe: null,
          peHistory: [],
          analystTargetPrice: null,
          analystTargetLow: null,
          analystTargetHigh: null,
          analystTargetMedian: null,
          analystCount: null,
          recommendationKey: null,
          netDebt: null,
          totalDebt: null,
          totalCash: null,
          ebitda: null,
          debtToEbitda: null,
          netDebtToEbitda: null,
          financialCurrency: null,
          fetchedAt: now,
          source: 'fallback',
        };
      }
    })
  );

  const sources = Object.values(metrics).map((m) => m.source);
  const overall: QuoteSource = sources.every((s) => s === 'live')
    ? 'live'
    : sources.some((s) => s === 'live' || s === 'snapshot')
      ? 'snapshot'
      : 'fallback';

  return { metrics, fetchedAt, source: overall };
}

export function computeTechnicalIndicators(closes: number[]): {
  sma50: Array<number | null>;
  sma200: Array<number | null>;
  rsi14: Array<number | null>;
  macd: Array<number | null>;
  macdSignal: Array<number | null>;
  macdHist: Array<number | null>;
} {
  const n = closes.length;
  const sma50: Array<number | null> = new Array(n).fill(null);
  const sma200: Array<number | null> = new Array(n).fill(null);
  const rsi14: Array<number | null> = new Array(n).fill(null);
  const macd: Array<number | null> = new Array(n).fill(null);
  const macdSignal: Array<number | null> = new Array(n).fill(null);
  const macdHist: Array<number | null> = new Array(n).fill(null);

  let sum50 = 0;
  let sum200 = 0;

  for (let i = 0; i < n; i++) {
    sum50 += closes[i];
    if (i >= 50) sum50 -= closes[i - 50];
    if (i >= 49) sma50[i] = Number((sum50 / 50).toFixed(4));

    sum200 += closes[i];
    if (i >= 200) sum200 -= closes[i - 200];
    if (i >= 199) sma200[i] = Number((sum200 / 200).toFixed(4));
  }

  const period = 14;
  if (n > period) {
    let gainSum = 0;
    let lossSum = 0;
    for (let i = 1; i <= period; i++) {
      const diff = closes[i] - closes[i - 1];
      if (diff >= 0) gainSum += diff;
      else lossSum += Math.abs(diff);
    }
    let avgGain = gainSum / period;
    let avgLoss = lossSum / period;
    rsi14[period] = avgLoss === 0 ? 100 : Number((100 - 100 / (1 + avgGain / avgLoss)).toFixed(2));

    for (let i = period + 1; i < n; i++) {
      const diff = closes[i] - closes[i - 1];
      const gain = diff > 0 ? diff : 0;
      const loss = diff < 0 ? Math.abs(diff) : 0;
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      rsi14[i] = avgLoss === 0 ? 100 : Number((100 - 100 / (1 + avgGain / avgLoss)).toFixed(2));
    }
  }

  const ema12: Array<number | null> = new Array(n).fill(null);
  const ema26: Array<number | null> = new Array(n).fill(null);
  const k12 = 2 / (12 + 1);
  const k26 = 2 / (26 + 1);
  const kSignal = 2 / (9 + 1);

  if (n >= 12) {
    let sum12 = 0;
    for (let i = 0; i < 12; i++) sum12 += closes[i];
    ema12[11] = sum12 / 12;
    for (let i = 12; i < n; i++) {
      ema12[i] = closes[i] * k12 + ema12[i - 1]! * (1 - k12);
    }
  }

  if (n >= 26) {
    let sum26 = 0;
    for (let i = 0; i < 26; i++) sum26 += closes[i];
    ema26[25] = sum26 / 26;
    for (let i = 26; i < n; i++) {
      ema26[i] = closes[i] * k26 + ema26[i - 1]! * (1 - k26);
    }
  }

  const rawMacd: Array<number | null> = new Array(n).fill(null);
  for (let i = 25; i < n; i++) {
    if (ema12[i] !== null && ema26[i] !== null) {
      rawMacd[i] = ema12[i]! - ema26[i]!;
      macd[i] = Number(rawMacd[i]!.toFixed(4));
    }
  }

  const validMacdIndices: number[] = [];
  for (let i = 0; i < n; i++) {
    if (rawMacd[i] !== null) validMacdIndices.push(i);
  }

  if (validMacdIndices.length >= 9) {
    const firstSigIdx = validMacdIndices[8];
    let sumSig = 0;
    for (let j = 0; j <= 8; j++) {
      sumSig += rawMacd[validMacdIndices[j]]!;
    }
    let prevSignal = sumSig / 9;
    macdSignal[firstSigIdx] = Number(prevSignal.toFixed(4));
    macdHist[firstSigIdx] = Number((rawMacd[firstSigIdx]! - prevSignal).toFixed(4));

    for (let idx = 9; idx < validMacdIndices.length; idx++) {
      const i = validMacdIndices[idx];
      const val = rawMacd[i]!;
      const sig = val * kSignal + prevSignal * (1 - kSignal);
      prevSignal = sig;
      macdSignal[i] = Number(sig.toFixed(4));
      macdHist[i] = Number((val - sig).toFixed(4));
    }
  }

  return { sma50, sma200, rsi14, macd, macdSignal, macdHist };
}

function buildChartFromRawRows(
  meta: {
    symbol: string;
    name: string;
    currency: string;
    exchange: string;
    price: number;
    marketState?: string;
  },
  allRawInput: Array<{
    timestamp: number;
    isoDate: string;
    date: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }>,
  range: ChartRange
): MarketChartData {
  // Deduplicate by isoDate (keeping latest timestamp) and sort ascending
  const byIso = new Map<string, (typeof allRawInput)[number]>();
  for (const row of allRawInput) {
    byIso.set(row.isoDate, row);
  }
  let allRaw = Array.from(byIso.values()).sort((a, b) => a.timestamp - b.timestamp);

  // Exclude today's still-open intraday daily bar so historical chart closes end cleanly at previous day closing
  const todayUtc = new Date().toISOString().slice(0, 10);
  const stateUpper = String(meta.marketState || '').toUpperCase();
  const isLiveSession = stateUpper === 'REGULAR' || stateUpper === 'PRE';
  if (allRaw.length >= 3 && isLiveSession && allRaw[allRaw.length - 1].isoDate >= todayUtc) {
    allRaw = allRaw.slice(0, -1);
  }

  const { sma50, sma200, rsi14, macd, macdSignal, macdHist } = computeTechnicalIndicators(
    allRaw.map((p) => p.close)
  );

  const enrichedAll = allRaw.map((p, idx) => ({
    ...p,
    sma50: sma50[idx],
    sma200: sma200[idx],
    rsi14: rsi14[idx],
    macd: macd[idx],
    macdSignal: macdSignal[idx],
    macdHist: macdHist[idx],
  }));

  const windowMap: Record<ChartRange, number> = {
    '1mo': 32 * 24 * 3600000,
    '3mo': 93 * 24 * 3600000,
    '6mo': 186 * 24 * 3600000,
    '1y': 368 * 24 * 3600000,
    '5y': 5 * 366 * 24 * 3600000,
  };
  const windowMs = windowMap[range] || windowMap['1mo'];
  const latestTs = enrichedAll[enrichedAll.length - 1].timestamp;
  const cutoff = latestTs - windowMs;
  const sliced = enrichedAll.filter((p) => p.timestamp >= cutoff);
  const points = sliced.length >= 2 ? sliced : enrichedAll;

  const latestPoint = points[points.length - 1];
  const price = latestPoint?.close && !isLiveSession && meta.price > 0
    ? meta.price
    : latestPoint?.close ?? meta.price ?? 0;
  const baseClose = points[0]?.close ?? price;
  const change = price - baseClose;
  const changePercent = baseClose > 0 ? (change / baseClose) * 100 : 0;

  return {
    symbol: meta.symbol,
    name: meta.name,
    currency: normalizeCurrency(meta.currency),
    exchange: meta.exchange,
    price,
    previousClose: Number(baseClose.toFixed(4)),
    change: Number(change.toFixed(4)),
    changePercent: Number(changePercent.toFixed(3)),
    range,
    latestSma50: latestPoint?.sma50 ?? null,
    latestSma200: latestPoint?.sma200 ?? null,
    latestRsi14: latestPoint?.rsi14 ?? null,
    latestMacd: latestPoint?.macd ?? null,
    latestMacdSignal: latestPoint?.macdSignal ?? null,
    latestMacdHist: latestPoint?.macdHist ?? null,
    points,
    isFallback: false,
  };
}

function buildChartFromSnapshotFile(file: SnapshotChartFile, range: ChartRange): MarketChartData {
  const allRaw = file.rows.map(([isoDate, open, high, low, close, volume]) => {
    const tsMs = Date.parse(`${isoDate}T00:00:00Z`);
    const date = new Date(tsMs).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      ...(range === '5y' ? { year: '2-digit' } : {}),
    });
    return {
      timestamp: tsMs,
      isoDate,
      date,
      open,
      high,
      low,
      close,
      volume,
    };
  });

  return buildChartFromRawRows(
    {
      symbol: file.meta.symbol,
      name: file.meta.name,
      currency: file.meta.currency,
      exchange: file.meta.exchange,
      price: file.meta.price,
    },
    allRaw,
    range
  );
}

function parseYahooChartJson(json: any, symbol: string, range: ChartRange): MarketChartData | null {
  const result = json?.chart?.result?.[0];
  if (!result || !result.meta) return null;

  const meta = result.meta;
  const isPence = meta.currency === 'GBp';
  const scale = isPence ? 0.01 : 1;
  const timestamps: number[] = result.timestamp || [];
  const quoteObj = result.indicators?.quote?.[0] || {};
  const closes: Array<number | null> = quoteObj.close || [];
  const opens: Array<number | null> = quoteObj.open || [];
  const highs: Array<number | null> = quoteObj.high || [];
  const lows: Array<number | null> = quoteObj.low || [];
  const volumes: Array<number | null> = quoteObj.volume || [];

  const allRaw: Array<{
    timestamp: number;
    isoDate: string;
    date: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }> = [];

  for (let i = 0; i < timestamps.length; i++) {
    const c = closes[i];
    if (typeof c !== 'number' || !Number.isFinite(c)) continue;
    const scaledClose = c * scale;
    const o = typeof opens[i] === 'number' && Number.isFinite(opens[i]!) ? opens[i]! * scale : scaledClose;
    const h = typeof highs[i] === 'number' && Number.isFinite(highs[i]!) ? highs[i]! * scale : scaledClose;
    const l = typeof lows[i] === 'number' && Number.isFinite(lows[i]!) ? lows[i]! * scale : scaledClose;
    const v = typeof volumes[i] === 'number' && Number.isFinite(volumes[i]!) ? volumes[i]! : 0;
    const tsMs = timestamps[i] * 1000;
    const isoDate = new Date(tsMs).toISOString().slice(0, 10);
    const date = new Date(tsMs).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      ...(range === '5y' ? { year: '2-digit' } : {}),
    });

    allRaw.push({
      timestamp: tsMs,
      isoDate,
      date,
      open: Number(o.toFixed(4)),
      high: Number(h.toFixed(4)),
      low: Number(l.toFixed(4)),
      close: Number(scaledClose.toFixed(4)),
      volume: Math.round(v),
    });
  }

  if (allRaw.length === 0) return null;

  const price =
    typeof meta.regularMarketPrice === 'number'
      ? Number((meta.regularMarketPrice * scale).toFixed(4))
      : allRaw[allRaw.length - 1].close;

  return buildChartFromRawRows(
    {
      symbol: meta.symbol || symbol,
      name: meta.longName || meta.shortName || symbol,
      currency: normalizeCurrency(meta.currency, meta.symbol || symbol),
      exchange: meta.fullExchangeName || meta.exchangeName || '',
      price,
      marketState: meta.marketState,
    },
    allRaw,
    range
  );
}

async function fetchRealYahooChartDirect(symbol: string, range: ChartRange): Promise<MarketChartData | null> {
  const fetchRange = range === '5y' ? '5y' : '2y';
  const yahooUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${fetchRange}&interval=1d&includePrePost=false`;

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 4500);
    const res = await fetch(yahooUrl, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    if (!res.ok) return null;
    const json = await res.json();
    return parseYahooChartJson(json, symbol, range);
  } catch {
    return null;
  }
}

async function fetchChartByResolvedSymbol(
  sym: string,
  range: ChartRange,
  forceRefresh: boolean
): Promise<MarketChartData | null> {
  const isGitHubPages = typeof window !== 'undefined' && window.location.hostname.includes('github.io');

  // 1. Live backend Express API proxy on hosted server / localhost
  if (!isGitHubPages) {
    try {
      const res = await fetch(
        `/api/market/chart/${encodeURIComponent(sym)}?range=${encodeURIComponent(range)}`
      );
      if (res.ok) {
        const data = (await res.json()) as MarketChartData;
        if (data && Array.isArray(data.points) && data.points.length > 0) {
          return { ...data, isFallback: false };
        }
      }
    } catch {
      // Fall through to real static snapshot
    }
  }

  // 2. Real static Yahoo Finance 5-year snapshot (works cleanly on GitHub Pages with zero CORS!)
  const snapFile = await loadSnapshotChartFile(sym, forceRefresh);
  if (snapFile) {
    return buildChartFromSnapshotFile(snapFile, range);
  }

  // 3. Direct Yahoo Finance fallback (for custom tickers not yet in snapshot)
  const directReal = await fetchRealYahooChartDirect(sym, range);
  if (directReal && directReal.points.length > 0) {
    return directReal;
  }

  return null;
}

export async function fetchMarketChart(
  symbol: string,
  range: ChartRange,
  forceRefresh = false
): Promise<MarketChartData> {
  const trimmed = symbol.trim();
  const aliasResolved =
    SYMBOL_ALIASES[trimmed.toUpperCase()] ||
    resolveAliasTicker(trimmed) ||
    (!looksLikeTicker(trimmed) ? resolveTickerFromName(trimmed) : null);
  const upper = (aliasResolved || trimmed).toUpperCase();
  const cacheKey = `${upper}:${range}`;
  const now = Date.now();

  if (!forceRefresh) {
    const cached = clientChartCache.get(cacheKey);
    if (cached && cached.expiresAt > now && !cached.data.isFallback) {
      return cached.data;
    }
  }

  const primary = await fetchChartByResolvedSymbol(upper, range, forceRefresh);
  if (primary && primary.points.length > 0) {
    clientChartCache.set(cacheKey, { data: primary, expiresAt: now + CHART_CACHE_TTL_MS });
    return primary;
  }

  // If the symbol was actually a company name or unmapped symbol, try searching for a valid ticker
  if (!aliasResolved || upper === trimmed.toUpperCase()) {
    try {
      const hits = await searchMarketTickers(trimmed);
      const preferred =
        hits.find((h) => h.type === 'EQUITY' || h.type === 'ETF') || hits[0];
      if (preferred?.symbol && preferred.symbol.toUpperCase() !== upper) {
        const retried = await fetchChartByResolvedSymbol(
          preferred.symbol.toUpperCase(),
          range,
          forceRefresh
        );
        if (retried && retried.points.length > 0) {
          clientChartCache.set(cacheKey, { data: retried, expiresAt: now + CHART_CACHE_TTL_MS });
          clientChartCache.set(`${retried.symbol.toUpperCase()}:${range}`, {
            data: retried,
            expiresAt: now + CHART_CACHE_TTL_MS,
          });
          return retried;
        }
      }
    } catch {
      // Fall through to empty fallback
    }
  }

  // Honest empty fallback ONLY if live backend, snapshot, and direct fetch are all unavailable
  const cachedQuote = clientQuoteCache.get(upper)?.data;
  const baseQ = cachedQuote || generateFallbackQuote(upper);
  return {
    symbol: upper,
    name: baseQ.name,
    currency: baseQ.currency,
    exchange: baseQ.exchange,
    price: baseQ.price,
    previousClose: baseQ.previousClose,
    change: 0,
    changePercent: 0,
    range,
    latestSma50: null,
    latestSma200: null,
    latestRsi14: null,
    latestMacd: null,
    latestMacdSignal: null,
    latestMacdHist: null,
    points: [],
    isFallback: true,
  };
}

export async function searchMarketTickers(query: string): Promise<TickerSearchResult[]> {
  const trimmed = query.trim();
  const q = trimmed.toLowerCase();
  if (!q) return [];
  const qUpper = trimmed.toUpperCase();
  const dotClass = qUpper.match(/^([A-Z]{1,5})\.([AB])$/);
  const hyphenUpper = dotClass ? `${dotClass[1]}-${dotClass[2]}` : qUpper;
  const aliasMatch = resolveAliasTicker(q);
  const isGitHubPages = typeof window !== 'undefined' && window.location.hostname.includes('github.io');

  if (!isGitHubPages) {
    try {
      const res = await fetch(`/api/market/search?q=${encodeURIComponent(trimmed)}`);
      if (res.ok) {
        const data = (await res.json()) as { results?: TickerSearchResult[] };
        if (data?.results && data.results.length > 0) return data.results;
      }
    } catch {
      // Fall through to snapshot & global static directory
    }
  }

  const [snapshot, directory] = await Promise.all([
    loadSnapshotIndex().catch(() => null),
    loadSnapshotDirectory().catch(() => null),
  ]);
  const source: Record<string, { name: string; exchange: string }> = snapshot?.quotes || BASELINE_PRICES;
  const scored: Array<{ score: number; result: TickerSearchResult }> = [];
  const seen = new Set<string>();
  const compactQ = q.replace(/[\s.,-]+/g, '');

  const pushScored = (score: number, result: TickerSearchResult) => {
    const symKey = result.symbol.toUpperCase();
    if (seen.has(symKey)) return;
    seen.add(symKey);
    scored.push({ score, result });
  };

  if (aliasMatch) {
    const info = source[aliasMatch] || BASELINE_PRICES[aliasMatch];
    const dir = snapshotDirectoryMap?.get(aliasMatch);
    pushScored(1000, {
      symbol: aliasMatch,
      name: CANONICAL_STOCK_NAMES[aliasMatch] || info?.name || dir?.[1] || aliasMatch,
      exchange: info?.exchange || dir?.[2] || '',
      type:
        aliasMatch.startsWith('^')
          ? 'INDEX'
          : aliasMatch === 'GBSE.MI' || aliasMatch === 'XACTHDIV.ST'
            ? 'ETF'
            : dir?.[3]
              ? directoryTypeToQuoteType(dir[3])
              : 'EQUITY',
    });
  }

  Object.entries(source).forEach(([symbol, info]) => {
    const symUpper = symbol.toUpperCase();
    const displayName = CANONICAL_STOCK_NAMES[symUpper] || info.name;
    const nameLower = displayName.toLowerCase();
    const compactName = nameLower.replace(/[\s.,-]+/g, '');
    let score = 0;
    if (symUpper === qUpper || symUpper === hyphenUpper) score = 980;
    else if (symUpper.startsWith(`${qUpper}.`) || symUpper.startsWith(`${qUpper}-`)) score = 900;
    else if (symUpper.startsWith(qUpper)) score = 820;
    else if (nameLower.startsWith(q)) score = 700;
    else if (symUpper.includes(qUpper) || nameLower.includes(q)) score = 520;
    else if (compactQ.length >= 4 && compactName.includes(compactQ)) score = 420;

    if (score > 0) {
      pushScored(score, {
        symbol,
        name: displayName,
        exchange: info.exchange,
        type: symUpper.startsWith('^')
          ? 'INDEX'
          : symUpper.startsWith('GBSE.') || symUpper === 'XACTHDIV.ST' || ['SPY', 'QQQ', 'VOO', 'VTI', 'SCHD', 'GLD'].includes(symUpper)
            ? 'ETF'
            : 'EQUITY',
      });
    }
  });

  // Search full bundled 15,000+ global stock & ETF directory (works offline on GitHub Pages)
  if (directory && directory.length > 0) {
    for (let i = 0; i < directory.length; i++) {
      const [symbol, name, exchange, typeCode] = directory[i];
      const symUpper = symbol.toUpperCase();
      if (seen.has(symUpper)) continue;
      const nameLower = name.toLowerCase();
      let score = 0;
      if (symUpper === qUpper || symUpper === hyphenUpper) score = 960;
      else if (symUpper.startsWith(`${qUpper}.`) || symUpper.startsWith(`${qUpper}-`)) score = 860;
      else if (symUpper.startsWith(qUpper)) score = 760;
      else if (nameLower.startsWith(q)) score = 640;
      else if (nameLower.includes(` ${q}`)) score = 500;
      else if (q.length >= 2 && (symUpper.includes(qUpper) || nameLower.includes(q))) score = 360;

      if (score > 0) {
        pushScored(score, {
          symbol,
          name,
          exchange,
          type: directoryTypeToQuoteType(typeCode),
        });
      }
    }
  }

  // Check static alias table in case symbol wasn't in source map
  Object.entries(COMPANY_NAME_ALIASES).forEach(([alias, sym]) => {
    if ((alias.includes(q) || q.includes(alias)) && !seen.has(sym.toUpperCase())) {
      const info = source[sym] || BASELINE_PRICES[sym];
      const canonical = CANONICAL_STOCK_NAMES[sym];
      const dir = snapshotDirectoryMap?.get(sym.toUpperCase());
      if (info || canonical || dir) {
        pushScored(450, {
          symbol: sym,
          name: canonical || info?.name || dir?.[1] || sym,
          exchange: info?.exchange || dir?.[2] || '',
          type:
            sym.startsWith('GBSE.') || sym === 'XACTHDIV.ST'
              ? 'ETF'
              : dir?.[3]
                ? directoryTypeToQuoteType(dir[3])
                : 'EQUITY',
        });
      }
    }
  });

  return scored
    .sort((a, b) => b.score - a.score || a.result.symbol.length - b.result.symbol.length)
    .slice(0, 8)
    .map((entry) => entry.result);
}

export async function fetchDividendInfo(
  symbols: string[]
): Promise<Record<string, DividendInfo>> {
  const unique = Array.from(new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean)));
  if (unique.length === 0) return {};

  const isGitHubPages = typeof window !== 'undefined' && window.location.hostname.includes('github.io');

  // 1. Live Express backend proxy
  if (!isGitHubPages) {
    try {
      const res = await fetch(
        `/api/market/dividends?symbols=${encodeURIComponent(unique.join(','))}`
      );
      if (res.ok) {
        const data = (await res.json()) as { dividends?: Record<string, DividendInfo> };
        if (data?.dividends && Object.keys(data.dividends).length > 0) {
          return data.dividends;
        }
      }
    } catch {
      // Fall through to static snapshot
    }
  }

  // 2. Real static snapshot dividend schedule (GitHub Pages / offline fallback)
  const snapshot = await loadSnapshotIndex();
  const result: Record<string, DividendInfo> = {};
  unique.forEach((sym) => {
    const snapSym = resolveSnapshotSymbol(sym);
    const entry = snapshot?.dividends?.[snapSym];
    if (entry) {
      result[sym] = {
        symbol: sym,
        currency: normalizeCurrency(entry.currency),
        annualDps: entry.annualDps,
        frequency: entry.frequency,
        yieldPercent: entry.yieldPercent,
        lastExDate: entry.lastExDate,
        lastAmount: entry.lastAmount,
        payouts: (entry.payouts || []).map(([date, amount]) => ({ date, amount })),
      };
    }
  });
  return result;
}
