import { MarketQuote, Trade } from '../types/portfolio';

const STORAGE_CANONICAL_NAMES_KEY = 'meridian_canonical_stock_names_v1';

/**
 * Built-in canonical full names for common stocks, Nordic equities, ETFs, and indices.
 * Used to keep sheet names identical across sessions even if an API omits or alters a suffix.
 */
export const CANONICAL_STOCK_NAMES: Record<string, string> = {
  AAPL: 'Apple Inc.',
  MSFT: 'Microsoft Corporation',
  NVDA: 'NVIDIA Corporation',
  GOOGL: 'Alphabet Inc.',
  GOOG: 'Alphabet Inc.',
  AMZN: 'Amazon.com, Inc.',
  TSLA: 'Tesla, Inc.',
  META: 'Meta Platforms, Inc.',
  'BRK-B': 'Berkshire Hathaway Inc.',
  'BRK-A': 'Berkshire Hathaway Inc.',
  JPM: 'JPMorgan Chase & Co.',
  V: 'Visa Inc.',
  MA: 'Mastercard Incorporated',
  JNJ: 'Johnson & Johnson',
  PG: 'The Procter & Gamble Company',
  KO: 'The Coca-Cola Company',
  PEP: 'PepsiCo, Inc.',
  WMT: 'Walmart Inc.',
  COST: 'Costco Wholesale Corporation',
  AVGO: 'Broadcom Inc.',
  AMD: 'Advanced Micro Devices, Inc.',
  NFLX: 'Netflix, Inc.',
  ASML: 'ASML Holding N.V.',
  'ASML.AS': 'ASML Holding N.V.',
  'INVE-B.ST': 'Investor AB ser. B',
  'INVE-A.ST': 'Investor AB ser. A',
  'VOLV-B.ST': 'Volvo AB ser. B',
  'VOLV-A.ST': 'Volvo AB ser. A',
  'VOLCAR-B.ST': 'Volvo Car AB (publ.)',
  'EQT.ST': 'EQT AB',
  'EVO.ST': 'Evolution AB',
  'SAAB-B.ST': 'Saab AB',
  'ATCO-A.ST': 'Atlas Copco AB ser. A',
  'ATCO-B.ST': 'Atlas Copco AB ser. B',
  'ASSA-B.ST': 'ASSA ABLOY AB ser. B',
  'ERIC-B.ST': 'Telefonaktiebolaget LM Ericsson ser. B',
  'HM-B.ST': 'H & M Hennes & Mauritz AB ser. B',
  'SAND.ST': 'Sandvik AB',
  'SEB-A.ST': 'Skandinaviska Enskilda Banken AB ser. A',
  'SHB-A.ST': 'Svenska Handelsbanken AB ser. A',
  'SWED-A.ST': 'Swedbank AB ser. A',
  'NDA-SE.ST': 'Nordea Bank Abp',
  'AZA.ST': 'Avanza Bank Holding AB',
  'HEXA-B.ST': 'Hexagon AB ser. B',
  'NIBE-B.ST': 'NIBE Industrier AB ser. B',
  'BOL.ST': 'Boliden AB',
  'SKF-B.ST': 'AB SKF ser. B',
  'SCA-B.ST': 'Svenska Cellulosa Aktiebolaget SCA ser. B',
  'ALFA.ST': 'Alfa Laval AB',
  'ESSITY-B.ST': 'Essity AB ser. B',
  'TELIA.ST': 'Telia Company AB',
  'AZN.ST': 'AstraZeneca PLC',
  'AZN.L': 'AstraZeneca PLC',
  AZN: 'AstraZeneca PLC',
  'ENX.PA': 'Euronext N.V.',
  'ABB.ST': 'ABB Ltd',
  'KINV-B.ST': 'Kinnevik AB ser. B',
  'LATO-B.ST': 'Investment AB Latour ser. B',
  'GETI-B.ST': 'Getinge AB ser. B',
  'ELUX-B.ST': 'AB Electrolux ser. B',
  'SECU-B.ST': 'Securitas AB ser. B',
  'NOVO-B.CO': 'Novo Nordisk A/S',
  'SAP.DE': 'SAP SE',
  SPOT: 'Spotify Technology S.A.',
  SPY: 'SPDR S&P 500 ETF Trust',
  VOO: 'Vanguard S&P 500 ETF',
  VTI: 'Vanguard Total Stock Market ETF',
  QQQ: 'Invesco QQQ Trust',
  GLD: 'SPDR Gold Shares',
  'GBSE.MI': 'WisdomTree Physical Gold - EUR Daily Hedged',
  'GBSE.PA': 'WisdomTree Physical Gold - EUR Daily Hedged',
  'XACTHDIV.ST': 'XACT Norden Högutdelande (UCITS ETF)',
  BTC: 'Bitcoin USD',
  'BTC-USD': 'Bitcoin USD',
  ETH: 'Ethereum USD',
  'ETH-USD': 'Ethereum USD',
};

