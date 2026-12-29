import {
  AssetCategory,
  FundHolding,
  FundPortfolioSummary,
  FundRecord,
  MarketQuote,
} from '../types/portfolio';
import { inferCurrencyFromTicker, resolveFundCurrency } from './avanzaFees';

const FALLBACK_RATES_TO_SEK: Record<string, number> = {
  SEK: 1,
  USD: 10.5,
  EUR: 11.23,
  GBP: 13.42,
  NOK: 1.05,
  DKK: 1.5,
  CAD: 7.31,
  CHF: 12.16,
  JPY: 0.065,
  HKD: 1.34,
  SGD: 8.08,
  INR: 0.113,
  AUD: 6.7,
  NZD: 6.0,
  CNY: 1.45,
  KRW: 0.0074,
  TWD: 0.32,
  BRL: 1.75,
  MXN: 0.52,
  PLN: 2.6,
  TRY: 0.3,
  ZAR: 0.58,
};

export function convertAmount(
  amount: number,
  fromCurrency: string,
  toCurrency: string,
  fxRatesToSek: Record<string, number>
): number {
  const from = (fromCurrency || 'USD').toUpperCase();
  const to = (toCurrency || 'USD').toUpperCase();
  if (from === to) return amount;
  const fromRate = fxRatesToSek[from] ?? FALLBACK_RATES_TO_SEK[from] ?? 1;
  const toRate = fxRatesToSek[to] ?? FALLBACK_RATES_TO_SEK[to] ?? 1;
  return (amount * fromRate) / toRate;
}

export interface FundPreset {
  ticker: string;
  name: string;
  currency: string;
  expenseRatio: number;
  category: string;
}

export const POPULAR_MUTUAL_FUNDS: FundPreset[] = [
  { ticker: 'SE0011527613', name: 'Avanza Global', currency: 'SEK', expenseRatio: 0.10, category: 'Global Index (SE)' },
  { ticker: 'SE0001718388', name: 'Avanza Zero', currency: 'SEK', expenseRatio: 0.00, category: 'Sweden Index (SE)' },
  { ticker: 'SE0005188836', name: 'Länsförsäkringar Global Index', currency: 'SEK', expenseRatio: 0.21, category: 'Global Index (SE)' },
  { ticker: 'VFIAX', name: 'Vanguard 500 Index Fund Admiral', currency: 'USD', expenseRatio: 0.04, category: 'US Large Blend' },
  { ticker: 'VTSAX', name: 'Vanguard Total Stock Market Index', currency: 'USD', expenseRatio: 0.04, category: 'US Total Market' },
  { ticker: 'FXAIX', name: 'Fidelity 500 Index Fund', currency: 'USD', expenseRatio: 0.015, category: 'US Large Blend' },
  { ticker: 'SWPPX', name: 'Schwab S&P 500 Index Fund', currency: 'USD', expenseRatio: 0.02, category: 'US Large Blend' },
  { ticker: 'VTIAX', name: 'Vanguard Total Intl Stock Index', currency: 'USD', expenseRatio: 0.12, category: 'International' },
  { ticker: 'VBTLX', name: 'Vanguard Total Bond Market Index', currency: 'USD', expenseRatio: 0.05, category: 'Bonds' },
];

export const POPULAR_ETFS: FundPreset[] = [
  { ticker: 'VOO', name: 'Vanguard S&P 500 ETF', currency: 'USD', expenseRatio: 0.03, category: 'US Large Blend' },
  { ticker: 'SPY', name: 'SPDR S&P 500 ETF Trust', currency: 'USD', expenseRatio: 0.09, category: 'US Large Blend' },
  { ticker: 'QQQ', name: 'Invesco QQQ Trust', currency: 'USD', expenseRatio: 0.20, category: 'US Tech / Growth' },
  { ticker: 'VXUS', name: 'Vanguard Total International ETF', currency: 'USD', expenseRatio: 0.08, category: 'International' },
  { ticker: 'SCHD', name: 'Schwab US Dividend Equity ETF', currency: 'USD', expenseRatio: 0.06, category: 'Dividend' },
  { ticker: 'GLD', name: 'SPDR Gold Shares', currency: 'USD', expenseRatio: 0.40, category: 'Commodities' },
  { ticker: 'GBSE.MI', name: 'WisdomTree Physical Gold - EUR Daily Hedged', currency: 'EUR', expenseRatio: 0.25, category: 'Commodities' },
  { ticker: 'XACTHDIV.ST', name: 'XACT Norden Högutdelande (UCITS ETF)', currency: 'SEK', expenseRatio: 0.30, category: 'Nordic Dividend' },
  { ticker: 'BND', name: 'Vanguard Total Bond Market ETF', currency: 'USD', expenseRatio: 0.03, category: 'Bonds' },
];

