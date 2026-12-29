import express from 'express';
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
  'GBSE.MI': 'WisdomTree Physical Gold - EUR Daily Hedged',
  'GBSE.PA': 'WisdomTree Physical Gold - EUR Daily Hedged',
  'XACTHDIV.ST': 'XACT Norden Högutdelande (UCITS ETF)',
};

function sanitizeSymbol(raw: string): string | null {
  const trimmed = raw.trim().toUpperCase();
  const compact = trimmed.replace(/[\s.,-]+/g, '');
  const mapped = SERVER_SYMBOL_ALIASES[trimmed] || SERVER_SYMBOL_ALIASES[compact] || trimmed;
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
  if (range === '5y') {
    return d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
  }
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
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
      )}?modules=financialData,summaryDetail,defaultKeyStatistics,incomeStatementHistory&crumb=${encodeURIComponent(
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
      };

      fundamentalsCache.set(symbol, { data, expiresAt: now + 5 * 60 * 1000 });
      return data;
    } catch {
      // Retry on next attempt/host
    }
  }

  return { ...EMPTY_FUNDAMENTALS };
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
        if (mapped) {
          const direct = await fetchYahooQuote(mapped, fresh);
          if (direct) return direct;
        }
        // Fallback: resolve ISINs or bare international tickers via Yahoo Finance Search
        const hit = await resolveYahooSearchSymbol(reqSym);
        if (hit?.symbol) {
          const resolvedQuote = await fetchYahooQuote(hit.symbol, fresh);
          if (resolvedQuote) {
            if (resolvedQuote.name === resolvedQuote.symbol && hit.name) {
              resolvedQuote.name = hit.name;
            }
            return resolvedQuote;
          }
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
        let [quote, fund, chart, chart5y] = sym
          ? await Promise.all([
              fetchYahooQuote(sym, fresh),
              fetchYahooFundamentals(sym, fresh),
              fetchYahooChart(sym, '1y'),
              fetchYahooChart(sym, '5y'),
            ])
          : [null, { ...EMPTY_FUNDAMENTALS }, null, null];

        if (!quote && !chart) {
          const hit = await resolveYahooSearchSymbol(reqSym);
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

    // Fallback: try Yahoo Search if caller passed a company name or unmapped symbol
    try {
      const searchUrl = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(rawParam)}&quotesCount=5&newsCount=0&enableFuzzyQuery=true`;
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
            res.json(chart);
            return;
          }
        }
      }
    } catch {
      // ignore search error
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

  app.get('/api/market/search', async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q || q.length > 60) {
      res.json({ results: [] });
      return;
    }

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
          const response = await fetch(url, { headers: YAHOO_HEADERS });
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

      const results = rawQuotes.slice(0, 8).map((item: any) => {
        const sym = String(item.symbol);
        const upperSym = sym.toUpperCase();
        return {
          symbol: sym,
          name: String(
            SERVER_CANONICAL_NAMES[upperSym] || item.longname || item.shortname || sym
          ),
          exchange: String(item.exchDisp || item.exchange || ''),
          type: String(item.quoteType || 'EQUITY'),
        };
      });

      if (aliasTarget && !results.some((r) => r.symbol.toUpperCase() === aliasTarget)) {
        results.unshift({
          symbol: aliasTarget,
          name: SERVER_CANONICAL_NAMES[aliasTarget] || aliasTarget,
          exchange: aliasTarget.endsWith('.MI') ? 'MIL' : aliasTarget.endsWith('.ST') ? 'STO' : '',
          type: aliasTarget.startsWith('GBSE.') || aliasTarget === 'XACTHDIV.ST' ? 'ETF' : 'EQUITY',
        });
      }

      res.json({ results: results.slice(0, 8) });
    } catch {
      res.json({ results: [] });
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
