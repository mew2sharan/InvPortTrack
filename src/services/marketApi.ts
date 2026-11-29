import { ChartRange, MarketChartData, MarketQuote, TickerSearchResult } from '../types/portfolio';

export async function fetchMarketQuotes(symbols: string[]): Promise<{
  quotes: Record<string, MarketQuote>;
  failed: string[];
  fetchedAt: number;
}> {
  const unique = Array.from(new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean)));
  if (unique.length === 0) {
    return { quotes: {}, failed: [], fetchedAt: Date.now() };
  }

  const res = await fetch(`/api/market/quotes?symbols=${encodeURIComponent(unique.join(','))}`);
  if (!res.ok) {
    throw new Error('Unable to retrieve real-time market quotes.');
  }
  return (await res.json()) as {
    quotes: Record<string, MarketQuote>;
    failed: string[];
    fetchedAt: number;
  };
}

export async function fetchFxRates(currencies: string[]): Promise<Record<string, number>> {
  const unique = Array.from(new Set(currencies.map((c) => c.trim().toUpperCase()).filter(Boolean)));
  const res = await fetch(`/api/market/fx?currencies=${encodeURIComponent(unique.join(','))}`);
  if (!res.ok) {
    return { SEK: 1 };
  }
  const data = (await res.json()) as { ratesToSek?: Record<string, number> };
  return data.ratesToSek || { SEK: 1 };
}

export async function fetchMarketChart(symbol: string, range: ChartRange): Promise<MarketChartData> {
  const res = await fetch(
    `/api/market/chart/${encodeURIComponent(symbol.trim().toUpperCase())}?range=${encodeURIComponent(range)}`
  );
  if (!res.ok) {
    throw new Error(`Unable to retrieve market trend data for ${symbol}.`);
  }
  return (await res.json()) as MarketChartData;
}

export async function searchMarketTickers(query: string): Promise<TickerSearchResult[]> {
  if (!query.trim()) return [];
  const res = await fetch(`/api/market/search?q=${encodeURIComponent(query.trim())}`);
  if (!res.ok) return [];
  const data = (await res.json()) as { results?: TickerSearchResult[] };
  return data.results || [];
}
