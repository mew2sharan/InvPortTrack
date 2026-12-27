import { DividendInfo, DividendRecord, Trade } from '../types/portfolio';
import { inferCurrencyFromTicker } from './avanzaFees';

export function defaultWithholdingRate(ticker: string, currency: string): number {
  const upper = ticker.toUpperCase();
  if (upper.endsWith('.ST') || currency.toUpperCase() === 'SEK') return 0;
  return 0.15;
}

/**
 * Computes how many shares of `ticker` were held strictly before `exDate`
 * (ex-dividend rule: shares bought on or before the day prior to ex-date qualify).
 */
export function sharesHeldOnExDate(trades: Trade[], ticker: string, exDate: string): number {
  const upper = ticker.trim().toUpperCase();
  let shares = 0;
  for (const t of trades) {
    if (t.ticker.trim().toUpperCase() !== upper) continue;
    // Must own prior to ex-date to receive the dividend
    if (t.date < exDate) {
      if (t.type === 'BUY') shares += t.shares;
      else if (t.type === 'SELL') shares -= t.shares;
    }
  }
  return Math.max(0, Number(shares.toFixed(6)));
}

/**
 * Generates current & historical dividend rows for every publicly known ex-date
 * where the user held > 0 shares, skipping any dates already stored in the sheet.
 * Never includes future forecast rows.
 */
export function computeMissingHistoricalDividends(
  trades: Trade[],
  existingDividends: DividendRecord[],
  dividendInfoMap: Record<string, DividendInfo>
): Array<Omit<DividendRecord, 'rowIndex'>> {
  if (trades.length === 0) return [];

  const todayIso = new Date().toISOString().slice(0, 10);

  // Deduplicate against any existing row for the same ticker + ex-date (or payment date / month)
  const existingKeys = new Set<string>();
  for (const d of existingDividends) {
    const t = d.ticker.trim().toUpperCase();
    if (d.recordDate) existingKeys.add(`${t}:ex:${d.recordDate}`);
    if (d.date) existingKeys.add(`${t}:pay:${d.date}`);
    if (d.recordDate) existingKeys.add(`${t}:ym:${d.recordDate.slice(0, 7)}`);
    if (d.date) existingKeys.add(`${t}:ym:${d.date.slice(0, 7)}`);
  }

  const tickers = Array.from(new Set(trades.map((t) => t.ticker.trim().toUpperCase()).filter(Boolean)));
  const generated: Array<Omit<DividendRecord, 'rowIndex'>> = [];

  for (const ticker of tickers) {
    const info = dividendInfoMap[ticker];
    if (!info || !info.payouts || info.payouts.length === 0) continue;

    const currency = inferCurrencyFromTicker(ticker, info.currency);
    const taxRate = defaultWithholdingRate(ticker, currency);

    for (const payout of info.payouts) {
      // Strictly current & historical only (ex-date <= today)
      if (!payout.date || payout.date > todayIso || !(payout.amount > 0)) continue;

      const shares = sharesHeldOnExDate(trades, ticker, payout.date);
      if (shares <= 0) continue;

      // Skip if this dividend period is already stored in the Google Sheet
      const ym = payout.date.slice(0, 7);
      if (
        existingKeys.has(`${ticker}:ex:${payout.date}`) ||
        existingKeys.has(`${ticker}:pay:${payout.date}`) ||
        existingKeys.has(`${ticker}:ym:${ym}`)
      ) {
        continue;
      }

      const gross = Number((shares * payout.amount).toFixed(2));
      if (!(gross > 0)) continue;
      const tax = Number((gross * taxRate).toFixed(2));
      const net = Math.max(0, Number((gross - tax).toFixed(2)));

      generated.push({
        date: payout.date,
        recordDate: payout.date,
        ticker,
        amount: gross,
        currency,
        withholdingTax: tax,
        netAmount: net,
        notes: `Auto (${shares} sh × ${payout.amount})`,
        status: 'RECEIVED',
        perShare: payout.amount,
      });

      existingKeys.add(`${ticker}:ex:${payout.date}`);
      existingKeys.add(`${ticker}:ym:${ym}`);
    }
  }

  return generated.sort((a, b) => a.date.localeCompare(b.date));
}
