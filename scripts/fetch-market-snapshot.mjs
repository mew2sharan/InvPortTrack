// Fetches real Yahoo Finance historical OHLCV + FX rates into public/market-snapshot/
// (tiny index.json for quotes + per-symbol charts/*.json loaded on demand)
// so static deployments (GitHub Pages) have real market charts with zero CORS issues.
import fs from 'node:fs';
import path from 'node:path';

const SYMBOLS = [
  // Major Benchmarks & Global Indexes
  '^GSPC',
  '^IXIC',
  '^DJI',
  '^RUT',
  '^OMX',
  '^OMXC25',
  '^GDAXI',
  '^NSEI',
  '^HSI',
  '^STI',
  '^N225',
  // Gold Options
  'GC=F',
  'GLD',
  // Popular US Stocks & ETFs
  'AAPL',
  'MSFT',
  'NVDA',
  'GOOGL',
  'GOOG',
  'AMZN',
  'TSLA',
  'META',
  'BRK-B',
  'JPM',
  'JNJ',
  'XOM',
  'V',
  'PG',
  'MA',
  'UNH',
  'HD',
  'CVX',
  'MRK',
  'ABBV',
  'PEP',
  'KO',
  'COST',
  'WMT',
  'BAC',
  'NFLX',
  'DIS',
  'AMD',
  'INTC',
  'QCOM',
  'AVGO',
  'ASML',
  'ORCL',
  'CRM',
  'ADBE',
  'PLTR',
  'TSM',
  'NVO',
  'SPOT',
  'SPY',
  'QQQ',
  'VOO',
  'VTI',
  'SCHD',
  // Swedish / Nordic (Avanza)
  'INVE-B.ST',
  'VOLV-B.ST',
  'EQT.ST',
  'ERIC-B.ST',
  'HM-B.ST',
  'ATCO-A.ST',
  'ATCO-B.ST',
  'AZN.ST',
  'ABB.ST',
  'SEB-A.ST',
  'SHB-A.ST',
  'SWED-A.ST',
  'NDA-SE.ST',
  'ASSA-B.ST',
  'SAND.ST',
  'HEX-B.ST',
  'EVO.ST',
  'SAAB-B.ST',
  'SKF-B.ST',
  'SCA-B.ST',
  'ALFA.ST',
  'ESSITY-B.ST',
  'TELIA.ST',
  'TEL2-B.ST',
  'KINV-B.ST',
  'LATO-B.ST',
  'NIBE-B.ST',
  'BOL.ST',
  'AVANZA.ST',
  'INDU-A.ST',
  'LUND-B.ST',
  'VOLCAR-B.ST',
  'SWEC-B.ST',
  'ELUX-B.ST',
  'GETI-B.ST',
  'SECU-B.ST',
  'NOVO-B.CO',
  // Europe, Gold ETPs, Nordic ETFs & Crypto
  'GBSE.MI',
  'GBSE.PA',
  'XACTHDIV.ST',
  'SAP.DE',
  'MC.PA',
  'BTC-USD',
  'ETH-USD',
];

const CANONICAL_ETP_NAMES = {
  'GBSE.MI': 'WisdomTree Physical Gold - EUR Daily Hedged',
  'GBSE.PA': 'WisdomTree Physical Gold - EUR Daily Hedged',
  'XACTHDIV.ST': 'XACT Norden Högutdelande (UCITS ETF)',
};

const FX_CURRENCIES = ['USD', 'EUR', 'GBP', 'NOK', 'DKK', 'CAD', 'CHF', 'INR', 'HKD', 'SGD', 'JPY', 'AUD'];

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'application/json',
};

const SA_EXCHANGE_SUFFIX_MAP = {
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
};

function inferCurrencyFromSuffix(symbol = '') {
  const upper = symbol.trim().toUpperCase();
  if (upper.endsWith('.ST')) return 'SEK';
  if (upper.endsWith('.OL')) return 'NOK';
  if (upper.endsWith('.CO')) return 'DKK';
  if (/\.(HE|DE|F|PA|AS|MI|MC|BR|VI|IR|LS)$/.test(upper)) return 'EUR';
  if (upper.endsWith('.L') || upper.endsWith('.IL')) return 'GBP';
  if (/\.(TO|V|CN)$/.test(upper)) return 'CAD';
  if (/\.(SW|S)$/.test(upper)) return 'CHF';
  if (/\.(NS|BO)$/.test(upper)) return 'INR';
  if (upper.endsWith('.T')) return 'JPY';
  if (upper.endsWith('.HK')) return 'HKD';
  if (upper.endsWith('.AX')) return 'AUD';
  if (upper.endsWith('.SI')) return 'SGD';
  return 'USD';
}

