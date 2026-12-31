import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

interface QuoteCacheEntry {
  data: MarketQuoteResponse;
  expiresAt: number;
}

interface ChartCacheEntry {
  data: MarketChartResponse;
  expiresAt: number;
}

interface FxCacheEntry {
  rateToSek: number;
  expiresAt: number;
}

interface SparkPoint {
  t: number;
  c: number;
}

interface MarketQuoteResponse {
  symbol: string;
  name: string;
  currency: string;
  exchange: string;
  price: number;
  previousClose: number;
  open: number;
  dayHigh: number;
  dayLow: number;
  volume: number;
  change: number;
  changePercent: number;
  marketTime: number;
  marketState: string;
  sparkline: SparkPoint[];
}

interface ChartPoint {
  timestamp: number;
  isoDate: string;
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  sma50: number | null;
  sma200: number | null;
  rsi14: number | null;
  macd: number | null;
  macdSignal: number | null;
  macdHist: number | null;
}

interface MarketChartResponse {
  symbol: string;
  name: string;
  currency: string;
  exchange: string;
  price: number;
  previousClose: number;
  change: number;
  changePercent: number;
  range: string;
  latestSma50: number | null;
  latestSma200: number | null;
  latestRsi14: number | null;
  latestMacd: number | null;
  latestMacdSignal: number | null;
  latestMacdHist: number | null;
  points: ChartPoint[];
}

const quoteCache = new Map<string, QuoteCacheEntry>();
const chartCache = new Map<string, ChartCacheEntry>();
const fxCache = new Map<string, FxCacheEntry>();

const SYMBOL_REGEX = /^[A-Za-z0-9.^=-]{1,20}$/;
const CURRENCY_REGEX = /^[A-Z]{3}$/;

interface RangeFetchConfig {
  fetchRange: string;
  interval: string;
  windowMs: number;
}

const RANGE_CONFIGS: Record<string, RangeFetchConfig> = {
  '1d': { fetchRange: '5d', interval: '5m', windowMs: 24 * 60 * 60 * 1000 },
  '5d': { fetchRange: '1mo', interval: '15m', windowMs: 6 * 24 * 60 * 60 * 1000 },
  '1mo': { fetchRange: '2y', interval: '1d', windowMs: 32 * 24 * 60 * 60 * 1000 },
  '3mo': { fetchRange: '2y', interval: '1d', windowMs: 93 * 24 * 60 * 60 * 1000 },
  '6mo': { fetchRange: '2y', interval: '1d', windowMs: 186 * 24 * 60 * 60 * 1000 },
  '1y': { fetchRange: '2y', interval: '1d', windowMs: 368 * 24 * 60 * 60 * 1000 },
  '5y': { fetchRange: '5y', interval: '1d', windowMs: 5 * 366 * 24 * 60 * 60 * 1000 },
};

const YAHOO_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'application/json',
};

const SERVER_SYMBOL_ALIASES: Record<string, string> = {
  VOLVOCARS: 'VOLCAR-B.ST',
  VOLVOCAR: 'VOLCAR-B.ST',
  NOVONORDISK: 'NOVO-B.CO',
  INVESTORAB: 'INVE-B.ST',
  HANDELSBANKEN: 'SHB-A.ST',
  SWEDBANK: 'SWED-A.ST',
  ASTRAZENECA: 'AZN.ST',
  ASTRAZENCA: 'AZN.ST',
  EURONEXT: 'ENX.PA',
  EURONEXTNV: 'ENX.PA',
  GBSE: 'GBSE.MI',
  JE00B8DFY052: 'GBSE.MI',
  WISDOMTREEPHYSICALGOLD: 'GBSE.MI',
  WISDOMTREEPHYSICALGOLDEURDAILYHEDGED: 'GBSE.MI',
  XACTHDIV: 'XACTHDIV.ST',
  SE0009778954: 'XACTHDIV.ST',
  XACTNORDENHOGUTDELANDE: 'XACTHDIV.ST',
  XACTNORDICHIGHDIVIDEND: 'XACTHDIV.ST',
  XACTNORDICHIGHDIVIDENDLOWVOLATILITY: 'XACTHDIV.ST',
};

const SERVER_CANONICAL_NAMES: Record<string, string> = {
  'ENX.PA': 'Euronext N.V.',
  'AZN.ST': 'AstraZeneca PLC',
  'AZN.L': 'AstraZeneca PLC',
  AZN: 'AstraZeneca PLC',
  'GBSE.MI': 'WisdomTree Physical Gold - EUR Daily Hedged',
  'GBSE.PA': 'WisdomTree Physical Gold - EUR Daily Hedged',
  'XACTHDIV.ST': 'XACT Norden Högutdelande (UCITS ETF)',
};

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

function isOtcExchange(symbolUpper: string, exchange: string): boolean {
  const ex = exchange.toUpperCase();
  if (/\b(OTC|PNK|PINK|GREY|OQB|OBB)\b|OTC MARKETS|OTHER OTC/.test(ex)) return true;
  if (!ex && /^[A-Z]{4}[FY]$/.test(symbolUpper)) return true;
  return false;
}

interface ParsedSearchQuery {
  qUpper: string;
  hyphenUpper: string;
  qClean: string;
  qCore: string;
  qCompact: string;
  qCompactCore: string;
  qTokens: string[];
  qCoreTokens: string[];
}

function parseSearchQuery(query: string): ParsedSearchQuery {
  const trimmed = query.trim();
  const qUpper = trimmed.toUpperCase();
  const dotClass = qUpper.match(/^([A-Z]{1,5})\.([AB])$/);
  const hyphenUpper = dotClass ? `${dotClass[1]}-${dotClass[2]}` : qUpper;
  const qClean = cleanSearchText(trimmed);
  const qCore = getSearchCore(qClean) || qClean;
  const qCompact = qClean.replace(/\s+/g, '');
  const qCompactCore = qCore.replace(/\s+/g, '');
  const qTokens = qClean.split(' ').filter(Boolean);
  const qCoreTokens = qCore.split(' ').filter(Boolean);
  return { qUpper, hyphenUpper, qClean, qCore, qCompact, qCompactCore, qTokens, qCoreTokens };
}

interface IndexedInstrument {
  symbol: string;
  name: string;
  exchange: string;
  type: string;
  isin?: string;
  fee?: number;
  currency?: string;
  cleanName: string;
  coreName: string;
  compactCore: string;
  nameTokens: string[];
  otc: boolean;
}

function scoreIndexedInstrument(pq: ParsedSearchQuery, item: IndexedInstrument): number {
  const symUpper = item.symbol;
  const isinUpper = item.isin || '';
  let score = 0;

  if (symUpper === pq.qUpper || symUpper === pq.hyphenUpper || (isinUpper && isinUpper === pq.qUpper)) {
    score = 1000;
  } else if (symUpper.startsWith(`${pq.qUpper}.`) || symUpper.startsWith(`${pq.qUpper}-`)) {
    score = 920;
  } else if (
    symUpper.startsWith(pq.qUpper) ||
    (isinUpper && pq.qUpper.length >= 4 && isinUpper.startsWith(pq.qUpper))
  ) {
    score = 840;
  } else if (pq.qClean && (item.cleanName === pq.qClean || (pq.qCore && item.coreName === pq.qCore))) {
    score = 930;
  } else if (pq.qClean && (item.cleanName.startsWith(pq.qClean) || (pq.qCore && item.coreName.startsWith(pq.qCore)))) {
    score = 820;
  } else if (
    pq.qClean &&
    (item.cleanName.includes(` ${pq.qClean}`) || (pq.qCore.length >= 3 && item.coreName.includes(` ${pq.qCore}`)))
  ) {
    score = 690;
  } else if (pq.qClean && (item.cleanName.includes(pq.qClean) || (pq.qCore.length >= 3 && item.coreName.includes(pq.qCore)))) {
    score = 590;
  } else if (pq.qCompactCore.length >= 4 && item.compactCore.includes(pq.qCompactCore)) {
    score = 560;
  } else if (
    pq.qCoreTokens.length > 1 &&
    pq.qCoreTokens.every((t) => item.coreName.includes(t) || symUpper.toLowerCase().includes(t))
  ) {
    score = 540;
  } else if (
    pq.qCompactCore.length >= 5 &&
    item.compactCore.length >= 5 &&
    Math.abs(item.compactCore.length - pq.qCompactCore.length) <= 2 &&
    (item.compactCore[0] === pq.qCompactCore[0] ||
      item.compactCore[item.compactCore.length - 1] === pq.qCompactCore[pq.qCompactCore.length - 1])
  ) {
    const dist = boundedLevenshtein(pq.qCompactCore, item.compactCore, 2);
    if (dist <= 2) {
      score = 900 - dist * 60;
    }
  } else if (
    pq.qTokens.length > 1 &&
    pq.qTokens.every(
      (t) =>
        item.cleanName.includes(t) ||
        symUpper.toLowerCase().includes(t) ||
        (t.length >= 5 &&
          item.nameTokens.some(
            (nt) =>
              nt.length >= 5 &&
              Math.abs(nt.length - t.length) <= 1 &&
              nt[0] === t[0] &&
              boundedLevenshtein(t, nt, 1) <= 1
          ))
    )
  ) {
    score = 480;
  } else if (pq.qClean.length >= 3 && symUpper.includes(pq.qUpper)) {
    score = 420;
  }

  if (score <= 0) return 0;
  if (item.otc) score -= 240;
  return score;
}

interface NordicBundleEntry {
  n: string;
  p: number | null;
  c: number;
  cur: string;
  ter: number | null;
  t: 'M' | 'F' | 'E';
  ex: string;
  isin?: string;
  rat?: number | null;
  rsk?: number | null;
  std?: number | null;
  shp?: number | null;
  r1y?: number | null;
}

interface NordicBundleStore {
  quotes: Record<string, NordicBundleEntry>;
  byIsin: Record<string, string>;
  entries: Array<[string, NordicBundleEntry]>;
  indexed: IndexedInstrument[];
  loadedAt: number;
}

let nordicBundleCache: NordicBundleStore | null = null;
let globalDirCache: { items: IndexedInstrument[]; loadedAt: number } | null = null;

