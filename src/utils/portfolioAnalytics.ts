import {
  FundAnalysisMetric,
  FundHolding,
  Holding,
  MarketChartData,
  PortfolioSummary,
  Trade,
} from '../types/portfolio';
import { convertAmount, lookupPresetExpenseRatio } from './fundMath';

export interface PortfolioAnalyticsResult {
  horizonDays: number;
  observations: number;
  coveredPositions: number;
  totalPositions: number;
  coveredWeightPct: number;
  uncoveredTickers: string[];
  benchmarkSymbol: string;
  benchmarkName: string;
  riskFreeRatePct: number;
  // Core requested metrics
  sharpeRatio: number | null;
  stdDevPct: number | null;
  cagrPct: number | null;
  sinceInceptionCagrPct: number | null;
  inceptionYears: number | null;
  beta: number | null;
  alphaPct: number | null;
  // Additional institutional metrics
  sortinoRatio: number | null;
  treynorRatio: number | null;
  informationRatio: number | null;
  trackingErrorPct: number | null;
  rSquared: number | null;
  correlation: number | null;
  maxDrawdownPct: number | null;
  currentDrawdownPct: number | null;
  calmarRatio: number | null;
  var95DailyPct: number | null;
  winRatePct: number | null;
  bestDayPct: number | null;
  worstDayPct: number | null;
  periodReturnPct: number | null;
  benchmarkCagrPct: number | null;
  benchmarkStdDevPct: number | null;
  benchmarkMaxDrawdownPct: number | null;
  excessCagrPct: number | null;
}

export interface PortfolioAnalyticsInput {
  holdings: Holding[];
  etfHoldings: FundHolding[];
  mutualFundHoldings: FundHolding[];
  summary: PortfolioSummary;
  trades: Trade[];
  fundRecordsDates?: string[];
  assetCharts: Record<string, MarketChartData | null>;
  benchmarkChart: MarketChartData | null;
  benchmarkSymbol: string;
  benchmarkName: string;
  fxRatesToSek: Record<string, number>;
  riskFreeRatePct: number;
}

interface WeightedAssetSeries {
  ticker: string;
  baseValue: number;
  closesByDate: Map<string, number>;
  sortedDates: string[];
}

function getIsoDate(p: { isoDate?: string; date: string; timestamp: number }): string {
  if (p.isoDate && /^\d{4}-\d{2}-\d{2}$/.test(p.isoDate)) return p.isoDate;
  if (p.timestamp > 0) return new Date(p.timestamp).toISOString().slice(0, 10);
  return p.date;
}

function lookupPriceOnOrBefore(
  series: WeightedAssetSeries,
  targetIso: string,
  maxLookbackDays = 5
): number | null {
  const exact = series.closesByDate.get(targetIso);
  if (exact !== undefined && exact > 0) return exact;
  const targetMs = Date.parse(`${targetIso}T00:00:00Z`);
  if (!Number.isFinite(targetMs)) return null;
  for (let d = 1; d <= maxLookbackDays; d++) {
    const prevIso = new Date(targetMs - d * 86400000).toISOString().slice(0, 10);
    const val = series.closesByDate.get(prevIso);
    if (val !== undefined && val > 0) return val;
  }
  return null;
}

function computeMaxDrawdown(cumCurve: number[]): { maxDdPct: number; currDdPct: number } {
  let peak = cumCurve[0] || 1;
  let maxDd = 0;
  for (const val of cumCurve) {
    if (val > peak) peak = val;
    const dd = peak > 0 ? (val - peak) / peak : 0;
    if (dd < maxDd) maxDd = dd;
  }
  const last = cumCurve[cumCurve.length - 1] || 1;
  const currDd = peak > 0 ? (last - peak) / peak : 0;
  return {
    maxDdPct: maxDd * 100,
    currDdPct: currDd * 100,
  };
}