/**
 * Common single-word, concatenated, or colloquial company names mapped directly
 * to their real exchange ticker symbols (works both live and on static GitHub Pages).
 */
export const COMPANY_NAME_ALIASES: Record<string, string> = {
  volvocars: 'VOLCAR-B.ST',
  'volvo cars': 'VOLCAR-B.ST',
  'volvo car': 'VOLCAR-B.ST',
  'volvo car ab': 'VOLCAR-B.ST',
  volvocarsab: 'VOLCAR-B.ST',
  volvocar: 'VOLCAR-B.ST',
  volvo: 'VOLV-B.ST',
  investor: 'INVE-B.ST',
  investorab: 'INVE-B.ST',
  saab: 'SAAB-B.ST',
  spotify: 'SPOT',
  apple: 'AAPL',
  microsoft: 'MSFT',
  nvidia: 'NVDA',
  alphabet: 'GOOGL',
  google: 'GOOGL',
  amazon: 'AMZN',
  tesla: 'TSLA',
  meta: 'META',
  evolution: 'EVO.ST',
  ericsson: 'ERIC-B.ST',
  handelsbanken: 'SHB-A.ST',
  swedbank: 'SWED-A.ST',
  nordea: 'NDA-SE.ST',
  sandvik: 'SAND.ST',
  avanza: 'AZA.ST',
  hexagon: 'HEXA-B.ST',
  nibe: 'NIBE-B.ST',
  boliden: 'BOL.ST',
  telia: 'TELIA.ST',
  essity: 'ESSITY-B.ST',
  astrazeneca: 'AZN.ST',
  'astra zenca': 'AZN.ST',
  astrazenca: 'AZN.ST',
  euronext: 'ENX.PA',
  'euronext nv': 'ENX.PA',
  'euronext n.v.': 'ENX.PA',
  euronextnv: 'ENX.PA',
  kinnevik: 'KINV-B.ST',
  latour: 'LATO-B.ST',
  getinge: 'GETI-B.ST',
  electrolux: 'ELUX-B.ST',
  securitas: 'SECU-B.ST',
  'novo nordisk': 'NOVO-B.CO',
  novonordisk: 'NOVO-B.CO',
  gbse: 'GBSE.MI',
  je00b8dfy052: 'GBSE.MI',
  'wisdomtree physical gold': 'GBSE.MI',
  'wisdomtree physical gold eur daily hedged': 'GBSE.MI',
  'wisdomtree physical gold - eur daily hedged': 'GBSE.MI',
  wisdomtreephysicalgoldeurdailyhedged: 'GBSE.MI',
  xacthdiv: 'XACTHDIV.ST',
  se0009778954: 'XACTHDIV.ST',
  'xact norden hogutdelande': 'XACTHDIV.ST',
  'xact norden högutdelande': 'XACTHDIV.ST',
  xactnordenhogutdelande: 'XACTHDIV.ST',
  'xact nordic high dividend': 'XACTHDIV.ST',
  'xact nordic high dividend low volatility': 'XACTHDIV.ST',
  xactnordichighdividendlowvolatility: 'XACTHDIV.ST',
};

export function resolveAliasTicker(raw: string): string | null {
  const cleaned = normalizeStockName(raw).toLowerCase();
  if (!cleaned) return null;
  const compact = cleaned.replace(/[\s.,]+/g, '');
  return COMPANY_NAME_ALIASES[cleaned] || COMPANY_NAME_ALIASES[compact] || null;
}

/**
 * Normalizes a stock name consistently: trims outer whitespace, removes zero-width
 * characters, and collapses internal whitespace runs into single spaces.
 */