function dirTypeCodeToQuoteType(code?: string): string {
  if (code === 'M') return 'MUTUALFUND';
  if (code === 'F') return 'ETF';
  if (code === 'I') return 'INDEX';
  if (code === 'C') return 'CRYPTOCURRENCY';
  return 'EQUITY';
}

function buildIndexedInstrument(
  symbol: string,
  name: string,
  exchange: string,
  type: string,
  isin?: string,
  fee?: number,
  currency?: string
): IndexedInstrument {
  const symUpper = symbol.toUpperCase();
  const cleanName = cleanSearchText(name);
  const coreName = getSearchCore(cleanName) || cleanName;
  return {
    symbol: symUpper,
    name: name || symUpper,
    exchange,
    type,
    isin: isin ? isin.toUpperCase() : undefined,
    fee,
    currency,
    cleanName,
    coreName,
    compactCore: coreName.replace(/\s+/g, ''),
    nameTokens: cleanName.split(' ').filter(Boolean),
    otc: isOtcExchange(symUpper, exchange),
  };
}

function getNordicBundle(): NordicBundleStore {
  const now = Date.now();
  if (nordicBundleCache && now - nordicBundleCache.loadedAt < 5 * 60 * 1000) {
    return nordicBundleCache;
  }
  try {
    const filePath = path.resolve(__dirname, 'public', 'market-snapshot', 'nordic-quotes.json');
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      const quotes = (parsed?.quotes || {}) as Record<string, NordicBundleEntry>;
      const byIsin = (parsed?.byIsin || {}) as Record<string, string>;
      const entries = Object.entries(quotes);
      const indexed = entries.map(([sym, e]) =>
        buildIndexedInstrument(
          sym,
          e.n || sym,
          e.ex || (e.t === 'M' ? 'Avanza / Nordnet SE' : e.t === 'E' ? 'Nordnet' : 'Nordic ETF'),
          dirTypeCodeToQuoteType(e.t),
          e.isin,
          typeof e.ter === 'number' ? e.ter : undefined,
          e.cur || undefined
        )
      );
      nordicBundleCache = { quotes, byIsin, entries, indexed, loadedAt: now };
      return nordicBundleCache;
    }
  } catch {
    // Non-fatal fallback
  }
  nordicBundleCache = { quotes: {}, byIsin: {}, entries: [], indexed: [], loadedAt: now };
  return nordicBundleCache;
}

function getGlobalDirectory(): IndexedInstrument[] {
  const now = Date.now();
  if (globalDirCache && now - globalDirCache.loadedAt < 5 * 60 * 1000) {
    return globalDirCache.items;
  }
  try {
    const dirPath = path.resolve(__dirname, 'public', 'market-snapshot', 'directory.json');
    if (fs.existsSync(dirPath)) {
      const parsed = JSON.parse(fs.readFileSync(dirPath, 'utf8'));
      if (Array.isArray(parsed)) {
        const items: IndexedInstrument[] = [];
        for (let i = 0; i < parsed.length; i++) {
          const row = parsed[i];
          if (!Array.isArray(row) || !row[0]) continue;
          const sym = String(row[0]).trim();
          const name = String(row[1] || sym).trim();
          const exchange = String(row[2] || '').trim();
          const type = dirTypeCodeToQuoteType(typeof row[3] === 'string' ? row[3] : 'E');
          const isin = typeof row[4] === 'string' && row[4].trim() ? row[4].trim() : undefined;
          const fee = typeof row[5] === 'number' ? row[5] : undefined;
          items.push(buildIndexedInstrument(sym, name, exchange, type, isin, fee));
        }
        globalDirCache = { items, loadedAt: now };
        return items;
      }
    }
  } catch {
    // Non-fatal fallback
  }
  globalDirCache = { items: [], loadedAt: now };
  return [];
}

function resolveNordicTarget(rawSym: string): { canonicalSym: string; entry: NordicBundleEntry | null } {
  const upper = rawSym.trim().toUpperCase();
  const bundle = getNordicBundle();
  if (bundle.quotes[upper]) {
    return { canonicalSym: upper, entry: bundle.quotes[upper] };
  }
  const byIsinSym = bundle.byIsin[upper];
  if (byIsinSym && bundle.quotes[byIsinSym]) {
    return { canonicalSym: byIsinSym, entry: bundle.quotes[byIsinSym] };
  }
  return { canonicalSym: upper, entry: null };
}

function buildNordicQuoteResponse(sym: string, entry: NordicBundleEntry): MarketQuoteResponse | null {
  if (typeof entry.p !== 'number' || !Number.isFinite(entry.p) || !(entry.p > 0)) return null;
  const price = Number(entry.p.toFixed(4));
  const chgPct = typeof entry.c === 'number' && Number.isFinite(entry.c) ? entry.c : 0;
  const prevClose = chgPct !== -100 ? Number((price / (1 + chgPct / 100)).toFixed(4)) : price;
  const change = Number((price - prevClose).toFixed(4));
  return {
    symbol: sym,
    name: entry.n || sym,
    currency: normalizeCurrency(entry.cur, sym),
    exchange: entry.ex || 'Avanza / Nordnet SE',
    price,
    previousClose: prevClose,
    open: price,
    dayHigh: price,
    dayLow: price,
    volume: 0,
    change,
    changePercent: Number(chgPct.toFixed(3)),
    marketTime: Date.now(),
    marketState: 'CLOSED',
    sparkline: [],
  };
}

function searchLocalCatalog(query: string, limit = 12): Array<{
  symbol: string;
  name: string;
  exchange: string;
  type: string;
  fee?: number;
  isin?: string;
  currency?: string;
  score: number;
}> {
  const pq = parseSearchQuery(query);
  if (!pq.qClean) return [];

  const bundle = getNordicBundle();
  const globalDir = getGlobalDirectory();
  const bestBySym = new Map<
    string,
    {
      symbol: string;
      name: string;
      exchange: string;
      type: string;
      fee?: number;
      isin?: string;
      currency?: string;
      score: number;
    }
  >();

  const consider = (item: IndexedInstrument) => {
    const score = scoreIndexedInstrument(pq, item);
    if (score <= 0) return;
    const prev = bestBySym.get(item.symbol);
    if (!prev || score > prev.score) {
      bestBySym.set(item.symbol, {
        symbol: item.symbol,
        name: item.name,
        exchange: item.exchange,
        type: item.type,
        fee: item.fee,
        isin: item.isin,
        currency: item.currency,
        score,
      });
    }
  };

  for (let i = 0; i < bundle.indexed.length; i++) consider(bundle.indexed[i]);
  for (let i = 0; i < globalDir.length; i++) consider(globalDir[i]);

  return Array.from(bestBySym.values())
    .sort((a, b) => b.score - a.score || a.name.length - b.name.length)
    .slice(0, limit);
}

function sanitizeSymbol(raw: string): string | null {
  const trimmed = raw.trim().toUpperCase();
  const compact = trimmed.replace(/[\s.,-]+/g, '');
  const nordicIsinMapped = getNordicBundle().byIsin[trimmed];
  const mapped =
    SERVER_SYMBOL_ALIASES[trimmed] ||
    SERVER_SYMBOL_ALIASES[compact] ||
    nordicIsinMapped ||
    trimmed;
  if (!SYMBOL_REGEX.test(mapped)) return null;
  return mapped;
}

function inferCurrencyFromSuffix(symbol?: string): string {
  const upper = (symbol || '').trim().toUpperCase();
  if (!upper) return 'USD';
  if (upper.endsWith('.ST')) return 'SEK';
  if (upper.endsWith('.OL')) return 'NOK';
  if (upper.endsWith('.CO')) return 'DKK';
  if (
    upper.endsWith('.HE') ||
    upper.endsWith('.DE') ||
    upper.endsWith('.F') ||
    upper.endsWith('.PA') ||
    upper.endsWith('.AS') ||
    upper.endsWith('.MI') ||
    upper.endsWith('.MC') ||
    upper.endsWith('.BR') ||
    upper.endsWith('.VI') ||
    upper.endsWith('.IR') ||
    upper.endsWith('.LS')
  ) {
    return 'EUR';
  }
  if (upper.endsWith('.L') || upper.endsWith('.IL')) return 'GBP';
  if (upper.endsWith('.TO') || upper.endsWith('.V') || upper.endsWith('.CN')) return 'CAD';
  if (upper.endsWith('.SW') || upper.endsWith('.S')) return 'CHF';
  if (upper.endsWith('.NS') || upper.endsWith('.BO')) return 'INR';
  if (upper.endsWith('.T')) return 'JPY';
  if (upper.endsWith('.HK')) return 'HKD';
  if (upper.endsWith('.AX')) return 'AUD';
  if (upper.endsWith('.SI')) return 'SGD';
  if (upper.endsWith('.KS') || upper.endsWith('.KQ')) return 'KRW';
  if (upper.endsWith('.TW') || upper.endsWith('.TWO')) return 'TWD';
  if (upper.endsWith('.SS') || upper.endsWith('.SZ')) return 'CNY';
  return 'USD';
}

function normalizeCurrency(raw: unknown, symbol?: string): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return inferCurrencyFromSuffix(symbol);
  if (s === 'GBp' || s === 'GBX') return 'GBP';
  return s.toUpperCase() || inferCurrencyFromSuffix(symbol);
}

function formatChartDate(unixSec: number, range: string): string {
  const d = new Date(unixSec * 1000);
  if (range === '1d') {
    return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
  }
  if (range === '5d') {
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(range === '1y' || range === '5y' ? { year: '2-digit' } : {}),
    timeZone: 'UTC',
  });
}