export function computePortfolioAnalytics({
  holdings,
  etfHoldings,
  mutualFundHoldings,
  summary,
  trades,
  fundRecordsDates = [],
  assetCharts,
  benchmarkChart,
  benchmarkSymbol,
  benchmarkName,
  fxRatesToSek,
  riskFreeRatePct,
}: PortfolioAnalyticsInput): PortfolioAnalyticsResult {
  const normalizedPositions: Array<{ ticker: string; baseValue: number }> = [];

  for (const h of holdings) {
    const baseVal = convertAmount(h.marketValue, h.currency, summary.currency, fxRatesToSek);
    if (baseVal > 0) normalizedPositions.push({ ticker: h.ticker.toUpperCase(), baseValue: baseVal });
  }
  for (const f of [...etfHoldings, ...mutualFundHoldings]) {
    const baseVal = convertAmount(f.marketValue, f.currency, summary.currency, fxRatesToSek);
    if (baseVal > 0) normalizedPositions.push({ ticker: f.ticker.toUpperCase(), baseValue: baseVal });
  }

  // Merge duplicate tickers if any
  const valueByTicker = new Map<string, number>();
  for (const pos of normalizedPositions) {
    valueByTicker.set(pos.ticker, (valueByTicker.get(pos.ticker) || 0) + pos.baseValue);
  }

  const totalPortfolioVal = Array.from(valueByTicker.values()).reduce((a, b) => a + b, 0);
  const totalPositions = valueByTicker.size;

  const validAssets: WeightedAssetSeries[] = [];
  const uncoveredTickers: string[] = [];

  for (const [ticker, baseValue] of valueByTicker.entries()) {
    const chart = assetCharts[ticker];
    if (!chart || chart.isFallback || chart.points.length < 10) {
      uncoveredTickers.push(ticker);
      continue;
    }
    const closesByDate = new Map<string, number>();
    const sortedDates: string[] = [];
    for (const pt of chart.points) {
      if (typeof pt.close === 'number' && Number.isFinite(pt.close) && pt.close > 0) {
        const iso = getIsoDate(pt);
        closesByDate.set(iso, pt.close);
        sortedDates.push(iso);
      }
    }
    if (sortedDates.length < 10) {
      uncoveredTickers.push(ticker);
      continue;
    }
    validAssets.push({ ticker, baseValue, closesByDate, sortedDates });
  }

  const coveredValue = validAssets.reduce((a, b) => a + b.baseValue, 0);
  const coveredWeightPct = totalPortfolioVal > 0 ? (coveredValue / totalPortfolioVal) * 100 : 0;

  // Since-first-trade CAGR from portfolio cost basis & total return with dividends
  const allDates = [
    ...trades.map((t) => t.date),
    ...fundRecordsDates,
  ]
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  let sinceInceptionCagrPct: number | null = null;
  let inceptionYears: number | null = null;
  if (allDates.length > 0 && summary.totalCostBasis > 0) {
    const firstMs = Date.parse(`${allDates[0]}T00:00:00Z`);
    if (Number.isFinite(firstMs)) {
      const yrs = Math.max(0, (Date.now() - firstMs) / (365.25 * 86400000));
      inceptionYears = Number(yrs.toFixed(2));
      const mult = 1 + summary.totalReturnWithDividends / summary.totalCostBasis;
      if (yrs >= 0.08 && mult > 0) {
        sinceInceptionCagrPct = (Math.pow(mult, 1 / yrs) - 1) * 100;
      }
    }
  }

  const benchPoints =
    benchmarkChart && !benchmarkChart.isFallback ? benchmarkChart.points.filter((p) => p.close > 0) : [];

  if (validAssets.length === 0 || benchPoints.length < 10) {
    return {
      horizonDays: 0,
      observations: 0,
      coveredPositions: validAssets.length,
      totalPositions,
      coveredWeightPct,
      uncoveredTickers,
      benchmarkSymbol,
      benchmarkName,
      riskFreeRatePct,
      sharpeRatio: null,
      stdDevPct: null,
      cagrPct: null,
      sinceInceptionCagrPct,
      inceptionYears,
      beta: null,
      alphaPct: null,
      sortinoRatio: null,
      treynorRatio: null,
      informationRatio: null,
      trackingErrorPct: null,
      rSquared: null,
      correlation: null,
      maxDrawdownPct: null,
      currentDrawdownPct: null,
      calmarRatio: null,
      var95DailyPct: null,
      winRatePct: null,
      bestDayPct: null,
      worstDayPct: null,
      periodReturnPct: null,
      benchmarkCagrPct: null,
      benchmarkStdDevPct: null,
      benchmarkMaxDrawdownPct: null,
      excessCagrPct: null,
    };
  }

  const rp: number[] = [];
  const rm: number[] = [];
  const cumP: number[] = [1];
  const cumM: number[] = [1];
  const matchedDates: string[] = [];

  for (let i = 1; i < benchPoints.length; i++) {
    const prevPt = benchPoints[i - 1];
    const currPt = benchPoints[i];
    const prevIso = getIsoDate(prevPt);
    const currIso = getIsoDate(currPt);
    const benchRet = (currPt.close - prevPt.close) / prevPt.close;
    if (!Number.isFinite(benchRet)) continue;

    let stepWeightSum = 0;
    let stepWeightedRet = 0;

    for (const asset of validAssets) {
      const cPrev = lookupPriceOnOrBefore(asset, prevIso, 4);
      const cCurr = lookupPriceOnOrBefore(asset, currIso, 4);
      if (cPrev !== null && cCurr !== null && cPrev > 0) {
        const assetRet = (cCurr - cPrev) / cPrev;
        if (Number.isFinite(assetRet) && Math.abs(assetRet) < 0.8) {
          stepWeightSum += asset.baseValue;
          stepWeightedRet += asset.baseValue * assetRet;
        }
      }
    }

    if (stepWeightSum <= 0 || stepWeightSum < coveredValue * 0.25) continue;

    const portRet = stepWeightedRet / stepWeightSum;
    rp.push(portRet);
    rm.push(benchRet);
    cumP.push(cumP[cumP.length - 1] * (1 + portRet));
    cumM.push(cumM[cumM.length - 1] * (1 + benchRet));
    matchedDates.push(currIso);
  }

  const n = rp.length;
  if (n < 10) {
    return {
      horizonDays: 0,
      observations: n,
      coveredPositions: validAssets.length,
      totalPositions,
      coveredWeightPct,
      uncoveredTickers,
      benchmarkSymbol,
      benchmarkName,
      riskFreeRatePct,
      sharpeRatio: null,
      stdDevPct: null,
      cagrPct: null,
      sinceInceptionCagrPct,
      inceptionYears,
      beta: null,
      alphaPct: null,
      sortinoRatio: null,
      treynorRatio: null,
      informationRatio: null,
      trackingErrorPct: null,
      rSquared: null,
      correlation: null,
      maxDrawdownPct: null,
      currentDrawdownPct: null,
      calmarRatio: null,
      var95DailyPct: null,
      winRatePct: null,
      bestDayPct: null,
      worstDayPct: null,
      periodReturnPct: null,
      benchmarkCagrPct: null,
      benchmarkStdDevPct: null,
      benchmarkMaxDrawdownPct: null,
      excessCagrPct: null,
    };
  }

  const firstTs = Date.parse(`${matchedDates[0]}T00:00:00Z`);
  const lastTs = Date.parse(`${matchedDates[matchedDates.length - 1]}T00:00:00Z`);
  const horizonDays = Math.max(1, Math.round((lastTs - firstTs) / 86400000));
  const years = horizonDays / 365.25;

  const endP = cumP[cumP.length - 1];
  const endM = cumM[cumM.length - 1];
  const periodReturnPct = (endP - 1) * 100;

  const cagrPct = years >= 0.08 && endP > 0 ? (Math.pow(endP, 1 / years) - 1) * 100 : null;
  const benchmarkCagrPct = years >= 0.08 && endM > 0 ? (Math.pow(endM, 1 / years) - 1) * 100 : null;

  const meanP = rp.reduce((a, b) => a + b, 0) / n;
  const meanM = rm.reduce((a, b) => a + b, 0) / n;

  let varP = 0;
  let varM = 0;
  let covPM = 0;
  const rfDaily = Math.pow(1 + riskFreeRatePct / 100, 1 / 252) - 1;
  let downsideSqSum = 0;
  const activeRets: number[] = [];

  for (let i = 0; i < n; i++) {
    const dp = rp[i] - meanP;
    const dm = rm[i] - meanM;
    varP += dp * dp;
    varM += dm * dm;
    covPM += dp * dm;
    const negDiff = Math.min(0, rp[i] - rfDaily);
    downsideSqSum += negDiff * negDiff;
    activeRets.push(rp[i] - rm[i]);
  }

  const sampleVarP = n > 1 ? varP / (n - 1) : 0;
  const sampleVarM = n > 1 ? varM / (n - 1) : 0;
  const sampleCovPM = n > 1 ? covPM / (n - 1) : 0;

  const stdDevPct = sampleVarP > 0 ? Math.sqrt(sampleVarP * 252) * 100 : null;
  const benchmarkStdDevPct = sampleVarM > 0 ? Math.sqrt(sampleVarM * 252) * 100 : null;
  const downsideDevPct = downsideSqSum > 0 ? Math.sqrt((downsideSqSum / n) * 252) * 100 : null;

  const beta = sampleVarM > 0 ? sampleCovPM / sampleVarM : null;
  const correlation =
    sampleVarP > 0 && sampleVarM > 0 ? sampleCovPM / Math.sqrt(sampleVarP * sampleVarM) : null;
  const rSquared = correlation !== null ? correlation * correlation : null;

  // Use geometric annualized return (CAGR) when >= 30 days so ratios reconcile transparently with displayed CAGR
  const rpAnnPct = cagrPct ?? meanP * 252 * 100;
  const rmAnnPct = benchmarkCagrPct ?? meanM * 252 * 100;
  const excessCagrPct = cagrPct !== null && benchmarkCagrPct !== null ? cagrPct - benchmarkCagrPct : null;

  const sharpeRatio = stdDevPct !== null && stdDevPct > 0 ? (rpAnnPct - riskFreeRatePct) / stdDevPct : null;
  const sortinoRatio =
    downsideDevPct !== null && downsideDevPct > 0 ? (rpAnnPct - riskFreeRatePct) / downsideDevPct : null;
  const alphaPct =
    beta !== null ? rpAnnPct - riskFreeRatePct - beta * (rmAnnPct - riskFreeRatePct) : null;
  const treynorRatio =
    beta !== null && Math.abs(beta) > 0.01 ? (rpAnnPct - riskFreeRatePct) / beta : null;

  const meanActive = activeRets.reduce((a, b) => a + b, 0) / n;
  const varActive =
    n > 1 ? activeRets.reduce((a, d) => a + (d - meanActive) ** 2, 0) / (n - 1) : 0;
  const trackingErrorPct = varActive > 0 ? Math.sqrt(varActive * 252) * 100 : null;
  const informationRatio =
    trackingErrorPct !== null && trackingErrorPct > 0
      ? (rpAnnPct - rmAnnPct) / trackingErrorPct
      : null;

  const { maxDdPct: maxDrawdownPct, currDdPct: currentDrawdownPct } = computeMaxDrawdown(cumP);
  const { maxDdPct: benchmarkMaxDrawdownPct } = computeMaxDrawdown(cumM);
  const calmarRatio =
    Math.abs(maxDrawdownPct) > 0.1 ? rpAnnPct / Math.abs(maxDrawdownPct) : null;

  const sortedRets = [...rp].sort((a, b) => a - b);
  const varIdx = Math.max(0, Math.floor(n * 0.05));
  const var95DailyPct = sortedRets[varIdx] * 100;
  const winCount = rp.filter((r) => r > 0).length;
  const winRatePct = (winCount / n) * 100;
  const bestDayPct = sortedRets[n - 1] * 100;
  const worstDayPct = sortedRets[0] * 100;

  return {
    horizonDays,
    observations: n,
    coveredPositions: validAssets.length,
    totalPositions,
    coveredWeightPct,
    uncoveredTickers,
    benchmarkSymbol,
    benchmarkName,
    riskFreeRatePct,
    sharpeRatio,
    stdDevPct,
    cagrPct,
    sinceInceptionCagrPct,
    inceptionYears,
    beta,
    alphaPct,
    sortinoRatio,
    treynorRatio,
    informationRatio,
    trackingErrorPct,
    rSquared,
    correlation,
    maxDrawdownPct,
    currentDrawdownPct,
    calmarRatio,
    var95DailyPct,
    winRatePct,
    bestDayPct,
    worstDayPct,
    periodReturnPct,
    benchmarkCagrPct,
    benchmarkStdDevPct,
    benchmarkMaxDrawdownPct,
    excessCagrPct,
  };
}

