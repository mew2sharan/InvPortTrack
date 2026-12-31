export type TradeType = 'BUY' | 'SELL';

export type AvanzaCourtageClass = 'START' | 'MINI' | 'SMALL' | 'MEDIUM' | 'FAST_PRIS';

export interface AvanzaFeeBreakdown {
  marketLabel: string;
  courtageClass: AvanzaCourtageClass;
  currency: string;
  notional: number;
  courtageFee: number;
  courtageRatePercent: number;
  minCourtage: number;
  fxFee: number;
  fxRatePercent: number;
  totalFee: number;
}

export interface Trade {
  rowIndex: number; // 1-based row number in Google Sheet
  date: string; // YYYY-MM-DD
  ticker: string;
  stockName?: string; // canonical full stock name stored in Column 2
  type: TradeType;
  shares: number;
  price: number; // execution price in original currency
  priceSek?: number; // execution price converted to SEK at trade time
  currency?: string; // original currency code (USD, SEK, EUR, ...)
  pe?: number | null; // live P/E ratio at trade time
  rsi14?: number | null; // live RSI14 at trade time
  fees: number;
  notes: string;
}

export interface TradeLiveMetrics {
  symbol: string;
  price: number;
  currency: string;
  fxToSek: number;
  priceSek: number;
  pe: number | null;
  trailingPE: number | null;
  forwardPE: number | null;
  rsi14: number | null;
  fetchedAt: number;
  source: 'live' | 'snapshot' | 'fallback';
}

export type DividendStatus = 'RECEIVED' | 'UPCOMING';

export interface DividendRecord {
  rowIndex: number; // 1-based row number in Dividends sheet tab
  date: string; // YYYY-MM-DD (Payment Date)
  recordDate: string; // YYYY-MM-DD (Record / Ex-Div Date)
  ticker: string;
  amount: number; // gross dividend amount in local currency
  currency: string;
  withholdingTax: number; // tax withheld in local currency
  netAmount: number; // net received/expected in local currency
  notes: string;
  status?: DividendStatus;
  perShare?: number;
}

export interface DividendPayoutEvent {
  date: string; // YYYY-MM-DD ex-date
  amount: number; // per share
}

export interface DividendInfo {
  symbol: string;
  currency: string;
  annualDps: number; // trailing 12-month dividend per share
  frequency: number; // estimated payouts per year (0, 1, 2, 4, 12)
  yieldPercent: number; // trailing annual yield %
  lastExDate: string | null;
  lastAmount: number; // most recent per-share payout
  payouts: DividendPayoutEvent[];
}

export interface SparkPoint {
  t: number;
  c: number;
}

export interface MarketQuote {
  symbol: string;
  name: string;
  currency: string;
  exchange: string;
  price: number;
  previousClose: number;
  open: number;
  dayHigh: number;
  dayLow: number;
  volume: number;
  change: number;
  changePercent: number;
  marketTime: number;
  marketState: string;
  sparkline: SparkPoint[];
  isFallback?: boolean;
}

export interface ChartPoint {
  timestamp: number;
  isoDate: string;
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  sma50: number | null;
  sma200: number | null;
  rsi14: number | null;
  macd: number | null;
  macdSignal: number | null;
  macdHist: number | null;
}

export type ChartRange = '1mo' | '3mo' | '6mo' | '1y' | '5y';

export interface MarketChartData {
  symbol: string;
  name: string;
  currency: string;
  exchange: string;
  price: number;
  previousClose: number;
  change: number;
  changePercent: number;
  range: ChartRange;
  latestSma50: number | null;
  latestSma200: number | null;
  latestRsi14: number | null;
  latestMacd: number | null;
  latestMacdSignal: number | null;
  latestMacdHist: number | null;
  points: ChartPoint[];
  isFallback?: boolean;
}

export interface TickerSearchResult {
  symbol: string;
  name: string;
  exchange: string;
  type: string;
  fee?: number;
  isin?: string;
  currency?: string;
}

export interface Holding {
  ticker: string;
  name: string;
  exchange: string;
  currency: string;
  shares: number;
  avgCost: number;
  costBasis: number;
  currentPrice: number;
  previousClose: number;
  marketValue: number;
  dayChange: number;
  dayChangePercent: number;
  totalReturn: number;
  totalReturnPercent: number;
  dividendsReceived: number;
  dividendYieldOnCost: number;
  totalReturnWithDividends: number;
  totalReturnWithDividendsPercent: number;
  realizedPnl: number;
  weight: number;
  sparkline: SparkPoint[];
  hasLiveQuote: boolean;
}

export interface SheetHoldingRecord {
  rowIndex: number; // 1-based row number in Holdings sheet tab
  stockName: string;
  ticker: string;
  shares: number;
  avgCost: number;
  currency: string;
  costBasis: number;
  lastPrice?: number;
  marketValue?: number;
  totalReturn?: number;
  returnPercent?: number;
  source?: string; // e.g. 'Trades Ledger' | 'Pre-existing' | 'Pre-existing + Trades'
  userTargetPrice?: number | null;
}

export interface PortfolioSummary {
  currency: string;
  isMultiCurrency: boolean;
  totalValue: number;
  totalCostBasis: number;
  unrealizedPnl: number;
  unrealizedPnlPercent: number;
  totalDividends: number;
  dividendYieldPercent: number;
  yieldOnCostPercent: number;
  totalReturnWithDividends: number;
  totalReturnWithDividendsPercent: number;
  realizedPnl: number;
  totalFees: number;
  dayChange: number;
  dayChangePercent: number;
  holdingsCount: number;
  tradesCount: number;
  dividendsCount: number;
}