function computeTechnicalIndicators(closes: number[]): {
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

  // Standard 14-period Wilder's RSI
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

    rsi14[period] =
      avgLoss === 0
        ? 100
        : Number((100 - 100 / (1 + avgGain / avgLoss)).toFixed(2));

    for (let i = period + 1; i < n; i++) {
      const diff = closes[i] - closes[i - 1];
      const gain = diff > 0 ? diff : 0;
      const loss = diff < 0 ? Math.abs(diff) : 0;
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      rsi14[i] =
        avgLoss === 0
          ? 100
          : Number((100 - 100 / (1 + avgGain / avgLoss)).toFixed(2));
    }
  }

  // MACD (12, 26, 9)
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

  // Signal line (9-period EMA of MACD)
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
    const signalArr: Array<number | null> = new Array(n).fill(null);
    let prevSignal = sumSig / 9;
    signalArr[firstSigIdx] = prevSignal;
    macdSignal[firstSigIdx] = Number(prevSignal.toFixed(4));
    macdHist[firstSigIdx] = Number((rawMacd[firstSigIdx]! - prevSignal).toFixed(4));

    for (let idx = 9; idx < validMacdIndices.length; idx++) {
      const i = validMacdIndices[idx];
      const val = rawMacd[i]!;
      const sig = val * kSignal + prevSignal * (1 - kSignal);
      prevSignal = sig;
      signalArr[i] = sig;
      macdSignal[i] = Number(sig.toFixed(4));
      macdHist[i] = Number((val - sig).toFixed(4));
    }
  }

  return { sma50, sma200, rsi14, macd, macdSignal, macdHist };
}

async function fetchYahooQuote(symbol: string, fresh = false): Promise<MarketQuoteResponse | null> {
  const now = Date.now();
  if (!fresh) {
    const cached = quoteCache.get(symbol);
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }
  }

  const encoded = encodeURIComponent(symbol);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encoded}?range=1d&interval=5m&includePrePost=false`;

  try {
    const res = await fetch(url, {
      headers: YAHOO_HEADERS,
      cache: fresh ? 'no-store' : 'default',
    });
    if (!res.ok) return null;
    const json = (await res.json()) as any;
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

    const validPoints: SparkPoint[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const c = closes[i];
      if (typeof c === 'number' && Number.isFinite(c)) {
        validPoints.push({ t: timestamps[i], c: Number((c * scale).toFixed(4)) });
      }
    }

    let sparkline = validPoints;
    if (validPoints.length > 28) {
      const step = validPoints.length / 28;
      sparkline = [];
      for (let i = 0; i < 28; i++) {
        sparkline.push(validPoints[Math.floor(i * step)]);
      }
      if (sparkline[sparkline.length - 1]?.t !== validPoints[validPoints.length - 1]?.t) {
        sparkline.push(validPoints[validPoints.length - 1]);
      }
    }

    const rawPrice =
      typeof meta.regularMarketPrice === 'number'
        ? meta.regularMarketPrice * scale
        : validPoints.length > 0
          ? validPoints[validPoints.length - 1].c
          : 0;
    const rawPrevClose =
      typeof meta.chartPreviousClose === 'number'
        ? meta.chartPreviousClose * scale
        : typeof meta.previousClose === 'number'
          ? meta.previousClose * scale
          : rawPrice;

    const change = rawPrice - rawPrevClose;
    const changePercent = rawPrevClose > 0 ? (change / rawPrevClose) * 100 : 0;

    const validHighs = highs
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
      .map((v) => v * scale);
    const validLows = lows
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
      .map((v) => v * scale);
    const validOpens = opens
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
      .map((v) => v * scale);
    const totalVol = volumes.reduce<number>(
      (acc, v) => (typeof v === 'number' && Number.isFinite(v) ? acc + v : acc),
      0
    );

    const resolvedSym = String(meta.symbol || symbol).toUpperCase();
    const data: MarketQuoteResponse = {
      symbol: resolvedSym,
      name: meta.longName || meta.shortName || SERVER_CANONICAL_NAMES[resolvedSym] || symbol,
      currency: normalizeCurrency(meta.currency, resolvedSym),
      exchange: meta.fullExchangeName || meta.exchangeName || '',
      price: Number(rawPrice.toFixed(4)),
      previousClose: Number(rawPrevClose.toFixed(4)),
      open:
        typeof meta.regularMarketOpen === 'number'
          ? Number((meta.regularMarketOpen * scale).toFixed(4))
          : validOpens[0] ?? rawPrice,
      dayHigh:
        typeof meta.regularMarketDayHigh === 'number'
          ? Number((meta.regularMarketDayHigh * scale).toFixed(4))
          : validHighs.length > 0
            ? Math.max(...validHighs)
            : rawPrice,
      dayLow:
        typeof meta.regularMarketDayLow === 'number'
          ? Number((meta.regularMarketDayLow * scale).toFixed(4))
          : validLows.length > 0
            ? Math.min(...validLows)
            : rawPrice,
      volume: typeof meta.regularMarketVolume === 'number' ? meta.regularMarketVolume : totalVol,
      change: Number(change.toFixed(4)),
      changePercent: Number(changePercent.toFixed(3)),
      marketTime: typeof meta.regularMarketTime === 'number' ? meta.regularMarketTime * 1000 : now,
      marketState: meta.marketState || 'REGULAR',
      sparkline,
    };

    quoteCache.set(symbol, { data, expiresAt: now + 8000 });
    return data;
  } catch {
    return null;
  }
}

async function resolveYahooSearchSymbol(query: string): Promise<{ symbol: string; name?: string } | null> {
  const cleaned = query.trim();
  if (!cleaned || cleaned.length > 60) return null;
  for (const fuzzy of [false, true]) {
    try {
      const searchUrl = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(
        cleaned
      )}&quotesCount=6&newsCount=0&enableFuzzyQuery=${fuzzy}`;
      const sRes = await fetch(searchUrl, {
        headers: YAHOO_HEADERS,
        signal: AbortSignal.timeout(5000),
      });
      if (!sRes.ok) continue;
      const sJson = (await sRes.json()) as any;
      const quotes = Array.isArray(sJson?.quotes) ? sJson.quotes : [];
      const hit = quotes.find(
        (item: any) =>
          item?.symbol &&
          ['EQUITY', 'ETF', 'INDEX', 'MUTUALFUND', 'CRYPTOCURRENCY'].includes(item.quoteType)
      );
      if (hit?.symbol) {
        const sym = String(hit.symbol).toUpperCase();
        return {
          symbol: sym,
          name:
            SERVER_CANONICAL_NAMES[sym] ||
            (typeof hit.longname === 'string' && hit.longname.trim()) ||
            (typeof hit.shortname === 'string' && hit.shortname.trim()) ||
            undefined,
        };
      }
    } catch {
      // try next mode
    }
  }
  return null;
}

async function fetchYahooChart(symbol: string, range: string): Promise<MarketChartResponse | null> {
  const cfg = RANGE_CONFIGS[range] || RANGE_CONFIGS['1mo'];
  const cacheKey = `${symbol}:${range}`;
  const now = Date.now();
  const cached = chartCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  const encoded = encodeURIComponent(symbol);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encoded}?range=${cfg.fetchRange}&interval=${cfg.interval}&includePrePost=false`;

  try {
    const res = await fetch(url, { headers: YAHOO_HEADERS });
    if (!res.ok) return null;
    const json = (await res.json()) as any;
    const result = json?.chart?.result?.[0];
    if (!result || !result.meta) return null;

    const meta = result.meta;
    const isPence = meta.currency === 'GBp';
    const scale = isPence ? 0.01 : 1;

    const timestamps: number[] = result.timestamp || [];
    const quoteObj = result.indicators?.quote?.[0] || {};
    const opens: Array<number | null> = quoteObj.open || [];
    const highs: Array<number | null> = quoteObj.high || [];
    const lows: Array<number | null> = quoteObj.low || [];
    const closes: Array<number | null> = quoteObj.close || [];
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

      allRaw.push({
        timestamp: tsMs,
        isoDate: new Date(tsMs).toISOString().slice(0, 10),
        date: formatChartDate(timestamps[i], range),
        open: Number(o.toFixed(4)),
        high: Number(h.toFixed(4)),
        low: Number(l.toFixed(4)),
        close: Number(scaledClose.toFixed(4)),
        volume: Math.round(v),
      });
    }

    // Deduplicate daily bars by isoDate (keeping latest timestamp) and sort ascending
    let cleanedRaw = allRaw;
    if (range !== '1d' && range !== '5d') {
      const byIso = new Map<string, (typeof allRaw)[number]>();
      for (const row of allRaw) {
        byIso.set(row.isoDate, row);
      }
      cleanedRaw = Array.from(byIso.values()).sort((a, b) => a.timestamp - b.timestamp);

      // Trim today's live in-progress session bar so historical charts end cleanly at previous day closing
      const todayUtc = new Date().toISOString().slice(0, 10);
      const stateUpper = String(meta.marketState || '').toUpperCase();
      if (
        cleanedRaw.length >= 3 &&
        (stateUpper === 'REGULAR' || stateUpper === 'PRE') &&
        cleanedRaw[cleanedRaw.length - 1].isoDate >= todayUtc
      ) {
        cleanedRaw = cleanedRaw.slice(0, -1);
      }
    }

    // Compute true SMA50, SMA200, RSI14, and MACD across full lookback history before slicing
    const { sma50, sma200, rsi14, macd, macdSignal, macdHist } = computeTechnicalIndicators(cleanedRaw.map((p) => p.close));

    const enrichedAll: ChartPoint[] = cleanedRaw.map((p, idx) => ({
      ...p,
      sma50: sma50[idx],
      sma200: sma200[idx],
      rsi14: rsi14[idx],
      macd: macd[idx],
      macdSignal: macdSignal[idx],
      macdHist: macdHist[idx],
    }));

    // Slice to requested display range while keeping indicators populated from bar 0
    let points = enrichedAll;
    if (enrichedAll.length > 0) {
      const latestTs = enrichedAll[enrichedAll.length - 1].timestamp;
      if (range === '1d') {
        const latestDay = enrichedAll[enrichedAll.length - 1].isoDate;
        const dayPoints = enrichedAll.filter((p) => p.isoDate === latestDay);
        points = dayPoints.length >= 2 ? dayPoints : enrichedAll.slice(-40);
      } else {
        const cutoff = latestTs - cfg.windowMs;
        const sliced = enrichedAll.filter((p) => p.timestamp >= cutoff);
        points = sliced.length >= 2 ? sliced : enrichedAll;
      }
    }

    const latestPoint = points[points.length - 1];
    const price =
      typeof meta.regularMarketPrice === 'number'
        ? Number((meta.regularMarketPrice * scale).toFixed(4))
        : latestPoint?.close ?? 0;

    const baseClose =
      range === '1d'
        ? typeof meta.chartPreviousClose === 'number' && points[0]
          ? points[0].open || points[0].close
          : points[0]?.close ?? price
        : points[0]?.close ?? price;

    const change = price - baseClose;
    const changePercent = baseClose > 0 ? (change / baseClose) * 100 : 0;

    const resolvedChartSym = String(meta.symbol || symbol).toUpperCase();
    const data: MarketChartResponse = {
      symbol: resolvedChartSym,
      name: meta.longName || meta.shortName || SERVER_CANONICAL_NAMES[resolvedChartSym] || symbol,
      currency: normalizeCurrency(meta.currency, resolvedChartSym),
      exchange: meta.fullExchangeName || meta.exchangeName || '',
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
    };

    chartCache.set(cacheKey, { data, expiresAt: now + 15000 });
    return data;
  } catch {
    return null;
  }
}

async function fetchYahooFxPair(pair: string): Promise<number | null> {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(pair)}?range=1d&interval=1d`;
    const res = await fetch(url, { headers: YAHOO_HEADERS, signal: AbortSignal.timeout(7000) });
    if (!res.ok) return null;
    const json = (await res.json()) as any;
    const price = json?.chart?.result?.[0]?.meta?.regularMarketPrice;
    return typeof price === 'number' && Number.isFinite(price) && price > 0 ? price : null;
  } catch {
    return null;
  }
}

