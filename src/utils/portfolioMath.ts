import {
  AvanzaCourtageClass,
  DividendRecord,
  Holding,
  MarketQuote,
  PortfolioSummary,
  Trade,
} from '../types/portfolio';
import { calculateAvanzaFee, inferCurrencyFromTicker, resolveSecurityCurrency } from './avanzaFees';

const FALLBACK_RATES_TO_SEK: Record<string, number> = {
  SEK: 1,
  USD: 10.5,
  EUR: 11.23,
  GBP: 13.42,
  NOK: 1.05,
  DKK: 1.5,
  CAD: 7.31,
  CHF: 12.16,
  INR: 0.113,
  JPY: 0.065,
  HKD: 1.34,
  SGD: 8.08,
  AUD: 6.7,
  NZD: 6.0,
  CNY: 1.45,
  KRW: 0.0074,
  TWD: 0.32,
  BRL: 1.75,
  MXN: 0.52,
  PLN: 2.6,
  CZK: 0.45,
  TRY: 0.3,
  ZAR: 0.58,
  SAR: 2.8,
  ILS: 2.85,
};

function convertAmount(
  amount: number,
  fromCurrency: string,
  toCurrency: string,
  fxRatesToSek: Record<string, number>
): number {
  const from = fromCurrency.toUpperCase();
  const to = toCurrency.toUpperCase();
  if (from === to) return amount;
  const fromRate = fxRatesToSek[from] ?? FALLBACK_RATES_TO_SEK[from] ?? 1;
  const toRate = fxRatesToSek[to] ?? FALLBACK_RATES_TO_SEK[to] ?? 1;
  return (amount * fromRate) / toRate;
}

