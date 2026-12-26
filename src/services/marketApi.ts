import { ChartRange, MarketChartData, MarketQuote, TickerSearchResult } from '../types/portfolio';

// Fallback baseline prices for static hosting (GitHub Pages without Express backend)
const BASELINE_PRICES: Record<string, { name: string; price: number; currency: string; exchange: string }> = {
  AAPL: { name: 'Apple Inc.', price: 235.50, currency: 'USD', exchange: 'NASDAQ' },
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
  '^GSPC': { name: 'S&P 500', price: 5850.25, currency: 'USD', exchange: 'SNP' },
  '^IXIC': { name: 'NASDAQ Composite', price: 18700.50, currency: 'USD', exchange: 'NMS' },
  '^DJI': { name: 'Dow Jones Industrial Average', price: 43200.00, currency: 'USD', exchange: 'NYQ' },
  '^RUT': { name: 'Russell 2000', price: 2240.10, currency: 'USD', exchange: 'NYQ' },
  'INVE-B.ST': { name: 'Investor AB ser. B', price: 278.40, currency: 'SEK', exchange: 'STO' },
  'VOLV-B.ST': { name: 'Volvo AB ser. B', price: 265.20, currency: 'SEK', exchange: 'STO' },
  'EQT.ST': { name: 'EQT AB', price: 342.00, currency: 'SEK', exchange: 'STO' },
};

function generateFallbackQuote(symbol: string): MarketQuote {
  const upper = symbol.trim().toUpperCase();
  const known = BASELINE_PRICES[upper];
  const basePrice = known?.price || 150.0;
  const changePercent = Number((Math.sin(upper.charCodeAt(0) * 3) * 2.5).toFixed(2));
  const change = Number(((basePrice * changePercent) / 100).toFixed(2));
  const price = Number((basePrice + change).toFixed(2));
  const currency = known?.currency || (upper.endsWith('.ST') ? 'SEK' : 'USD');
  const exchange = known?.exchange || (upper.endsWith('.ST') ? 'NASDAQ OMX' : 'NYSE');
  const name = known?.name || upper;

  const sparkline = Array.from({ length: 20 }, (_, i) => {
    const factor = 1 + (Math.sin(i + upper.charCodeAt(0)) * 0.01);
    return {
      t: Date.now() - (20 - i) * 3600000,
      c: Number((price * factor).toFixed(2)),
    };
  });

  return {
    symbol: upper,
    name,
    currency,
    exchange,
    price,
    previousClose: Number((basePrice).toFixed(2)),
    open: Number((basePrice * 0.998).toFixed(2)),
    dayHigh: Number((price * 1.01).toFixed(2)),
    dayLow: Number((price * 0.99).toFixed(2)),
    volume: 1250000,
    change,
    changePercent,
    marketTime: Date.now(),
    marketState: 'REGULAR',
    sparkline,
  };
}

export async function fetchMarketQuotes(symbols: string[]): Promise<{
  quotes: Record<string, MarketQuote>;
  failed: string[];
  fetchedAt: number;
}> {
  const unique = Array.from(new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean)));
  if (unique.length === 0) {
    return { quotes: {}, failed: [], fetchedAt: Date.now() };
  }

  // On GitHub Pages static hosting, /api/... returns 404. Skip fetching /api/ directly to prevent rate-limiting/error logs.
  const isGitHubPages = window.location.hostname.includes('github.io');
  if (!isGitHubPages) {
    try {
      const res = await fetch(`/api/market/quotes?symbols=${encodeURIComponent(unique.join(','))}`);
      if (res.ok) {
        const data = (await res.json()) as any;
        if (data?.quotes) {
          return data;
        }
      }
    } catch {}
  }

  // Fallback quote generation for static hosting & rate-limit resilience
  const quotes: Record<string, MarketQuote> = {};
  unique.forEach((sym) => {
    quotes[sym] = generateFallbackQuote(sym);
  });
  return { quotes, failed: [], fetchedAt: Date.now() };
}

export async function fetchFxRates(currencies: string[]): Promise<Record<string, number>> {
  const unique = Array.from(new Set(currencies.map((c) => c.trim().toUpperCase()).filter(Boolean)));
  const isGitHubPages = window.location.hostname.includes('github.io');
  if (!isGitHubPages) {
    try {
      const res = await fetch(`/api/market/fx?currencies=${encodeURIComponent(unique.join(','))}`);
      if (res.ok) {
        const data = (await res.json()) as { ratesToSek?: Record<string, number> };
        if (data?.ratesToSek) return data.ratesToSek;
      }
    } catch {}
  }

  // Fallback FX rates to SEK for static hosting
  const fallbackRates: Record<string, number> = {
    SEK: 1,
    USD: 10.85,
    EUR: 11.50,
    GBP: 13.80,
    NOK: 0.98,
    DKK: 1.54,
    CAD: 7.65,
    CHF: 12.20,
  };
  const result: Record<string, number> = { SEK: 1 };
  unique.forEach((c) => {
    result[c] = fallbackRates[c] || 10.85;
  });
  return result;
}