export interface FundBreakdownRow {
  ticker: string;
  name: string;
  category: 'MUTUAL_FUND' | 'ETF';
  currency: string;
  baseValue: number;
  baseCostBasis: number;
  fundWeightPct: number;
  portfolioWeightPct: number;
  totalReturnPct: number;
  return1y: number | null;
  risk: number | null; // 1–7
  stdDev: number | null; // %
  sharpeRatio: number | null;
  expenseRatio: number | null; // %
  annualFeeBase: number;
  rating: number | null; // 1–5
  beta3y: number | null;
}

export interface FundsAggregateSummary {
  totalFundCount: number;
  mutualFundCount: number;
  etfCount: number;
  totalBaseValue: number;
  totalBaseCostBasis: number;
  // Average Return
  totalHeldReturnPct: number | null;
  weightedReturn1y: number | null;
  equalAvgReturn1y: number | null;
  return1yCoveredCount: number;
  // Risk
  weightedRisk: number | null;
  equalAvgRisk: number | null;
  riskCoveredCount: number;
  weightedStdDev: number | null;
  stdDevCoveredCount: number;
  weightedSharpe: number | null;
  sharpeCoveredCount: number;
  // Fees
  weightedExpenseRatio: number | null;
  equalAvgExpenseRatio: number | null;
  estimatedAnnualFee: number;
  feeCoveredCount: number;
  // Rating
  weightedRating: number | null;
  equalAvgRating: number | null;
  ratingCoveredCount: number;
  rows: FundBreakdownRow[];
}

