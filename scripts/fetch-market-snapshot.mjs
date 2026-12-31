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
  'ENX.PA',
  'AZN.L',
  'ASML.AS',
  'TTE.PA',
  'AIR.PA',
  'SHEL.L',
  'NESN.SW',
  'NOVN.SW',
  'RACE.MI',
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
  'ENX.PA': 'Euronext N.V.',
  'AZN.L': 'AstraZeneca PLC',
  'AZN.ST': 'AstraZeneca PLC',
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
        )}?modules=financialData,summaryDetail,defaultKeyStatistics,incomeStatementHistory,assetProfile&crumb=${encodeURIComponent(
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
  const profile = result?.assetProfile || {};
  let sector =
    typeof profile.sector === 'string' && profile.sector.trim()
      ? normalizeSectorToGics(profile.sector.trim(), profile.industry || '')
      : null;
  if (!sector) {
    sector = await fetchYahooSearchSector(symbol);
  }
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
    sector === null &&
    pe === null &&
    analystTargetPrice === null &&
    netDebt === null &&
    debtToEbitda === null &&
    peHistory.length === 0
  ) {
    return null;
  }

  return {
    sector,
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

const COUNTRY_TO_YAHOO_SUFFIX = {
  SE: '.ST',
  DE: '.DE',
  DK: '.CO',
  NO: '.OL',
  FI: '.HE',
  FR: '.PA',
  IT: '.MI',
  NL: '.AS',
  GB: '.L',
  UK: '.L',
  CH: '.SW',
  CA: '.TO',
  BE: '.BR',
  ES: '.MC',
  AT: '.VI',
  IE: '.IR',
  PT: '.LS',
  US: '',
};

const EXCHANGE_LABEL_BY_COUNTRY = {
  SE: 'Nasdaq Stockholm',
  DE: 'Xetra',
  DK: 'Nasdaq Copenhagen',
  NO: 'Oslo Bors',
  FI: 'Nasdaq Helsinki',
  FR: 'Euronext Paris',
  IT: 'Borsa Italiana',
  NL: 'Euronext Amsterdam',
  GB: 'London SE',
  CH: 'SIX Swiss',
  BE: 'Euronext Brussels',
  ES: 'BME Madrid',
  AT: 'Vienna SE',
  IE: 'Euronext Dublin',
  PT: 'Euronext Lisbon',
  CA: 'TSX',
  US: 'US',
};

function normalizeNordnetStockSymbol(rawSym = '', country = '') {
  let base = String(rawSym || '').trim();
  if (!base) return '';
  // Nordnet appends lowercase exchange marker letters on select European venues
  if (country === 'GB') base = base.replace(/l$/, '');
  else if (country === 'CH') base = base.replace(/z$/, '');
  else if (country === 'IT') base = base.replace(/m$/, '');
  else if (country === 'ES') base = base.replace(/e$/, '');
  else if (country === 'AT') base = base.replace(/v$/, '');
  base = base
    .toUpperCase()
    .replace(/[\s.]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (!base) return '';
  const suffix = COUNTRY_TO_YAHOO_SUFFIX[country] ?? '';
  return `${base}${suffix}`;
}

function parseSwedishNumber(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/[\s\u00a0]+/g, '')
    .replace(/\u2212/g, '-')
    .replace(',', '.');
  const val = Number.parseFloat(cleaned);
  return Number.isFinite(val) ? val : null;
}

function inferAvanzaEtfSuffix(flagCode = '', marketPlaceName = '') {
  const mp = String(marketPlaceName || '').toLowerCase();
  const fc = String(flagCode || '').trim().toUpperCase();
  if (mp.includes('xetra') || mp.includes('frankfurt')) return { suffix: '.DE', exchange: 'Xetra' };
  if (mp.includes('stockholm') || mp.includes('ngm') || mp.includes('first north')) {
    return { suffix: '.ST', exchange: 'Nasdaq Stockholm' };
  }
  if (mp.includes('toronto') || fc === 'CA') return { suffix: '.TO', exchange: 'TSX' };
  if (mp.includes('köpenhamn') || mp.includes('copenhagen') || fc === 'DK') {
    return { suffix: '.CO', exchange: 'Nasdaq Copenhagen' };
  }
  if (mp.includes('oslo') || fc === 'NO') return { suffix: '.OL', exchange: 'Oslo Bors' };
  if (mp.includes('helsingfors') || mp.includes('helsinki') || fc === 'FI') {
    return { suffix: '.HE', exchange: 'Nasdaq Helsinki' };
  }
  if (mp.includes('london') || fc === 'GB' || fc === 'UK') return { suffix: '.L', exchange: 'London SE' };
  if (mp.includes('paris') || fc === 'FR') return { suffix: '.PA', exchange: 'Euronext Paris' };
  if (mp.includes('milano') || fc === 'IT') return { suffix: '.MI', exchange: 'Borsa Italiana' };
  if (mp.includes('amsterdam') || fc === 'NL') return { suffix: '.AS', exchange: 'Euronext Amsterdam' };
  const suffix = COUNTRY_TO_YAHOO_SUFFIX[fc] ?? '';
  const exchange = EXCHANGE_LABEL_BY_COUNTRY[fc] || marketPlaceName || 'Avanza';
  return { suffix, exchange };
}

function parseAvanzaEtfTitle(rawTitle = '') {
  const trimmed = String(rawTitle || '').trim();
  const m = trimmed.match(/^(.*)\s+\(([^()]{1,24})\)$/);
  if (!m) return null;
  const cleanName = m[1].trim();
  const bareTicker = m[2].trim().toUpperCase().replace(/\s+/g, '-');
  if (!bareTicker || !/^[A-Z0-9.-]{1,18}$/.test(bareTicker)) return null;
  return { cleanName, bareTicker };
}

async function fetchAvanzaBundle() {
  const funds = [];
  const etfs = [];

  // 1. Avanza Mutual Funds (~1,500+ funds via fund-guide API)
  try {
    const firstRes = await fetch('https://www.avanza.se/_api/fund-guide/list', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': HEADERS['User-Agent'],
        Accept: 'application/json',
      },
      body: JSON.stringify({ startIndex: 0, limit: 20 }),
      signal: AbortSignal.timeout(10000),
    });
    if (firstRes.ok) {
      const firstJson = await firstRes.json();
      const total = Math.min(Number(firstJson?.totalNoFunds) || 0, 3500);
      const collectAvanzaFundPage = (list) => {
        if (!Array.isArray(list)) return;
        for (const f of list) {
          const isin = String(f?.isin || '').trim().toUpperCase();
          const name = String(f?.name || '').trim();
          if (!isin || !name) continue;
          const nav = toFiniteNumber(f?.nav);
          const chg = toFiniteNumber(f?.developmentOneDay);
          const fee = toFiniteNumber(f?.totalFee) ?? toFiniteNumber(f?.ongoingFee);
          const rating = toFiniteNumber(f?.rating);
          const risk = toFiniteNumber(f?.risk);
          const stdDev = toFiniteNumber(f?.standardDeviation);
          const sharpe = toFiniteNumber(f?.sharpeRatio);
          const return1y = toFiniteNumber(f?.developmentOneYear);
          funds.push({
            symbol: isin,
            isin,
            name,
            currency: normalizeCurrency(f?.currencyCode || 'SEK', isin),
            price: nav !== null && nav > 0 ? round(nav, 4) : null,
            changePercent: chg !== null ? round(chg, 2) : 0,
            fee: fee !== null && fee >= 0 ? round(fee, 2) : null,
            rating: rating !== null && rating >= 1 && rating <= 5 ? round(rating, 1) : null,
            risk: risk !== null && risk >= 1 && risk <= 7 ? round(risk, 1) : null,
            stdDev: stdDev !== null && stdDev > 0 ? round(stdDev, 2) : null,
            sharpe: sharpe !== null ? round(sharpe, 2) : null,
            return1y: return1y !== null ? round(return1y, 2) : null,
            exchange: 'Avanza SE',
          });
        }
      };

      collectAvanzaFundPage(firstJson?.fundListViews);
      const starts = [];
      for (let idx = 20; idx < total; idx += 20) starts.push(idx);
      for (let i = 0; i < starts.length; i += 12) {
        const batch = starts.slice(i, i + 12);
        const pages = await Promise.all(
          batch.map(async (startIndex) => {
            try {
              const r = await fetch('https://www.avanza.se/_api/fund-guide/list', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'User-Agent': HEADERS['User-Agent'],
                  Accept: 'application/json',
                },
                body: JSON.stringify({ startIndex, limit: 20 }),
                signal: AbortSignal.timeout(9000),
              });
              if (!r.ok) return null;
              return await r.json();
            } catch {
              return null;
            }
          })
        );
        pages.forEach((p) => collectAvanzaFundPage(p?.fundListViews));
      }
    }
  } catch {
    // Non-fatal
  }

  // 2. Avanza ETFs across major UCITS, Nordic & Canadian issuers
  const etfQueries = [
    'ETF',
    'UCITS',
    'XACT',
    'iShares',
    'Vanguard',
    'Xtrackers',
    'Amundi',
    'WisdomTree',
    'Invesco',
    'SPDR',
    'VanEck',
    'UBS',
    'BNP',
    'HSBC',
    'Franklin',
    'JPMorgan',
    'Fidelity',
    'Deka',
    'Global X',
    '21Shares',
    'CoinShares',
    'Valour',
    'Virtune',
    'HANetf',
  ];

  const seenAvanzaIds = new Set();
  for (let i = 0; i < etfQueries.length; i += 6) {
    const batch = etfQueries.slice(i, i + 6);
    await Promise.all(
      batch.map(async (query) => {
        for (let from = 0; from < 400; from += 100) {
          try {
            const res = await fetch('https://www.avanza.se/_api/search/filtered-search', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'User-Agent': HEADERS['User-Agent'],
                Accept: 'application/json',
              },
              body: JSON.stringify({
                query,
                searchFilter: { types: ['EXCHANGE_TRADED_FUND'] },
                pagination: { from, size: 100 },
              }),
              signal: AbortSignal.timeout(8000),
            });
            if (!res.ok) break;
            const json = await res.json();
            const hits = Array.isArray(json?.hits) ? json.hits : [];
            for (const h of hits) {
              const id = String(h?.orderBookId || '');
              if (id && seenAvanzaIds.has(id)) continue;
              if (id) seenAvanzaIds.add(id);

              const parsed = parseAvanzaEtfTitle(h?.title);
              if (!parsed) continue;
              const { suffix, exchange } = inferAvanzaEtfSuffix(h?.flagCode, h?.marketPlaceName);
              const symbol = `${parsed.bareTicker}${suffix}`.toUpperCase();
              const price = parseSwedishNumber(h?.price?.last);
              const chg = parseSwedishNumber(h?.price?.todayChangePercent);
              const currency = normalizeCurrency(h?.price?.currency || 'SEK', symbol);

              etfs.push({
                symbol,
                isin: null,
                name: parsed.cleanName,
                currency,
                price: price !== null && price > 0 ? round(price, 4) : null,
                changePercent: chg !== null ? round(chg, 2) : 0,
                fee: null,
                exchange: `${exchange} (Avanza)`,
              });
            }
            if (hits.length < 100 || from + 100 >= (Number(json?.totalNumberOfHits) || 0)) {
              break;
            }
          } catch {
            break;
          }
        }
      })
    );
  }

  return { funds, etfs };
}