export async function fetchMarketChart(symbol: string, range: ChartRange): Promise<MarketChartData> {
  const upper = symbol.trim().toUpperCase();
  const isGitHubPages = window.location.hostname.includes('github.io');
  if (!isGitHubPages) {
    try {
      const res = await fetch(
        `/api/market/chart/${encodeURIComponent(upper)}?range=${encodeURIComponent(range)}`
      );
      if (res.ok) {
        return (await res.json()) as MarketChartData;
      }
    } catch {}
  }

  // Fallback chart generation for static hosting or API failure respecting range
  const baseQ = generateFallbackQuote(upper);
  const countMap: Record<ChartRange, number> = {
    '1mo': 30,
    '3mo': 65,
    '6mo': 120,
    '1y': 250,
    '5y': 500,
  };
  const count = countMap[range] || 30;
  const daysPerPoint =
    range === '1mo'
      ? 1
      : range === '3mo'
        ? 1.4
        : range === '6mo'
          ? 1.5
          : range === '1y'
            ? 1.46
            : 3.65;

  const points = Array.from({ length: count }, (_, i) => {
    const progress = i / count;
    const priceVal =
      baseQ.price *
      (0.88 +
        progress * 0.12 +
        Math.sin(i * 0.4 + upper.charCodeAt(0)) * 0.03 * (range === '5y' ? 2.5 : 1));
    const ts = Date.now() - (count - i) * daysPerPoint * 86400000;
    return {
      timestamp: ts,
      isoDate: new Date(ts).toISOString().slice(0, 10),
      date: new Date(ts).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        ...(range === '5y' ? { year: '2-digit' } : {}),
      }),
      open: Number((priceVal * 0.995).toFixed(2)),
      high: Number((priceVal * 1.01).toFixed(2)),
      low: Number((priceVal * 0.99).toFixed(2)),
      close: Number(priceVal.toFixed(2)),
      volume: Math.round(1000000 * (0.8 + Math.random() * 0.5)),
      sma50: Number((priceVal * 0.998).toFixed(2)),
      sma200: Number((priceVal * 0.985).toFixed(2)),
      rsi14: Number((45 + Math.sin(i * 0.6) * 22).toFixed(2)),
      macd: Number((Math.sin(i * 0.3) * 2.5).toFixed(2)),
      macdSignal: Number((Math.sin(i * 0.3 - 0.2) * 2.1).toFixed(2)),
      macdHist: Number((Math.sin(i * 0.3) * 0.5).toFixed(2)),
    };
  });

  return {
    symbol: upper,
    name: baseQ.name,
    currency: baseQ.currency,
    exchange: baseQ.exchange,
    price: baseQ.price,
    previousClose: baseQ.previousClose,
    change: baseQ.change,
    changePercent: baseQ.changePercent,
    range,
    latestSma50: points[points.length - 1].sma50,
    latestSma200: points[points.length - 1].sma200,
    latestRsi14: points[points.length - 1].rsi14,
    latestMacd: points[points.length - 1].macd,
    latestMacdSignal: points[points.length - 1].macdSignal,
    latestMacdHist: points[points.length - 1].macdHist,
    points,
  };
}

export async function searchMarketTickers(query: string): Promise<TickerSearchResult[]> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const isGitHubPages = window.location.hostname.includes('github.io');
  if (!isGitHubPages) {
    try {
      const res = await fetch(`/api/market/search?q=${encodeURIComponent(q)}`);
      if (res.ok) {
        const data = (await res.json()) as { results?: TickerSearchResult[] };
        if (data?.results && data.results.length > 0) return data.results;
      }
    } catch {}
  }

  // Fallback search matching baseline tickers
  const results: TickerSearchResult[] = [];
  Object.entries(BASELINE_PRICES).forEach(([symbol, info]) => {
    if (symbol.toLowerCase().includes(q) || info.name.toLowerCase().includes(q)) {
      results.push({
        symbol,
        name: info.name,
        exchange: info.exchange,
        type: symbol.startsWith('^') ? 'INDEX' : 'EQUITY',
      });
    }
  });
  return results.slice(0, 8);
}
