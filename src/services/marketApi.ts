import {
  ChartRange,
  DividendInfo,
  FundAnalysisMetric,
  MarketChartData,
  MarketQuote,
  TickerSearchResult,
  TradeLiveMetrics,
  WatchlistMetrics,
} from '../types/portfolio';
import { inferCurrencyFromTicker, normalizeCurrencyCode } from '../utils/avanzaFees';
import { lookupPresetExpenseRatio } from '../utils/fundMath';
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
  sector?: string | null;
  fundExpenseRatio?: number | null;
  fundRating?: number | null;
  fundRisk?: number | null;
  fundStdDev?: number | null;
  fundSharpe?: number | null;
  fundReturn1y?: number | null;
  fundBeta?: number | null;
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

type DirectoryEntry = [string, string, string, string, string?, (number | null)?, string?]; // [symbol, name, exchange, 'E'|'F'|'M'|'I'|'C', isin?, fee?, sector?]

interface NordicQuoteEntry {
  n: string;
  p: number | null;
  c: number;
  cur: string;
  ter: number | null;
  t: 'M' | 'F' | 'E';
  ex: string;
  isin?: string;
  sec?: string;
  rat?: number | null;
  rsk?: number | null;
  std?: number | null;
  shp?: number | null;
  r1y?: number | null;
}

interface NordicQuotesFile {
  updatedAt: number;
  quotes: Record<string, NordicQuoteEntry>;
  byIsin: Record<string, string>;
}

interface PrecomputedDirectoryItem {
  symbol: string;
  name: string;
  exchange: string;
  quoteType: string;
  isin: string;
  fee?: number;
  cleanName: string;
  coreName: string;
  compactCore: string;
  nameTokens: string[];
  otc: boolean;
}

const CORPORATE_SUFFIX_REGEX =
  /\b(inc|incorporated|corp|corporation|co|company|ltd|limited|plc|llc|lp|llp|ab|asa|as|ag|sa|se|nv|bv|oyj|abp|spa|gmbh|kgaa|srl|holding|holdings|group|publ|ser|class)\b/g;

function cleanSearchText(raw: string): string {
  return String(raw || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/[,''"`&/()-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getSearchCore(cleaned: string): string {
  return cleaned.replace(CORPORATE_SUFFIX_REGEX, ' ').replace(/\s+/g, ' ').trim();
}

function boundedLevenshtein(a: string, b: string, maxDist = 2): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > maxDist) return maxDist + 1;
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const v = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      curr[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

function isOtcListing(symbolUpper: string, exchange: string): boolean {
  const ex = exchange.toUpperCase();
  if (/\b(OTC|PNK|PINK|GREY|OQB|OBB)\b|OTC MARKETS|OTHER OTC/.test(ex)) return true;
  if (!ex && /^[A-Z]{4}[FY]$/.test(symbolUpper)) return true;
  return false;
}

const CHART_CACHE_TTL_MS = 5 * 60 * 1000;
const QUOTE_CACHE_TTL_MS = 60 * 1000;

const clientChartCache = new Map<string, { data: MarketChartData; expiresAt: number }>();
const clientQuoteCache = new Map<string, { data: MarketQuote; expiresAt: number }>();
const snapshotRawRowsCache = new Map<string, SnapshotChartFile>();
let snapshotIndexPromise: Promise<SnapshotIndex | null> | null = null;
let snapshotDirectoryPromise: Promise<DirectoryEntry[] | null> | null = null;
let snapshotDirectoryMap: Map<string, DirectoryEntry> | null = null;
let snapshotDirectoryByIsin: Map<string, DirectoryEntry> | null = null;
let precomputedDirectoryCache: PrecomputedDirectoryItem[] | null = null;
let nordicQuotesPromise: Promise<NordicQuotesFile | null> | null = null;
let nordicQuotesCache: NordicQuotesFile | null = null;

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
  ASTRAZENECA: 'AZN.ST',
  ASTRAZENCA: 'AZN.ST',
  EURONEXT: 'ENX.PA',
  EURONEXTNV: 'ENX.PA',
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
        const byIsin = new Map<string, DirectoryEntry>();
        const precomputed: PrecomputedDirectoryItem[] = [];
        parsed.forEach((entry) => {
          if (Array.isArray(entry) && entry[0]) {
            const symUpper = String(entry[0]).trim().toUpperCase();
            const rawName = String(entry[1] || symUpper).trim();
            const exch = String(entry[2] || '').trim();
            const typeCode = typeof entry[3] === 'string' ? entry[3] : 'E';
            const isin = typeof entry[4] === 'string' ? entry[4].trim().toUpperCase() : '';
            const fee = typeof entry[5] === 'number' ? entry[5] : undefined;
            lookup.set(symUpper, entry);
            if (isin && !byIsin.has(isin)) {
              byIsin.set(isin, entry);
            }
            const cleanName = cleanSearchText(rawName);
            const coreName = getSearchCore(cleanName) || cleanName;
            precomputed.push({
              symbol: symUpper,
              name: rawName,
              exchange: exch,
              quoteType: directoryTypeToQuoteType(typeCode),
              isin,
              fee,
              cleanName,
              coreName,
              compactCore: coreName.replace(/\s+/g, ''),
              nameTokens: cleanName.split(' ').filter(Boolean),
              otc: isOtcListing(symUpper, exch),
            });
          }
        });
        snapshotDirectoryMap = lookup;
        snapshotDirectoryByIsin = byIsin;
        precomputedDirectoryCache = precomputed;
        return parsed;
      } catch {
        snapshotDirectoryPromise = null;
        return null;
      }
    })();
  }
  return snapshotDirectoryPromise;
}