async function fetchRateToSek(currency: string): Promise<number | null> {
  if (currency === 'SEK') return 1;
  const now = Date.now();
  const cached = fxCache.get(currency);
  if (cached && cached.expiresAt > now) {
    return cached.rateToSek;
  }

  let rate = await fetchYahooFxPair(`${currency}SEK=X`);
  if (rate === null) {
    const inverse = await fetchYahooFxPair(`SEK${currency}=X`);
    if (inverse !== null && inverse > 0) {
      rate = 1 / inverse;
    }
  }
  if (rate === null && currency !== 'USD') {
    const [usdToSek, usdToCur] = await Promise.all([
      fetchRateToSek('USD'),
      fetchYahooFxPair(`USD${currency}=X`),
    ]);
    if (usdToSek !== null && usdToCur !== null && usdToCur > 0) {
      rate = usdToSek / usdToCur;
    }
  }

  if (rate !== null && Number.isFinite(rate) && rate > 0) {
    const normalized = Number(rate.toFixed(6));
    fxCache.set(currency, { rateToSek: normalized, expiresAt: now + 60000 });
    return normalized;
  }
  return null;
}

let yahooCrumbCache: { cookie: string; crumb: string; expiresAt: number } | null = null;
let yahooCrumbPromise: Promise<{ cookie: string; crumb: string } | null> | null = null;
const peCache = new Map<string, { trailingPE: number | null; forwardPE: number | null; expiresAt: number }>();

async function acquireYahooCrumbOnce(): Promise<{ cookie: string; crumb: string } | null> {
  const ua =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  const cookieEndpoints = ['https://fc.yahoo.com', 'https://login.yahoo.com'];

  for (const endpoint of cookieEndpoints) {
    try {
      const cookieRes = await fetch(endpoint, {
        headers: { 'User-Agent': ua },
        redirect: 'manual',
        signal: AbortSignal.timeout(6000),
      });
      const setCookies =
        typeof (cookieRes.headers as any).getSetCookie === 'function'
          ? ((cookieRes.headers as any).getSetCookie() as string[])
          : [cookieRes.headers.get('set-cookie')].filter((x): x is string => Boolean(x));
      const cookie = setCookies.map((c) => c.split(';')[0]).filter(Boolean).join('; ');
      if (!cookie) continue;

      for (const host of ['query1.finance.yahoo.com', 'query2.finance.yahoo.com']) {
        try {
          const crumbRes = await fetch(`https://${host}/v1/test/getcrumb`, {
            headers: { 'User-Agent': ua, Cookie: cookie },
            signal: AbortSignal.timeout(6000),
          });
          if (!crumbRes.ok) continue;
          const crumb = (await crumbRes.text()).trim();
          if (!crumb || crumb.length > 64 || crumb.startsWith('<')) continue;

          yahooCrumbCache = { cookie, crumb, expiresAt: Date.now() + 30 * 60 * 1000 };
          return { cookie, crumb };
        } catch {
          // Try next host
        }
      }
    } catch {
      // Try next cookie endpoint
    }
  }
  return null;
}

async function getYahooCrumb(forceRefresh = false): Promise<{ cookie: string; crumb: string } | null> {
  const now = Date.now();
  if (!forceRefresh && yahooCrumbCache && yahooCrumbCache.expiresAt > now) {
    return { cookie: yahooCrumbCache.cookie, crumb: yahooCrumbCache.crumb };
  }
  if (forceRefresh) {
    yahooCrumbCache = null;
  }
  if (!yahooCrumbPromise) {
    yahooCrumbPromise = acquireYahooCrumbOnce().finally(() => {
      yahooCrumbPromise = null;
    });
  }
  return yahooCrumbPromise;
}

interface YahooFundamentals {
  trailingPE: number | null;
  forwardPE: number | null;
  fiftyDayAverage: number | null;
  twoHundredDayAverage: number | null;
  totalDebt: number | null;
  totalCash: number | null;
  ebitda: number | null;
  netDebt: number | null;
  debtToEbitda: number | null;
  netDebtToEbitda: number | null;
  financialCurrency: string | null;
  sharesOutstanding: number | null;
  annualNetIncome: Array<{ endDate: string; netIncome: number }>;
  finCurrentPrice: number | null;
  analystTargetPrice: number | null;
  analystTargetLow: number | null;
  analystTargetHigh: number | null;
  analystTargetMedian: number | null;
  analystCount: number | null;
  recommendationKey: string | null;
  sector: string | null;
}

const fundamentalsCache = new Map<string, { data: YahooFundamentals; expiresAt: number }>();

const EMPTY_FUNDAMENTALS: YahooFundamentals = {
  trailingPE: null,
  forwardPE: null,
  fiftyDayAverage: null,
  twoHundredDayAverage: null,
  totalDebt: null,
  totalCash: null,
  ebitda: null,
  netDebt: null,
  debtToEbitda: null,
  netDebtToEbitda: null,
  financialCurrency: null,
  sharesOutstanding: null,
  annualNetIncome: [],
  finCurrentPrice: null,
  analystTargetPrice: null,
  analystTargetLow: null,
  analystTargetHigh: null,
  analystTargetMedian: null,
  analystCount: null,
  recommendationKey: null,
  sector: null,
};

function toFiniteNumber(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (raw && typeof raw === 'object' && 'raw' in raw) {
    const val = (raw as { raw?: unknown }).raw;
    if (typeof val === 'number' && Number.isFinite(val)) return val;
  }
  return null;
}

