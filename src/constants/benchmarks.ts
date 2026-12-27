export type BenchmarkRegion = 'US' | 'Nordic' | 'Europe' | 'Asia-Pacific' | 'Commodities';

export interface BenchmarkDefinition {
  symbol: string;
  label: string;
  shortLabel: string;
  region: BenchmarkRegion;
  color: string;
  defaultCompare?: boolean;
}

export const MARKET_BENCHMARKS: BenchmarkDefinition[] = [
  // US
  {
    symbol: '^GSPC',
    label: 'S&P 500',
    shortLabel: 'S&P 500',
    region: 'US',
    color: '#10b981',
    defaultCompare: true,
  },
  {
    symbol: '^IXIC',
    label: 'NASDAQ Composite',
    shortLabel: 'NASDAQ',
    region: 'US',
    color: '#f59e0b',
    defaultCompare: true,
  },
  {
    symbol: '^DJI',
    label: 'Dow Jones Industrial',
    shortLabel: 'Dow Jones',
    region: 'US',
    color: '#06b6d4',
  },
  {
    symbol: '^RUT',
    label: 'Russell 2000',
    shortLabel: 'Russell 2000',
    region: 'US',
    color: '#8b5cf6',
  },

  // Nordic & Europe
  {
    symbol: '^OMX',
    label: 'OMX Stockholm 30',
    shortLabel: 'OMX Stockholm',
    region: 'Nordic',
    color: '#ec4899',
  },
  {
    symbol: '^OMXC25',
    label: 'OMX Copenhagen 25',
    shortLabel: 'OMX Copenhagen',
    region: 'Nordic',
    color: '#14b8a6',
  },
  {
    symbol: '^GDAXI',
    label: 'DAX (Germany)',
    shortLabel: 'DAX',
    region: 'Europe',
    color: '#f97316',
  },

  // Asia-Pacific
  {
    symbol: '^NSEI',
    label: 'NIFTY 50 (India)',
    shortLabel: 'NIFTY 50',
    region: 'Asia-Pacific',
    color: '#84cc16',
  },
  {
    symbol: '^HSI',
    label: 'Hang Seng (Hong Kong)',
    shortLabel: 'Hong Kong',
    region: 'Asia-Pacific',
    color: '#e11d48',
  },
  {
    symbol: '^STI',
    label: 'Straits Times (Singapore)',
    shortLabel: 'Singapore',
    region: 'Asia-Pacific',
    color: '#0ea5e9',
  },
  {
    symbol: '^N225',
    label: 'Nikkei 225 (Japan)',
    shortLabel: 'Japan',
    region: 'Asia-Pacific',
    color: '#a855f7',
  },

  // Gold Options
  {
    symbol: 'GC=F',
    label: 'Gold Futures (COMEX)',
    shortLabel: 'Gold Futures',
    region: 'Commodities',
    color: '#eab308',
  },
  {
    symbol: 'GLD',
    label: 'Gold ETF (SPDR GLD)',
    shortLabel: 'Gold ETF',
    region: 'Commodities',
    color: '#ca8a04',
  },
];

export const BENCHMARK_SYMBOLS: string[] = MARKET_BENCHMARKS.map((b) => b.symbol);

export function getBenchmarkBySymbol(symbol: string): BenchmarkDefinition | undefined {
  const upper = symbol.trim().toUpperCase();
  return MARKET_BENCHMARKS.find((b) => b.symbol.toUpperCase() === upper);
}