export function getPresetsForCategory(category: AssetCategory): FundPreset[] {
  return category === 'MUTUAL_FUND' ? POPULAR_MUTUAL_FUNDS : POPULAR_ETFS;
}

export function lookupPresetExpenseRatio(ticker: string): number | undefined {
  const clean = ticker.trim().toUpperCase();
  const match = [...POPULAR_MUTUAL_FUNDS, ...POPULAR_ETFS].find((p) => p.ticker === clean);
  return match?.expenseRatio;
}

export function computeFundPortfolio(
  records: FundRecord[],
  quotes: Record<string, MarketQuote>,
  fxRatesToSek: Record<string, number> = { SEK: 1 }
): { holdings: FundHolding[]; summary: FundPortfolioSummary } {
  const ordered = [...records].sort((a, b) => {
    const cmp = a.date.localeCompare(b.date);
    return cmp !== 0 ? cmp : a.rowIndex - b.rowIndex;
  });

  interface Acc {
    name: string;
    category: AssetCategory;
    currency: string;
    units: number;
    costBasis: number;
    realizedPnl: number;
    fees: number;
    expenseRatio: number;
    lastTradePrice: number;
  }

  const map = new Map<string, Acc>();
  const currencySet = new Set<string>();

  for (const rec of ordered) {
    const ticker = rec.ticker.trim().toUpperCase();
    const quote = quotes[ticker];
    const currency = resolveFundCurrency(ticker, quote, rec.currency);
    currencySet.add(currency);

    const acc = map.get(ticker) || {
      name: rec.name || quote?.name || ticker,
      category: rec.category,
      currency,
      units: 0,
      costBasis: 0,
      realizedPnl: 0,
      fees: 0,
      expenseRatio: rec.expenseRatio || 0,
      lastTradePrice: rec.price,
    };

    if (rec.name && rec.name !== ticker) acc.name = rec.name;
    if (rec.expenseRatio > 0) acc.expenseRatio = rec.expenseRatio;
    acc.fees += rec.fees;
    acc.lastTradePrice = rec.price;

    if (rec.type === 'BUY') {
      acc.units += rec.units;
      acc.costBasis += rec.units * rec.price + rec.fees;
    } else {
      const avgCost = acc.units > 0 ? acc.costBasis / acc.units : 0;
      const unitsToClose = Math.min(rec.units, acc.units);
      const proceeds = rec.units * rec.price - rec.fees;
      const closedBasis = unitsToClose * avgCost;
      acc.realizedPnl += proceeds - closedBasis;
      acc.units = Math.max(0, acc.units - rec.units);
      acc.costBasis = Math.max(0, acc.costBasis - closedBasis);
      if (acc.units < 1e-8) {
        acc.units = 0;
        acc.costBasis = 0;
      }
    }

    map.set(ticker, acc);
  }

  const isMultiCurrency = currencySet.size > 1;
  const summaryCurrency = currencySet.size === 1 ? Array.from(currencySet)[0] : 'SEK';

  let totalValue = 0;
  let totalCostBasis = 0;
  let realizedPnl = 0;
  let totalFees = 0;
  let dayChange = 0;
  let previousTotalValue = 0;
  let weightedErNumerator = 0;
  let estimatedAnnualFee = 0;

  const rawHoldings: Array<FundHolding & { valueInSummary: number }> = [];

  for (const [ticker, acc] of map.entries()) {
    realizedPnl += convertAmount(acc.realizedPnl, acc.currency, summaryCurrency, fxRatesToSek);
    totalFees += convertAmount(acc.fees, acc.currency, summaryCurrency, fxRatesToSek);

    if (acc.units <= 1e-8) continue;

    const quote = quotes[ticker];
    const hasLive = Boolean(quote && !quote.isFallback);
    const currency = resolveFundCurrency(ticker, quote, acc.currency);
    const currentPrice = hasLive && quote ? quote.price : acc.lastTradePrice;
    const previousClose = hasLive && quote ? quote.previousClose : currentPrice;
    const avgCost = acc.units > 0 ? acc.costBasis / acc.units : 0;
    const marketValue = acc.units * currentPrice;
    const prevMarketValue = acc.units * previousClose;
    const posDayChange = marketValue - prevMarketValue;
    const posDayChangePct =
      hasLive && quote
        ? quote.changePercent
        : previousClose > 0
          ? ((currentPrice - previousClose) / previousClose) * 100
          : 0;
    const totalReturn = marketValue - acc.costBasis;
    const totalReturnPercent = acc.costBasis > 0 ? (totalReturn / acc.costBasis) * 100 : 0;
    const annualFeeLocal = marketValue * (acc.expenseRatio / 100);

    const valueInSummary = convertAmount(marketValue, currency, summaryCurrency, fxRatesToSek);
    const costInSummary = convertAmount(acc.costBasis, currency, summaryCurrency, fxRatesToSek);
    const prevInSummary = convertAmount(prevMarketValue, currency, summaryCurrency, fxRatesToSek);
    const dayChangeInSummary = convertAmount(posDayChange, currency, summaryCurrency, fxRatesToSek);
    const annualFeeInSummary = convertAmount(annualFeeLocal, currency, summaryCurrency, fxRatesToSek);

    totalValue += valueInSummary;
    totalCostBasis += costInSummary;
    dayChange += dayChangeInSummary;
    previousTotalValue += prevInSummary;
    weightedErNumerator += valueInSummary * acc.expenseRatio;
    estimatedAnnualFee += annualFeeInSummary;

    rawHoldings.push({
      ticker,
      name: acc.name || quote?.name || ticker,
      category: acc.category,
      exchange: quote?.exchange || (acc.category === 'MUTUAL_FUND' ? 'FUND' : 'ETF'),
      currency,
      units: acc.units,
      avgCost,
      costBasis: acc.costBasis,
      currentPrice,
      previousClose,
      marketValue,
      dayChange: posDayChange,
      dayChangePercent: posDayChangePct,
      totalReturn,
      totalReturnPercent,
      realizedPnl: acc.realizedPnl,
      expenseRatio: acc.expenseRatio,
      annualFeeEstimate: annualFeeLocal,
      weight: 0,
      sparkline: hasLive && quote ? quote.sparkline : [],
      hasLiveQuote: hasLive,
      valueInSummary,
    });
  }

  const holdings: FundHolding[] = rawHoldings
    .map(({ valueInSummary, ...h }) => ({
      ...h,
      weight: totalValue > 0 ? (valueInSummary / totalValue) * 100 : 0,
    }))
    .sort((a, b) => b.weight - a.weight);

  const unrealizedPnl = totalValue - totalCostBasis;
  const unrealizedPnlPercent = totalCostBasis > 0 ? (unrealizedPnl / totalCostBasis) * 100 : 0;
  const dayChangePercent = previousTotalValue > 0 ? (dayChange / previousTotalValue) * 100 : 0;
  const weightedExpenseRatio = totalValue > 0 ? weightedErNumerator / totalValue : 0;

  return {
    holdings,
    summary: {
      currency: summaryCurrency,
      isMultiCurrency,
      totalValue,
      totalCostBasis,
      unrealizedPnl,
      unrealizedPnlPercent,
      realizedPnl,
      totalFees,
      dayChange,
      dayChangePercent,
      weightedExpenseRatio,
      estimatedAnnualFee,
      holdingsCount: holdings.length,
      tradesCount: records.length,
    },
  };
}