export function normalizeStockName(raw: string): string {
  return String(raw || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Case-insensitive canonical comparison key for matching two stock names reliably.
 */
export function getStockNameKey(raw: string): string {
  return normalizeStockName(raw)
    .toLowerCase()
    .replace(/[.,]+$/g, '')
    .trim();
}

/**
 * Strips common corporate suffixes so fuzzy name-to-ticker matching still works
 * if a user edits "Apple Inc." to "Apple" directly inside Google Sheets.
 */
function stripCorporateSuffix(raw: string): string {
  return getStockNameKey(raw)
    .replace(
      /\b(inc|incorporated|corp|corporation|co|company|ltd|limited|plc|llc|ab|asa|ag|sa|nv|se|abp|a\/s|ser\.\s*[a-z]|class\s+[a-z]|trust|holdings?)\b/g,
      ''
    )
    .replace(/[.,&-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Returns true if the string looks like a verified market ticker symbol rather than a company name.
 * Single words longer than 5 alphabetic chars (e.g. "volvocars", "microsoft") or lowercase company
 * aliases are NOT treated as valid tickers so they get resolved via alias/search lookup.
 */
export function looksLikeTicker(raw: string): boolean {
  const cleaned = normalizeStockName(raw);
  if (!cleaned || /\s/.test(cleaned)) return false;
  if (resolveAliasTicker(cleaned)) return false;
  if (!/^[A-Za-z0-9.^=-]{1,18}$/.test(cleaned)) return false;
  // Standard 12-character ISINs (e.g. SE0011527613 for Avanza Global, LU... / IE... mutual funds)
  if (/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/i.test(cleaned)) return true;
  // Suffixed / hyphenated / index / commodity symbols (e.g. VOLCAR-B.ST, BRK-B, ^GSPC, GC=F)
  if (/[.^=-]/.test(cleaned)) return true;
  // Pure alphanumeric tickers without exchange suffix are at most 5 characters (e.g. AAPL, GOOGL, MSFT, V)
  return cleaned.length <= 5;
}

function loadCanonicalRegistry(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STORAGE_CANONICAL_NAMES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const result: Record<string, string> = {};
    Object.entries(parsed).forEach(([k, v]) => {
      if (typeof v === 'string' && v.trim()) {
        result[k.toUpperCase()] = normalizeStockName(v);
      }
    });
    return result;
  } catch {
    return {};
  }
}

function saveCanonicalRegistry(registry: Record<string, string>): void {
  try {
    localStorage.setItem(STORAGE_CANONICAL_NAMES_KEY, JSON.stringify(registry));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Persists the canonical full name for a ticker so every future trade writes
 * the exact same string into Google Sheets. Does NOT overwrite an already-locked
 * non-ticker name unless `overwrite` is explicitly true.
 */
export function registerCanonicalStockName(
  ticker: string,
  fullName: string,
  overwrite = false
): string {
  const sym = ticker.trim().toUpperCase();
  const normalized = normalizeStockName(fullName);
  if (!sym) return normalized;
  if (!normalized || normalized.toUpperCase() === sym) {
    return CANONICAL_STOCK_NAMES[sym] || sym;
  }

  const registry = loadCanonicalRegistry();
  const existing = registry[sym];
  if (existing && !overwrite && existing.toUpperCase() !== sym) {
    return existing;
  }

  registry[sym] = normalized;
  saveCanonicalRegistry(registry);
  return normalized;
}

/**
 * Resolves the single consistent full name to store in Column 2 of the Google Sheet.
 * Strict deterministic priority so the same stock always uses the exact same string:
 *   1. Existing non-ticker stockName already saved in the sheet for this ticker
 *   2. Locked canonical registry in localStorage (from previous writes/resolutions)
 *   3. Built-in CANONICAL_STOCK_NAMES dictionary
 *   4. Live/snapshot candidateName (preferring Yahoo longName)
 *   5. Quote name from loaded quotes map
 *   6. Fallback to uppercase ticker symbol
 */
export function resolveCanonicalStockName(
  ticker: string,
  opts?: {
    candidateName?: string | null;
    existingTrades?: Trade[];
    quotes?: Record<string, MarketQuote>;
  }
): string {
  const sym = ticker.trim().toUpperCase();
  if (!sym) return '';

  // 1. Reuse the exact canonical full name already stored in the user's sheet for this ticker
  if (opts?.existingTrades && opts.existingTrades.length > 0) {
    const existingWithName = opts.existingTrades.find(
      (t) =>
        t.ticker.trim().toUpperCase() === sym &&
        t.stockName &&
        normalizeStockName(t.stockName).toUpperCase() !== sym &&
        !looksLikeTicker(t.stockName)
    );
    if (existingWithName?.stockName) {
      return normalizeStockName(existingWithName.stockName);
    }
  }

  // 2. Check persisted canonical registry
  const registry = loadCanonicalRegistry();
  if (registry[sym] && registry[sym].toUpperCase() !== sym) {
    return registry[sym];
  }

  // 3. Built-in canonical dictionary
  if (CANONICAL_STOCK_NAMES[sym]) {
    return CANONICAL_STOCK_NAMES[sym];
  }

  // 4. Candidate name from live lookup / autocomplete
  const candidate = normalizeStockName(opts?.candidateName || '');
  if (candidate && candidate.toUpperCase() !== sym) {
    return candidate;
  }

  // 5. Loaded quote name
  const quoteName = normalizeStockName(opts?.quotes?.[sym]?.name || '');
  if (quoteName && quoteName.toUpperCase() !== sym) {
    return quoteName;
  }

  // 6. Fallback
  return sym;
}

/**
 * Resolves a ticker symbol from a full stock name (or legacy ticker) stored in Column 2.
 * Returns null if the string is a full name that couldn't be matched locally (caller can
 * then resolve it via `/api/market/search` and cache the result).
 */
export function resolveTickerFromName(
  rawValue: string,
  opts?: {
    quotes?: Record<string, MarketQuote>;
    existingTrades?: Trade[];
  }
): string | null {
  const normalized = normalizeStockName(rawValue);
  if (!normalized) return null;

  const aliasHit = resolveAliasTicker(normalized);
  if (aliasHit) return aliasHit;

  const key = getStockNameKey(normalized);
  const upper = normalized.toUpperCase();
  const stripped = stripCorporateSuffix(normalized);

  // Build exact & stripped reverse lookup maps
  const exactMap = new Map<string, string>();
  const strippedMap = new Map<string, string>();

  const registerPair = (sym: string, name: string) => {
    const cleanSym = sym.trim().toUpperCase();
    const k = getStockNameKey(name);
    if (k && !exactMap.has(k)) exactMap.set(k, cleanSym);
    const s = stripCorporateSuffix(name);
    if (s && s.length >= 3 && !strippedMap.has(s)) strippedMap.set(s, cleanSym);
  };

  // Priority 1: Existing loaded trades with known tickers
  opts?.existingTrades?.forEach((t) => {
    if (t.stockName && t.ticker && looksLikeTicker(t.ticker)) {
      registerPair(t.ticker, t.stockName);
    }
  });

  // Priority 2: Persisted canonical registry
  const registry = loadCanonicalRegistry();
  Object.entries(registry).forEach(([sym, name]) => registerPair(sym, name));

  // Priority 3: Built-in canonical dictionary
  Object.entries(CANONICAL_STOCK_NAMES).forEach(([sym, name]) => registerPair(sym, name));

  // Priority 4: Live/snapshot quotes
  if (opts?.quotes) {
    Object.values(opts.quotes).forEach((q) => {
      if (q?.symbol && q?.name) {
        registerPair(q.symbol, q.name);
      }
    });
  }

  // Try exact full-name match first (handles single-word names like "NVIDIA" or "Apple")
  const exactHit = exactMap.get(key);
  if (exactHit) return exactHit;

  // Try stripped corporate-suffix match (handles "Apple" -> "AAPL" when registry has "Apple Inc.")
  if (stripped && stripped.length >= 3) {
    const strippedHit = strippedMap.get(stripped);
    if (strippedHit) return strippedHit;
  }

  // If the cell already holds a ticker symbol (e.g. legacy row "AAPL" or "INVE-B.ST")
  if (looksLikeTicker(upper)) {
    return upper;
  }

  return null;
}

/**
 * Normalizes a stock name directly for a list of trades after quotes load, so all rows
 * for the same ticker display the exact same canonical full name.
 */
export function getDisplayStockName(
  trade: Trade,
  quotes?: Record<string, MarketQuote>,
  allTrades?: Trade[]
): string {
  return resolveCanonicalStockName(trade.ticker, {
    candidateName: trade.stockName,
    existingTrades: allTrades,
    quotes,
  });
}