async function fetchNordnetBundle() {
  const funds = [];
  const etfs = [];
  const stocks = [];

  try {
    const landingRes = await fetch('https://www.nordnet.se/se/marknad/fonder', {
      headers: { 'User-Agent': HEADERS['User-Agent'] },
      signal: AbortSignal.timeout(10000),
    });
    const setCookies =
      typeof landingRes.headers.getSetCookie === 'function'
        ? landingRes.headers.getSetCookie()
        : [landingRes.headers.get('set-cookie')].filter(Boolean);
    const cookie = setCookies.map((c) => c.split(';')[0]).filter(Boolean).join('; ');
    if (!cookie) return { funds, etfs, stocks };

    const reqHeaders = {
      'client-id': 'NEXT',
      Cookie: cookie,
      Referer: 'https://www.nordnet.se/se/marknad/fonder',
      'User-Agent': HEADERS['User-Agent'],
      Accept: 'application/json',
    };

    const fetchAllNordnetList = async (endpoint, handler, maxCap = 4500, batchConcurrency = 12) => {
      const firstUrl = `https://www.nordnet.se/api/2/instrument_search/query/${endpoint}?limit=100&offset=0`;
      const firstRes = await fetch(firstUrl, {
        headers: reqHeaders,
        signal: AbortSignal.timeout(10000),
      });
      if (!firstRes.ok) return;
      const firstJson = await firstRes.json();
      const total = Math.min(Number(firstJson?.total_hits) || 0, maxCap);
      if (Array.isArray(firstJson?.results)) handler(firstJson.results);

      const offsets = [];
      for (let off = 100; off < total; off += 100) offsets.push(off);
      for (let i = 0; i < offsets.length; i += batchConcurrency) {
        const batch = offsets.slice(i, i + batchConcurrency);
        const pages = await Promise.all(
          batch.map(async (offset) => {
            try {
              const r = await fetch(
                `https://www.nordnet.se/api/2/instrument_search/query/${endpoint}?limit=100&offset=${offset}`,
                { headers: reqHeaders, signal: AbortSignal.timeout(10000) }
              );
              if (!r.ok) return null;
              return await r.json();
            } catch {
              return null;
            }
          })
        );
        pages.forEach((p) => {
          if (Array.isArray(p?.results)) handler(p.results);
        });
      }
    };

    // 1. Nordnet Mutual Funds (~1,700 funds)
    await fetchAllNordnetList('fundlist', (rows) => {
      for (const r of rows) {
        const info = r?.instrument_info || {};
        const isin = String(info.isin || '').trim().toUpperCase();
        const name = String(info.long_name || info.name || '').trim();
        if (!isin || !name) continue;
        const price = toFiniteNumber(r?.price_info?.last?.price);
        const chg = toFiniteNumber(r?.historical_returns_info?.yield_1d);
        const fee = toFiniteNumber(r?.fund_info?.fund_total_fee);
        const rating = toFiniteNumber(r?.fund_info?.fund_ms_rating);
        const risk = toFiniteNumber(r?.fund_info?.fund_raw_risk);
        const return1y = toFiniteNumber(r?.historical_returns_info?.yield_1y);
        funds.push({
          symbol: isin,
          isin,
          name,
          currency: normalizeCurrency(info.currency || 'SEK', isin),
          price: price !== null && price > 0 ? round(price, 4) : null,
          changePercent: chg !== null ? round(chg, 2) : 0,
          fee: fee !== null && fee >= 0 ? round(fee, 2) : null,
          rating: rating !== null && rating >= 1 && rating <= 5 ? round(rating, 1) : null,
          risk: risk !== null && risk >= 1 && risk <= 7 ? round(risk, 1) : null,
          return1y: return1y !== null ? round(return1y, 2) : null,
          exchange: 'Nordnet SE',
        });
      }
    });

    // 2. Nordnet ETFs (~2,324 ETFs across SE, DE, DK)
    await fetchAllNordnetList('etflist', (rows) => {
      for (const r of rows) {
        const info = r?.instrument_info || {};
        const bareSym = String(info.symbol || '').trim().toUpperCase().replace(/\s+/g, '-');
        const name = String(info.long_name || info.name || '').trim();
        if (!bareSym || !name) continue;
        const country = String(r?.exchange_info?.exchange_country || '').trim().toUpperCase();
        const suffix = COUNTRY_TO_YAHOO_SUFFIX[country] ?? '.DE';
        const symbol = `${bareSym}${suffix}`;
        const exchange = EXCHANGE_LABEL_BY_COUNTRY[country] || 'Nordnet ETF';
        const isin = String(info.isin || '').trim().toUpperCase() || null;
        const price = toFiniteNumber(r?.price_info?.last?.price);
        const chg =
          toFiniteNumber(r?.price_info?.diff_pct) ??
          toFiniteNumber(r?.historical_returns_info?.yield_1d);
        const fee = toFiniteNumber(r?.fund_info?.fund_total_fee);
        const rating = toFiniteNumber(r?.fund_info?.fund_ms_rating);
        const risk = toFiniteNumber(r?.fund_info?.fund_raw_risk);
        const return1y = toFiniteNumber(r?.historical_returns_info?.yield_1y);

        etfs.push({
          symbol,
          isin,
          name,
          currency: normalizeCurrency(info.currency || 'EUR', symbol),
          price: price !== null && price > 0 ? round(price, 4) : null,
          changePercent: chg !== null ? round(chg, 2) : 0,
          fee: fee !== null && fee >= 0 ? round(fee, 2) : null,
          rating: rating !== null && rating >= 1 && rating <= 5 ? round(rating, 1) : null,
          risk: risk !== null && risk >= 1 && risk <= 7 ? round(risk, 1) : null,
          return1y: return1y !== null ? round(return1y, 2) : null,
          exchange: `${exchange} (Nordnet)`,
        });
      }
    });

    // 3. Nordnet Stocks (~12,150 Nordic, European, Canadian, and US equities)
    await fetchAllNordnetList(
      'stocklist',
      (rows) => {
        for (const r of rows) {
          const info = r?.instrument_info || {};
          const country = String(r?.exchange_info?.exchange_country || '').trim().toUpperCase();
          const symbol = normalizeNordnetStockSymbol(info.symbol, country);
          const name = String(info.long_name || info.name || '').trim();
          if (!symbol || !name) continue;
          const exchangeList = Array.isArray(r?.exchange_info?.exchanges) ? r.exchange_info.exchanges : [];
          const exchange =
            EXCHANGE_LABEL_BY_COUNTRY[country] ||
            (typeof exchangeList[0] === 'string' ? exchangeList[0] : 'Nordnet');
          const isin = String(info.isin || '').trim().toUpperCase() || null;
          const rawCur = String(info.currency || '').trim();
          const currency = normalizeCurrency(rawCur || inferCurrencyFromSuffix(symbol), symbol);
          const rawPrice = toFiniteNumber(r?.price_info?.last?.price);
          const isPence =
            rawCur === 'GBX' ||
            rawCur === 'GBp' ||
            ((country === 'GB' || country === 'UK') && currency === 'GBP');
          const price =
            rawPrice !== null && rawPrice > 0
              ? round(isPence ? rawPrice * 0.01 : rawPrice, 4)
              : null;
          const chg =
            toFiniteNumber(r?.price_info?.diff_pct) ??
            toFiniteNumber(r?.historical_returns_info?.yield_1d);
          stocks.push({
            symbol,
            country,
            isin,
            name,
            currency,
            price,
            changePercent: chg !== null ? round(chg, 2) : 0,
            fee: null,
            exchange,
          });
        }
      },
      15000,
      18
    );
  } catch {
    // Non-fatal
  }

  return { funds, etfs, stocks };
}