async function fetchYahooFundamentals(symbol: string, fresh = false): Promise<YahooFundamentals> {
  const now = Date.now();
  if (!fresh) {
    const cached = fundamentalsCache.get(symbol);
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }
  }

  const ua =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];

  for (let attempt = 0; attempt < 2; attempt++) {
    const auth = await getYahooCrumb(attempt === 1);
    if (!auth) continue;
    const host = hosts[attempt % hosts.length];
    try {
      const url = `https://${host}/v10/finance/quoteSummary/${encodeURIComponent(
        symbol
      )}?modules=financialData,summaryDetail,defaultKeyStatistics,incomeStatementHistory,assetProfile&crumb=${encodeURIComponent(
        auth.crumb
      )}`;
      const res = await fetch(url, {
        headers: { 'User-Agent': ua, Cookie: auth.cookie, Accept: 'application/json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 401 || res.status === 403 || res.status === 429) {
        continue; // retry once with refreshed cookie+crumb on alternate host
      }
      if (!res.ok) continue;
      const json = (await res.json()) as any;
      const result = json?.quoteSummary?.result?.[0];
      if (!result) {
        return { ...EMPTY_FUNDAMENTALS };
      }

      const fin = result.financialData || {};
      const detail = result.summaryDetail || {};
      const stats = result.defaultKeyStatistics || {};
      const profile = result.assetProfile || {};
      const incomeStatements = Array.isArray(result.incomeStatementHistory?.incomeStatementHistory)
        ? result.incomeStatementHistory.incomeStatementHistory
        : [];

      const trailingPERaw = toFiniteNumber(detail.trailingPE);
      const forwardPERaw = toFiniteNumber(detail.forwardPE);
      const fiftyRaw = toFiniteNumber(detail.fiftyDayAverage);
      const twoHundredRaw = toFiniteNumber(detail.twoHundredDayAverage);
      const totalDebt = toFiniteNumber(fin.totalDebt);
      const totalCash = toFiniteNumber(fin.totalCash);
      const ebitda = toFiniteNumber(fin.ebitda);
      const sharesOutstanding =
        toFiniteNumber(stats.impliedSharesOutstanding) ?? toFiniteNumber(stats.sharesOutstanding);
      const financialCurrency =
        typeof fin.financialCurrency === 'string' && fin.financialCurrency.trim()
          ? normalizeCurrency(fin.financialCurrency)
          : null;

      const annualNetIncome: Array<{ endDate: string; netIncome: number }> = incomeStatements
        .map((stmt: any) => {
          const endDate = typeof stmt?.endDate?.fmt === 'string' ? stmt.endDate.fmt : '';
          const netIncome = toFiniteNumber(stmt?.netIncome);
          return endDate && netIncome !== null ? { endDate, netIncome } : null;
        })
        .filter((x: any): x is { endDate: string; netIncome: number } => Boolean(x))
        .sort((a: { endDate: string }, b: { endDate: string }) => a.endDate.localeCompare(b.endDate));

      const netDebt =
        totalDebt !== null && totalCash !== null ? Number((totalDebt - totalCash).toFixed(0)) : null;
      const debtToEbitda =
        totalDebt !== null && ebitda !== null && ebitda > 0
          ? Number((totalDebt / ebitda).toFixed(2))
          : null;
      const netDebtToEbitda =
        netDebt !== null && ebitda !== null && ebitda > 0
          ? Number((netDebt / ebitda).toFixed(2))
          : null;

      const finCurrentPrice = toFiniteNumber(fin.currentPrice);
      const analystTargetPrice = toFiniteNumber(fin.targetMeanPrice);
      const analystTargetLow = toFiniteNumber(fin.targetLowPrice);
      const analystTargetHigh = toFiniteNumber(fin.targetHighPrice);
      const analystTargetMedian = toFiniteNumber(fin.targetMedianPrice);
      const analystCountRaw = toFiniteNumber(fin.numberOfAnalystOpinions);
      const analystCount = analystCountRaw !== null ? Math.round(analystCountRaw) : null;
      const recommendationKey =
        typeof fin.recommendationKey === 'string' &&
        fin.recommendationKey.trim() &&
        fin.recommendationKey.trim().toLowerCase() !== 'none'
          ? fin.recommendationKey.trim().toLowerCase()
          : null;
      let sector =
        typeof profile.sector === 'string' && profile.sector.trim() ? profile.sector.trim() : null;
      if (!sector) {
        sector = await fetchYahooSearchSector(symbol);
      }

      const data: YahooFundamentals = {
        trailingPE: trailingPERaw !== null ? Number(trailingPERaw.toFixed(2)) : null,
        forwardPE: forwardPERaw !== null ? Number(forwardPERaw.toFixed(2)) : null,
        fiftyDayAverage: fiftyRaw !== null ? Number(fiftyRaw.toFixed(4)) : null,
        twoHundredDayAverage: twoHundredRaw !== null ? Number(twoHundredRaw.toFixed(4)) : null,
        totalDebt,
        totalCash,
        ebitda,
        netDebt,
        debtToEbitda,
        netDebtToEbitda,
        financialCurrency,
        sharesOutstanding,
        annualNetIncome,
        finCurrentPrice,
        analystTargetPrice,
        analystTargetLow,
        analystTargetHigh,
        analystTargetMedian,
        analystCount,
        recommendationKey,
        sector,
      };

      fundamentalsCache.set(symbol, { data, expiresAt: now + 5 * 60 * 1000 });
      return data;
    } catch {
      // Retry on next attempt/host
    }
  }

  const fallbackSector = await fetchYahooSearchSector(symbol);
  if (fallbackSector) {
    const partial = { ...EMPTY_FUNDAMENTALS, sector: fallbackSector };
    fundamentalsCache.set(symbol, { data: partial, expiresAt: now + 5 * 60 * 1000 });
    return partial;
  }

  return { ...EMPTY_FUNDAMENTALS };
}

async function fetchYahooSearchSector(symbol: string): Promise<string | null> {
  try {
    const res = await fetch(
      `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(symbol)}&quotesCount=3&newsCount=0`,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as any;
    const quotes = Array.isArray(json?.quotes) ? json.quotes : [];
    const upper = symbol.trim().toUpperCase();
    const exact = quotes.find((q: any) => String(q?.symbol || '').toUpperCase() === upper) || quotes[0];
    const sec = exact?.sectorDisp || exact?.sector;
    return typeof sec === 'string' && sec.trim() ? sec.trim() : null;
  } catch {
    return null;
  }
}

interface StockAnalysisForecast {
  targetMean: number | null;
  targetLow: number | null;
  targetHigh: number | null;
  targetMedian: number | null;
  analystCount: number | null;
  currency: string | null;
}

const saForecastCache = new Map<string, { data: StockAnalysisForecast | null; expiresAt: number }>();

const SA_EXCHANGE_SUFFIX_MAP: Record<string, string> = {
  ST: 'sto',
  CO: 'cph',
  DE: 'etr',
  F: 'fra',
  PA: 'epa',
  L: 'lon',
  OL: 'osl',
  HE: 'hel',
  TO: 'tsx',
  SW: 'swx',
  AS: 'ams',
  MI: 'bit',
  MC: 'bme',
  BR: 'ebr',
  HK: 'hkg',
  T: 'tyo',
  NS: 'nse',
  AX: 'asx',
};

function parseStockAnalysisTargetHtml(html: string): StockAnalysisForecast | null {
  const blockMatch = html.match(/targets:\{([^}]{1,300})\}/);
  let targetLow: number | null = null;
  let targetHigh: number | null = null;
  let targetMedian: number | null = null;
  let targetMean: number | null = null;
  let analystCount: number | null = null;
  let currency: string | null = null;

  const numField = (src: string, key: string): number | null => {
    const m = src.match(new RegExp(`${key}:([0-9]+(?:\\.[0-9]+)?)`));
    if (!m) return null;
    const v = Number.parseFloat(m[1]);
    return Number.isFinite(v) && v > 0 ? v : null;
  };

  if (blockMatch) {
    const block = blockMatch[1];
    targetLow = numField(block, 'low');
    targetHigh = numField(block, 'high');
    targetMedian = numField(block, 'median');
    targetMean = numField(block, 'average');
    const c = numField(block, 'count');
    analystCount = c !== null ? Math.round(c) : null;
    const curMatch = block.match(/currency:"([A-Za-z]+)"/);
    if (curMatch) currency = normalizeCurrency(curMatch[1]);
  }

  if (targetMean === null) {
    const sentenceMatch = html.match(/price target of (?:[$€£]|kr[\s\u00a0]*|CHF[\s\u00a0]*)?([0-9,]+(?:\.[0-9]+)?)/i);
    if (sentenceMatch) {
      const parsed = Number.parseFloat(sentenceMatch[1].replace(/,/g, ''));
      if (Number.isFinite(parsed) && parsed > 0) targetMean = parsed;
    }
  }

  if (targetMean === null && targetMedian !== null) {
    targetMean = targetMedian;
  }

  if (targetMean === null) return null;
  return { targetMean, targetLow, targetHigh, targetMedian, analystCount, currency };
}

async function fetchStockAnalysisForecastFallback(
  symbol: string,
  fresh = false
): Promise<StockAnalysisForecast | null> {
  const upper = symbol.trim().toUpperCase();
  if (!upper || upper.startsWith('^') || upper.includes('=F') || upper.endsWith('-USD')) {
    return null;
  }
  const now = Date.now();
  if (!fresh) {
    const cached = saForecastCache.get(upper);
    if (cached && cached.expiresAt > now) return cached.data;
  }

  const ua =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

  const candidateUrls: string[] = [];
  const dotIdx = upper.lastIndexOf('.');
  if (dotIdx > 0) {
    const base = upper.slice(0, dotIdx);
    const suffix = upper.slice(dotIdx + 1);
    const saExch = SA_EXCHANGE_SUFFIX_MAP[suffix];
    if (saExch) {
      candidateUrls.push(
        `https://stockanalysis.com/quote/${saExch}/${encodeURIComponent(base.replace(/-/g, '.'))}/forecast/`
      );
    }
  } else {
    candidateUrls.push(
      `https://stockanalysis.com/stocks/${encodeURIComponent(upper.toLowerCase().replace(/-/g, '.'))}/forecast/`
    );
  }

  const tryFetchForecast = async (url: string): Promise<StockAnalysisForecast | null> => {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': ua },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return null;
      const html = await res.text();
      return parseStockAnalysisTargetHtml(html);
    } catch {
      return null;
    }
  };

  let parsed: StockAnalysisForecast | null = null;
  for (const url of candidateUrls) {
    parsed = await tryFetchForecast(url);
    if (parsed) break;
  }

  if (!parsed) {
    try {
      const base = dotIdx > 0 ? upper.slice(0, dotIdx) : upper;
      const suffix = dotIdx > 0 ? upper.slice(dotIdx + 1) : '';
      const saExch = SA_EXCHANGE_SUFFIX_MAP[suffix];
      const searchRes = await fetch(
        `https://stockanalysis.com/api/search?q=${encodeURIComponent(base)}`,
        { headers: { 'User-Agent': ua }, signal: AbortSignal.timeout(4000) }
      );
      if (searchRes.ok) {
        const searchJson = (await searchRes.json()) as any;
        const rows = Array.isArray(searchJson?.data)
          ? searchJson.data
          : Array.isArray(searchJson)
            ? searchJson
            : [];
        const match = rows.find((r: any) => {
          const slug = String(r?.s || '').toLowerCase();
          if (!slug) return false;
          if (saExch) return slug.startsWith(`${saExch}/`);
          return !slug.includes('/');
        });
        if (match?.s) {
          const slug = String(match.s);
          const url = slug.includes('/')
            ? `https://stockanalysis.com/quote/${slug}/forecast/`
            : `https://stockanalysis.com/stocks/${slug.toLowerCase()}/forecast/`;
          parsed = await tryFetchForecast(url);
        }
      }
    } catch {
      // Ignore secondary search failure
    }
  }

  saForecastCache.set(upper, {
    data: parsed,
    expiresAt: now + (parsed ? 5 * 60 * 1000 : 60 * 1000),
  });
  return parsed;
}

async function fetchYahooFundamentalPe(
  symbol: string,
  fresh = false
): Promise<{ trailingPE: number | null; forwardPE: number | null }> {
  const now = Date.now();
  if (!fresh) {
    const cached = peCache.get(symbol);
    if (cached && cached.expiresAt > now) {
      return { trailingPE: cached.trailingPE, forwardPE: cached.forwardPE };
    }
  }

  const ua =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

  for (let attempt = 0; attempt < 2; attempt++) {
    const auth = await getYahooCrumb(attempt === 1);
    if (!auth) break;
    try {
      const url = `https://query1.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(
        symbol
      )}&crumb=${encodeURIComponent(auth.crumb)}`;
      const res = await fetch(url, {
        headers: { 'User-Agent': ua, Cookie: auth.cookie, Accept: 'application/json' },
        cache: 'no-store',
      });
      if (res.status === 401 || res.status === 403) {
        continue; // retry once with fresh crumb
      }
      if (!res.ok) break;
      const json = (await res.json()) as any;
      const row = json?.quoteResponse?.result?.[0];
      const trailingPE =
        typeof row?.trailingPE === 'number' && Number.isFinite(row.trailingPE)
          ? Number(row.trailingPE.toFixed(2))
          : null;
      const forwardPE =
        typeof row?.forwardPE === 'number' && Number.isFinite(row.forwardPE)
          ? Number(row.forwardPE.toFixed(2))
          : null;
      peCache.set(symbol, { trailingPE, forwardPE, expiresAt: now + 60 * 1000 });
      return { trailingPE, forwardPE };
    } catch {
      break;
    }
  }

  return { trailingPE: null, forwardPE: null };
}