export function computePortfolio(
  trades: Trade[],
  quotes: Record<string, MarketQuote>,
  avanzaClass: AvanzaCourtageClass = 'MINI',
  fxRatesToSek: Record<string, number> = { SEK: 1 },
  dividends: DividendRecord[] = []
): { holdings: Holding[]; summary: PortfolioSummary } {
  const orderedTrades = [...trades].sort((a, b) => {
    const cmp = a.date.localeCompare(b.date);
    return cmp !== 0 ? cmp : a.rowIndex - b.rowIndex;
  });

  interface PositionAccumulator {
    currency: string;
    shares: number;
    costBasis: number;
    realizedPnl: number;
    fees: number;
    lastTradePrice: number;
  }

  const map = new Map<string, PositionAccumulator>();
  const currencySet = new Set<string>();

  for (const trade of orderedTrades) {
    const ticker = trade.ticker.toUpperCase();
    const quote = quotes[ticker];
    const currency = resolveSecurityCurrency(ticker, quote, trade.currency);
    currencySet.add(currency);

    const acc = map.get(ticker) || {
      currency,
      shares: 0,
      costBasis: 0,
      realizedPnl: 0,
      fees: 0,
      lastTradePrice: trade.price,
    };
    if (currency !== 'USD' || acc.currency === 'USD') {
      acc.currency = currency;
    }

    // Always follow Avanza's automatic brokerage & FX fee structure in the stock's local currency
    const avanzaFee = calculateAvanzaFee({
      ticker,
      currency,
      shares: trade.shares,
      price: trade.price,
      courtageClass: avanzaClass,
    }).totalFee;

    acc.fees += avanzaFee;
    acc.lastTradePrice = trade.price;

    if (trade.type === 'BUY') {
      acc.shares += trade.shares;
      acc.costBasis += trade.shares * trade.price + avanzaFee;
    } else {
      const avgCostPerShare = acc.shares > 0 ? acc.costBasis / acc.shares : 0;
      const sharesToClose = Math.min(trade.shares, acc.shares);
      const proceeds = trade.shares * trade.price - avanzaFee;
      const closedBasis = sharesToClose * avgCostPerShare;
      acc.realizedPnl += proceeds - closedBasis;
      acc.shares = Math.max(0, acc.shares - trade.shares);
      acc.costBasis = Math.max(0, acc.costBasis - closedBasis);
      if (acc.shares < 1e-8) {
        acc.shares = 0;
        acc.costBasis = 0;
      }
    }

    map.set(ticker, acc);
  }

  // Aggregate net dividends per ticker in each stock's local currency
  const dividendsByTicker = new Map<string, { netLocal: number; currency: string }>();
  for (const div of dividends) {
    const ticker = div.ticker.toUpperCase();
    const quote = quotes[ticker];
    const targetCurrency = resolveSecurityCurrency(ticker, quote, div.currency);
    currencySet.add(targetCurrency);

    const convertedToLocal = convertAmount(
      div.netAmount,
      div.currency || targetCurrency,
      targetCurrency,
      fxRatesToSek
    );
    const prev = dividendsByTicker.get(ticker) || { netLocal: 0, currency: targetCurrency };
    prev.netLocal += convertedToLocal;
    dividendsByTicker.set(ticker, prev);
  }

  // If all stocks share one currency, report summary in that local currency; if mixed, report in SEK (Avanza base currency)
  const isMultiCurrency = currencySet.size > 1;
  const summaryCurrency = currencySet.size === 1 ? Array.from(currencySet)[0] : 'SEK';

  let totalValueSummary = 0;
  let totalCostBasisSummary = 0;
  let totalRealizedPnlSummary = 0;
  let totalFeesSummary = 0;
  let totalDayChangeSummary = 0;
  let totalPreviousValueSummary = 0;
  let totalDividendsSummary = 0;

  for (const div of dividends) {
    const ticker = div.ticker.toUpperCase();
    const divCurrency = resolveSecurityCurrency(ticker, quotes[ticker], div.currency);
    totalDividendsSummary += convertAmount(div.netAmount, divCurrency, summaryCurrency, fxRatesToSek);
  }

  const rawHoldings: Array<Holding & { valueInSummaryCurrency: number }> = [];

  for (const [ticker, acc] of map.entries()) {
    totalRealizedPnlSummary += convertAmount(acc.realizedPnl, acc.currency, summaryCurrency, fxRatesToSek);
    totalFeesSummary += convertAmount(acc.fees, acc.currency, summaryCurrency, fxRatesToSek);

    if (acc.shares <= 1e-8) continue;

    const quote = quotes[ticker];
    const hasLive = Boolean(quote && !quote.isFallback);
    const currency = resolveSecurityCurrency(ticker, quote, acc.currency);
    const currentPrice = hasLive && quote ? quote.price : acc.lastTradePrice;
    const previousClose = hasLive && quote ? quote.previousClose : currentPrice;
    const avgCost = acc.shares > 0 ? acc.costBasis / acc.shares : 0;
    const marketValue = acc.shares * currentPrice;
    const prevMarketValue = acc.shares * previousClose;
    const dayChange = marketValue - prevMarketValue;
    const dayChangePercent =
      hasLive && quote
        ? quote.changePercent
        : previousClose > 0
          ? ((currentPrice - previousClose) / previousClose) * 100
          : 0;
    const totalReturn = marketValue - acc.costBasis;
    const totalReturnPercent = acc.costBasis > 0 ? (totalReturn / acc.costBasis) * 100 : 0;

    const dividendsReceived = dividendsByTicker.get(ticker)?.netLocal ?? 0;
    const dividendYieldOnCost = acc.costBasis > 0 ? (dividendsReceived / acc.costBasis) * 100 : 0;
    const totalReturnWithDividends = totalReturn + dividendsReceived;
    const totalReturnWithDividendsPercent =
      acc.costBasis > 0 ? (totalReturnWithDividends / acc.costBasis) * 100 : 0;

    const valueInSummaryCurrency = convertAmount(marketValue, currency, summaryCurrency, fxRatesToSek);
    const costInSummaryCurrency = convertAmount(acc.costBasis, currency, summaryCurrency, fxRatesToSek);
    const prevInSummaryCurrency = convertAmount(prevMarketValue, currency, summaryCurrency, fxRatesToSek);
    const dayChangeInSummaryCurrency = convertAmount(dayChange, currency, summaryCurrency, fxRatesToSek);

    totalValueSummary += valueInSummaryCurrency;
    totalCostBasisSummary += costInSummaryCurrency;
    totalDayChangeSummary += dayChangeInSummaryCurrency;
    totalPreviousValueSummary += prevInSummaryCurrency;

    rawHoldings.push({
      ticker,
      name: quote?.name || ticker,
      exchange: quote?.exchange || '',
      currency,
      shares: acc.shares,
      avgCost,
      costBasis: acc.costBasis,
      currentPrice,
      previousClose,
      marketValue,
      dayChange,
      dayChangePercent,
      totalReturn,
      totalReturnPercent,
      dividendsReceived,
      dividendYieldOnCost,
      totalReturnWithDividends,
      totalReturnWithDividendsPercent,
      realizedPnl: acc.realizedPnl,
      weight: 0,
      sparkline: hasLive && quote ? quote.sparkline : [],
      hasLiveQuote: hasLive,
      valueInSummaryCurrency,
    });
  }

  const holdings: Holding[] = rawHoldings
    .map(({ valueInSummaryCurrency, ...h }) => ({
      ...h,
      weight: totalValueSummary > 0 ? (valueInSummaryCurrency / totalValueSummary) * 100 : 0,
    }))
    .sort((a, b) => b.weight - a.weight);

  const unrealizedPnl = totalValueSummary - totalCostBasisSummary;
  const unrealizedPnlPercent =
    totalCostBasisSummary > 0 ? (unrealizedPnl / totalCostBasisSummary) * 100 : 0;
  const dayChangePercent =
    totalPreviousValueSummary > 0
      ? (totalDayChangeSummary / totalPreviousValueSummary) * 100
      : 0;
  const dividendYieldPercent =
    totalValueSummary > 0 ? (totalDividendsSummary / totalValueSummary) * 100 : 0;
  const yieldOnCostPercent =
    totalCostBasisSummary > 0 ? (totalDividendsSummary / totalCostBasisSummary) * 100 : 0;
  const totalReturnWithDividends = unrealizedPnl + totalDividendsSummary;
  const totalReturnWithDividendsPercent =
    totalCostBasisSummary > 0 ? (totalReturnWithDividends / totalCostBasisSummary) * 100 : 0;

  return {
    holdings,
    summary: {
      currency: summaryCurrency,
      isMultiCurrency,
      totalValue: totalValueSummary,
      totalCostBasis: totalCostBasisSummary,
      unrealizedPnl,
      unrealizedPnlPercent,
      totalDividends: totalDividendsSummary,
      dividendYieldPercent,
      yieldOnCostPercent,
      totalReturnWithDividends,
      totalReturnWithDividendsPercent,
      realizedPnl: totalRealizedPnlSummary,
      totalFees: totalFeesSummary,
      dayChange: totalDayChangeSummary,
      dayChangePercent,
      holdingsCount: holdings.length,
      tradesCount: trades.length,
      dividendsCount: dividends.length,
    },
  };
}

