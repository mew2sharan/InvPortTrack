import { AvanzaCourtageClass, AvanzaFeeBreakdown } from '../types/portfolio';

export const AVANZA_COURTAGE_CLASSES: {
  id: AvanzaCourtageClass;
  label: string;
  subtitle: string;
}[] = [
  { id: 'START', label: 'Start', subtitle: '0 SEK on Stockholm (<50k SEK)' },
  { id: 'MINI', label: 'Mini', subtitle: '0.25% · min 1 SEK / $1' },
  { id: 'SMALL', label: 'Small', subtitle: '0.15% · min 39 SEK / $6' },
  { id: 'MEDIUM', label: 'Medium', subtitle: '0.069% SE / 0.089% US' },
  { id: 'FAST_PRIS', label: 'Fast pris', subtitle: '99 SEK SE / 0.079% US' },
];

type AvanzaMarket = 'SWEDEN' | 'USA' | 'NORWAY' | 'DENMARK' | 'FINLAND' | 'CANADA' | 'EUROPE_OTHER';

interface MarketTier {
  rate: number; // decimal e.g. 0.0025 for 0.25%
  min: number; // minimum courtage in stock's local currency
  fixed?: boolean;
}

const MARKET_SCHEDULES: Record<AvanzaMarket, Record<AvanzaCourtageClass, MarketTier>> = {
  SWEDEN: {
    START: { rate: 0, min: 0 },
    MINI: { rate: 0.0025, min: 1 },
    SMALL: { rate: 0.0015, min: 39 },
    MEDIUM: { rate: 0.00069, min: 69 },
    FAST_PRIS: { rate: 0, min: 99, fixed: true },
  },
  USA: {
    START: { rate: 0.0025, min: 1 },
    MINI: { rate: 0.0025, min: 1 },
    SMALL: { rate: 0.0015, min: 6 },
    MEDIUM: { rate: 0.00089, min: 8 },
    FAST_PRIS: { rate: 0.00079, min: 12 },
  },
  NORWAY: {
    START: { rate: 0.0025, min: 1 },
    MINI: { rate: 0.0025, min: 1 },
    SMALL: { rate: 0.0015, min: 39 },
    MEDIUM: { rate: 0.00069, min: 69 },
    FAST_PRIS: { rate: 0, min: 99, fixed: true },
  },
  DENMARK: {
    START: { rate: 0.0025, min: 1 },
    MINI: { rate: 0.0025, min: 1 },
    SMALL: { rate: 0.0015, min: 39 },
    MEDIUM: { rate: 0.00069, min: 69 },
    FAST_PRIS: { rate: 0, min: 99, fixed: true },
  },
  FINLAND: {
    START: { rate: 0.0025, min: 1 },
    MINI: { rate: 0.0025, min: 1 },
    SMALL: { rate: 0.0015, min: 4.95 },
    MEDIUM: { rate: 0.00069, min: 6.9 },
    FAST_PRIS: { rate: 0, min: 9.9, fixed: true },
  },
  CANADA: {
    START: { rate: 0.0025, min: 1 },
    MINI: { rate: 0.0025, min: 1 },
    SMALL: { rate: 0.0015, min: 7 },
    MEDIUM: { rate: 0.00089, min: 10 },
    FAST_PRIS: { rate: 0.00079, min: 15 },
  },
  EUROPE_OTHER: {
    START: { rate: 0.0025, min: 1 },
    MINI: { rate: 0.0025, min: 1 },
    SMALL: { rate: 0.0015, min: 6 },
    MEDIUM: { rate: 0.00089, min: 8 },
    FAST_PRIS: { rate: 0.00079, min: 12 },
  },
};

const MARKET_LABELS: Record<AvanzaMarket, string> = {
  SWEDEN: 'Sweden (SEK)',
  USA: 'USA (USD)',
  NORWAY: 'Norway (NOK)',
  DENMARK: 'Denmark (DKK)',
  FINLAND: 'Finland (EUR)',
  CANADA: 'Canada (CAD)',
  EUROPE_OTHER: 'Europe / International',
};

