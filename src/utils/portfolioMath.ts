import {
  AvanzaCourtageClass,
  DividendRecord,
  Holding,
  MarketQuote,
  PortfolioSummary,
  SheetHoldingRecord,
  Trade,
} from '../types/portfolio';
import { calculateAvanzaFee, inferCurrencyFromTicker, resolveSecurityCurrency } from './avanzaFees';
import { resolveCanonicalStockName } from './stockNameResolver';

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

/**
 * Computes open holdings and summary using the Google Sheets Holdings tab as the open-positions
 * ledger whenever it has rows (allowing pre-existing holdings before trade logging), while still
 * integrating live quotes, FX conversions, dividends received, and realized P&L from Trades.
 */
export function computePortfolioWithHoldingsTab(
  trades: Trade[],
  sheetHoldings: SheetHoldingRecord[],
  quotes: Record<string, MarketQuote>,
  avanzaClass: AvanzaCourtageClass = 'MINI',
  fxRatesToSek: Record<string, number> = { SEK: 1 },
  dividends: DividendRecord[] = []
): { holdings: Holding[]; summary: PortfolioSummary } {
  const tradesOnly = computePortfolio(trades, quotes, avanzaClass, fxRatesToSek, dividends);
  if (!sheetHoldings || sheetHoldings.length === 0) {
    return tradesOnly;
  }

  // Merge duplicate ticker rows in Holdings tab if a user manually entered multiple lots
  const mergedMap = new Map<
    string,
    {
      ticker: string;
      stockName: string;
      shares: number;
      costBasis: number;
      currency: string;
      lastPrice?: number;
      source?: string;
    }
  >();

  const currencySet = new Set<string>();

  for (const row of sheetHoldings) {
    const ticker = row.ticker.trim().toUpperCase();
    if (!ticker || row.shares <= 1e-8) continue;
    const quote = quotes[ticker];
    const currency = resolveSecurityCurrency(ticker, quote, row.currency);
    currencySet.add(currency);

    const existing = mergedMap.get(ticker);
    if (existing) {
      const convertedBasis = convertAmount(row.costBasis, currency, existing.currency, fxRatesToSek);
      existing.shares += row.shares;
      existing.costBasis += convertedBasis;
      if (!existing.stockName || existing.stockName === ticker) {
        existing.stockName = row.stockName;
      }
      if (!existing.lastPrice && row.lastPrice) {
        existing.lastPrice = row.lastPrice;
      }
    } else {
      mergedMap.set(ticker, {
        ticker,
        stockName: row.stockName || ticker,
        shares: row.shares,
        costBasis: row.costBasis,
        currency,
        lastPrice: row.lastPrice,
        source: row.source,
      });
    }
  }

  const tradesHoldingByTicker = new Map<string, Holding>();
  tradesOnly.holdings.forEach((h) => tradesHoldingByTicker.set(h.ticker.toUpperCase(), h));

  // Realized P&L & fees by ticker from Trades
  const dividendsByTicker = new Map<string, number>();
  for (const div of dividends) {
    const ticker = div.ticker.trim().toUpperCase();
    const targetCurrency = resolveSecurityCurrency(ticker, quotes[ticker], div.currency);
    currencySet.add(targetCurrency);
    const convertedToLocal = convertAmount(
      div.netAmount,
      div.currency || targetCurrency,
      targetCurrency,
      fxRatesToSek
    );
    dividendsByTicker.set(ticker, (dividendsByTicker.get(ticker) || 0) + convertedToLocal);
  }

  if (currencySet.size === 0) {
    currencySet.add(tradesOnly.summary.currency || 'SEK');
  }

  const isMultiCurrency = currencySet.size > 1 || tradesOnly.summary.isMultiCurrency;
  const summaryCurrency =
    currencySet.size === 1 && !tradesOnly.summary.isMultiCurrency
      ? Array.from(currencySet)[0]
      : currencySet.size === 1
        ? Array.from(currencySet)[0]
        : 'SEK';

  let totalValueSummary = 0;
  let totalCostBasisSummary = 0;
  let totalDayChangeSummary = 0;
  let totalPreviousValueSummary = 0;

  const rawHoldings: Array<Holding & { valueInSummaryCurrency: number }> = [];

  for (const [ticker, pos] of mergedMap.entries()) {
    const quote = quotes[ticker];
    const hasLive = Boolean(quote && !quote.isFallback);
    const tradeRef = tradesHoldingByTicker.get(ticker);
    const currency = resolveSecurityCurrency(ticker, quote, pos.currency);
    const avgCost = pos.shares > 0 ? pos.costBasis / pos.shares : 0;
    const currentPrice =
      hasLive && quote ? quote.price : pos.lastPrice || tradeRef?.currentPrice || avgCost;
    const previousClose = hasLive && quote ? quote.previousClose : currentPrice;
    const marketValue = pos.shares * currentPrice;
    const prevMarketValue = pos.shares * previousClose;
    const dayChange = marketValue - prevMarketValue;
    const dayChangePercent =
      hasLive && quote
        ? quote.changePercent
        : previousClose > 0
          ? ((currentPrice - previousClose) / previousClose) * 100
          : 0;
    const totalReturn = marketValue - pos.costBasis;
    const totalReturnPercent = pos.costBasis > 0 ? (totalReturn / pos.costBasis) * 100 : 0;
    const dividendsReceived = dividendsByTicker.get(ticker) ?? 0;
    const dividendYieldOnCost = pos.costBasis > 0 ? (dividendsReceived / pos.costBasis) * 100 : 0;
    const totalReturnWithDividends = totalReturn + dividendsReceived;
    const totalReturnWithDividendsPercent =
      pos.costBasis > 0 ? (totalReturnWithDividends / pos.costBasis) * 100 : 0;

    const valueInSummaryCurrency = convertAmount(marketValue, currency, summaryCurrency, fxRatesToSek);
    const costInSummaryCurrency = convertAmount(pos.costBasis, currency, summaryCurrency, fxRatesToSek);
    const prevInSummaryCurrency = convertAmount(prevMarketValue, currency, summaryCurrency, fxRatesToSek);
    const dayInSummaryCurrency = convertAmount(dayChange, currency, summaryCurrency, fxRatesToSek);

    totalValueSummary += valueInSummaryCurrency;
    totalCostBasisSummary += costInSummaryCurrency;
    totalPreviousValueSummary += prevInSummaryCurrency;
    totalDayChangeSummary += dayInSummaryCurrency;

    rawHoldings.push({
      ticker,
      name:
        quote?.name ||
        resolveCanonicalStockName(ticker, { candidateName: pos.stockName, quotes }) ||
        pos.stockName ||
        ticker,
      exchange: quote?.exchange || tradeRef?.exchange || '',
      currency,
      shares: pos.shares,
      avgCost,
      costBasis: pos.costBasis,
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
      realizedPnl: tradeRef?.realizedPnl ?? 0,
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

  const totalDividendsSummary = convertAmount(
    tradesOnly.summary.totalDividends,
    tradesOnly.summary.currency,
    summaryCurrency,
    fxRatesToSek
  );
  const totalRealizedSummary = convertAmount(
    tradesOnly.summary.realizedPnl,
    tradesOnly.summary.currency,
    summaryCurrency,
    fxRatesToSek
  );
  const totalFeesSummary = convertAmount(
    tradesOnly.summary.totalFees,
    tradesOnly.summary.currency,
    summaryCurrency,
    fxRatesToSek
  );

  const unrealizedPnl = totalValueSummary - totalCostBasisSummary;
  const unrealizedPnlPercent =
    totalCostBasisSummary > 0 ? (unrealizedPnl / totalCostBasisSummary) * 100 : 0;
  const dayChangePercent =
    totalPreviousValueSummary > 0 ? (totalDayChangeSummary / totalPreviousValueSummary) * 100 : 0;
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
      realizedPnl: totalRealizedSummary,
      totalFees: totalFeesSummary,
      dayChange: totalDayChangeSummary,
      dayChangePercent,
      holdingsCount: holdings.length,
      tradesCount: trades.length,
      dividendsCount: dividends.length,
    },
  };
}

function enrichSheetHoldingRow(
  row: Omit<SheetHoldingRecord, 'rowIndex'>,
  quotes: Record<string, MarketQuote>
): Omit<SheetHoldingRecord, 'rowIndex'> {
  const ticker = row.ticker.trim().toUpperCase();
  const q = quotes[ticker];
  const hasLive = Boolean(q && !q.isFallback && q.price > 0);
  const currency = resolveSecurityCurrency(ticker, q, row.currency);
  const lastPrice = hasLive && q ? q.price : row.lastPrice && row.lastPrice > 0 ? row.lastPrice : row.avgCost;
  const marketValue = row.shares * lastPrice;
  const totalReturn = marketValue - row.costBasis;
  const returnPercent = row.costBasis > 0 ? (totalReturn / row.costBasis) * 100 : 0;

  return {
    ...row,
    ticker,
    stockName:
      resolveCanonicalStockName(ticker, { candidateName: row.stockName, quotes }) ||
      row.stockName ||
      ticker,
    currency,
    avgCost: row.shares > 0 ? row.costBasis / row.shares : 0,
    lastPrice: lastPrice > 0 ? Number(lastPrice.toFixed(2)) : undefined,
    marketValue: Number(marketValue.toFixed(2)),
    totalReturn: Number(totalReturn.toFixed(2)),
    returnPercent: Number(returnPercent.toFixed(2)),
  };
}

/**
 * Computes the next Google Sheets Holdings tab rows for init, add-trade, edit-trade, or delete-trade
 * while preserving any pre-existing opening shares/cost already stored in the Holdings tab.
 */
export function buildUpdatedSheetHoldings(params: {
  mode: 'init' | 'add' | 'edit' | 'delete';
  prevTrades: Trade[];
  nextTrades: Trade[];
  addedOrUpdatedTrade?: Omit<Trade, 'rowIndex'>;
  oldTrade?: Trade;
  prevSheetHoldings: SheetHoldingRecord[];
  quotes: Record<string, MarketQuote>;
  avanzaClass?: AvanzaCourtageClass;
  fxRatesToSek?: Record<string, number>;
  userTargets?: Record<string, number | null>;
}): Array<Omit<SheetHoldingRecord, 'rowIndex'>> {
  const {
    mode,
    prevTrades,
    nextTrades,
    addedOrUpdatedTrade,
    oldTrade,
    prevSheetHoldings,
    quotes,
    avanzaClass = 'MINI',
    fxRatesToSek = { SEK: 1 },
    userTargets = {},
  } = params;

  const prevComputed = computePortfolio(prevTrades, quotes, avanzaClass, fxRatesToSek).holdings;
  const nextComputed = computePortfolio(nextTrades, quotes, avanzaClass, fxRatesToSek).holdings;
  const prevCompMap = new Map(prevComputed.map((h) => [h.ticker.toUpperCase(), h]));
  const nextCompMap = new Map(nextComputed.map((h) => [h.ticker.toUpperCase(), h]));

  if (mode === 'init') {
    return nextComputed.map((h) =>
      enrichSheetHoldingRow(
        {
          stockName: h.name,
          ticker: h.ticker,
          shares: h.shares,
          avgCost: h.avgCost,
          currency: h.currency,
          costBasis: h.costBasis,
          lastPrice: h.currentPrice,
          source: 'Trades Ledger',
          userTargetPrice: userTargets[h.ticker.toUpperCase()] ?? null,
        },
        quotes
      )
    );
  }

  // Build mutable map keyed by uppercase ticker from existing Holdings tab rows
  const sheetMap = new Map<string, Omit<SheetHoldingRecord, 'rowIndex'>>();
  for (const row of prevSheetHoldings) {
    const sym = row.ticker.trim().toUpperCase();
    if (!sym || row.shares <= 1e-8) continue;
    const existing = sheetMap.get(sym);
    if (existing) {
      existing.shares += row.shares;
      existing.costBasis += row.costBasis;
      existing.avgCost = existing.shares > 0 ? existing.costBasis / existing.shares : 0;
      if (existing.userTargetPrice == null && row.userTargetPrice != null) {
        existing.userTargetPrice = row.userTargetPrice;
      }
    } else {
      sheetMap.set(sym, {
        stockName: row.stockName,
        ticker: sym,
        shares: row.shares,
        avgCost: row.avgCost,
        currency: row.currency,
        costBasis: row.costBasis,
        lastPrice: row.lastPrice,
        source: row.source,
        userTargetPrice:
          row.userTargetPrice !== undefined ? row.userTargetPrice : (userTargets[sym] ?? null),
      });
    }
  }

  if (mode === 'add' && addedOrUpdatedTrade) {
    const sym = addedOrUpdatedTrade.ticker.trim().toUpperCase();
    const quote = quotes[sym];
    const currency = resolveSecurityCurrency(sym, quote, addedOrUpdatedTrade.currency);
    const fee = calculateAvanzaFee({
      ticker: sym,
      currency,
      shares: addedOrUpdatedTrade.shares,
      price: addedOrUpdatedTrade.price,
      courtageClass: avanzaClass,
    }).totalFee;

    const current = sheetMap.get(sym);
    if (addedOrUpdatedTrade.type === 'BUY') {
      const addedCost = addedOrUpdatedTrade.shares * addedOrUpdatedTrade.price + fee;
      if (current) {
        const nextShares = current.shares + addedOrUpdatedTrade.shares;
        const nextBasis = current.costBasis + addedCost;
        sheetMap.set(sym, {
          ...current,
          stockName: addedOrUpdatedTrade.stockName || current.stockName,
          shares: nextShares,
          costBasis: nextBasis,
          avgCost: nextShares > 0 ? nextBasis / nextShares : 0,
          currency,
          source:
            current.source && current.source.toLowerCase().includes('pre')
              ? 'Pre-existing + Trades'
              : current.source || 'Trades Ledger',
        });
      } else {
        const nextShares = addedOrUpdatedTrade.shares;
        sheetMap.set(sym, {
          stockName: addedOrUpdatedTrade.stockName || sym,
          ticker: sym,
          shares: nextShares,
          avgCost: nextShares > 0 ? addedCost / nextShares : 0,
          currency,
          costBasis: addedCost,
          source: 'Trades Ledger',
          userTargetPrice: userTargets[sym] ?? null,
        });
      }
    } else if (current) {
      const nextShares = Math.max(0, current.shares - addedOrUpdatedTrade.shares);
      if (nextShares <= 1e-8) {
        sheetMap.delete(sym);
      } else {
        const nextBasis = current.shares > 0 ? current.costBasis * (nextShares / current.shares) : 0;
        sheetMap.set(sym, {
          ...current,
          shares: nextShares,
          costBasis: nextBasis,
          avgCost: nextBasis / nextShares,
          currency,
          source:
            current.source && current.source.toLowerCase().includes('pre')
              ? 'Pre-existing + Trades'
              : current.source || 'Trades Ledger',
        });
      }
    }

    return Array.from(sheetMap.values()).map((r) => enrichSheetHoldingRow(r, quotes));
  }

  // Edit / Delete: update affected tickers while keeping any pre-existing shares invariant
  const touched = new Set<string>();
  if (oldTrade?.ticker) touched.add(oldTrade.ticker.trim().toUpperCase());
  if (addedOrUpdatedTrade?.ticker) touched.add(addedOrUpdatedTrade.ticker.trim().toUpperCase());

  const netTradeStats = (list: Trade[], sym: string) => {
    let netShares = 0;
    for (const t of list) {
      if (t.ticker.trim().toUpperCase() !== sym) continue;
      netShares += t.type === 'BUY' ? t.shares : -t.shares;
    }
    return netShares;
  };

  for (const sym of touched) {
    const prevSheetRow = sheetMap.get(sym);
    const prevComp = prevCompMap.get(sym);
    const nextComp = nextCompMap.get(sym);
    const isPureTrades =
      !prevSheetRow ||
      (prevComp !== undefined && Math.abs(prevSheetRow.shares - prevComp.shares) <= 1e-4);

    if (isPureTrades) {
      if (nextComp && nextComp.shares > 1e-8) {
        sheetMap.set(sym, {
          stockName: nextComp.name,
          ticker: sym,
          shares: nextComp.shares,
          avgCost: nextComp.avgCost,
          currency: nextComp.currency,
          costBasis: nextComp.costBasis,
          lastPrice: nextComp.currentPrice,
          source: 'Trades Ledger',
          userTargetPrice:
            prevSheetRow?.userTargetPrice !== undefined
              ? prevSheetRow.userTargetPrice
              : (userTargets[sym] ?? null),
        });
      } else {
        sheetMap.delete(sym);
      }
    } else if (prevSheetRow) {
      const prevNet = netTradeStats(prevTrades, sym);
      const nextNet = netTradeStats(nextTrades, sym);
      const deltaShares = nextNet - prevNet;
      const nextShares = Math.max(0, prevSheetRow.shares + deltaShares);

      if (nextShares <= 1e-8) {
        sheetMap.delete(sym);
      } else {
        const openingBasis = Math.max(0, prevSheetRow.costBasis - (prevComp?.costBasis ?? 0));
        const nextCompBasis = nextComp?.costBasis ?? 0;
        let nextBasis = nextCompBasis + openingBasis;
        if (nextCompBasis === 0 && openingBasis > 0) {
          nextBasis =
            prevSheetRow.shares > 0
              ? prevSheetRow.costBasis * (nextShares / prevSheetRow.shares)
              : 0;
        }
        sheetMap.set(sym, {
          ...prevSheetRow,
          shares: nextShares,
          costBasis: nextBasis,
          avgCost: nextBasis / nextShares,
          source: 'Pre-existing + Trades',
        });
      }
    }
  }

  return Array.from(sheetMap.values()).map((r) => enrichSheetHoldingRow(r, quotes));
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
  // US Mega-Cap & Popular Equities
  AAPL: 'Technology',
  MSFT: 'Technology',
  NVDA: 'Technology',
  AMD: 'Technology',
  INTC: 'Technology',
  QCOM: 'Technology',
  AVGO: 'Technology',
  ASML: 'Technology',
  ORCL: 'Technology',
  CRM: 'Technology',
  ADBE: 'Technology',
  PLTR: 'Technology',
  TSM: 'Technology',
  PANW: 'Technology',
  CRWD: 'Technology',
  SNOW: 'Technology',
  CSCO: 'Technology',
  IBM: 'Technology',
  SAP: 'Technology',
  GOOGL: 'Communication Services',
  GOOG: 'Communication Services',
  META: 'Communication Services',
  NFLX: 'Communication Services',
  DIS: 'Communication Services',
  SPOT: 'Communication Services',
  TMUS: 'Communication Services',
  VZ: 'Communication Services',
  T: 'Communication Services',
  AMZN: 'Consumer Cyclical',
  TSLA: 'Consumer Cyclical',
  HD: 'Consumer Cyclical',
  MCD: 'Consumer Cyclical',
  NKE: 'Consumer Cyclical',
  SBUX: 'Consumer Cyclical',
  LOW: 'Consumer Cyclical',
  BKNG: 'Consumer Cyclical',
  RACE: 'Consumer Cyclical',
  MC: 'Consumer Cyclical',
  RMS: 'Consumer Cyclical',
  PG: 'Consumer Defensive',
  PEP: 'Consumer Defensive',
  KO: 'Consumer Defensive',
  COST: 'Consumer Defensive',
  WMT: 'Consumer Defensive',
  PM: 'Consumer Defensive',
  NESN: 'Consumer Defensive',
  OR: 'Consumer Defensive',
  BRK: 'Financial Services',
  'BRK-B': 'Financial Services',
  'BRK-A': 'Financial Services',
  JPM: 'Financial Services',
  V: 'Financial Services',
  MA: 'Financial Services',
  BAC: 'Financial Services',
  GS: 'Financial Services',
  MS: 'Financial Services',
  BLK: 'Financial Services',
  WFC: 'Financial Services',
  C: 'Financial Services',
  AXP: 'Financial Services',
  PYPL: 'Financial Services',
  ENX: 'Financial Services',
  JNJ: 'Healthcare',
  UNH: 'Healthcare',
  MRK: 'Healthcare',
  ABBV: 'Healthcare',
  LLY: 'Healthcare',
  NVO: 'Healthcare',
  AZN: 'Healthcare',
  NOVN: 'Healthcare',
  ROG: 'Healthcare',
  PFE: 'Healthcare',
  TMO: 'Healthcare',
  DHR: 'Healthcare',
  ISRG: 'Healthcare',
  XOM: 'Energy',
  CVX: 'Energy',
  COP: 'Energy',
  TTE: 'Energy',
  SHEL: 'Energy',
  BA: 'Industrials',
  CAT: 'Industrials',
  GE: 'Industrials',
  HON: 'Industrials',
  LMT: 'Industrials',
  RTX: 'Industrials',
  DE: 'Industrials',
  UPS: 'Industrials',
  AIR: 'Industrials',
  LIN: 'Basic Materials',
  FCX: 'Basic Materials',
  NEM: 'Basic Materials',
  NEE: 'Utilities',
  SO: 'Utilities',
  DUK: 'Utilities',
  PLD: 'Real Estate',
  AMT: 'Real Estate',
  O: 'Real Estate',
  // Swedish / Nordic Blue Chips
  'INVE-B': 'Financial Services',
  'INVE-A': 'Financial Services',
  'INDU-A': 'Financial Services',
  'INDU-C': 'Financial Services',
  'LATO-B': 'Financial Services',
  'KINV-B': 'Financial Services',
  'LUND-B': 'Financial Services',
  EQT: 'Financial Services',
  'SEB-A': 'Financial Services',
  'SHB-A': 'Financial Services',
  'SWED-A': 'Financial Services',
  'NDA-SE': 'Financial Services',
  AVANZA: 'Financial Services',
  AZA: 'Financial Services',
  'VOLV-B': 'Industrials',
  'VOLV-A': 'Industrials',
  'ATCO-A': 'Industrials',
  'ATCO-B': 'Industrials',
  SAND: 'Industrials',
  'ASSA-B': 'Industrials',
  'SAAB-B': 'Industrials',
  'SKF-B': 'Industrials',
  ALFA: 'Industrials',
  ABB: 'Industrials',
  'NIBE-B': 'Industrials',
  'SWEC-B': 'Industrials',
  'SECU-B': 'Industrials',
  'ERIC-B': 'Technology',
  'HEX-B': 'Technology',
  'HEXA-B': 'Technology',
  'NOVO-B': 'Healthcare',
  'GETI-B': 'Healthcare',
  'HM-B': 'Consumer Cyclical',
  'VOLCAR-B': 'Consumer Cyclical',
  'ELUX-B': 'Consumer Cyclical',
  EVO: 'Consumer Cyclical',
  'ESSITY-B': 'Consumer Defensive',
  'SCA-B': 'Basic Materials',
  BOL: 'Basic Materials',
  TELIA: 'Communication Services',
  'TEL2-B': 'Communication Services',
  // ETFs, Commodities & Digital Assets
  GBSE: 'Commodities',
  GLD: 'Commodities',
  SLV: 'Commodities',
  IAU: 'Commodities',
  'GC=F': 'Commodities',
  SPY: 'ETFs & Index Funds',
  QQQ: 'ETFs & Index Funds',
  VOO: 'ETFs & Index Funds',
  VTI: 'ETFs & Index Funds',
  SCHD: 'ETFs & Index Funds',
  XACTHDIV: 'ETFs & Index Funds',
  'BTC-USD': 'Digital Assets',
  'ETH-USD': 'Digital Assets',
};

export const WATCHLIST_SECTOR_OPTIONS: readonly string[] = [
  'Technology',
  'Healthcare',
  'Financial Services',
  'Industrials',
  'Consumer Cyclical',
  'Consumer Defensive',
  'Communication Services',
  'Energy',
  'Basic Materials',
  'Utilities',
  'Real Estate',
  'Commodities',
  'ETFs & Index Funds',
  'Mutual Funds',
  'Digital Assets',
  'Other',
];

function stripExchangeSuffix(ticker: string): string {
  return ticker
    .trim()
    .toUpperCase()
    .replace(/\.(ST|AS|HE|CO|OL|L|IL|DE|F|PA|MI|MC|BR|VI|IR|LS|TO|V|CN|SW|S|NS|BO|T|HK|AX|SI)$/i, '');
}

function matchSectorByKeywords(name: string): string | null {
  const n = name.toLowerCase();
  if (!n) return null;
  if (
    n.includes('physical gold') ||
    n.includes('gold ') ||
    n.includes('silver') ||
    n.includes('commodity') ||
    n.includes('råvara') ||
    n.includes('guld')
  ) {
    return 'Commodities';
  }
  if (
    n.includes('reit') ||
    n.includes('real estate') ||
    n.includes('fastighet') ||
    n.includes('property') ||
    n.includes('properties')
  ) {
    return 'Real Estate';
  }
  if (
    n.includes('pharma') ||
    n.includes('health') ||
    n.includes('biotech') ||
    n.includes('bio') ||
    n.includes('medical') ||
    n.includes('läkemedel') ||
    n.includes('hälsa') ||
    n.includes('astrazeneca') ||
    n.includes('novo nordisk')
  ) {
    return 'Healthcare';
  }
  if (
    n.includes('bank') ||
    n.includes('financial') ||
    n.includes('capital') ||
    n.includes('insurance') ||
    n.includes('euronext') ||
    n.includes('exchange') ||
    n.includes('finans') ||
    n.includes('investmentbolag') ||
    n.includes('investor ')
  ) {
    return 'Financial Services';
  }
  if (
    n.includes('tech') ||
    n.includes('software') ||
    n.includes('semiconductor') ||
    n.includes('semi') ||
    n.includes('cloud') ||
    n.includes('digital') ||
    n.includes('teknik') ||
    n.includes('systems')
  ) {
    return 'Technology';
  }
  if (
    n.includes('energy') ||
    n.includes('oil') ||
    n.includes('gas') ||
    n.includes('petro') ||
    n.includes('renewable') ||
    n.includes('energi')
  ) {
    return 'Energy';
  }
  if (
    n.includes('telecom') ||
    n.includes('media') ||
    n.includes('communication') ||
    n.includes('entertainment') ||
    n.includes('tele2') ||
    n.includes('telia')
  ) {
    return 'Communication Services';
  }
  if (
    n.includes('industrial') ||
    n.includes('machinery') ||
    n.includes('logistics') ||
    n.includes('aerospace') ||
    n.includes('defense') ||
    n.includes('defence') ||
    n.includes('atlas copco') ||
    n.includes('saab') ||
    n.includes('sandvik')
  ) {
    return 'Industrials';
  }
  if (
    n.includes('mining') ||
    n.includes('metal') ||
    n.includes('steel') ||
    n.includes('chemical') ||
    n.includes('forestry') ||
    n.includes('pulp') ||
    n.includes('materials')
  ) {
    return 'Basic Materials';
  }
  if (n.includes('utility') || n.includes('utilities') || n.includes('water ') || n.includes('electric')) {
    return 'Utilities';
  }
  if (
    n.includes('retail') ||
    n.includes('motors') ||
    n.includes('auto') ||
    n.includes('luxury') ||
    n.includes('apparel') ||
    n.includes('hotel') ||
    n.includes('restaurant') ||
    n.includes('casino') ||
    n.includes('gaming')
  ) {
    return 'Consumer Cyclical';
  }
  if (
    n.includes('food') ||
    n.includes('beverage') ||
    n.includes('consumer staples') ||
    n.includes('hygiene') ||
    n.includes('supermarket') ||
    n.includes('grocery')
  ) {
    return 'Consumer Defensive';
  }
  return null;
}

const SECTOR_CANONICAL_ALIASES: Record<string, string> = {
  'health care': 'Healthcare',
  healthcare: 'Healthcare',
  'information technology': 'Technology',
  technology: 'Technology',
  'tech': 'Technology',
  financials: 'Financial Services',
  finance: 'Financial Services',
  'financial services': 'Financial Services',
  'consumer discretionary': 'Consumer Cyclical',
  'consumer cyclical': 'Consumer Cyclical',
  'consumer staples': 'Consumer Defensive',
  'consumer defensive': 'Consumer Defensive',
  telecommunications: 'Communication Services',
  communications: 'Communication Services',
  'communication services': 'Communication Services',
  materials: 'Basic Materials',
  'basic materials': 'Basic Materials',
  industrials: 'Industrials',
  energy: 'Energy',
  utilities: 'Utilities',
  'real estate': 'Real Estate',
};

function canonicalizeSector(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return SECTOR_CANONICAL_ALIASES[trimmed.toLowerCase()] || trimmed;
}

export function resolveWatchlistSector(params: {
  ticker: string;
  name?: string;
  assetType?: 'STOCK' | 'ETF' | 'MUTUAL_FUND';
  liveSector?: string | null;
  overrideSector?: string | null;
}): string {
  const { ticker, name = '', assetType, liveSector, overrideSector } = params;
  if (overrideSector && overrideSector.trim()) {
    return canonicalizeSector(overrideSector);
  }
  if (liveSector && liveSector.trim()) {
    return canonicalizeSector(liveSector);
  }

  const upper = ticker.trim().toUpperCase();
  const base = stripExchangeSuffix(upper);
  const withoutShareClass = base.replace(/-[ABCU]$/i, '');

  if (KNOWN_SECTORS[upper]) return KNOWN_SECTORS[upper];
  if (KNOWN_SECTORS[base]) return KNOWN_SECTORS[base];
  if (KNOWN_SECTORS[withoutShareClass]) return KNOWN_SECTORS[withoutShareClass];

  if (upper.endsWith('-USD')) return 'Digital Assets';

  const keywordHit = matchSectorByKeywords(name);
  if (assetType === 'ETF') {
    if (keywordHit === 'Commodities') return 'Commodities';
    return keywordHit || 'ETFs & Index Funds';
  }
  if (assetType === 'MUTUAL_FUND') {
    if (keywordHit === 'Real Estate' || keywordHit === 'Technology' || keywordHit === 'Healthcare') {
      return keywordHit;
    }
    return 'Mutual Funds';
  }

  return keywordHit || 'Other';
}

export function inferSectorForTicker(ticker: string, name = ''): string {
  return resolveWatchlistSector({ ticker, name });
}

export function getRsi14HighlightClass(rsi14: number | null | undefined): string {
  if (typeof rsi14 !== 'number' || !Number.isFinite(rsi14)) return '';
  if (rsi14 < 35) {
    return 'bg-emerald-400 text-emerald-950 font-semibold dark:bg-emerald-500 dark:text-slate-950';
  }
  if (rsi14 >= 65) {
    return 'bg-rose-100/90 text-rose-900 font-semibold dark:bg-rose-950/60 dark:text-rose-200';
  }
  return '';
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