function normalizeCurrency(raw, symbol = '') {
  if (!raw || typeof raw !== 'string') return inferCurrencyFromSuffix(symbol);
  if (raw === 'GBp' || raw === 'GBX') return 'GBP';
  return raw.toUpperCase();
}

function round(n, decimals = 2) {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

function safeSymbolKey(symbol) {
  return symbol.toUpperCase().replace(/[^A-Z0-9._-]/g, '_');
}

function toFiniteNumber(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (raw && typeof raw === 'object' && 'raw' in raw && typeof raw.raw === 'number' && Number.isFinite(raw.raw)) {
    return raw.raw;
  }
  return null;
}

async function getYahooCrumb() {
  for (const endpoint of ['https://fc.yahoo.com', 'https://login.yahoo.com']) {
    try {
      const cookieRes = await fetch(endpoint, {
        headers: { 'User-Agent': HEADERS['User-Agent'] },
        redirect: 'manual',
        signal: AbortSignal.timeout(7000),
      });
      const setCookies =
        typeof cookieRes.headers.getSetCookie === 'function'
          ? cookieRes.headers.getSetCookie()
          : [cookieRes.headers.get('set-cookie')].filter(Boolean);
      const cookie = setCookies.map((c) => c.split(';')[0]).filter(Boolean).join('; ');
      if (!cookie) continue;

      for (const host of ['query1.finance.yahoo.com', 'query2.finance.yahoo.com']) {
        try {
          const crumbRes = await fetch(`https://${host}/v1/test/getcrumb`, {
            headers: { 'User-Agent': HEADERS['User-Agent'], Cookie: cookie },
            signal: AbortSignal.timeout(7000),
          });
          if (!crumbRes.ok) continue;
          const crumb = (await crumbRes.text()).trim();
          if (crumb && crumb.length <= 64 && !crumb.startsWith('<')) {
            return { cookie, crumb };
          }
        } catch {
          // Try next host
        }
      }
    } catch {
      // Try next endpoint
    }
  }
  return null;
}

function parseStockAnalysisTargetHtml(html) {
  const blockMatch = html.match(/targets:\{([^}]{1,300})\}/);
  let targetLow = null;
  let targetHigh = null;
  let targetMedian = null;
  let targetMean = null;
  let analystCount = null;
  let currency = null;

  const numField = (src, key) => {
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

  if (targetMean === null && targetMedian !== null) targetMean = targetMedian;
  if (targetMean === null) return null;
  return { targetMean, targetLow, targetHigh, targetMedian, analystCount, currency };
}

async function fetchStockAnalysisForecast(symbol) {
  const upper = symbol.toUpperCase();
  if (upper.startsWith('^') || upper.includes('=F') || upper.endsWith('-USD')) return null;

  const dotIdx = upper.lastIndexOf('.');
  let url = '';
  if (dotIdx > 0) {
    const base = upper.slice(0, dotIdx);
    const suffix = upper.slice(dotIdx + 1);
    const saExch = SA_EXCHANGE_SUFFIX_MAP[suffix];
    if (saExch) {
      url = `https://stockanalysis.com/quote/${saExch}/${encodeURIComponent(base.replace(/-/g, '.'))}/forecast/`;
    }
  } else {
    url = `https://stockanalysis.com/stocks/${encodeURIComponent(upper.toLowerCase().replace(/-/g, '.'))}/forecast/`;
  }

  if (url) {
    try {
      const r = await fetch(url, {
        headers: { 'User-Agent': HEADERS['User-Agent'] },
        signal: AbortSignal.timeout(5000),
      });
      if (r.ok) {
        const parsed = parseStockAnalysisTargetHtml(await r.text());
        if (parsed) return parsed;
      }
    } catch {
      // Fall through to search
    }
  }

  try {
    const base = dotIdx > 0 ? upper.slice(0, dotIdx) : upper;
    const suffix = dotIdx > 0 ? upper.slice(dotIdx + 1) : '';
    const saExch = SA_EXCHANGE_SUFFIX_MAP[suffix];
    const sr = await fetch(`https://stockanalysis.com/api/search?q=${encodeURIComponent(base)}`, {
      headers: { 'User-Agent': HEADERS['User-Agent'] },
      signal: AbortSignal.timeout(4000),
    });
    if (!sr.ok) return null;
    const sj = await sr.json();
    const list = Array.isArray(sj?.data) ? sj.data : Array.isArray(sj) ? sj : [];
    const match = list.find((item) => {
      const slug = String(item?.s || '').toLowerCase();
      if (!slug) return false;
      return saExch ? slug.startsWith(`${saExch}/`) : !slug.includes('/');
    });
    if (!match?.s) return null;
    const slug = String(match.s);
    const resolvedUrl = slug.includes('/')
      ? `https://stockanalysis.com/quote/${slug}/forecast/`
      : `https://stockanalysis.com/stocks/${slug.toLowerCase()}/forecast/`;
    const r2 = await fetch(resolvedUrl, {
      headers: { 'User-Agent': HEADERS['User-Agent'] },
      signal: AbortSignal.timeout(5000),
    });
    if (!r2.ok) return null;
    return parseStockAnalysisTargetHtml(await r2.text());
  } catch {
    return null;
  }
}

async function fetchSymbolFundamentals(symbol, chartRes, auth, fxToSek) {
  const upper = symbol.toUpperCase();
  if (upper.startsWith('^') || upper.includes('=F') || upper.endsWith('-USD')) return null;

  const tradeCurrency = chartRes?.meta?.currency || inferCurrencyFromSuffix(upper);
  const price = chartRes?.meta?.price || 0;
  let result = null;

  if (auth) {
    for (const host of ['query1.finance.yahoo.com', 'query2.finance.yahoo.com']) {
      try {
        const url = `https://${host}/v10/finance/quoteSummary/${encodeURIComponent(
          symbol
        )}?modules=financialData,summaryDetail,defaultKeyStatistics,incomeStatementHistory&crumb=${encodeURIComponent(
          auth.crumb
        )}`;
        const res = await fetch(url, {
          headers: { 'User-Agent': HEADERS['User-Agent'], Cookie: auth.cookie, Accept: 'application/json' },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) continue;
        const json = await res.json();
        result = json?.quoteSummary?.result?.[0] || null;
        if (result) break;
      } catch {
        // Try alternate host
      }
    }
  }

  const fin = result?.financialData || {};
  const detail = result?.summaryDetail || {};
  const stats = result?.defaultKeyStatistics || {};
  const incomeStatements = Array.isArray(result?.incomeStatementHistory?.incomeStatementHistory)
    ? result.incomeStatementHistory.incomeStatementHistory
    : [];

  const trailingPERaw = toFiniteNumber(detail.trailingPE);
  const forwardPERaw = toFiniteNumber(detail.forwardPE);
  const trailingPE = trailingPERaw !== null ? round(trailingPERaw, 2) : null;
  const forwardPE = forwardPERaw !== null ? round(forwardPERaw, 2) : null;
  const fiftyRaw = toFiniteNumber(detail.fiftyDayAverage);
  const twoHundredRaw = toFiniteNumber(detail.twoHundredDayAverage);

  const totalDebt = toFiniteNumber(fin.totalDebt);
  const totalCash = toFiniteNumber(fin.totalCash);
  const ebitda = toFiniteNumber(fin.ebitda);
  const netDebt = totalDebt !== null && totalCash !== null ? Math.round(totalDebt - totalCash) : null;
  const debtToEbitda = totalDebt !== null && ebitda !== null && ebitda > 0 ? round(totalDebt / ebitda, 2) : null;
  const netDebtToEbitda = netDebt !== null && ebitda !== null && ebitda > 0 ? round(netDebt / ebitda, 2) : null;
  const financialCurrency =
    typeof fin.financialCurrency === 'string' && fin.financialCurrency.trim()
      ? normalizeCurrency(fin.financialCurrency)
      : null;

  const sharesOutstanding =
    toFiniteNumber(stats.impliedSharesOutstanding) ?? toFiniteNumber(stats.sharesOutstanding);
  const peHistory = [];
  if (incomeStatements.length > 0 && sharesOutstanding > 0 && chartRes?.rows?.length > 0) {
    let fxFactor = 1;
    if (financialCurrency && financialCurrency !== tradeCurrency) {
      const finRate = fxToSek[financialCurrency];
      const tradeRate = fxToSek[tradeCurrency];
      if (finRate > 0 && tradeRate > 0) fxFactor = finRate / tradeRate;
    }
    const sortedStmts = incomeStatements
      .map((s) => ({
        endDate: typeof s?.endDate?.fmt === 'string' ? s.endDate.fmt : '',
        netIncome: toFiniteNumber(s?.netIncome),
      }))
      .filter((s) => s.endDate && s.netIncome > 0)
      .sort((a, b) => a.endDate.localeCompare(b.endDate));

    for (const stmt of sortedStmts) {
      const targetTs = Date.parse(`${stmt.endDate}T00:00:00Z`);
      if (!Number.isFinite(targetTs)) continue;
      let bestRow = null;
      let bestDiff = Infinity;
      for (const row of chartRes.rows) {
        const diff = Math.abs(Date.parse(`${row[0]}T00:00:00Z`) - targetTs);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestRow = row;
        }
      }
      if (!bestRow || bestDiff > 40 * 24 * 3600 * 1000) continue;
      const epsInTradeCur = (stmt.netIncome * fxFactor) / sharesOutstanding;
      if (!(epsInTradeCur > 0)) continue;
      const yrPe = bestRow[4] / epsInTradeCur;
      if (Number.isFinite(yrPe) && yrPe > 0 && yrPe <= 300) {
        peHistory.push({ year: stmt.endDate.slice(0, 4), pe: round(yrPe, 2) });
      }
    }
  }

  let avgPe = null;
  let medianPe = null;
  if (peHistory.length >= 2) {
    const vals = peHistory.map((p) => p.pe).sort((a, b) => a - b);
    avgPe = round(vals.reduce((acc, v) => acc + v, 0) / vals.length, 2);
    const mid = Math.floor(vals.length / 2);
    medianPe = round(vals.length % 2 === 1 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2, 2);
  }

  const finCurrentPrice = toFiniteNumber(fin.currentPrice);
  const targetScale =
    finCurrentPrice && price > 0 && finCurrentPrice / price > 80 && finCurrentPrice / price < 120 ? 0.01 : 1;
  const scaleTarget = (val) => (val !== null && val > 0 ? round(val * targetScale, 2) : null);

  let analystTargetPrice = scaleTarget(toFiniteNumber(fin.targetMeanPrice));
  let analystTargetLow = scaleTarget(toFiniteNumber(fin.targetLowPrice));
  let analystTargetHigh = scaleTarget(toFiniteNumber(fin.targetHighPrice));
  let analystTargetMedian = scaleTarget(toFiniteNumber(fin.targetMedianPrice));
  const analystCountRaw = toFiniteNumber(fin.numberOfAnalystOpinions);
  let analystCount = analystCountRaw !== null ? Math.round(analystCountRaw) : null;
  const recommendationKey =
    typeof fin.recommendationKey === 'string' &&
    fin.recommendationKey.trim() &&
    fin.recommendationKey.trim().toLowerCase() !== 'none'
      ? fin.recommendationKey.trim().toLowerCase()
      : null;

  if (analystTargetPrice === null) {
    const sa = await fetchStockAnalysisForecast(upper);
    if (sa && sa.targetMean !== null) {
      const currencyOk = !sa.currency || sa.currency === tradeCurrency;
      const ratioOk = !(price > 0) || (sa.targetMean / price > 0.1 && sa.targetMean / price < 10);
      if (currencyOk && ratioOk) {
        analystTargetPrice = round(sa.targetMean, 2);
        analystTargetLow = sa.targetLow !== null ? round(sa.targetLow, 2) : null;
        analystTargetHigh = sa.targetHigh !== null ? round(sa.targetHigh, 2) : null;
        analystTargetMedian = sa.targetMedian !== null ? round(sa.targetMedian, 2) : null;
        analystCount = sa.analystCount ?? analystCount;
      }
    }
  }

  const pe = trailingPE ?? forwardPE ?? null;
  if (
    pe === null &&
    analystTargetPrice === null &&
    netDebt === null &&
    debtToEbitda === null &&
    peHistory.length === 0
  ) {
    return null;
  }

  return {
    sma50: fiftyRaw !== null ? round(fiftyRaw, 2) : null,
    sma200: twoHundredRaw !== null ? round(twoHundredRaw, 2) : null,
    pe,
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
    recommendationKey,
    netDebt,
    totalDebt,
    totalCash,
    ebitda,
    debtToEbitda,
    netDebtToEbitda,
    financialCurrency,
  };
}

async function fetchSymbol(symbol) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5y&interval=1d&includePrePost=false&events=div`;
  try {
    const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
    if (!res.ok) return null;
    const json = await res.json();
    const result = json?.chart?.result?.[0];
    if (!result?.meta) return null;

    const meta = result.meta;
    const isPence = meta.currency === 'GBp';
    const scale = isPence ? 0.01 : 1;
    const timestamps = result.timestamp || [];
    const quoteObj = result.indicators?.quote?.[0] || {};
    const opens = quoteObj.open || [];
    const highs = quoteObj.high || [];
    const lows = quoteObj.low || [];
    const closes = quoteObj.close || [];
    const volumes = quoteObj.volume || [];

    // Compact rows: [isoDate, open, high, low, close, volume]
    const rows = [];
    for (let i = 0; i < timestamps.length; i++) {
      const c = closes[i];
      if (typeof c !== 'number' || !Number.isFinite(c)) continue;
      const sc = c * scale;
      const o = typeof opens[i] === 'number' && Number.isFinite(opens[i]) ? opens[i] * scale : sc;
      const h = typeof highs[i] === 'number' && Number.isFinite(highs[i]) ? highs[i] * scale : sc;
      const l = typeof lows[i] === 'number' && Number.isFinite(lows[i]) ? lows[i] * scale : sc;
      const v = typeof volumes[i] === 'number' && Number.isFinite(volumes[i]) ? Math.round(volumes[i]) : 0;
      const iso = new Date(timestamps[i] * 1000).toISOString().slice(0, 10);
      rows.push([iso, round(o, 2), round(h, 2), round(l, 2), round(sc, 2), v]);
    }

    if (rows.length < 2) return null;

    const last = rows[rows.length - 1];
    const prev = rows[rows.length - 2];
    const price =
      typeof meta.regularMarketPrice === 'number'
        ? round(meta.regularMarketPrice * scale, 2)
        : last[4];
    const previousClose = prev[4];
    const change = round(price - previousClose, 2);
    const changePercent = previousClose > 0 ? round((change / previousClose) * 100, 2) : 0;
    const sparkline = rows.slice(-20).map((r) => ({
      t: Date.parse(`${r[0]}T00:00:00Z`),
      c: r[4],
    }));

    const rawDivs = result?.events?.dividends || {};
    const divEvents = Object.values(rawDivs)
      .map((d) => ({
        ts: Number(d?.date || 0) * 1000,
        date: new Date(Number(d?.date || 0) * 1000).toISOString().slice(0, 10),
        amount: round(Number(d?.amount || 0) * scale, 4),
      }))
      .filter((d) => d.ts > 0 && Number.isFinite(d.amount) && d.amount > 0)
      .sort((a, b) => a.ts - b.ts);

    const oneYearAgo = Date.now() - 365 * 24 * 3600 * 1000;
    const ttmDivs = divEvents.filter((d) => d.ts >= oneYearAgo);
    const annualDps = round(ttmDivs.reduce((acc, d) => acc + d.amount, 0), 4);
    const yieldPercent = price > 0 ? round((annualDps / price) * 100, 2) : 0;
    const frequency =
      ttmDivs.length >= 10 ? 12 : ttmDivs.length >= 3 ? 4 : ttmDivs.length === 2 ? 2 : ttmDivs.length === 1 ? 1 : 0;
    const lastDiv = divEvents[divEvents.length - 1] || null;
    const dividend =
      divEvents.length > 0
        ? {
            currency: normalizeCurrency(meta.currency),
            annualDps,
            frequency,
            yieldPercent,
            lastExDate: lastDiv?.date || null,
            lastAmount: lastDiv?.amount || 0,
            payouts: divEvents.slice(-60).map((d) => [d.date, d.amount]),
          }
        : null;

    return {
      meta: {
        symbol: meta.symbol || symbol,
        name: meta.longName || meta.shortName || CANONICAL_ETP_NAMES[(meta.symbol || symbol).toUpperCase()] || symbol,
        currency: normalizeCurrency(meta.currency),
        exchange: meta.fullExchangeName || meta.exchangeName || '',
        price,
        previousClose,
        open: last[1],
        dayHigh: last[2],
        dayLow: last[3],
        volume: last[5],
        change,
        changePercent,
        marketTime: Date.now(),
        marketState: 'CLOSED',
        sparkline,
      },
      rows,
      dividend,
    };
  } catch {
    return null;
  }
}

async function fetchFxPairPrice(pair) {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(pair)}?range=1d&interval=1d`;
    const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const json = await res.json();
    const p = json?.chart?.result?.[0]?.meta?.regularMarketPrice;
    return typeof p === 'number' && Number.isFinite(p) && p > 0 ? p : null;
  } catch {
    return null;
  }
}