export interface DriveSpreadsheet {
  id: string;
  name: string;
  modifiedTime: string;
  webViewLink?: string;
}

export interface SheetTabInfo {
  sheetId: number;
  title: string;
  rowCount: number;
  columnCount: number;
}

export interface ConnectedSheet {
  spreadsheetId: string;
  title: string;
  url: string;
  tabName: string;
  sheetId: number;
  tabs: SheetTabInfo[];
}

export interface ColumnMapping {
  date: number;
  stockName?: number; // Column 2 ('Stock Name') storing canonical full name
  ticker: number; // Dedicated 'Ticker' column (col L on new sheets) or -1 if absent
  type: number;
  shares: number;
  price: number;
  priceSek?: number;
  currency?: number;
  pe?: number;
  rsi14?: number;
  fees: number;
  notes: number;
}

export type AlertCondition = 'ABOVE' | 'BELOW' | 'PCT_MOVE';

export interface PriceAlertRule {
  id: string;
  ticker: string; // e.g. 'NVDA' or '*' for all portfolio holdings
  condition: AlertCondition;
  threshold: number; // local currency price for ABOVE/BELOW, absolute % for PCT_MOVE
  enabled: boolean;
  createdAt: number;
  lastTriggeredAt?: number;
}

export interface AlertEvent {
  id: string;
  ruleId: string;
  ticker: string;
  currency: string;
  title: string;
  message: string;
  price: number;
  changePercent: number;
  triggeredAt: number;
  read: boolean;
  direction: 'up' | 'down';
}

export interface ConfirmDialogState {
  title: string;
  description: string;
  details?: string[];
  confirmLabel: string;
  variant?: 'primary' | 'danger';
  onConfirm: () => Promise<void> | void;
}

export type AssetCategory = 'MUTUAL_FUND' | 'ETF';

export interface FundRecord {
  rowIndex: number; // 1-based row number in MutualFunds or ETFs sheet tab
  date: string; // YYYY-MM-DD
  ticker: string;
  name: string;
  category: AssetCategory;
  type: TradeType;
  units: number;
  price: number; // NAV or share price in local currency
  currency: string;
  expenseRatio: number; // annual expense ratio % (e.g. 0.03)
  fees: number; // transaction fee in local currency
  notes: string;
}

export interface FundHolding {
  ticker: string;
  name: string;
  category: AssetCategory;
  exchange: string;
  currency: string;
  units: number;
  avgCost: number;
  costBasis: number;
  currentPrice: number;
  previousClose: number;
  marketValue: number;
  dayChange: number;
  dayChangePercent: number;
  totalReturn: number;
  totalReturnPercent: number;
  realizedPnl: number;
  expenseRatio: number;
  annualFeeEstimate: number;
  weight: number;
  sparkline: SparkPoint[];
  hasLiveQuote: boolean;
}

export interface FundPortfolioSummary {
  currency: string;
  isMultiCurrency: boolean;
  totalValue: number;
  totalCostBasis: number;
  unrealizedPnl: number;
  unrealizedPnlPercent: number;
  realizedPnl: number;
  totalFees: number;
  dayChange: number;
  dayChangePercent: number;
  weightedExpenseRatio: number;
  estimatedAnnualFee: number;
  holdingsCount: number;
  tradesCount: number;
}

export interface FundAnalysisMetric {
  symbol: string;
  rating: number | null;
  risk: number | null;
  expenseRatio: number | null;
  stdDev: number | null;
  sharpeRatio: number | null;
  return1y: number | null;
  beta3y: number | null;
  alpha3y: number | null;
  category: string | null;
  source: 'live' | 'snapshot' | 'derived';
}

export type WatchlistAssetType = 'STOCK' | 'ETF' | 'MUTUAL_FUND';

export interface WatchlistItem {
  id: string;
  rowIndex?: number; // 1-based row number in Watchlist sheet tab
  ticker: string;
  name: string;
  assetType: WatchlistAssetType;
  exchange?: string;
  currency?: string;
  addedAt: number;
  notes?: string;
  customPe?: number | null;
  userTargetPrice?: number | null;
}

export interface WatchlistMetrics {
  symbol: string;
  name: string;
  currency: string;
  exchange: string;
  price: number;
  previousClose: number;
  change: number;
  changePercent: number;
  sma50: number | null;
  sma200: number | null;
  rsi14: number | null;
  pe: number | null;
  trailingPE: number | null;
  forwardPE: number | null;
  avgPe: number | null;
  medianPe: number | null;
  peHistory: Array<{ year: string; pe: number }>;
  analystTargetPrice: number | null;
  analystTargetLow: number | null;
  analystTargetHigh: number | null;
  analystTargetMedian: number | null;
  analystCount: number | null;
  recommendationKey: string | null;
  netDebt: number | null;
  totalDebt: number | null;
  totalCash: number | null;
  ebitda: number | null;
  debtToEbitda: number | null;
  netDebtToEbitda: number | null;
  financialCurrency: string | null;
  sector?: string | null;
  fetchedAt: number;
  source: 'live' | 'snapshot' | 'fallback';
}

export type NavSection =
  | 'overview'
  | 'holdings'
  | 'analysis'
  | 'watchlist'
  | 'trends'
  | 'transactions'
  | 'dividends'
  | 'alerts'
  | 'sheet';