export function getDirectorySector(symbol: string): string | null {
  const upper = String(symbol || '').trim().toUpperCase();
  if (!upper) return null;
  const snapSym = resolveSnapshotSymbol(upper);

  const directDir = snapshotDirectoryMap?.get(upper)?.[6];
  if (typeof directDir === 'string' && directDir.trim()) return directDir.trim();

  const aliasDir = snapshotDirectoryMap?.get(snapSym)?.[6];
  if (typeof aliasDir === 'string' && aliasDir.trim()) return aliasDir.trim();

  const directNordic = nordicQuotesCache?.quotes?.[upper]?.sec;
  if (typeof directNordic === 'string' && directNordic.trim()) return directNordic.trim();

  const aliasNordic = nordicQuotesCache?.quotes?.[snapSym]?.sec;
  if (typeof aliasNordic === 'string' && aliasNordic.trim()) return aliasNordic.trim();

  return null;
}

export async function ensureDirectoryLoaded(): Promise<boolean> {
  const [dir, nordic] = await Promise.all([
    loadSnapshotDirectory().catch(() => null),
    loadNordicQuotes().catch(() => null),
  ]);
  return Boolean((dir && dir.length > 0) || nordic);
}

async function loadNordicQuotes(forceReload = false): Promise<NordicQuotesFile | null> {
  if (forceReload) {
    nordicQuotesPromise = null;
  }
  if (!nordicQuotesPromise) {
    nordicQuotesPromise = (async () => {
      try {
        const res = await fetch(`${getBaseUrl()}market-snapshot/nordic-quotes.json`, {
          cache: forceReload ? 'no-cache' : 'default',
        });
        if (!res.ok) {
          nordicQuotesPromise = null;
          return null;
        }
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('text/html')) {
          nordicQuotesPromise = null;
          return null;
        }
        const parsed = (await res.json()) as NordicQuotesFile;
        if (!parsed || typeof parsed !== 'object' || !parsed.quotes) {
          nordicQuotesPromise = null;
          return null;
        }
        nordicQuotesCache = parsed;
        return parsed;
      } catch {
        nordicQuotesPromise = null;
        return null;
      }
    })();
  }
  return nordicQuotesPromise;
}

function resolveNordicEntry(
  sym: string,
  nordic: NordicQuotesFile | null
): { resolvedSym: string; entry: NordicQuoteEntry } | null {
  if (!nordic?.quotes) return null;
  const upper = sym.trim().toUpperCase();
  if (nordic.quotes[upper]) {
    return { resolvedSym: upper, entry: nordic.quotes[upper] };
  }
  const byIsin = nordic.byIsin?.[upper];
  if (byIsin && nordic.quotes[byIsin]) {
    return { resolvedSym: byIsin, entry: nordic.quotes[byIsin] };
  }
  return null;
}