async function fetchRateToSek(currency) {
  if (currency === 'SEK') return 1;
  const direct = await fetchFxPairPrice(`${currency}SEK=X`);
  if (direct !== null) return round(direct, 6);
  const inverse = await fetchFxPairPrice(`SEK${currency}=X`);
  if (inverse !== null && inverse > 0) return round(1 / inverse, 6);
  return null;
}

async function buildGlobalDirectory(outRoot, snapshotQuotes) {
  const map = new Map();
  const upsert = (symbol, name, exchange, typeCode) => {
    const sym = String(symbol || '').trim().toUpperCase();
    const nm = String(name || '').trim();
    if (!sym || !nm || sym.length > 20) return;
    if (!map.has(sym)) {
      map.set(sym, [sym, nm, String(exchange || '').trim(), typeCode || 'E']);
    }
  };

  // 1. Snapshot quotes first (highest priority, preserves exact Nordic/European suffixes & ETP names)
  Object.entries(snapshotQuotes || {}).forEach(([sym, q]) => {
    const upper = sym.toUpperCase();
    const typeCode = upper.startsWith('^')
      ? 'I'
      : upper.endsWith('-USD')
        ? 'C'
        : upper.startsWith('GBSE.') ||
            ['SPY', 'QQQ', 'VOO', 'VTI', 'SCHD', 'GLD', 'XACTHDIV.ST'].includes(upper)
          ? 'F'
          : 'E';
    upsert(upper, q?.name || CANONICAL_ETP_NAMES[upper] || upper, q?.exchange || '', typeCode);
  });

  // 2. SEC EDGAR US & ADR stocks / funds
  try {
    const secRes = await fetch('https://www.sec.gov/files/company_tickers_exchange.json', {
      headers: { 'User-Agent': 'MeridianPortfolio/1.0 (support@meridian-portfolio.app)' },
      signal: AbortSignal.timeout(10000),
    });
    if (secRes.ok) {
      const secJson = await secRes.json();
      const fields = Array.isArray(secJson?.fields) ? secJson.fields : [];
      const rows = Array.isArray(secJson?.data) ? secJson.data : [];
      const idxName = fields.indexOf('name') >= 0 ? fields.indexOf('name') : 1;
      const idxTicker = fields.indexOf('ticker') >= 0 ? fields.indexOf('ticker') : 2;
      const idxExch = fields.indexOf('exchange') >= 0 ? fields.indexOf('exchange') : 3;
      for (const row of rows) {
        if (!Array.isArray(row)) continue;
        upsert(row[idxTicker], row[idxName], row[idxExch] || 'US', 'E');
      }
    }
  } catch {
    // Non-fatal: keep directory build resilient
  }

  // 3. NASDAQ ETF screener (~5,700 ETFs)
  try {
    const etfRes = await fetch(
      'https://api.nasdaq.com/api/screener/etf?tableonly=true&limit=6000&download=true',
      {
        headers: { 'User-Agent': HEADERS['User-Agent'], Accept: 'application/json' },
        signal: AbortSignal.timeout(10000),
      }
    );
    if (etfRes.ok) {
      const etfJson = await etfRes.json();
      const rows = etfJson?.data?.data?.rows || etfJson?.data?.rows || [];
      for (const row of rows) {
        upsert(row?.symbol, row?.companyName, 'US ETF', 'F');
      }
    }
  } catch {
    // Non-fatal
  }

  if (map.size < 200) return;

  const dirPath = path.join(outRoot, 'directory.json');
  fs.writeFileSync(dirPath, JSON.stringify(Array.from(map.values())));
  const kb = (fs.statSync(dirPath).size / 1024).toFixed(1);
  console.log(`Wrote ${dirPath} (${map.size} searchable instruments, ${kb} KB).`);
}

