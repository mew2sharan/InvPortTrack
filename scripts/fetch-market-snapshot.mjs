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
  'NOVO-B.CO',
  // Europe & Crypto
  'SAP.DE',
  'MC.PA',
  'BTC-USD',
  'ETH-USD',
];

const FX_CURRENCIES = ['USD', 'EUR', 'GBP', 'NOK', 'DKK', 'CAD', 'CHF', 'INR', 'HKD', 'SGD', 'JPY'];

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'application/json',
};

function normalizeCurrency(raw) {
  if (!raw || typeof raw !== 'string') return 'USD';
  if (raw === 'GBp') return 'GBP';
  return raw.toUpperCase();
}

function round(n, decimals = 2) {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

function safeSymbolKey(symbol) {
  return symbol.toUpperCase().replace(/[^A-Z0-9._-]/g, '_');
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
        name: meta.longName || meta.shortName || symbol,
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

async function fetchRateToSek(currency) {
  const pair = `${currency}SEK=X`;
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(pair)}?range=1d&interval=1d`;
    const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const json = await res.json();
    const p = json?.chart?.result?.[0]?.meta?.regularMarketPrice;
    return typeof p === 'number' && Number.isFinite(p) && p > 0 ? round(p, 4) : null;
  } catch {
    return null;
  }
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

  const fetchedCount = Object.keys(quotes).length;
  console.log(
    `Fetched ${fetchedCount}/${SYMBOLS.length} symbols, ${Object.keys(dividends).length} dividend schedules, ${Object.keys(fxToSek).length} FX rates.`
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
    })
  );

  const idxKb = (fs.statSync(indexPath).size / 1024).toFixed(1);
  console.log(`Wrote ${indexPath} (${idxKb} KB) and ${fetchedCount} chart files.`);
}

main().catch((err) => {
  console.error('Snapshot generation failed:', err);
  process.exit(0); // Never break the build on transient Yahoo errors
});