function cleanCompanySectorName(raw = '') {
  return String(raw || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(inc|incorporated|corp|corporation|co|company|ltd|limited|plc|llc|lp|llp|ab|asa|as|ag|sa|se|nv|bv|oyj|abp|spa|gmbh|kgaa|srl|holding|holdings|group|publ|ser|class|common stock|ordinary shares|depositary shares|adr|ads)\b/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeSectorToGics(rawSector, rawIndustry = '') {
  const sec = String(rawSector || '').trim();
  const ind = String(rawIndustry || '').trim();
  const s = sec.toLowerCase();
  const i = ind.toLowerCase();
  if (!s && !i) return null;

  // Real Estate (split out from Finance when REIT/Real Estate)
  if (
    s === 'real estate' ||
    i.includes('real estate') ||
    i.includes('reit') ||
    i.includes('property')
  ) {
    return 'Real Estate';
  }
  if (s === 'technology' || s === 'technology services' || s === 'information technology') {
    return 'Technology';
  }
  if (s === 'electronic technology') {
    if (i.includes('aerospace') || i.includes('defense')) return 'Industrials';
    return 'Technology';
  }
  if (s === 'healthcare' || s === 'health care' || s === 'health technology' || s === 'health services') {
    return 'Healthcare';
  }
  if (s === 'financial services' || s === 'financials' || s === 'finance') {
    return 'Financial Services';
  }
  if (s === 'telecommunications' || s === 'communications' || s === 'communication services') {
    return 'Communication Services';
  }
  if (
    s === 'utilities' ||
    i.includes('electric utilities') ||
    i.includes('water utilities') ||
    i.includes('gas distributors')
  ) {
    return 'Utilities';
  }
  if (s === 'energy' || s === 'energy minerals') {
    return 'Energy';
  }
  if (s === 'basic materials' || s === 'non-energy minerals' || s === 'process industries') {
    if (i.includes('agricultural') && i.includes('biotech')) return 'Healthcare';
    return 'Basic Materials';
  }
  if (
    s === 'consumer staples' ||
    s === 'consumer defensive' ||
    s === 'consumer non-durables'
  ) {
    return 'Consumer Defensive';
  }
  if (s === 'consumer discretionary' || s === 'consumer cyclical' || s === 'consumer durables') {
    return 'Consumer Cyclical';
  }
  if (s === 'retail trade') {
    if (i.includes('food') || i.includes('drugstore') || i.includes('supermarket') || i.includes('hypermarket')) {
      return 'Consumer Defensive';
    }
    return 'Consumer Cyclical';
  }
  if (s === 'consumer services') {
    if (
      i.includes('cable') ||
      i.includes('broadcast') ||
      i.includes('movies') ||
      i.includes('publishing') ||
      i.includes('media') ||
      i.includes('advertising')
    ) {
      return 'Communication Services';
    }
    if (i.includes('managed health') || i.includes('medical') || i.includes('hospital')) {
      return 'Healthcare';
    }
    return 'Consumer Cyclical';
  }
  if (s === 'commercial services') {
    if (i.includes('advertising') || i.includes('marketing') || i.includes('media')) {
      return 'Communication Services';
    }
    if (i.includes('data processing') || i.includes('it ') || i.includes('software')) {
      return 'Technology';
    }
    if (i.includes('financial') || i.includes('credit')) {
      return 'Financial Services';
    }
    return 'Industrials';
  }
  if (s === 'industrials' || s === 'producer manufacturing' || s === 'industrial services' || s === 'transportation' || s === 'distribution services') {
    return 'Industrials';
  }
  return null;
}

function matchStockSectorByKeywords(name = '') {
  const n = String(name || '').toLowerCase();
  if (!n) return null;
  if (/\b(reit|real estate|fastighet|fastighets|property|properties|bostad|bostäder|hyres)\b/.test(n)) return 'Real Estate';
  if (/\b(pharma|biotech|bio|medtech|medical|health|therapeutics|oncology|diagnostics|clinic|surgical|genomics|läkemedel|hälsa|medicin)\b/.test(n)) return 'Healthcare';
  if (/\b(bank|sparbank|bancorp|bancshares|financial|insurance|capital|asset management|credit|brokerage|exchange|euronext|finans|investmentbolag|fintech|reinsurance)\b/.test(n)) return 'Financial Services';
  if (/\b(semiconductor|software|cloud|cyber|saas|ai |microsystems|microelectronics|technologies|technology|tech|digital|systems|infotech|robotics|data|it-)\b/.test(n)) return 'Technology';
  if (/\b(petroleum|oil|gas|drilling|offshore|energy|solar|wind power|renewable|biofuel|energi)\b/.test(n)) return 'Energy';
  if (/\b(telecom|wireless|media|broadcast|publishing|entertainment|communications|telefon|tele2|telia)\b/.test(n)) return 'Communication Services';
  if (/\b(mining|metals|steel|aluminum|copper|lithium|gold|silver|chemical|forestry|pulp|paper|materials|minerals|gruv|stål|skog)\b/.test(n)) return 'Basic Materials';
  if (/\b(utilities|utility|water works|electric power|power grid|kraftverk)\b/.test(n)) return 'Utilities';
  if (/\b(foods|beverage|brewing|tobacco|dairy|grocery|supermarket|bakery|nutrition|hygiene)\b/.test(n)) return 'Consumer Defensive';
  if (/\b(automotive|motors|retail|apparel|fashion|luxury|hotel|resort|restaurant|cruise|airline|casino|gaming|entertainment|footwear|furniture|sports)\b/.test(n)) return 'Consumer Cyclical';
  if (/\b(industrial|machinery|engineering|aerospace|defense|defence|logistics|shipping|marine|freight|construction|building|contracting|bygg|verkstad|industri|transport)\b/.test(n)) return 'Industrials';
  return null;
}

async function fetchYahooSearchSector(symbol) {
  try {
    const res = await fetch(
      `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(symbol)}&quotesCount=3&newsCount=0`,
      { headers: HEADERS, signal: AbortSignal.timeout(6000) }
    );
    if (!res.ok) return null;
    const json = await res.json();
    const quotes = Array.isArray(json?.quotes) ? json.quotes : [];
    const upper = symbol.toUpperCase();
    const exact = quotes.find((q) => String(q?.symbol || '').toUpperCase() === upper) || quotes[0];
    if (!exact) return null;
    return normalizeSectorToGics(exact.sectorDisp || exact.sector, exact.industryDisp || exact.industry);
  } catch {
    return null;
  }
}

async function fetchGlobalSectorLookup() {
  const bySymbol = new Map();
  const byBase = new Map();
  const byName = new Map();

  const record = (sym, suffix, rawName, rawSector, rawIndustry) => {
    const gics = normalizeSectorToGics(rawSector, rawIndustry);
    if (!gics) return;
    const normSym = String(sym || '').trim().toUpperCase().replace(/[_. ]+/g, '-');
    if (normSym) {
      const fullSym = `${normSym}${suffix}`;
      if (!bySymbol.has(fullSym)) bySymbol.set(fullSym, gics);
      if (suffix === '' && !bySymbol.has(normSym)) bySymbol.set(normSym, gics);
      const root = normSym.replace(/-[ABCRU]$/i, '');
      if (root && suffix) {
        if (!bySymbol.has(`${root}${suffix}`)) bySymbol.set(`${root}${suffix}`, gics);
      }
      if (!byBase.has(normSym)) byBase.set(normSym, gics);
    }
    const cleanNm = cleanCompanySectorName(rawName);
    if (cleanNm && cleanNm.length >= 3 && !byName.has(cleanNm)) {
      byName.set(cleanNm, gics);
    }
  };

  // 1. NASDAQ stock screener (~7,000 US/ADR stocks)
  try {
    const res = await fetch(
      'https://api.nasdaq.com/api/screener/stocks?tableonly=true&limit=25000&download=true',
      { headers: HEADERS, signal: AbortSignal.timeout(15000) }
    );
    if (res.ok) {
      const json = await res.json();
      const rows = json?.data?.rows || json?.data?.data?.rows || [];
      for (const r of rows) {
        record(r?.symbol, '', r?.name || '', r?.sector || '', r?.industry || '');
      }
    }
  } catch {
    // Non-fatal
  }

  // 2. TradingView regional & Spotlight scanners (~34,000 equities worldwide)
  const tvRegions = [
    ['america', ''],
    ['sweden', '.ST'],
    ['denmark', '.CO'],
    ['france', '.PA'],
    ['uk', '.L'],
    ['netherlands', '.AS'],
    ['switzerland', '.SW'],
    ['italy', '.MI'],
    ['germany', '.DE'],
    ['norway', '.OL'],
    ['finland', '.HE'],
    ['spain', '.MC'],
    ['belgium', '.BR'],
    ['ireland', '.IR'],
    ['austria', '.VI'],
    ['portugal', '.LS'],
    ['canada', '.TO'],
  ];

  await Promise.all(
    tvRegions.map(async ([region, suffix]) => {
      try {
        const res = await fetch(`https://scanner.tradingview.com/${region}/scan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'User-Agent': HEADERS['User-Agent'] },
          body: JSON.stringify({
            filter: [{ left: 'type', operation: 'in_range', right: ['stock', 'dr'] }],
            columns: ['name', 'description', 'sector', 'industry', 'exchange'],
            range: [0, 15000],
          }),
          signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) return;
        const json = await res.json();
        for (const row of json?.data || []) {
          const [rawSym, desc, sec, ind] = row?.d || [];
          if (!rawSym || !sec) continue;
          record(rawSym, suffix, desc || '', sec, ind || '');
        }
      } catch {
        // Non-fatal
      }
    })
  );

  // Also grab Swedish Spotlight / NGM / First North equities via global scanner
  try {
    const res = await fetch('https://scanner.tradingview.com/global/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': HEADERS['User-Agent'] },
      body: JSON.stringify({
        filter: [
          {
            left: 'exchange',
            operation: 'in_range',
            right: ['SPOTLIGHT', 'NGM', 'FNSE', 'OMXSTO', 'OMXHEX', 'OMXCOP', 'OSL', 'EURONEXT', 'LSE', 'XETR', 'SWX', 'SIX', 'MIL', 'BME'],
          },
        ],
        columns: ['name', 'description', 'sector', 'industry', 'exchange'],
        range: [0, 15000],
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      const json = await res.json();
      const exchSuffix = {
        SPOTLIGHT: '.ST',
        NGM: '.ST',
        FNSE: '.ST',
        OMXSTO: '.ST',
        OMXHEX: '.HE',
        OMXCOP: '.CO',
        OSL: '.OL',
        LSE: '.L',
        XETR: '.DE',
        SWX: '.SW',
        SIX: '.SW',
        MIL: '.MI',
        BME: '.MC',
      };
      for (const row of json?.data || []) {
        const [rawSym, desc, sec, ind, exch] = row?.d || [];
        if (!rawSym || !sec) continue;
        record(rawSym, exchSuffix[exch] || '', desc || '', sec, ind || '');
      }
    }
  } catch {
    // Non-fatal
  }

  const resolveSector = (symbol, name = '') => {
    const upper = String(symbol || '').trim().toUpperCase();
    if (!upper) return null;
    if (upper.startsWith('^') || upper.endsWith('-USD') || upper.includes('=F')) return null;

    if (bySymbol.has(upper)) return bySymbol.get(upper);
    const dotMatch = upper.match(/^(.+)\.([A-Z]{1,3})$/);
    if (dotMatch) {
      const bare = dotMatch[1];
      const suf = `.${dotMatch[2]}`;
      const bareNoClass = bare.replace(/-[ABCRU]$/i, '');
      if (bySymbol.has(`${bareNoClass}${suf}`)) return bySymbol.get(`${bareNoClass}${suf}`);
      if (byName.has(cleanCompanySectorName(name))) return byName.get(cleanCompanySectorName(name));
      if (byBase.has(bare)) return byBase.get(bare);
      if (byBase.has(bareNoClass)) return byBase.get(bareNoClass);
    } else {
      const noClass = upper.replace(/-[ABCU]$/i, '');
      if (bySymbol.has(noClass)) return bySymbol.get(noClass);
      if (byName.has(cleanCompanySectorName(name))) return byName.get(cleanCompanySectorName(name));
      if (byBase.has(upper)) return byBase.get(upper);
    }

    return matchStockSectorByKeywords(name);
  };

  console.log(
    `Loaded global sector index (${bySymbol.size} ticker keys, ${byName.size} company names).`
  );
  return resolveSector;
}

async function buildGlobalDirectory(outRoot, snapshotQuotes, resolveGlobalSector = null) {
  const sectorResolver =
    typeof resolveGlobalSector === 'function' ? resolveGlobalSector : await fetchGlobalSectorLookup();
  const map = new Map();
  const upsert = (symbol, name, exchange, typeCode, isin = null, fee = null, explicitSector = null) => {
    const sym = String(symbol || '').trim().toUpperCase();
    const nm = String(name || '').trim();
    if (!sym || !nm || sym.length > 22) return;
    if (!map.has(sym)) {
      const exch = String(exchange || '').trim();
      const tc = typeCode || 'E';
      const cleanIsin = isin ? String(isin).trim().toUpperCase() : '';
      const cleanFee = typeof fee === 'number' && Number.isFinite(fee) ? round(fee, 2) : null;
      const sector =
        explicitSector ||
        (tc === 'E' ? sectorResolver(sym, nm) : null);
      if (sector) {
        map.set(sym, [sym, nm, exch, tc, cleanIsin, cleanFee, sector]);
      } else if (cleanIsin || cleanFee !== null) {
        map.set(sym, [sym, nm, exch, tc, cleanIsin, cleanFee]);
      } else {
        map.set(sym, [sym, nm, exch, tc]);
      }
    }
  };

  // Fetch Avanza & Nordnet Sweden Mutual Funds, ETFs, and Global/European/Nordic Stocks in parallel
  const [avanza, nordnet] = await Promise.all([fetchAvanzaBundle(), fetchNordnetBundle()]);

  // Build merged Nordic/European quotes & fund/ETF registry (used on GitHub Pages AND live backend)
  const nordicQuotes = {};
  const nordicByIsin = {
    JE00B8DFY052: 'GBSE.MI',
    SE0009778954: 'XACTHDIV.ST',
  };

  const mergeNordicEntry = (item, typeCode, sourceTag) => {
    const sym = String(item?.symbol || '').trim().toUpperCase();
    if (!sym || sym.length > 22) return;
    const isin = item.isin ? String(item.isin).trim().toUpperCase() : '';
    const sec = typeCode === 'E' ? sectorResolver(sym, item.name) : null;
    const existing = nordicQuotes[sym];
    if (!existing) {
      nordicQuotes[sym] = {
        n: item.name,
        p: item.price,
        c: item.changePercent || 0,
        cur: item.currency || 'SEK',
        ter: item.fee,
        t: typeCode,
        ex: item.exchange || sourceTag,
        ...(isin ? { isin } : {}),
        ...(sec ? { sec } : {}),
        ...(typeof item.rating === 'number' ? { rat: item.rating } : {}),
        ...(typeof item.risk === 'number' ? { rsk: item.risk } : {}),
        ...(typeof item.stdDev === 'number' ? { std: item.stdDev } : {}),
        ...(typeof item.sharpe === 'number' ? { shp: item.sharpe } : {}),
        ...(typeof item.return1y === 'number' ? { r1y: item.return1y } : {}),
      };
    } else {
      if ((existing.p === null || existing.p === undefined) && item.price !== null) {
        existing.p = item.price;
        existing.c = item.changePercent || existing.c || 0;
      }
      if ((existing.ter === null || existing.ter === undefined) && item.fee !== null) {
        existing.ter = item.fee;
      }
      if (!existing.isin && isin) existing.isin = isin;
      if (!existing.sec && sec) existing.sec = sec;
      if (existing.rat == null && typeof item.rating === 'number') existing.rat = item.rating;
      if (existing.rsk == null && typeof item.risk === 'number') existing.rsk = item.risk;
      if (existing.std == null && typeof item.stdDev === 'number') existing.std = item.stdDev;
      if (existing.shp == null && typeof item.sharpe === 'number') existing.shp = item.sharpe;
      if (existing.r1y == null && typeof item.return1y === 'number') existing.r1y = item.return1y;
      if (existing.ex && !existing.ex.includes(sourceTag) && (sourceTag === 'Avanza SE' || sourceTag === 'Nordnet SE')) {
        existing.ex = 'Avanza & Nordnet SE';
      }
      if (item.name && item.name.length > existing.n.length && existing.n === sym) {
        existing.n = item.name;
      }
    }
    if (isin && !nordicByIsin[isin]) {
      nordicByIsin[isin] = sym;
    }
  };

  // Seed priority ETFs first
  if (snapshotQuotes?.['XACTHDIV.ST']) {
    const q = snapshotQuotes['XACTHDIV.ST'];
    mergeNordicEntry(
      {
        symbol: 'XACTHDIV.ST',
        isin: 'SE0009778954',
        name: CANONICAL_ETP_NAMES['XACTHDIV.ST'],
        currency: 'SEK',
        price: q.price,
        changePercent: q.changePercent,
        fee: 0.30,
        exchange: 'Nasdaq Stockholm (Avanza & Nordnet)',
      },
      'F',
      'Avanza & Nordnet'
    );
  }
  if (snapshotQuotes?.['GBSE.MI']) {
    const q = snapshotQuotes['GBSE.MI'];
    mergeNordicEntry(
      {
        symbol: 'GBSE.MI',
        isin: 'JE00B8DFY052',
        name: CANONICAL_ETP_NAMES['GBSE.MI'],
        currency: 'EUR',
        price: q.price,
        changePercent: q.changePercent,
        fee: 0.25,
        exchange: 'Borsa Italiana',
      },
      'F',
      'Snapshot'
    );
  }

  nordnet.etfs.forEach((e) => mergeNordicEntry(e, 'F', 'Nordnet'));
  avanza.etfs.forEach((e) => {
    const isinSkip = e.isin && nordicByIsin[e.isin];
    if (!isinSkip) mergeNordicEntry(e, 'F', 'Avanza');
  });

  // Skip writing separate M entry for ETF ISINs already mapped to exchange tickers (e.g. SE0009778954)
  avanza.funds.forEach((f) => {
    if (!nordicByIsin[f.isin] || nordicByIsin[f.isin] === f.isin) {
      mergeNordicEntry(f, 'M', 'Avanza SE');
    }
  });
  nordnet.funds.forEach((f) => {
    if (!nordicByIsin[f.isin] || nordicByIsin[f.isin] === f.isin) {
      mergeNordicEntry(f, 'M', 'Nordnet SE');
    }
  });

  // Prioritize primary home exchanges when populating quotes & ISIN map so dual-listed stocks
  // (e.g. ENX.PA on FR before ENXP.LS on PT, AZN.ST/AZN.L before secondary listings) resolve cleanly
  const COUNTRY_PRIORITY = [
    'SE',
    'US',
    'FR',
    'DE',
    'NL',
    'GB',
    'DK',
    'NO',
    'FI',
    'CH',
    'IT',
    'ES',
    'BE',
    'IE',
    'AT',
    'PT',
    'CA',
  ];
  const getCountryPriority = (c) => {
    const idx = COUNTRY_PRIORITY.indexOf(c);
    return idx >= 0 ? idx : 99;
  };
  nordnet.stocks.sort((a, b) => getCountryPriority(a.country) - getCountryPriority(b.country));

  // Keep European & Nordic equity prices inside nordic-quotes.json so EU/Nordic stocks have real quotes on GitHub Pages
  nordnet.stocks.forEach((s) => {
    if (s.country !== 'US' && s.country !== 'CA') {
      mergeNordicEntry(s, 'E', s.exchange);
    }
  });

  // 1. Snapshot quotes first (highest priority, preserves exact Nordic/European suffixes & ETP names)
  Object.entries(snapshotQuotes || {}).forEach(([sym, q]) => {
    const upper = sym.toUpperCase();
    const nq = nordicQuotes[upper];
    const typeCode = upper.startsWith('^')
      ? 'I'
      : upper.endsWith('-USD')
        ? 'C'
        : upper.startsWith('GBSE.') ||
            nq?.t === 'F' ||
            ['SPY', 'QQQ', 'VOO', 'VTI', 'SCHD', 'GLD', 'XACTHDIV.ST'].includes(upper)
          ? 'F'
          : 'E';
    upsert(
      upper,
      q?.name || CANONICAL_ETP_NAMES[upper] || nq?.n || upper,
      q?.exchange || nq?.ex || '',
      typeCode,
      nq?.isin || null,
      nq?.ter ?? null
    );
  });

  // 2. Nordnet & Avanza ETFs, Mutual Funds, and European/Nordic Equities
  Object.entries(nordicQuotes).forEach(([sym, q]) => {
    upsert(sym, q.n, q.ex, q.t, q.isin || null, q.ter ?? null);
  });

  // 2b. Nordnet US & Canadian Stocks
  nordnet.stocks.forEach((s) => {
    if (s.country === 'US' || s.country === 'CA') {
      upsert(s.symbol, s.name, s.exchange, 'E', s.isin || null, null);
    }
  });

  // 3. SEC EDGAR US & ADR stocks / funds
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

  // 4. NASDAQ ETF screener (~5,700 US ETFs)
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

  const nordicCount = Object.keys(nordicQuotes).length;
  if (nordicCount > 0) {
    const nordicPath = path.join(outRoot, 'nordic-quotes.json');
    fs.writeFileSync(
      nordicPath,
      JSON.stringify({
        updatedAt: Date.now(),
        quotes: nordicQuotes,
        byIsin: nordicByIsin,
      })
    );
    const nKb = (fs.statSync(nordicPath).size / 1024).toFixed(1);
    const mCount = Object.values(nordicQuotes).filter((x) => x.t === 'M').length;
    const fCount = Object.values(nordicQuotes).filter((x) => x.t === 'F').length;
    const eCount = Object.values(nordicQuotes).filter((x) => x.t === 'E').length;
    console.log(
      `Wrote ${nordicPath} (${mCount} Mutual Funds, ${fCount} ETFs, ${eCount} European/Nordic Equities, total ${nordicCount} entries, ${nKb} KB).`
    );
  }

  if (map.size < 200) return;

  const dirPath = path.join(outRoot, 'directory.json');
  fs.writeFileSync(dirPath, JSON.stringify(Array.from(map.values())));
  const kb = (fs.statSync(dirPath).size / 1024).toFixed(1);
  console.log(`Wrote ${dirPath} (${map.size} searchable instruments, ${kb} KB).`);
}

async function enrichExistingSectorsOnly(outRoot) {
  const resolveGlobalSector = await fetchGlobalSectorLookup();

  const indexPath = path.join(outRoot, 'index.json');
  if (fs.existsSync(indexPath)) {
    const idx = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    idx.fundamentals = idx.fundamentals || {};
    let idxEnriched = 0;
    for (const [sym, q] of Object.entries(idx.quotes || {})) {
      const upper = sym.toUpperCase();
      if (upper.startsWith('^') || upper.endsWith('-USD') || upper.includes('=F')) continue;
      if (['SPY', 'QQQ', 'VOO', 'VTI', 'SCHD', 'GLD', 'GBSE.MI', 'GBSE.PA', 'XACTHDIV.ST'].includes(upper)) continue;
      const entry = idx.fundamentals[upper] || {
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
        sector: null,
      };
      if (!entry.sector) {
        const sec = resolveGlobalSector(upper, q?.name || '');
        if (sec) {
          entry.sector = sec;
          idx.fundamentals[upper] = entry;
          idxEnriched += 1;
        }
      } else {
        idxEnriched += 1;
      }
    }
    fs.writeFileSync(indexPath, JSON.stringify(idx));
    console.log(`Enriched ${idxEnriched} index.json entries with GICS sector.`);
  }

  const nordicPath = path.join(outRoot, 'nordic-quotes.json');
  if (fs.existsSync(nordicPath)) {
    const nordic = JSON.parse(fs.readFileSync(nordicPath, 'utf8'));
    let nEnriched = 0;
    for (const [sym, entry] of Object.entries(nordic.quotes || {})) {
      if (entry?.t === 'E') {
        const sec = entry.sec || resolveGlobalSector(sym, entry.n || '');
        if (sec) {
          entry.sec = sec;
          nEnriched += 1;
        }
      }
    }
    fs.writeFileSync(nordicPath, JSON.stringify(nordic));
    console.log(`Enriched ${nEnriched} nordic-quotes.json equities with GICS sector.`);
  }

  const dirPath = path.join(outRoot, 'directory.json');
  if (fs.existsSync(dirPath)) {
    const dir = JSON.parse(fs.readFileSync(dirPath, 'utf8'));
    let totalEq = 0;
    let dEnriched = 0;
    const updated = dir.map((row) => {
      if (!Array.isArray(row) || row[3] !== 'E') return row;
      totalEq += 1;
      const [sym, nm, exch, tc, isin = '', fee = null, existingSec] = row;
      const sec = existingSec || resolveGlobalSector(sym, nm);
      if (sec) {
        dEnriched += 1;
        return [sym, nm, exch, tc, isin || '', fee ?? null, sec];
      }
      return row;
    });
    fs.writeFileSync(dirPath, JSON.stringify(updated));
    const kb = (fs.statSync(dirPath).size / 1024).toFixed(1);
    console.log(`Enriched ${dEnriched}/${totalEq} directory.json equities with GICS sector (${kb} KB).`);
  }
}

async function fetchYahooFundExtra(sym, auth) {
  if (!auth) return null;
  try {
    const url = `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(
      sym
    )}?modules=defaultKeyStatistics,fundProfile,fundPerformance&crumb=${encodeURIComponent(auth.crumb)}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': HEADERS['User-Agent'], Cookie: auth.cookie, Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const j = await res.json();
    const r = j?.quoteSummary?.result?.[0];
    if (!r) return null;
    const ks = r.defaultKeyStatistics || {};
    const fp = r.fundProfile || {};
    const perf = r.fundPerformance || {};
    const erRaw = toFiniteNumber(fp?.feesExpensesInvestment?.annualReportExpenseRatio?.raw ?? fp?.feesExpensesInvestment?.annualReportExpenseRatio);
    const msRating = toFiniteNumber(ks?.morningStarOverallRating?.raw ?? ks?.morningStarOverallRating);
    const msRisk = toFiniteNumber(ks?.morningStarRiskRating?.raw ?? ks?.morningStarRiskRating);
    const beta3y = toFiniteNumber(ks?.beta3Year?.raw ?? ks?.beta3Year);
    const riskList = Array.isArray(perf?.riskOverviewStatistics?.riskStatistics)
      ? perf.riskOverviewStatistics.riskStatistics
      : [];
    const r3 = riskList.find((x) => x.year === '3y') || riskList[0];
    const stdDev = toFiniteNumber(r3?.stdDev?.raw ?? r3?.stdDev);
    const sharpe = toFiniteNumber(r3?.sharpeRatio?.raw ?? r3?.sharpeRatio);
    const ret1y = toFiniteNumber(perf?.trailingReturns?.oneYear?.raw ?? perf?.trailingReturns?.oneYear);
    const erPct = erRaw !== null && erRaw >= 0 ? round(erRaw * 100, 3) : null;
    return {
      ter: erPct,
      rat: msRating !== null && msRating >= 1 && msRating <= 5 ? round(msRating, 1) : null,
      rsk: msRisk !== null && msRisk >= 1 && msRisk <= 5 ? round(msRisk * 1.4, 1) : null,
      std: stdDev !== null && stdDev > 0 ? round(stdDev, 2) : null,
      shp: sharpe !== null ? round(sharpe, 2) : null,
      r1y: ret1y !== null ? round(ret1y * 100, 2) : null,
      beta: beta3y !== null ? round(beta3y, 2) : null,
    };
  } catch {
    return null;
  }
}

async function enrichExistingFundAnalyticsOnly(outRoot) {
  console.log('Enriching existing fund & ETF ratings, risk, fees, volatility, and returns...');
  const [avanza, nordnet, auth] = await Promise.all([
    fetchAvanzaBundle(),
    fetchNordnetBundle(),
    getYahooCrumb(),
  ]);

  const byKey = new Map();
  const ingest = (item) => {
    if (!item) return;
    const keys = [item.symbol, item.isin].filter(Boolean).map((k) => String(k).trim().toUpperCase());
    for (const k of keys) {
      const prev = byKey.get(k) || {};
      byKey.set(k, {
        ter: prev.ter ?? item.fee ?? null,
        rat: prev.rat ?? item.rating ?? null,
        rsk: prev.rsk ?? item.risk ?? null,
        std: prev.std ?? item.stdDev ?? null,
        shp: prev.shp ?? item.sharpe ?? null,
        r1y: prev.r1y ?? item.return1y ?? null,
      });
    }
  };
  avanza.funds.forEach(ingest);
  nordnet.funds.forEach(ingest);
  nordnet.etfs.forEach(ingest);
  avanza.etfs.forEach(ingest);

  const nordicPath = path.join(outRoot, 'nordic-quotes.json');
  if (fs.existsSync(nordicPath)) {
    const nordic = JSON.parse(fs.readFileSync(nordicPath, 'utf8'));
    let enrichedCount = 0;
    for (const [sym, entry] of Object.entries(nordic.quotes || {})) {
      if (!entry || (entry.t !== 'M' && entry.t !== 'F')) continue;
      const hit =
        byKey.get(sym.toUpperCase()) ||
        (entry.isin ? byKey.get(entry.isin.toUpperCase()) : null);
      if (!hit) continue;
      let changed = false;
      if (entry.ter == null && hit.ter != null) { entry.ter = hit.ter; changed = true; }
      if (entry.rat == null && hit.rat != null) { entry.rat = hit.rat; changed = true; }
      if (entry.rsk == null && hit.rsk != null) { entry.rsk = hit.rsk; changed = true; }
      if (entry.std == null && hit.std != null) { entry.std = hit.std; changed = true; }
      if (entry.shp == null && hit.shp != null) { entry.shp = hit.shp; changed = true; }
      if (entry.r1y == null && hit.r1y != null) { entry.r1y = hit.r1y; changed = true; }
      if (changed) enrichedCount += 1;
    }

    const indexPath = path.join(outRoot, 'index.json');
    const idx = fs.existsSync(indexPath) ? JSON.parse(fs.readFileSync(indexPath, 'utf8')) : null;
    if (idx) idx.fundamentals = idx.fundamentals || {};

    const etfSyms = ['SPY', 'QQQ', 'VOO', 'VTI', 'SCHD', 'GLD', 'GBSE.MI', 'GBSE.PA', 'XACTHDIV.ST'];
    const yahooExtras = await Promise.all(etfSyms.map((s) => fetchYahooFundExtra(s, auth)));
    etfSyms.forEach((sym, i) => {
      const ex = yahooExtras[i];
      if (!ex) return;
      const target = nordic.quotes?.[sym];
      if (target) {
        if (target.ter == null && ex.ter != null) target.ter = ex.ter;
        if (target.rat == null && ex.rat != null) target.rat = ex.rat;
        if (target.rsk == null && ex.rsk != null) target.rsk = ex.rsk;
        if (target.std == null && ex.std != null) target.std = ex.std;
        if (target.shp == null && ex.shp != null) target.shp = ex.shp;
        if (target.r1y == null && ex.r1y != null) target.r1y = ex.r1y;
      }
      if (idx && idx.quotes?.[sym]) {
        const f = idx.fundamentals[sym] || {
          sector: null,
          sma50: null,
          sma200: null,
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
        };
        if (ex.ter != null) f.fundExpenseRatio = ex.ter;
        if (ex.rat != null) f.fundRating = ex.rat;
        if (ex.rsk != null) f.fundRisk = ex.rsk;
        if (ex.std != null) f.fundStdDev = ex.std;
        if (ex.shp != null) f.fundSharpe = ex.shp;
        if (ex.r1y != null) f.fundReturn1y = ex.r1y;
        if (ex.beta != null) f.fundBeta = ex.beta;
        idx.fundamentals[sym] = f;
      }
    });

    if (idx) {
      fs.writeFileSync(indexPath, JSON.stringify(idx));
      console.log(`Updated ${indexPath} with ETF ratings, risk, and expense ratios.`);
    }

    fs.writeFileSync(nordicPath, JSON.stringify(nordic));
    const kb = (fs.statSync(nordicPath).size / 1024).toFixed(1);
    console.log(`Enriched ${enrichedCount} nordic-quotes.json funds/ETFs with ratings/risk/fees/returns (${kb} KB).`);
  }
}

async function main() {
  const outRoot = path.resolve(process.cwd(), 'public', 'market-snapshot');
  if (process.argv.includes('--sectors-only')) {
    await enrichExistingSectorsOnly(outRoot);
    return;
  }
  if (process.argv.includes('--funds-only')) {
    await enrichExistingFundAnalyticsOnly(outRoot);
    return;
  }

  console.log(`Fetching real market snapshot for ${SYMBOLS.length} symbols...`);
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

  const [auth, resolveGlobalSector] = await Promise.all([getYahooCrumb(), fetchGlobalSectorLookup()]);
  const fundamentals = {};
  const fundSymbols = Object.keys(chartResultsBySym);
  for (let i = 0; i < fundSymbols.length; i += batchSize) {
    const batch = fundSymbols.slice(i, i + batchSize);
    const settled = await Promise.all(
      batch.map((sym) => fetchSymbolFundamentals(sym, chartResultsBySym[sym], auth, fxToSek))
    );
    batch.forEach((sym, idx) => {
      const qName = quotes[sym]?.name || '';
      const resolvedSec = resolveGlobalSector(sym, qName);
      if (settled[idx]) {
        fundamentals[sym] = {
          ...settled[idx],
          sector: settled[idx].sector || resolvedSec || null,
        };
      } else if (resolvedSec) {
        fundamentals[sym] = {
          sector: resolvedSec,
          sma50: null,
          sma200: null,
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
        };
      }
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

  await buildGlobalDirectory(outRoot, quotes, resolveGlobalSector);
}

main().catch((err) => {
  console.error('Snapshot generation failed:', err);
  process.exit(0); // Never break the build on transient Yahoo errors
});