export function formatCurrency(value: number, currency = 'USD'): string {
  const code = (currency || 'USD').toUpperCase();
  if (code === 'SEK') {
    return `${value.toLocaleString('sv-SE', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} kr`;
  }
  if (code === 'NOK') {
    return `${value.toLocaleString('nb-NO', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} NOK`;
  }
  if (code === 'DKK') {
    return `${value.toLocaleString('da-DK', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} DKK`;
  }
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${value.toFixed(2)} ${code}`;
  }
}

export function formatAxisCurrency(value: number, currency = 'USD'): string {
  const code = (currency || 'USD').toUpperCase();
  const decimals = Math.abs(value) >= 1000 ? 0 : 2;
  const num = value.toFixed(decimals);
  if (code === 'USD') return `$${num}`;
  if (code === 'EUR') return `€${num}`;
  if (code === 'GBP') return `£${num}`;
  if (code === 'SEK') return `${num} kr`;
  if (code === 'JPY') return `¥${Math.round(value)}`;
  return `${num} ${code}`;
}

export function formatSignedCurrency(value: number, currency = 'USD'): string {
  const prefix = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${prefix}${formatCurrency(Math.abs(value), currency)}`;
}

export function formatPercent(value: number, signed = true): string {
  const prefix = signed ? (value > 0 ? '+' : value < 0 ? '-' : '') : value < 0 ? '-' : '';
  return `${prefix}${Math.abs(value).toFixed(2)}%`;
}

export function formatShares(value: number): string {
  if (Number.isInteger(value)) return value.toLocaleString('en-US');
  return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
}

export function formatCompactVolume(vol: number): string {
  if (vol >= 1_000_000_000) return `${(vol / 1_000_000_000).toFixed(2)}B`;
  if (vol >= 1_000_000) return `${(vol / 1_000_000).toFixed(2)}M`;
  if (vol >= 1_000) return `${(vol / 1_000).toFixed(1)}K`;
  return String(vol);
}