async function createServer() {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: Date.now() });
  });

  app.get('/api/market/quotes', async (req, res) => {
    const raw = String(req.query.symbols || '');
    const requested = Array.from(
      new Set(
        raw
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean)
      )
    ).slice(0, 40);

    if (requested.length === 0) {
      res.status(400).json({ error: 'Provide at least one valid ticker symbol.' });
      return;
    }

    const fresh = req.query.fresh === '1' || req.query.fresh === 'true';
    const settled = await Promise.all(
      requested.map(async (reqSym) => {
        const mapped = sanitizeSymbol(reqSym);
        const nordicInfo = resolveNordicTarget(mapped || reqSym);
        if (mapped) {
          const direct = await fetchYahooQuote(mapped, fresh);
          if (direct) {
            if (nordicInfo.entry?.n && direct.name === direct.symbol) {
              direct.name = nordicInfo.entry.n;
            }
            return direct;
          }
        }
        // Fallback: resolve ISINs, Mutual Funds by name, or bare international tickers via Yahoo Search
        const searchTerms = nordicInfo.entry?.t === 'M' && nordicInfo.entry?.n
          ? [nordicInfo.entry.n, reqSym]
          : [reqSym];
        for (const term of searchTerms) {
          const hit = await resolveYahooSearchSymbol(term);
          if (hit?.symbol) {
            const resolvedQuote = await fetchYahooQuote(hit.symbol, fresh);
            if (resolvedQuote) {
              const displaySym = nordicInfo.entry?.t === 'M' ? reqSym : resolvedQuote.symbol;
              return {
                ...resolvedQuote,
                symbol: displaySym,
                name: nordicInfo.entry?.n || (resolvedQuote.name === resolvedQuote.symbol && hit.name ? hit.name : resolvedQuote.name),
              };
            }
          }
        }
        // Final fallback: bundled Avanza/Nordnet mutual fund NAV or ETF snapshot quote
        if (nordicInfo.entry) {
          return buildNordicQuoteResponse(reqSym, nordicInfo.entry);
        }
        return null;
      })
    );
    const quotes: Record<string, MarketQuoteResponse> = {};
    const failed: string[] = [];

    requested.forEach((reqSym, idx) => {
      const q = settled[idx];
      if (q) {
        quotes[reqSym] = q;
      } else {
        failed.push(reqSym);
      }
    });

    res.json({ quotes, failed, fetchedAt: Date.now() });
  });

  app.get('/api/market/metrics', async (req, res) => {
    const rawParam = String(req.query.symbol || '').trim();
    let sym = sanitizeSymbol(rawParam);
    if (!sym && rawParam) {
      const hit = await resolveYahooSearchSymbol(rawParam);
      if (hit?.symbol) sym = hit.symbol;
    }
    if (!sym) {
      res.status(400).json({ error: 'Provide a valid ticker symbol.' });
      return;
    }
    const fresh = req.query.fresh === '1' || req.query.fresh === 'true';

    const [quote, peData, chart] = await Promise.all([
      fetchYahooQuote(sym, fresh),
      fetchYahooFundamentalPe(sym, fresh),
      fetchYahooChart(sym, '3mo'),
    ]);

    const currency = normalizeCurrency(quote?.currency || chart?.currency, sym);
    const fxRateRaw = await fetchRateToSek(currency);
    const fxToSek = currency === 'SEK' ? 1 : fxRateRaw && fxRateRaw > 0 ? Number(fxRateRaw.toFixed(4)) : 1;
    const price = quote?.price ?? chart?.price ?? 0;
    const priceSek = price > 0 ? Number((price * fxToSek).toFixed(2)) : 0;
    const pe = peData.trailingPE ?? peData.forwardPE ?? null;
    const rsi14 =
      typeof chart?.latestRsi14 === 'number' && Number.isFinite(chart.latestRsi14)
        ? Number(chart.latestRsi14.toFixed(2))
        : null;

    res.json({
      symbol: sym,
      price,
      currency,
      fxToSek,
      priceSek,
      pe,
      trailingPE: peData.trailingPE,
      forwardPE: peData.forwardPE,
      rsi14,
      fetchedAt: Date.now(),
    });
  });

  app.get('/api/market/watchlist', async (req, res) => {
    const raw = String(req.query.symbols || '');
    const requested = Array.from(
      new Set(
        raw
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean)
      )
    ).slice(0, 25);
    if (requested.length === 0) {
      res.json({ metrics: {}, failed: [], fetchedAt: Date.now() });
      return;
    }

    const fresh = req.query.fresh === '1' || req.query.fresh === 'true';
    const fetchedAt = Date.now();

    const settled = await Promise.all(
      requested.map(async (reqSym) => {
        let sym = sanitizeSymbol(reqSym);
        const nordicInfo = resolveNordicTarget(sym || reqSym);
        if (nordicInfo.canonicalSym && nordicInfo.canonicalSym !== sym && /^[A-Z]{2}[A-Z0-9]{10}$/.test(reqSym)) {
          sym = nordicInfo.canonicalSym;
        }
        let [quote, fund, chart, chart5y] = sym
          ? await Promise.all([
              fetchYahooQuote(sym, fresh),
              fetchYahooFundamentals(sym, fresh),
              fetchYahooChart(sym, '1y'),
              fetchYahooChart(sym, '5y'),
            ])
          : [null, { ...EMPTY_FUNDAMENTALS }, null, null];

        if (!quote && !chart) {
          const searchTerm =
            (nordicInfo.entry?.t === 'M' || nordicInfo.entry?.t === 'F') && nordicInfo.entry?.n
              ? nordicInfo.entry.n
              : reqSym;
          const hit = await resolveYahooSearchSymbol(searchTerm);
          if (hit?.symbol && hit.symbol !== sym) {
            sym = hit.symbol;
            [quote, fund, chart, chart5y] = await Promise.all([
              fetchYahooQuote(sym, fresh),
              fetchYahooFundamentals(sym, fresh),
              fetchYahooChart(sym, '1y'),
              fetchYahooChart(sym, '5y'),
            ]);
          }
        }

        if ((!sym || (!quote && !chart)) && nordicInfo.entry) {
          const nq = buildNordicQuoteResponse(reqSym, nordicInfo.entry);
          if (nq) {
            sym = sym || reqSym;
            quote = nq;
          }
        }

        if (!sym || (!quote && !chart)) return null;

        let trailingPE = fund.trailingPE;
        let forwardPE = fund.forwardPE;
        if (trailingPE === null && forwardPE === null) {
          const peFallback = await fetchYahooFundamentalPe(sym, fresh);
          trailingPE = peFallback.trailingPE;
          forwardPE = peFallback.forwardPE;
        }

        const currency = normalizeCurrency(quote?.currency || chart?.currency, sym);

        // Compute real historical annual P/E series from incomeStatementHistory & 5y price bars
        const peHistory: Array<{ year: string; pe: number }> = [];
        if (
          fund.annualNetIncome.length > 0 &&
          fund.sharesOutstanding &&
          fund.sharesOutstanding > 0 &&
          chart5y?.points &&
          chart5y.points.length > 0
        ) {
          let fxFactor = 1;
          if (fund.financialCurrency && fund.financialCurrency !== currency) {
            const [finToSek, tradeToSek] = await Promise.all([
              fetchRateToSek(fund.financialCurrency),
              fetchRateToSek(currency),
            ]);
            if (finToSek && tradeToSek && tradeToSek > 0) {
              fxFactor = finToSek / tradeToSek;
            }
          }

          for (const stmt of fund.annualNetIncome) {
            if (!(stmt.netIncome > 0)) continue;
            const targetTs = Date.parse(`${stmt.endDate}T00:00:00Z`);
            if (!Number.isFinite(targetTs)) continue;

            // Find closest trading close in the 5y chart within 40 days
            let bestPoint = null;
            let bestDiff = Infinity;
            for (const p of chart5y.points) {
              const diff = Math.abs(p.timestamp - targetTs);
              if (diff < bestDiff) {
                bestDiff = diff;
                bestPoint = p;
              }
            }
            if (!bestPoint || bestDiff > 40 * 24 * 3600 * 1000) continue;

            const epsInTradeCur = (stmt.netIncome * fxFactor) / fund.sharesOutstanding;
            if (!(epsInTradeCur > 0)) continue;
            const yearPe = bestPoint.close / epsInTradeCur;
            if (Number.isFinite(yearPe) && yearPe > 0 && yearPe <= 300) {
              peHistory.push({ year: stmt.endDate.slice(0, 4), pe: Number(yearPe.toFixed(2)) });
            }
          }
        }

        let avgPe: number | null = null;
        let medianPe: number | null = null;
        if (peHistory.length >= 2) {
          const vals = peHistory.map((p) => p.pe).sort((a, b) => a - b);
          avgPe = Number((vals.reduce((acc, v) => acc + v, 0) / vals.length).toFixed(2));
          const mid = Math.floor(vals.length / 2);
          medianPe = Number(
            (vals.length % 2 === 1 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2).toFixed(2)
          );
        }

        const price = quote?.price ?? chart?.price ?? 0;
        const previousClose = quote?.previousClose ?? chart?.previousClose ?? price;
        const change = quote?.change ?? chart?.change ?? 0;
        const changePercent = quote?.changePercent ?? chart?.changePercent ?? 0;
        const sma50 = fund.fiftyDayAverage ?? chart?.latestSma50 ?? null;
        const sma200 = fund.twoHundredDayAverage ?? chart?.latestSma200 ?? null;
        const rsi14 =
          typeof chart?.latestRsi14 === 'number' && Number.isFinite(chart.latestRsi14)
            ? Number(chart.latestRsi14.toFixed(2))
            : null;

        // Guard against LSE GBp pence mismatch vs normalized GBP quote price
        const targetScale =
          fund.finCurrentPrice &&
          price > 0 &&
          fund.finCurrentPrice / price > 80 &&
          fund.finCurrentPrice / price < 120
            ? 0.01
            : 1;
        const scaleTarget = (val: number | null) =>
          val !== null && val > 0 ? Number((val * targetScale).toFixed(2)) : null;

        let analystTargetPrice = scaleTarget(fund.analystTargetPrice);
        let analystTargetLow = scaleTarget(fund.analystTargetLow);
        let analystTargetHigh = scaleTarget(fund.analystTargetHigh);
        let analystTargetMedian = scaleTarget(fund.analystTargetMedian);
        let analystCount = fund.analystCount;

        // Multi-source fallback: if Yahoo omitted/failed analyst targets, query StockAnalysis consensus
        if (analystTargetPrice === null) {
          const saForecast = await fetchStockAnalysisForecastFallback(sym, fresh);
          if (saForecast && saForecast.targetMean !== null) {
            const currencyMatches = !saForecast.currency || saForecast.currency === currency;
            const reasonableRatio =
              !(price > 0) ||
              (saForecast.targetMean / price > 0.1 && saForecast.targetMean / price < 10);
            if (currencyMatches && reasonableRatio) {
              analystTargetPrice = Number(saForecast.targetMean.toFixed(2));
              analystTargetLow =
                saForecast.targetLow !== null ? Number(saForecast.targetLow.toFixed(2)) : null;
              analystTargetHigh =
                saForecast.targetHigh !== null ? Number(saForecast.targetHigh.toFixed(2)) : null;
              analystTargetMedian =
                saForecast.targetMedian !== null
                  ? Number(saForecast.targetMedian.toFixed(2))
                  : null;
              analystCount = saForecast.analystCount ?? analystCount;
            }
          }
        }

        return {
          symbol: sym,
          name: quote?.name || chart?.name || sym,
          currency,
          exchange: quote?.exchange || chart?.exchange || '',
          price,
          previousClose,
          change,
          changePercent,
          sma50: sma50 !== null ? Number(sma50.toFixed(2)) : null,
          sma200: sma200 !== null ? Number(sma200.toFixed(2)) : null,
          rsi14,
          pe: trailingPE ?? forwardPE ?? null,
          trailingPE,
          forwardPE,
          avgPe,
          medianPe,
          peHistory,
          analystTargetPrice,
          analystTargetLow,
          analystTargetHigh,
          analystTargetMedian,
          analystCount,
          recommendationKey: fund.recommendationKey,
          netDebt: fund.netDebt,
          totalDebt: fund.totalDebt,
          totalCash: fund.totalCash,
          ebitda: fund.ebitda,
          debtToEbitda: fund.debtToEbitda,
          netDebtToEbitda: fund.netDebtToEbitda,
          financialCurrency: fund.financialCurrency,
          sector: fund.sector,
          fetchedAt,
          source: 'live' as const,
        };
      })
    );

    const metrics: Record<string, any> = {};
    const failed: string[] = [];
    requested.forEach((reqSym, idx) => {
      const m = settled[idx];
      if (m) {
        metrics[reqSym] = m;
      } else {
        failed.push(reqSym);
      }
    });

    res.json({ metrics, failed, fetchedAt });
  });

  app.get('/api/market/fx', async (req, res) => {
    const raw = String(req.query.currencies || 'USD,EUR,GBP,NOK,DKK,CAD,CHF');
    const currencies = Array.from(
      new Set(
        raw
          .split(',')
          .map((c) => c.trim().toUpperCase())
          .filter((c) => CURRENCY_REGEX.test(c))
      )
    ).slice(0, 15);

    const ratesToSek: Record<string, number> = { SEK: 1 };
    const settled = await Promise.all(currencies.map((c) => fetchRateToSek(c)));
    currencies.forEach((c, idx) => {
      const rate = settled[idx];
      if (rate) ratesToSek[c] = rate;
    });

    res.json({ base: 'SEK', ratesToSek, fetchedAt: Date.now() });
  });

  app.get('/api/market/chart/:symbol', async (req, res) => {
    const rawParam = String(req.params.symbol || '').trim();
    const symbol = sanitizeSymbol(rawParam);
    const rawRange = String(req.query.range || '1mo').toLowerCase();
    const range = RANGE_CONFIGS[rawRange] ? rawRange : '1mo';

    if (symbol) {
      const chart = await fetchYahooChart(symbol, range);
      if (chart) {
        res.json(chart);
        return;
      }
    }

    // Fallback: resolve Nordic mutual funds via bundled fund name -> Yahoo Search, or general query search
    const nordicInfo = resolveNordicTarget(symbol || rawParam);
    const searchCandidates = nordicInfo.entry?.n
      ? [nordicInfo.entry.n, rawParam]
      : [rawParam];
    for (const term of searchCandidates) {
      try {
        const searchUrl = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(term)}&quotesCount=5&newsCount=0&enableFuzzyQuery=true`;
        const sRes = await fetch(searchUrl, { headers: YAHOO_HEADERS });
        if (sRes.ok) {
          const sJson = (await sRes.json()) as any;
          const quotes = Array.isArray(sJson?.quotes) ? sJson.quotes : [];
          const hit = quotes.find(
            (item: any) =>
              item?.symbol && ['EQUITY', 'ETF', 'INDEX', 'MUTUALFUND', 'CRYPTOCURRENCY'].includes(item.quoteType)
          );
          if (hit?.symbol) {
            const chart = await fetchYahooChart(String(hit.symbol).toUpperCase(), range);
            if (chart) {
              if (nordicInfo.entry?.n) {
                chart.name = nordicInfo.entry.n;
              }
              res.json(chart);
              return;
            }
          }
        }
      } catch {
        // ignore search error
      }
    }

    res.status(404).json({ error: `Unable to load market chart for ${symbol || rawParam}.` });
  });

  app.get('/api/market/dividends', async (req, res) => {
    const raw = String(req.query.symbols || '');
    const requested = Array.from(
      new Set(
        raw
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean)
      )
    ).slice(0, 40);
    if (requested.length === 0) {
      res.json({ dividends: {} });
      return;
    }

    const fetchDivForSymbol = async (symbol: string) => {
      try {
        const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5y&interval=1d&events=div`;
        const response = await fetch(url, { headers: YAHOO_HEADERS });
        if (!response.ok) return null;
        const json = (await response.json()) as any;
        const result = json?.chart?.result?.[0];
        if (!result?.meta) return null;
        const meta = result.meta;
        const isPence = meta.currency === 'GBp';
        const scale = isPence ? 0.01 : 1;
        const rawDivs = result?.events?.dividends || {};
        const payouts = Object.values(rawDivs)
          .map((d: any) => ({
            ts: Number(d?.date || 0) * 1000,
            date: new Date(Number(d?.date || 0) * 1000).toISOString().slice(0, 10),
            amount: Number((Number(d?.amount || 0) * scale).toFixed(4)),
          }))
          .filter((d) => d.ts > 0 && Number.isFinite(d.amount) && d.amount > 0)
          .sort((a, b) => a.ts - b.ts);

        const oneYearAgo = Date.now() - 365 * 24 * 3600 * 1000;
        const ttm = payouts.filter((p) => p.ts >= oneYearAgo);
        const annualDps = Number(ttm.reduce((acc, p) => acc + p.amount, 0).toFixed(4));
        const price =
          typeof meta.regularMarketPrice === 'number' && meta.regularMarketPrice > 0
            ? meta.regularMarketPrice * scale
            : 0;
        const yieldPercent = price > 0 ? Number(((annualDps / price) * 100).toFixed(2)) : 0;
        const frequency =
          ttm.length >= 10 ? 12 : ttm.length >= 3 ? 4 : ttm.length === 2 ? 2 : ttm.length === 1 ? 1 : 0;
        const last = payouts[payouts.length - 1] || null;

        return {
          symbol,
          currency: normalizeCurrency(meta.currency, symbol),
          annualDps,
          frequency,
          yieldPercent,
          lastExDate: last?.date || null,
          lastAmount: last?.amount || 0,
          payouts: payouts.slice(-60).map((p) => ({ date: p.date, amount: p.amount })),
        };
      } catch {
        return null;
      }
    };

    const settled = await Promise.all(
      requested.map(async (reqSym) => {
        const mapped = sanitizeSymbol(reqSym);
        if (mapped) {
          const direct = await fetchDivForSymbol(mapped);
          if (direct) return direct;
        }
        const hit = await resolveYahooSearchSymbol(reqSym);
        if (hit?.symbol) {
          return fetchDivForSymbol(hit.symbol);
        }
        return null;
      })
    );
    const dividends: Record<string, any> = {};
    requested.forEach((reqSym, idx) => {
      if (settled[idx]) dividends[reqSym] = settled[idx];
    });
    res.json({ dividends, fetchedAt: Date.now() });
  });

  const fundMetricsCache = new Map<
    string,
    {
      data: {
        symbol: string;
        rating: number | null;
        risk: number | null;
        expenseRatio: number | null;
        stdDev: number | null;
        sharpeRatio: number | null;
        return1y: number | null;
        beta3y: number | null;
        alpha3y: number | null;
        category: string | null;
        source: 'live' | 'snapshot';
      };
      expiresAt: number;
    }
  >();

  app.get('/api/market/fund-metrics', async (req, res) => {
    const raw = String(req.query.symbols || '');
    const fresh = String(req.query.fresh || '') === '1';
    const requested = Array.from(
      new Set(
        raw
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean)
      )
    ).slice(0, 40);

    if (requested.length === 0) {
      res.json({ metrics: {}, fetchedAt: Date.now() });
      return;
    }

    const ua = YAHOO_HEADERS['User-Agent'];
    const fetchOneFundMetric = async (reqSym: string) => {
      const now = Date.now();
      if (!fresh) {
        const cached = fundMetricsCache.get(reqSym);
        if (cached && cached.expiresAt > now) return cached.data;
      }

      const nordicHit = resolveNordicTarget(reqSym);
      const ne = nordicHit.entry;
      let rating: number | null = typeof ne?.rat === 'number' ? ne.rat : null;
      let risk: number | null = typeof ne?.rsk === 'number' ? ne.rsk : null;
      let expenseRatio: number | null = typeof ne?.ter === 'number' ? ne.ter : null;
      let stdDev: number | null = typeof ne?.std === 'number' ? ne.std : null;
      let sharpeRatio: number | null = typeof ne?.shp === 'number' ? ne.shp : null;
      let return1y: number | null = typeof ne?.r1y === 'number' ? ne.r1y : null;
      let beta3y: number | null = null;
      let alpha3y: number | null = null;
      let category: string | null = null;
      let source: 'live' | 'snapshot' = ne ? 'snapshot' : 'live';

      const needsYahoo =
        rating === null ||
        risk === null ||
        expenseRatio === null ||
        stdDev === null ||
        sharpeRatio === null ||
        return1y === null ||
        beta3y === null;

      if (needsYahoo) {
        const yahooTarget = sanitizeSymbol(nordicHit.canonicalSym || reqSym) || reqSym;
        const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
        for (let attempt = 0; attempt < 2; attempt++) {
          const auth = await getYahooCrumb(attempt === 1);
          if (!auth) continue;
          try {
            const url = `https://${hosts[attempt % hosts.length]}/v10/finance/quoteSummary/${encodeURIComponent(
              yahooTarget
            )}?modules=defaultKeyStatistics,fundProfile,fundPerformance&crumb=${encodeURIComponent(auth.crumb)}`;
            const r = await fetch(url, {
              headers: { 'User-Agent': ua, Cookie: auth.cookie, Accept: 'application/json' },
              cache: 'no-store',
              signal: AbortSignal.timeout(7000),
            });
            if (r.status === 401 || r.status === 403 || r.status === 429) continue;
            if (!r.ok) break;
            const json = (await r.json()) as any;
            const q = json?.quoteSummary?.result?.[0];
            if (!q) break;

            const ks = q.defaultKeyStatistics || {};
            const fp = q.fundProfile || {};
            const perf = q.fundPerformance || {};
            const erRaw = toFiniteNumber(fp?.feesExpensesInvestment?.annualReportExpenseRatio);
            const msRating = toFiniteNumber(ks?.morningStarOverallRating);
            const msRisk = toFiniteNumber(ks?.morningStarRiskRating);
            const yBeta = toFiniteNumber(ks?.beta3Year);
            const riskList = Array.isArray(perf?.riskOverviewStatistics?.riskStatistics)
              ? perf.riskOverviewStatistics.riskStatistics
              : [];
            const r3 = riskList.find((x: any) => x?.year === '3y') || riskList[0];
            const yStd = toFiniteNumber(r3?.stdDev);
            const yShp = toFiniteNumber(r3?.sharpeRatio);
            const yAlpha = toFiniteNumber(r3?.alpha);
            const yRet1y = toFiniteNumber(perf?.trailingReturns?.oneYear);

            if (rating === null && msRating !== null && msRating >= 1 && msRating <= 5) {
              rating = Number(msRating.toFixed(1));
            }
            if (risk === null && msRisk !== null && msRisk >= 1 && msRisk <= 5) {
              risk = Number((msRisk * 1.4).toFixed(1));
            }
            if (expenseRatio === null && erRaw !== null && erRaw >= 0) {
              expenseRatio = Number((erRaw * 100).toFixed(3));
            }
            if (stdDev === null && yStd !== null && yStd > 0) {
              stdDev = Number(yStd.toFixed(2));
            }
            if (sharpeRatio === null && yShp !== null) {
              sharpeRatio = Number(yShp.toFixed(2));
            }
            if (beta3y === null && yBeta !== null) {
              beta3y = Number(yBeta.toFixed(2));
            }
            if (alpha3y === null && yAlpha !== null) {
              alpha3y = Number(yAlpha.toFixed(2));
            }
            if (return1y === null && yRet1y !== null) {
              return1y = Number((yRet1y * 100).toFixed(2));
            }
            if (typeof fp?.categoryName === 'string' && fp.categoryName.trim()) {
              category = fp.categoryName.trim();
            }
            source = 'live';
            break;
          } catch {
            // Try next attempt
          }
        }
      }

      const payload = {
        symbol: reqSym,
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
      fundMetricsCache.set(reqSym, { data: payload, expiresAt: now + 10 * 60 * 1000 });
      return payload;
    };

    const settled = await Promise.all(requested.map((s) => fetchOneFundMetric(s)));
    const metrics: Record<string, any> = {};
    settled.forEach((item) => {
      metrics[item.symbol] = item;
    });
    res.json({ metrics, fetchedAt: Date.now() });
  });

  app.get('/api/market/search', async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q || q.length > 60) {
      res.json({ results: [] });
      return;
    }

    const bundle = getNordicBundle();
    const pq = parseSearchQuery(q);
    const localHits = searchLocalCatalog(q, 12);

    try {
      const compactUpper = q.toUpperCase().replace(/[\s.,-]+/g, '');
      const aliasTarget = SERVER_SYMBOL_ALIASES[q.toUpperCase()] || SERVER_SYMBOL_ALIASES[compactUpper];
      const dotClassMatch = q.trim().match(/^([A-Za-z]{1,5})\.([AB])$/i);
      const searchQueries = dotClassMatch
        ? [`${dotClassMatch[1].toUpperCase()}-${dotClassMatch[2].toUpperCase()}`, q]
        : [q];

      let rawQuotes: any[] = [];
      for (const sq of searchQueries) {
        for (const fuzzy of [false, true]) {
          const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(
            sq
          )}&quotesCount=10&newsCount=0&enableFuzzyQuery=${fuzzy}`;
          const response = await fetch(url, { headers: YAHOO_HEADERS, signal: AbortSignal.timeout(6000) });
          if (!response.ok) continue;
          const json = (await response.json()) as any;
          const candidateQuotes = (Array.isArray(json?.quotes) ? json.quotes : []).filter(
            (item: any) =>
              item?.symbol &&
              ['EQUITY', 'ETF', 'INDEX', 'CRYPTOCURRENCY', 'MUTUALFUND'].includes(item.quoteType)
          );
          if (candidateQuotes.length > 0) {
            rawQuotes = candidateQuotes;
            break;
          }
        }
        if (rawQuotes.length > 0) break;
      }

      const scoredMap = new Map<
        string,
        {
          score: number;
          item: {
            symbol: string;
            name: string;
            exchange: string;
            type: string;
            fee?: number;
            isin?: string;
            currency?: string;
          };
        }
      >();

      const upsertScored = (
        score: number,
        item: {
          symbol: string;
          name: string;
          exchange: string;
          type: string;
          fee?: number;
          isin?: string;
          currency?: string;
        }
      ) => {
        const key = item.symbol.toUpperCase();
        const prev = scoredMap.get(key);
        if (!prev || score > prev.score) {
          scoredMap.set(key, {
            score,
            item: prev
              ? {
                  ...prev.item,
                  ...item,
                  fee: item.fee ?? prev.item.fee,
                  isin: item.isin ?? prev.item.isin,
                  currency: item.currency ?? prev.item.currency,
                }
              : item,
          });
        }
      };

      if (aliasTarget) {
        const nq = bundle.quotes[aliasTarget];
        const aliasType =
          aliasTarget.startsWith('GBSE.') || aliasTarget === 'XACTHDIV.ST' || nq?.t === 'F'
            ? 'ETF'
            : nq?.t === 'M'
              ? 'MUTUALFUND'
              : 'EQUITY';
        upsertScored(1050, {
          symbol: aliasTarget,
          name: SERVER_CANONICAL_NAMES[aliasTarget] || nq?.n || aliasTarget,
          exchange:
            nq?.ex ||
            (aliasTarget.endsWith('.PA')
              ? 'Euronext Paris'
              : aliasTarget.endsWith('.L')
                ? 'London SE'
                : aliasTarget.endsWith('.MI')
                  ? 'MIL'
                  : aliasTarget.endsWith('.ST')
                    ? 'STO'
                    : ''),
          type: aliasType,
          fee: typeof nq?.ter === 'number' ? nq.ter : undefined,
          isin: nq?.isin,
          currency: nq?.cur,
        });
      }

      for (const local of localHits) {
        upsertScored(local.score, {
          symbol: local.symbol,
          name: SERVER_CANONICAL_NAMES[local.symbol] || local.name,
          exchange: local.exchange,
          type: local.type,
          fee: local.fee,
          isin: local.isin,
          currency: local.currency,
        });
      }

      rawQuotes.slice(0, 10).forEach((item, idx) => {
        const sym = String(item.symbol).toUpperCase();
        const nq = bundle.quotes[sym];
        const displayName = String(
          SERVER_CANONICAL_NAMES[sym] || item.longname || item.shortname || nq?.n || sym
        );
        const exchangeDisp = String(item.exchDisp || item.exchange || nq?.ex || '');
        const quoteType = String(item.quoteType || dirTypeCodeToQuoteType(nq?.t));
        const indexed = buildIndexedInstrument(
          sym,
          displayName,
          `${exchangeDisp} ${item.exchange || ''}`.trim(),
          quoteType,
          nq?.isin,
          typeof nq?.ter === 'number' ? nq.ter : undefined,
          nq?.cur
        );
        const matchedScore = scoreIndexedInstrument(pq, indexed);
        // Only grant a live bonus when the Yahoo candidate actually matches our normalized query;
        // otherwise keep Yahoo fuzzy guesses (e.g. ALAB for "Astra Zenca") at low fallback score.
        const finalScore =
          matchedScore > 0
            ? matchedScore + (indexed.otc ? 0 : 25) - idx * 2
            : Math.max(80, 180 - idx * 10 - (indexed.otc ? 120 : 0));

        upsertScored(finalScore, {
          symbol: sym,
          name: displayName,
          exchange: exchangeDisp,
          type: quoteType,
          fee: typeof nq?.ter === 'number' ? nq.ter : undefined,
          isin: nq?.isin,
          currency: nq?.cur,
        });
      });

      const results = Array.from(scoredMap.values())
        .sort((a, b) => b.score - a.score || a.item.name.length - b.item.name.length)
        .slice(0, 12)
        .map((x) => x.item);

      res.json({ results });
    } catch {
      res.json({
        results: localHits.slice(0, 12).map(({ symbol, name, exchange, type, fee, isin, currency }) => ({
          symbol,
          name,
          exchange,
          type,
          fee,
          isin,
          currency,
        })),
      });
    }
  });

  if (!IS_PROD) {
    app.use('/InvPortTrack/market-snapshot', express.static(path.resolve(__dirname, 'public', 'market-snapshot')));
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use('/InvPortTrack', express.static(distPath));
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Meridian server running on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start Meridian server:', err);
  process.exit(1);
});