export function inferCurrencyFromTicker(ticker: string, quoteCurrency?: string): string {
  if (quoteCurrency) {
    if (quoteCurrency === 'GBp') return 'GBP';
    return quoteCurrency.toUpperCase();
  }
  const upper = ticker.trim().toUpperCase();
  if (upper.endsWith('.ST')) return 'SEK';
  if (upper.endsWith('.OL')) return 'NOK';
  if (upper.endsWith('.CO')) return 'DKK';
  if (
    upper.endsWith('.HE') ||
    upper.endsWith('.DE') ||
    upper.endsWith('.F') ||
    upper.endsWith('.PA') ||
    upper.endsWith('.AS') ||
    upper.endsWith('.MI') ||
    upper.endsWith('.MC') ||
    upper.endsWith('.BR') ||
    upper.endsWith('.VI') ||
    upper.endsWith('.IR') ||
    upper.endsWith('.LS')
  ) {
    return 'EUR';
  }
  if (upper.endsWith('.L')) return 'GBP';
  if (upper.endsWith('.TO') || upper.endsWith('.V') || upper.endsWith('.CN')) return 'CAD';
  if (upper.endsWith('.SW')) return 'CHF';
  if (upper.endsWith('.T')) return 'JPY';
  if (upper.endsWith('.HK')) return 'HKD';
  if (upper.endsWith('.AX')) return 'AUD';
  return 'USD';
}

function detectAvanzaMarket(ticker: string, currency: string): AvanzaMarket {
  const upper = ticker.trim().toUpperCase();
  const cur = currency.toUpperCase();
  if (cur === 'SEK' || upper.endsWith('.ST')) return 'SWEDEN';
  if (cur === 'NOK' || upper.endsWith('.OL')) return 'NORWAY';
  if (cur === 'DKK' || upper.endsWith('.CO')) return 'DENMARK';
  if (upper.endsWith('.HE')) return 'FINLAND';
  if (cur === 'CAD' || upper.endsWith('.TO') || upper.endsWith('.V')) return 'CANADA';
  if (cur === 'USD') return 'USA';
  return 'EUROPE_OTHER';
}

/**
 * Computes Avanza's official brokerage (courtage) and automatic FX spread (0.25% per leg
 * for non-SEK trades) denominated in the stock ticker's local currency.
 */
export function calculateAvanzaFee(params: {
  ticker: string;
  currency?: string;
  shares: number;
  price: number;
  courtageClass: AvanzaCourtageClass;
  includeFxSpread?: boolean;
}): AvanzaFeeBreakdown {
  const currency = inferCurrencyFromTicker(params.ticker, params.currency);
  const market = detectAvanzaMarket(params.ticker, currency);
  const tier = MARKET_SCHEDULES[market][params.courtageClass];

  const notional = Math.max(0, params.shares * params.price);
  if (notional <= 0) {
    return {
      marketLabel: MARKET_LABELS[market],
      courtageClass: params.courtageClass,
      currency,
      notional: 0,
      courtageFee: 0,
      courtageRatePercent: Number((tier.rate * 100).toFixed(3)),
      minCourtage: tier.min,
      fxFee: 0,
      fxRatePercent: currency !== 'SEK' && params.includeFxSpread !== false ? 0.25 : 0,
      totalFee: 0,
    };
  }

  const rawCourtage = tier.fixed ? tier.min : Math.max(tier.min, notional * tier.rate);
  const courtageFee = Number(rawCourtage.toFixed(2));

  // Avanza applies 0.25% automatic currency exchange fee per transaction leg for non-SEK securities
  const appliesFx = currency !== 'SEK' && params.includeFxSpread !== false;
  const fxRate = appliesFx ? 0.0025 : 0;
  const fxFee = Number((notional * fxRate).toFixed(2));

  const totalFee = Number((courtageFee + fxFee).toFixed(2));

  return {
    marketLabel: MARKET_LABELS[market],
    courtageClass: params.courtageClass,
    currency,
    notional,
    courtageFee,
    courtageRatePercent: Number((tier.rate * 100).toFixed(3)),
    minCourtage: tier.min,
    fxFee,
    fxRatePercent: appliesFx ? 0.25 : 0,
    totalFee,
  };
}