export function formatTimeShort(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

const KNOWN_SECTORS: Record<string, string> = {
  AAPL: 'Technology',
  MSFT: 'Technology',
  NVDA: 'Technology',
  GOOGL: 'Communication Services',
  GOOG: 'Communication Services',
  AMZN: 'Consumer Cyclical',
  META: 'Communication Services',
  TSLA: 'Consumer Cyclical',
  BRK: 'Financial Services',
  JPM: 'Financial Services',
  JNJ: 'Healthcare',
  XOM: 'Energy',
  V: 'Financial Services',
  PG: 'Consumer Defensive',
  MA: 'Financial Services',
  UNH: 'Healthcare',
  HD: 'Consumer Cyclical',
  CVX: 'Energy',
  MRK: 'Healthcare',
  ABBV: 'Healthcare',
  PEP: 'Consumer Defensive',
  KO: 'Consumer Defensive',
  COST: 'Consumer Defensive',
  WMT: 'Consumer Defensive',
  BAC: 'Financial Services',
  NFLX: 'Communication Services',
  DIS: 'Communication Services',
  AMD: 'Technology',
  INTC: 'Technology',
  QCOM: 'Technology',
  ASML: 'Technology',
  VOLV: 'Industrials',
  ERIC: 'Technology',
  HM: 'Consumer Cyclical',
};

export function inferSectorForTicker(ticker: string, name = ''): string {
  const clean = ticker.toUpperCase().replace(/\.(ST|AS|HE|CO|OL|L|DE|PA|TO|V)$/, '');
  if (KNOWN_SECTORS[clean]) return KNOWN_SECTORS[clean];
  const n = name.toLowerCase();
  if (n.includes('bank') || n.includes('financial') || n.includes('capital') || n.includes('insurance') || n.includes('invest')) return 'Financial Services';
  if (n.includes('pharma') || n.includes('health') || n.includes('bio') || n.includes('med')) return 'Healthcare';
  if (n.includes('tech') || n.includes('software') || n.includes('semi') || n.includes('system') || n.includes('digital')) return 'Technology';
  if (n.includes('energy') || n.includes('oil') || n.includes('gas') || n.includes('petro')) return 'Energy';
  if (n.includes('telecom') || n.includes('media') || n.includes('communication')) return 'Communication Services';
  if (n.includes('retail') || n.includes('motors') || n.includes('auto') || n.includes('hotel') || n.includes('restaurant')) return 'Consumer Cyclical';
  if (n.includes('food') || n.includes('bev') || n.includes('goods') || n.includes('store')) return 'Consumer Defensive';
  if (n.includes('industrial') || n.includes('machinery') || n.includes('logistics') || n.includes('aerospace')) return 'Industrials';
  if (n.includes('utility') || n.includes('power') || n.includes('water') || n.includes('electric')) return 'Utilities';
  if (n.includes('reit') || n.includes('estate') || n.includes('property')) return 'Real Estate';

  const sectors = ['Technology', 'Financial Services', 'Healthcare', 'Consumer Cyclical', 'Industrials', 'Communication Services', 'Consumer Defensive', 'Energy'];
  let sum = 0;
  for (let i = 0; i < clean.length; i++) sum += clean.charCodeAt(i);
  return sectors[sum % sectors.length];
}


export function inferCountryForTicker(ticker: string, currency: string): string {
  const t = ticker.toUpperCase();
  const c = (currency || inferCurrencyFromTicker(t)).toUpperCase();
  if (t.endsWith('.ST') || c === 'SEK') return 'Sweden';
  if (t.endsWith('.NS') || t.endsWith('.BO') || c === 'INR') return 'India';
  if (t.endsWith('.L') || t.endsWith('.IL') || c === 'GBP') return 'United Kingdom';
  if (t.endsWith('.TO') || t.endsWith('.V') || t.endsWith('.CN') || t.endsWith('.NE') || c === 'CAD') return 'Canada';
  if (t.endsWith('.SW') || t.endsWith('.S') || c === 'CHF') return 'Switzerland';
  if (t.endsWith('.T') || c === 'JPY') return 'Japan';
  if (t.endsWith('.HK') || c === 'HKD') return 'Hong Kong';
  if (t.endsWith('.AX') || c === 'AUD') return 'Australia';
  if (t.endsWith('.SI') || c === 'SGD') return 'Singapore';
  if (t.endsWith('.KS') || t.endsWith('.KQ') || c === 'KRW') return 'South Korea';
  if (t.endsWith('.TW') || t.endsWith('.TWO') || c === 'TWD') return 'Taiwan';
  if (t.endsWith('.SS') || t.endsWith('.SZ') || c === 'CNY') return 'China';
  if (t.endsWith('.CO') || t.endsWith('.OL') || c === 'NOK' || c === 'DKK') return 'Nordic / Europe';
  if (/\.(AS|HE|PA|DE|F|MI|MC|BR|VI|IR|LS)$/.test(t) || c === 'EUR') return 'Europe';
  if (c === 'BRL') return 'Brazil';
  return 'United States';
}