function buildQuoteFromNordicEntry(
  displaySym: string,
  entry: NordicQuoteEntry
): MarketQuote | null {
  if (typeof entry.p !== 'number' || !Number.isFinite(entry.p) || !(entry.p > 0)) return null;
  const price = Number(entry.p.toFixed(4));
  const chgPct = typeof entry.c === 'number' && Number.isFinite(entry.c) ? entry.c : 0;
  const prevClose = chgPct !== -100 ? Number((price / (1 + chgPct / 100)).toFixed(4)) : price;
  const change = Number((price - prevClose).toFixed(4));
  return {
    symbol: displaySym,
    name: entry.n || displaySym,
    currency: normalizeCurrency(entry.cur, displaySym),
    exchange: entry.ex || 'Avanza / Nordnet SE',
    price,
    previousClose: prevClose,
    open: price,
    dayHigh: price,
    dayLow: price,
    volume: 0,
    change,
    changePercent: Number(chgPct.toFixed(3)),
    marketTime: nordicQuotesCache?.updatedAt || Date.now(),
    marketState: 'CLOSED',
    sparkline: [],
    isFallback: false,
  };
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

  // 2. Real static market snapshot & Nordic bundle for any symbols not returned live (GitHub Pages / offline fallback)
  const missing = unique.filter((sym) => !quotes[sym]);
  const [snapshot, nordic] =
    missing.length > 0
      ? await Promise.all([
          loadSnapshotIndex(forceLive),
          loadNordicQuotes(forceLive),
        ])
      : [null, null];
  if (Object.keys(quotes).length === 0 && (snapshot?.updatedAt || nordic?.updatedAt)) {
    fetchedAt = snapshot?.updatedAt || nordic?.updatedAt || fetchedAt;
  }

  missing.forEach((sym) => {
    const snapSym = resolveSnapshotSymbol(sym);
    const nordicHit = resolveNordicEntry(sym, nordic) || resolveNordicEntry(snapSym, nordic);
    const snapQ =
      snapshot?.quotes?.[snapSym] ||
      (nordicHit ? snapshot?.quotes?.[nordicHit.resolvedSym] : undefined);
    const nordicQ = nordicHit ? buildQuoteFromNordicEntry(sym, nordicHit.entry) : null;
    const cached = clientQuoteCache.get(sym);
    if (snapQ) {
      quotes[sym] = sym === snapSym ? snapQ : { ...snapQ, symbol: sym };
      sources[sym] = 'snapshot';
      clientQuoteCache.set(sym, { data: quotes[sym], expiresAt: now + QUOTE_CACHE_TTL_MS });
    } else if (nordicQ) {
      quotes[sym] = nordicQ;
      sources[sym] = 'snapshot';
      clientQuoteCache.set(sym, { data: nordicQ, expiresAt: now + QUOTE_CACHE_TTL_MS });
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
          if (unique.every((s) => Boolean(metrics[s]) && Boolean(metrics[s]?.sector))) {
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
    return !m || m.analystTargetPrice === null || m.pe === null || m.netDebt === null || !m.sector;
  });
  const needsDirectorySector = unique.some((s) => !metrics[s]?.sector);
  const [snapshot, , nordicPreload] = await Promise.all([
    needsSnapshotOverlay ? loadSnapshotIndex(forceLive).catch(() => null) : Promise.resolve(null),
    needsDirectorySector ? loadSnapshotDirectory().catch(() => null) : Promise.resolve(null),
    needsDirectorySector ? loadNordicQuotes(forceLive).catch(() => null) : Promise.resolve(null),
  ]);

  // Overlay any missing fundamental fields or sectors returned null by backend with snapshot/directory metadata
  unique.forEach((sym) => {
    const m = metrics[sym];
    if (!m) return;
    const snapSym = resolveSnapshotSymbol(sym);
    const sf = snapshot?.fundamentals?.[snapSym];
    const dirSector = getDirectorySector(sym) || nordicPreload?.quotes?.[snapSym]?.sec || null;
    metrics[sym] = {
      ...m,
      sma50: m.sma50 ?? sf?.sma50 ?? null,
      sma200: m.sma200 ?? sf?.sma200 ?? null,
      pe: m.pe ?? sf?.pe ?? null,
      trailingPE: m.trailingPE ?? sf?.trailingPE ?? null,
      forwardPE: m.forwardPE ?? sf?.forwardPE ?? null,
      avgPe: m.avgPe ?? sf?.avgPe ?? null,
      medianPe: m.medianPe ?? sf?.medianPe ?? null,
      peHistory: m.peHistory.length > 0 ? m.peHistory : sf?.peHistory || [],
      analystTargetPrice: m.analystTargetPrice ?? sf?.analystTargetPrice ?? null,
      analystTargetLow: m.analystTargetLow ?? sf?.analystTargetLow ?? null,
      analystTargetHigh: m.analystTargetHigh ?? sf?.analystTargetHigh ?? null,
      analystTargetMedian: m.analystTargetMedian ?? sf?.analystTargetMedian ?? null,
      analystCount: m.analystCount ?? sf?.analystCount ?? null,
      recommendationKey: m.recommendationKey ?? sf?.recommendationKey ?? null,
      netDebt: m.netDebt ?? sf?.netDebt ?? null,
      totalDebt: m.totalDebt ?? sf?.totalDebt ?? null,
      totalCash: m.totalCash ?? sf?.totalCash ?? null,
      ebitda: m.ebitda ?? sf?.ebitda ?? null,
      debtToEbitda: m.debtToEbitda ?? sf?.debtToEbitda ?? null,
      netDebtToEbitda: m.netDebtToEbitda ?? sf?.netDebtToEbitda ?? null,
      financialCurrency: m.financialCurrency ?? sf?.financialCurrency ?? null,
      sector: m.sector ?? sf?.sector ?? dirSector ?? null,
    };
  });

  const missing = unique.filter((s) => !metrics[s]);
  const nordic = nordicPreload || (missing.length > 0 ? await loadNordicQuotes(forceLive).catch(() => null) : null);
  if (missing.length > 0 && Object.keys(metrics).length === 0 && (snapshot?.updatedAt || nordic?.updatedAt)) {
    fetchedAt = snapshot?.updatedAt || nordic?.updatedAt || fetchedAt;
  }

  await Promise.all(
    missing.map(async (sym) => {
      const snapSym = resolveSnapshotSymbol(sym);
      const nordicHit = resolveNordicEntry(sym, nordic) || resolveNordicEntry(snapSym, nordic);
      const sf =
        snapshot?.fundamentals?.[snapSym] ||
        (nordicHit ? snapshot?.fundamentals?.[nordicHit.resolvedSym] : undefined);
      const snapQ =
        snapshot?.quotes?.[snapSym] ||
        (nordicHit ? snapshot?.quotes?.[nordicHit.resolvedSym] : undefined) ||
        (nordicHit ? buildQuoteFromNordicEntry(sym, nordicHit.entry) : null);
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
          sector: sf?.sector ?? nordicHit?.entry?.sec ?? getDirectorySector(sym) ?? null,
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
          sector: sf?.sector ?? nordicHit?.entry?.sec ?? getDirectorySector(sym) ?? null,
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
          sector: getDirectorySector(sym) ?? null,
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

function formatDailyChartDate(tsMs: number, range: ChartRange): string {
  return new Date(tsMs).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(range === '1y' || range === '5y' ? { year: '2-digit' } : {}),
    timeZone: 'UTC',
  });
}

function buildChartFromSnapshotFile(file: SnapshotChartFile, range: ChartRange): MarketChartData {
  const allRaw = file.rows.map(([isoDate, open, high, low, close, volume]) => {
    const tsMs = Date.parse(`${isoDate}T00:00:00Z`);
    return {
      timestamp: tsMs,
      isoDate,
      date: formatDailyChartDate(tsMs, range),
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

interface DirectDailyRowsCacheEntry {
  meta: {
    symbol: string;
    name: string;
    currency: string;
    exchange: string;
    price: number;
    marketState?: string;
  };
  allRaw: Array<{
    timestamp: number;
    isoDate: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }>;
  expiresAt: number;
}

const directDailyRowsCache = new Map<string, DirectDailyRowsCacheEntry>();

function parseYahooDailyPayload(
  json: any,
  symbol: string
): Omit<DirectDailyRowsCacheEntry, 'expiresAt'> | null {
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

  const allRaw: DirectDailyRowsCacheEntry['allRaw'] = [];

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

    allRaw.push({
      timestamp: tsMs,
      isoDate,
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

  return {
    meta: {
      symbol: meta.symbol || symbol,
      name: meta.longName || meta.shortName || symbol,
      currency: normalizeCurrency(meta.currency, meta.symbol || symbol),
      exchange: meta.fullExchangeName || meta.exchangeName || '',
      price,
      marketState: meta.marketState,
    },
    allRaw,
  };
}

async function fetchRealYahooChartDirect(
  symbol: string,
  range: ChartRange,
  forceRefresh = false
): Promise<MarketChartData | null> {
  const key = symbol.trim().toUpperCase();
  const now = Date.now();
  const cached = !forceRefresh ? directDailyRowsCache.get(key) : undefined;
  let parsed: Omit<DirectDailyRowsCacheEntry, 'expiresAt'> | null =
    cached && cached.expiresAt > now ? cached : null;

  if (!parsed) {
    // Always fetch 5y at 1d (day resolution) so 1M, 3M, 6M, 1Y, and 5Y slice cleanly from daily bars
    const yahooUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5y&interval=1d&includePrePost=false`;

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
      parsed = parseYahooDailyPayload(json, symbol);
      if (!parsed) return null;
      directDailyRowsCache.set(key, {
        ...parsed,
        expiresAt: now + CHART_CACHE_TTL_MS,
      });
    } catch {
      return null;
    }
  }

  return buildChartFromRawRows(
    parsed.meta,
    parsed.allRaw.map((row) => ({
      ...row,
      date: formatDailyChartDate(Date.parse(`${row.isoDate}T00:00:00Z`), range),
    })),
    range
  );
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
  const directReal = await fetchRealYahooChartDirect(sym, range, forceRefresh);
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

  // If symbol was an ETF ISIN mapped in nordic-quotes.json or mutual fund ISIN without direct chart, resolve underlying ticker/name
  const nordic = await loadNordicQuotes().catch(() => null);
  const nordicHit = resolveNordicEntry(trimmed, nordic) || resolveNordicEntry(upper, nordic);
  if (nordicHit && nordicHit.resolvedSym !== upper) {
    const isinChart = await fetchChartByResolvedSymbol(nordicHit.resolvedSym, range, forceRefresh);
    if (isinChart && isinChart.points.length > 0) {
      clientChartCache.set(cacheKey, { data: isinChart, expiresAt: now + CHART_CACHE_TTL_MS });
      return isinChart;
    }
  }

  // If the symbol was actually a company name, unmapped symbol, or Nordic mutual fund ISIN, try searching for a valid chart ticker
  if (!aliasResolved || upper === trimmed.toUpperCase() || nordicHit?.entry?.n) {
    try {
      const hits = await searchMarketTickers(nordicHit?.entry?.n || trimmed);
      const preferred =
        hits.find((h) => h.type === 'EQUITY' || h.type === 'ETF' || (h.type === 'MUTUALFUND' && h.symbol.toUpperCase() !== upper)) ||
        hits[0];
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
  const nordicQuote = nordicHit ? buildQuoteFromNordicEntry(upper, nordicHit.entry) : null;
  const baseQ = cachedQuote || nordicQuote || generateFallbackQuote(upper);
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

  const [snapshot, directory, nordic] = await Promise.all([
    loadSnapshotIndex().catch(() => null),
    loadSnapshotDirectory().catch(() => null),
    loadNordicQuotes().catch(() => null),
  ]);
  const source: Record<string, { name: string; exchange: string }> = snapshot?.quotes || BASELINE_PRICES;
  const scored: Array<{ score: number; result: TickerSearchResult }> = [];
  const bestScores = new Map<string, number>();

  const qClean = cleanSearchText(trimmed);
  const qCore = getSearchCore(qClean) || qClean;
  const qCompactCore = qCore.replace(/\s+/g, '');
  const qTokens = qClean.split(' ').filter(Boolean);
  const qCoreTokens = qCore.split(' ').filter(Boolean);

  const enrichWithNordic = (res: TickerSearchResult): TickerSearchResult => {
    const nq = nordic?.quotes?.[res.symbol.toUpperCase()];
    if (!nq) return res;
    return {
      ...res,
      fee: typeof res.fee === 'number' ? res.fee : typeof nq.ter === 'number' ? nq.ter : undefined,
      isin: res.isin || nq.isin || undefined,
      currency: res.currency || nq.cur || undefined,
    };
  };

  const pushScored = (score: number, result: TickerSearchResult) => {
    if (score <= 0) return;
    const symKey = result.symbol.toUpperCase();
    const prevScore = bestScores.get(symKey);
    if (prevScore !== undefined && score <= prevScore) return;
    bestScores.set(symKey, score);
    const existingIdx = scored.findIndex((s) => s.result.symbol.toUpperCase() === symKey);
    const enriched = enrichWithNordic(result);
    if (existingIdx >= 0) {
      scored[existingIdx] = { score, result: enriched };
    } else {
      scored.push({ score, result: enriched });
    }
  };

  const scoreCandidate = (
    symUpper: string,
    isinUpper: string,
    cleanName: string,
    coreName: string,
    compactCore: string,
    nameTokens: string[],
    otc: boolean
  ): number => {
    let score = 0;
    if (symUpper === qUpper || symUpper === hyphenUpper || (isinUpper && isinUpper === qUpper)) {
      score = 1000;
    } else if (symUpper.startsWith(`${qUpper}.`) || symUpper.startsWith(`${qUpper}-`)) {
      score = 920;
    } else if (
      symUpper.startsWith(qUpper) ||
      (isinUpper && qUpper.length >= 4 && isinUpper.startsWith(qUpper))
    ) {
      score = 840;
    } else if (qClean && (cleanName === qClean || (qCore && coreName === qCore))) {
      score = 930;
    } else if (qClean && (cleanName.startsWith(qClean) || (qCore && coreName.startsWith(qCore)))) {
      score = 820;
    } else if (
      qClean &&
      (cleanName.includes(` ${qClean}`) || (qCore.length >= 3 && coreName.includes(` ${qCore}`)))
    ) {
      score = 690;
    } else if (qClean && (cleanName.includes(qClean) || (qCore.length >= 3 && coreName.includes(qCore)))) {
      score = 590;
    } else if (qCompactCore.length >= 4 && compactCore.includes(qCompactCore)) {
      score = 560;
    } else if (
      qCoreTokens.length > 1 &&
      qCoreTokens.every((t) => coreName.includes(t) || symUpper.toLowerCase().includes(t))
    ) {
      score = 540;
    } else if (
      qCompactCore.length >= 5 &&
      compactCore.length >= 5 &&
      Math.abs(compactCore.length - qCompactCore.length) <= 2 &&
      (compactCore[0] === qCompactCore[0] ||
        compactCore[compactCore.length - 1] === qCompactCore[qCompactCore.length - 1])
    ) {
      const dist = boundedLevenshtein(qCompactCore, compactCore, 2);
      if (dist <= 2) {
        score = 900 - dist * 60;
      }
    } else if (
      qTokens.length > 1 &&
      qTokens.every(
        (t) =>
          cleanName.includes(t) ||
          symUpper.toLowerCase().includes(t) ||
          (t.length >= 5 &&
            nameTokens.some(
              (nt) =>
                nt.length >= 5 &&
                Math.abs(nt.length - t.length) <= 1 &&
                nt[0] === t[0] &&
                boundedLevenshtein(t, nt, 1) <= 1
            ))
      )
    ) {
      score = 480;
    } else if (qClean.length >= 3 && symUpper.includes(qUpper)) {
      score = 420;
    }

    if (score <= 0) return 0;
    if (otc) score -= 240;
    return score;
  };

  if (aliasMatch) {
    const info = source[aliasMatch] || BASELINE_PRICES[aliasMatch];
    const dir = snapshotDirectoryMap?.get(aliasMatch);
    pushScored(1050, {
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
      isin: typeof dir?.[4] === 'string' && dir[4] ? dir[4] : undefined,
      fee: typeof dir?.[5] === 'number' ? dir[5] : undefined,
    });
  }

  // Exact ISIN shortcut in static directory
  const isinDirHit = snapshotDirectoryByIsin?.get(qUpper);
  if (isinDirHit) {
    pushScored(990, {
      symbol: isinDirHit[0],
      name: isinDirHit[1],
      exchange: isinDirHit[2],
      type: directoryTypeToQuoteType(isinDirHit[3]),
      isin: isinDirHit[4] || undefined,
      fee: typeof isinDirHit[5] === 'number' ? isinDirHit[5] : undefined,
    });
  }

  Object.entries(source).forEach(([symbol, info]) => {
    const symUpper = symbol.toUpperCase();
    const displayName = CANONICAL_STOCK_NAMES[symUpper] || info.name;
    const cleanName = cleanSearchText(displayName);
    const coreName = getSearchCore(cleanName) || cleanName;
    const score = scoreCandidate(
      symUpper,
      '',
      cleanName,
      coreName,
      coreName.replace(/\s+/g, ''),
      cleanName.split(' ').filter(Boolean),
      isOtcListing(symUpper, info.exchange || '')
    );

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

  // Search full precomputed 28,000+ global stock, ETF, Avanza & Nordnet directory (works offline on GitHub Pages)
  const dirItems = precomputedDirectoryCache;
  if (dirItems && dirItems.length > 0) {
    for (let i = 0; i < dirItems.length; i++) {
      const item = dirItems[i];
      const score = scoreCandidate(
        item.symbol,
        item.isin,
        item.cleanName,
        item.coreName,
        item.compactCore,
        item.nameTokens,
        item.otc
      );
      if (score > 0) {
        pushScored(score, {
          symbol: item.symbol,
          name: CANONICAL_STOCK_NAMES[item.symbol] || item.name,
          exchange: item.exchange,
          type: item.quoteType,
          isin: item.isin || undefined,
          fee: item.fee,
        });
      }
    }
  } else if (directory && directory.length > 0) {
    for (let i = 0; i < directory.length; i++) {
      const [symbol, name, exchange, typeCode, rawIsin, rawFee] = directory[i];
      const symUpper = symbol.toUpperCase();
      const isinUpper = typeof rawIsin === 'string' ? rawIsin.toUpperCase() : '';
      const cleanName = cleanSearchText(name);
      const coreName = getSearchCore(cleanName) || cleanName;
      const score = scoreCandidate(
        symUpper,
        isinUpper,
        cleanName,
        coreName,
        coreName.replace(/\s+/g, ''),
        cleanName.split(' ').filter(Boolean),
        isOtcListing(symUpper, exchange || '')
      );
      if (score > 0) {
        pushScored(score, {
          symbol,
          name,
          exchange,
          type: directoryTypeToQuoteType(typeCode),
          isin: isinUpper || undefined,
          fee: typeof rawFee === 'number' ? rawFee : undefined,
        });
      }
    }
  }

  // Check static alias table in case symbol wasn't in source map
  Object.entries(COMPANY_NAME_ALIASES).forEach(([alias, sym]) => {
    const cleanAlias = cleanSearchText(alias);
    if ((cleanAlias.includes(qClean) || (qClean.length >= 4 && qClean.includes(cleanAlias))) && !bestScores.has(sym.toUpperCase())) {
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
          isin: typeof dir?.[4] === 'string' && dir[4] ? dir[4] : undefined,
          fee: typeof dir?.[5] === 'number' ? dir[5] : undefined,
        });
      }
    }
  });

  return scored
    .sort((a, b) => b.score - a.score || a.result.name.length - b.result.name.length)
    .slice(0, 12)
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

export type SmaCrossSignalType = 'GOLDEN' | 'DEATH';

export interface SmaCrossSignal {
  symbol: string;
  signal: SmaCrossSignalType;
  price: number | null;
  sma50: number;
  sma200: number;
  spreadPercent: number;
  crossIsoDate: string | null;
  tradingDaysAgo: number | null;
  calendarDaysAgo: number | null;
  latestIsoDate: string | null;
}

export async function fetchSmaCrossSignals(
  symbols: string[],
  forceRefresh = false
): Promise<Record<string, SmaCrossSignal>> {
  const unique = Array.from(new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean)));
  if (unique.length === 0) return {};

  const signals: Record<string, SmaCrossSignal> = {};
  const missingForFallback: string[] = [];

  const batchSize = 5;
  for (let i = 0; i < unique.length; i += batchSize) {
    const batch = unique.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (sym) => {
        try {
          const chart = await fetchMarketChart(sym, '1y', forceRefresh);
          const pts = chart?.points || [];
          const validPts = pts
            .map((p, idx) => ({ p, idx }))
            .filter(({ p }) => typeof p.sma50 === 'number' && typeof p.sma200 === 'number');

          if (validPts.length === 0) {
            missingForFallback.push(sym);
            return;
          }

          const latestEntry = validPts[validPts.length - 1];
          const latestSma50 = latestEntry.p.sma50!;
          const latestSma200 = latestEntry.p.sma200!;

          if (latestSma50 === latestSma200 || latestSma200 <= 0) {
            return;
          }

          const currentSignal: SmaCrossSignalType = latestSma50 > latestSma200 ? 'GOLDEN' : 'DEATH';

          let lastCross: {
            type: SmaCrossSignalType;
            idx: number;
            isoDate: string;
            timestamp: number;
          } | null = null;

          for (let j = 1; j < validPts.length; j++) {
            const prev = validPts[j - 1].p;
            const curr = validPts[j].p;
            const prev50 = prev.sma50!;
            const prev200 = prev.sma200!;
            const curr50 = curr.sma50!;
            const curr200 = curr.sma200!;

            if (prev50 <= prev200 && curr50 > curr200) {
              lastCross = {
                type: 'GOLDEN',
                idx: validPts[j].idx,
                isoDate: curr.isoDate,
                timestamp: curr.timestamp,
              };
            } else if (prev50 >= prev200 && curr50 < curr200) {
              lastCross = {
                type: 'DEATH',
                idx: validPts[j].idx,
                isoDate: curr.isoDate,
                timestamp: curr.timestamp,
              };
            }
          }

          const matchedCross = lastCross && lastCross.type === currentSignal ? lastCross : null;
          const tradingDaysAgo = matchedCross ? pts.length - 1 - matchedCross.idx : null;
          const calendarDaysAgo = matchedCross
            ? Math.max(0, Math.round((latestEntry.p.timestamp - matchedCross.timestamp) / 86400000))
            : null;
          const spreadPercent = ((latestSma50 - latestSma200) / latestSma200) * 100;

          signals[sym] = {
            symbol: sym,
            signal: currentSignal,
            price: typeof chart.price === 'number' && chart.price > 0 ? chart.price : latestEntry.p.close,
            sma50: latestSma50,
            sma200: latestSma200,
            spreadPercent,
            crossIsoDate: matchedCross?.isoDate ?? null,
            tradingDaysAgo,
            calendarDaysAgo,
            latestIsoDate: latestEntry.p.isoDate || null,
          };
        } catch {
          missingForFallback.push(sym);
        }
      })
    );
  }

  if (missingForFallback.length > 0) {
    try {
      const { metrics } = await fetchWatchlistMetrics(missingForFallback, {
        forceLive: forceRefresh,
      });
      for (const sym of missingForFallback) {
        const m = metrics[sym];
        if (m && typeof m.sma50 === 'number' && typeof m.sma200 === 'number' && m.sma200 > 0 && m.sma50 !== m.sma200) {
          signals[sym] = {
            symbol: sym,
            signal: m.sma50 > m.sma200 ? 'GOLDEN' : 'DEATH',
            price: typeof m.price === 'number' && m.price > 0 ? m.price : null,
            sma50: m.sma50,
            sma200: m.sma200,
            spreadPercent: ((m.sma50 - m.sma200) / m.sma200) * 100,
            crossIsoDate: null,
            tradingDaysAgo: null,
            calendarDaysAgo: null,
            latestIsoDate: null,
          };
        }
      }
    } catch {
      // Non-fatal fallback failure
    }
  }

  return signals;
}

const FUND_METRICS_CACHE_TTL_MS = 10 * 60 * 1000;
const fundMetricsClientCache = new Map<string, { data: FundAnalysisMetric; expiresAt: number }>();

export async function fetchFundAnalysisMetrics(
  symbols: string[],
  forceLive = false
): Promise<Record<string, FundAnalysisMetric>> {
  const unique = Array.from(
    new Set(
      symbols
        .map((s) => String(s || '').trim().toUpperCase())
        .filter(Boolean)
    )
  );
  if (unique.length === 0) return {};

  const now = Date.now();
  const out: Record<string, FundAnalysisMetric> = {};
  const needed: string[] = [];

  for (const sym of unique) {
    if (!forceLive) {
      const hit = fundMetricsClientCache.get(sym);
      if (hit && hit.expiresAt > now) {
        out[sym] = hit.data;
        continue;
      }
    }
    needed.push(sym);
  }

  if (needed.length === 0) return out;

  const isGitHubPages =
    typeof window !== 'undefined' && window.location.hostname.includes('github.io');

  if (!isGitHubPages) {
    try {
      const qs = new URLSearchParams({ symbols: needed.join(',') });
      if (forceLive) qs.set('fresh', '1');
      const res = await fetch(`/api/market/fund-metrics?${qs.toString()}`, {
        cache: forceLive ? 'no-store' : 'default',
      });
      if (res.ok) {
        const data = (await res.json()) as { metrics?: Record<string, FundAnalysisMetric> };
        if (data?.metrics) {
          Object.entries(data.metrics).forEach(([k, v]) => {
            if (v) out[k.toUpperCase()] = v;
          });
        }
      }
    } catch {
      // Fall through to snapshot enrichment
    }
  }

  const [nordic, snapshot] = await Promise.all([
    loadNordicQuotes(forceLive).catch(() => null),
    loadSnapshotIndex(forceLive).catch(() => null),
  ]);

  await Promise.all(
    needed.map(async (sym) => {
      const snapSym = resolveSnapshotSymbol(sym);
      const nordicHit = resolveNordicEntry(sym, nordic) || resolveNordicEntry(snapSym, nordic);
      const ne = nordicHit?.entry;
      const sf =
        snapshot?.fundamentals?.[snapSym] ||
        (nordicHit ? snapshot?.fundamentals?.[nordicHit.resolvedSym] : undefined);
      const prev = out[sym];

      let rating = prev?.rating ?? (typeof ne?.rat === 'number' ? ne.rat : null) ?? sf?.fundRating ?? null;
      let risk = prev?.risk ?? (typeof ne?.rsk === 'number' ? ne.rsk : null) ?? sf?.fundRisk ?? null;
      let expenseRatio =
        prev?.expenseRatio ??
        (typeof ne?.ter === 'number' ? ne.ter : null) ??
        sf?.fundExpenseRatio ??
        lookupPresetExpenseRatio(sym) ??
        null;
      let stdDev = prev?.stdDev ?? (typeof ne?.std === 'number' ? ne.std : null) ?? sf?.fundStdDev ?? null;
      let sharpeRatio =
        prev?.sharpeRatio ?? (typeof ne?.shp === 'number' ? ne.shp : null) ?? sf?.fundSharpe ?? null;
      let return1y = prev?.return1y ?? (typeof ne?.r1y === 'number' ? ne.r1y : null) ?? sf?.fundReturn1y ?? null;
      const beta3y = prev?.beta3y ?? sf?.fundBeta ?? null;
      const alpha3y = prev?.alpha3y ?? null;
      const category = prev?.category ?? null;
      let source: FundAnalysisMetric['source'] = prev?.source || (ne || sf ? 'snapshot' : 'derived');

      // If price-based volatility/Sharpe/1Y return are still missing, compute from real 1Y chart closes
      if (stdDev === null || sharpeRatio === null || return1y === null) {
        const chart = await fetchMarketChart(sym, '1y', forceLive).catch(() => null);
        if (chart && !chart.isFallback && chart.points.length >= 30) {
          const closes = chart.points
            .map((p) => p.close)
            .filter((c) => typeof c === 'number' && Number.isFinite(c) && c > 0);
          if (closes.length >= 30) {
            const first = closes[0];
            const last = closes[closes.length - 1];
            const rets: number[] = [];
            for (let i = 1; i < closes.length; i++) {
              rets.push((closes[i] - closes[i - 1]) / closes[i - 1]);
            }
            const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
            const variance =
              rets.length > 1
                ? rets.reduce((a, r) => a + (r - mean) ** 2, 0) / (rets.length - 1)
                : 0;
            const annVol = Math.sqrt(variance) * Math.sqrt(252) * 100;
            const totalRetPct = ((last - first) / first) * 100;
            if (return1y === null) return1y = Number(totalRetPct.toFixed(2));
            if (stdDev === null && annVol > 0) stdDev = Number(annVol.toFixed(2));
            if (sharpeRatio === null && annVol > 0) {
              const annRet = mean * 252 * 100;
              sharpeRatio = Number(((annRet - 3) / annVol).toFixed(2));
            }
            // Approximate SRRI 1-7 risk scale from annualized volatility when SRRI isn't published
            if (risk === null && annVol > 0) {
              risk =
                annVol < 0.5
                  ? 1
                  : annVol < 2
                    ? 2
                    : annVol < 5
                      ? 3
                      : annVol < 10
                        ? 4
                        : annVol < 15
                          ? 5
                          : annVol < 25
                            ? 6
                            : 7;
            }
            if (!prev && !ne && !sf) source = 'derived';
          }
        }
      }

      const metric: FundAnalysisMetric = {
        symbol: sym,
        rating,
        risk,
        expenseRatio,
        stdDev,
        sharpeRatio,
        return1y,
        beta3y,
        alpha3y,
        category,
        source,
      };
      out[sym] = metric;
      fundMetricsClientCache.set(sym, { data: metric, expiresAt: now + FUND_METRICS_CACHE_TTL_MS });
    })
  );

  return out;
}