export function computeFundsAggregateMetrics(
  mutualFundHoldings: FundHolding[],
  etfHoldings: FundHolding[],
  fundMetrics: Record<string, FundAnalysisMetric>,
  baseCurrency: string,
  totalPortfolioValue: number,
  fxRatesToSek: Record<string, number>
): FundsAggregateSummary {
  const allFunds = [...mutualFundHoldings, ...etfHoldings];
  let totalBaseValue = 0;
  let totalBaseCostBasis = 0;

  const tempRows = allFunds.map((h) => {
    const ticker = h.ticker.trim().toUpperCase();
    const fm = fundMetrics[ticker];
    const baseValue = convertAmount(h.marketValue, h.currency, baseCurrency, fxRatesToSek);
    const baseCostBasis = convertAmount(h.costBasis, h.currency, baseCurrency, fxRatesToSek);
    totalBaseValue += baseValue;
    totalBaseCostBasis += baseCostBasis;

    const effectiveEr =
      h.expenseRatio > 0
        ? h.expenseRatio
        : fm?.expenseRatio !== null && fm?.expenseRatio !== undefined
          ? fm.expenseRatio
          : lookupPresetExpenseRatio(ticker) ?? null;

    const annualFeeBase = effectiveEr !== null ? baseValue * (effectiveEr / 100) : 0;

    return {
      ticker,
      name: h.name,
      category: h.category,
      currency: h.currency,
      baseValue,
      baseCostBasis,
      totalReturnPct: h.totalReturnPercent,
      return1y: fm?.return1y ?? null,
      risk: fm?.risk ?? null,
      stdDev: fm?.stdDev ?? null,
      sharpeRatio: fm?.sharpeRatio ?? null,
      expenseRatio: effectiveEr,
      annualFeeBase,
      rating: fm?.rating ?? null,
      beta3y: fm?.beta3y ?? null,
    };
  });

  const rows: FundBreakdownRow[] = tempRows
    .map((r) => ({
      ...r,
      fundWeightPct: totalBaseValue > 0 ? (r.baseValue / totalBaseValue) * 100 : 0,
      portfolioWeightPct: totalPortfolioValue > 0 ? (r.baseValue / totalPortfolioValue) * 100 : 0,
    }))
    .sort((a, b) => b.baseValue - a.baseValue);

  const calcWeightedAndEqual = (getter: (r: FundBreakdownRow) => number | null) => {
    let wNum = 0;
    let wDen = 0;
    let eSum = 0;
    let count = 0;
    for (const r of rows) {
      const val = getter(r);
      if (val === null || !Number.isFinite(val)) continue;
      count += 1;
      eSum += val;
      if (r.baseValue > 0) {
        wNum += r.baseValue * val;
        wDen += r.baseValue;
      }
    }
    return {
      weighted: wDen > 0 ? wNum / wDen : count > 0 ? eSum / count : null,
      equal: count > 0 ? eSum / count : null,
      count,
    };
  };

  const ret1yStats = calcWeightedAndEqual((r) => r.return1y);
  const riskStats = calcWeightedAndEqual((r) => r.risk);
  const stdStats = calcWeightedAndEqual((r) => r.stdDev);
  const sharpeStats = calcWeightedAndEqual((r) => r.sharpeRatio);
  const feeStats = calcWeightedAndEqual((r) => r.expenseRatio);
  const ratingStats = calcWeightedAndEqual((r) => r.rating);

  const estimatedAnnualFee = rows.reduce((a, r) => a + r.annualFeeBase, 0);
  const totalHeldReturnPct =
    totalBaseCostBasis > 0 ? ((totalBaseValue - totalBaseCostBasis) / totalBaseCostBasis) * 100 : null;

  return {
    totalFundCount: rows.length,
    mutualFundCount: mutualFundHoldings.length,
    etfCount: etfHoldings.length,
    totalBaseValue,
    totalBaseCostBasis,
    totalHeldReturnPct,
    weightedReturn1y: ret1yStats.weighted,
    equalAvgReturn1y: ret1yStats.equal,
    return1yCoveredCount: ret1yStats.count,
    weightedRisk: riskStats.weighted,
    equalAvgRisk: riskStats.equal,
    riskCoveredCount: riskStats.count,
    weightedStdDev: stdStats.weighted,
    stdDevCoveredCount: stdStats.count,
    weightedSharpe: sharpeStats.weighted,
    sharpeCoveredCount: sharpeStats.count,
    weightedExpenseRatio: feeStats.weighted,
    equalAvgExpenseRatio: feeStats.equal,
    estimatedAnnualFee,
    feeCoveredCount: feeStats.count,
    weightedRating: ratingStats.weighted,
    equalAvgRating: ratingStats.equal,
    ratingCoveredCount: ratingStats.count,
    rows,
  };
}