async function main() {
  console.log(`Fetching real market snapshot for ${SYMBOLS.length} symbols...`);
  const outRoot = path.resolve(process.cwd(), 'public', 'market-snapshot');
  const chartsDir = path.join(outRoot, 'charts');
  fs.mkdirSync(chartsDir, { recursive: true });

  // Clean legacy single-file snapshot if present
  const legacyFile = path.resolve(process.cwd(), 'public', 'market-snapshot.json');
  if (fs.existsSync(legacyFile)) fs.unlinkSync(legacyFile);

  const quotes = {};
  const availableCharts = {};
  const dividends = {};
  const chartResultsBySym = {};
  const batchSize = 8;

  for (let i = 0; i < SYMBOLS.length; i += batchSize) {
    const batch = SYMBOLS.slice(i, i + batchSize);
    const results = await Promise.all(batch.map((sym) => fetchSymbol(sym)));
    batch.forEach((sym, idx) => {
      const res = results[idx];
      if (!res) return;
      const upper = sym.toUpperCase();
      const key = safeSymbolKey(upper);
      quotes[upper] = res.meta;
      availableCharts[upper] = key;
      chartResultsBySym[upper] = res;
      if (res.dividend) dividends[upper] = res.dividend;

      fs.writeFileSync(
        path.join(chartsDir, `${key}.json`),
        JSON.stringify({
          meta: res.meta,
          rows: res.rows,
        })
      );
    });
  }

  const fxToSek = { SEK: 1 };
  const fxResults = await Promise.all(FX_CURRENCIES.map((c) => fetchRateToSek(c)));
  FX_CURRENCIES.forEach((c, idx) => {
    if (fxResults[idx]) fxToSek[c] = fxResults[idx];
  });

  const auth = await getYahooCrumb();
  const fundamentals = {};
  const fundSymbols = Object.keys(chartResultsBySym);
  for (let i = 0; i < fundSymbols.length; i += batchSize) {
    const batch = fundSymbols.slice(i, i + batchSize);
    const settled = await Promise.all(
      batch.map((sym) => fetchSymbolFundamentals(sym, chartResultsBySym[sym], auth, fxToSek))
    );
    batch.forEach((sym, idx) => {
      if (settled[idx]) fundamentals[sym] = settled[idx];
    });
  }

  const fetchedCount = Object.keys(quotes).length;
  const targetCount = Object.values(fundamentals).filter((f) => f.analystTargetPrice !== null).length;
  console.log(
    `Fetched ${fetchedCount}/${SYMBOLS.length} symbols, ${Object.keys(fundamentals).length} fundamentals (${targetCount} analyst targets), ${Object.keys(dividends).length} dividend schedules, ${Object.keys(fxToSek).length} FX rates.`
  );

  if (fetchedCount === 0) {
    console.warn('Warning: No symbols fetched; keeping existing snapshot if present.');
    return;
  }

  const indexPath = path.join(outRoot, 'index.json');
  fs.writeFileSync(
    indexPath,
    JSON.stringify({
      updatedAt: Date.now(),
      updatedIso: new Date().toISOString(),
      fxToSek,
      quotes,
      availableCharts,
      dividends,
      fundamentals,
    })
  );

  const idxKb = (fs.statSync(indexPath).size / 1024).toFixed(1);
  console.log(`Wrote ${indexPath} (${idxKb} KB) and ${fetchedCount} chart files.`);

  await buildGlobalDirectory(outRoot, quotes);
}

main().catch((err) => {
  console.error('Snapshot generation failed:', err);
  process.exit(0); // Never break the build on transient Yahoo errors
});
