import {
  AssetCategory,
  ColumnMapping,
  DividendRecord,
  DriveSpreadsheet,
  FundRecord,
  SheetHoldingRecord,
  SheetTabInfo,
  Trade,
  TradeType,
  WatchlistAssetType,
  WatchlistItem,
} from '../types/portfolio';
import { inferCurrencyFromTicker } from '../utils/avanzaFees';
import { requestSilentToken } from './auth';
import {
  looksLikeTicker,
  normalizeStockName,
  registerCanonicalStockName,
  resolveCanonicalStockName,
  resolveTickerFromName,
} from '../utils/stockNameResolver';

export class AuthExpiredError extends Error {
  constructor(message = 'Your Google session expired. Please sign in again to continue.') {
    super(message);
    this.name = 'AuthExpiredError';
  }
}

export const DEFAULT_HEADERS = [
  'Date',
  'Stock Name',
  'Type',
  'Shares',
  'Price',
  'PriceSEK',
  'Currency',
  'PE',
  'RSI14',
  'Fees',
  'Notes',
  'Ticker',
];
export const DIVIDEND_TAB_NAME = 'Dividends';
export const DIVIDEND_HEADERS = [
  'Date',
  'RecordDate',
  'Ticker',
  'Amount',
  'Currency',
  'WithholdingTax',
  'NetAmount',
  'Notes',
  'Status',
  'PerShare',
];
export const MUTUAL_FUNDS_TAB_NAME = 'MutualFunds';
export const ETFS_TAB_NAME = 'ETFs';
export const FUND_HEADERS = [
  'Date',
  'Ticker',
  'Name',
  'Type',
  'Units',
  'Price',
  'Currency',
  'ExpenseRatio',
  'Fees',
  'Notes',
];
export const WATCHLIST_TAB_NAME = 'Watchlist';
export const WATCHLIST_HEADERS = [
  'Stock Name',
  'Ticker',
  'AssetType',
  'Exchange',
  'Currency',
  'AddedAt',
  'Notes',
  'AvgPE',
  'UserTargetPrice',
];
export const HOLDINGS_TAB_NAME = 'Holdings';
export const HOLDINGS_HEADERS = [
  'Stock Name',
  'Ticker',
  'Shares',
  'Avg Cost',
  'Currency',
  'Invested',
  'Last Price',
  'Market Value',
  'Total Return',
  'Return %',
  'Source',
  'User Target',
];

export const DEFAULT_COLUMN_MAP: ColumnMapping = {
  date: 0,
  stockName: 1,
  type: 2,
  shares: 3,
  price: 4,
  priceSek: 5,
  currency: 6,
  pe: 7,
  rsi14: 8,
  fees: 9,
  notes: 10,
  ticker: 11,
};

export function parseSpreadsheetId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch?.[1]) return urlMatch[1];

  if (/^[a-zA-Z0-9-_]{15,120}$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

function escapeTabName(tabName: string): string {
  return `'${tabName.replace(/'/g, "''")}'`;
}

async function googleFetch<T>(url: string, accessToken: string, init?: RequestInit): Promise<T> {
  let token = accessToken;
  let res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });

  if (res.status === 401) {
    const renewed = await requestSilentToken();
    if (renewed) {
      token = renewed.accessToken;
      res = await fetch(url, {
        ...init,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          ...(init?.headers || {}),
        },
      });
    }
    if (res.status === 401) {
      throw new AuthExpiredError();
    }
  }

  if (!res.ok) {
    let detail = `Google API error (${res.status})`;
    try {
      const errJson = await res.json();
      if (errJson?.error?.message) {
        detail = errJson.error.message;
      }
    } catch {
      // ignore json parse error
    }
    throw new Error(detail);
  }

  return (await res.json()) as T;
}

export async function listDriveSpreadsheets(
  accessToken: string,
  searchQuery = ''
): Promise<DriveSpreadsheet[]> {
  const escapedSearch = searchQuery.trim().replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const qParts = ["mimeType='application/vnd.google-apps.spreadsheet'", 'trashed=false'];
  if (escapedSearch) {
    qParts.push(`name contains '${escapedSearch}'`);
  }

  const params = new URLSearchParams({
    q: qParts.join(' and '),
    orderBy: 'modifiedTime desc',
    pageSize: '30',
    fields: 'files(id,name,modifiedTime,webViewLink)',
  });

  const data = await googleFetch<{ files?: DriveSpreadsheet[] }>(
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    accessToken
  );

  return data.files || [];
}

export async function getSpreadsheetMetadata(
  accessToken: string,
  spreadsheetId: string
): Promise<{
  spreadsheetId: string;
  title: string;
  url: string;
  tabs: SheetTabInfo[];
}> {
  const params = new URLSearchParams({
    fields:
      'spreadsheetId,spreadsheetUrl,properties.title,sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)))',
  });

  const data = await googleFetch<any>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?${params.toString()}`,
    accessToken
  );

  const tabs: SheetTabInfo[] = Array.isArray(data.sheets)
    ? data.sheets.map((s: any) => ({
        sheetId: Number(s.properties?.sheetId ?? 0),
        title: String(s.properties?.title || 'Sheet1'),
        rowCount: Number(s.properties?.gridProperties?.rowCount ?? 1000),
        columnCount: Number(s.properties?.gridProperties?.columnCount ?? 26),
      }))
    : [];

  return {
    spreadsheetId: data.spreadsheetId || spreadsheetId,
    title: data.properties?.title || 'Untitled Spreadsheet',
    url: data.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}`,
    tabs,
  };
}

export async function createPortfolioSpreadsheet(
  accessToken: string,
  title: string,
  requestedTabName = 'Trades'
): Promise<{
  spreadsheetId: string;
  title: string;
  url: string;
  tabName: string;
  sheetId: number;
  tabs: SheetTabInfo[];
}> {
  const cleanTitle = title.trim() || 'Meridian Stock Portfolio';
  const cleanTab = requestedTabName.trim() || 'Trades';

  const created = await googleFetch<any>('https://sheets.googleapis.com/v4/spreadsheets', accessToken, {
    method: 'POST',
    body: JSON.stringify({
      properties: { title: cleanTitle },
      sheets: [
        {
          properties: {
            title: cleanTab,
            gridProperties: { frozenRowCount: 1 },
          },
        },
        {
          properties: {
            title: DIVIDEND_TAB_NAME,
            gridProperties: { frozenRowCount: 1 },
          },
        },
        {
          properties: {
            title: MUTUAL_FUNDS_TAB_NAME,
            gridProperties: { frozenRowCount: 1 },
          },
        },
        {
          properties: {
            title: ETFS_TAB_NAME,
            gridProperties: { frozenRowCount: 1 },
          },
        },
        {
          properties: {
            title: WATCHLIST_TAB_NAME,
            gridProperties: { frozenRowCount: 1 },
          },
        },
        {
          properties: {
            title: HOLDINGS_TAB_NAME,
            gridProperties: { frozenRowCount: 1 },
          },
        },
      ],
    }),
  });

  const spreadsheetId = String(created.spreadsheetId);
  const firstSheet = created.sheets?.[0]?.properties;
  const secondSheet = created.sheets?.[1]?.properties;
  const thirdSheet = created.sheets?.[2]?.properties;
  const fourthSheet = created.sheets?.[3]?.properties;
  const fifthSheet = created.sheets?.[4]?.properties;
  const sixthSheet = created.sheets?.[5]?.properties;
  const tabName = String(firstSheet?.title || cleanTab);
  const sheetId = Number(firstSheet?.sheetId ?? 0);
  const dividendSheetId = Number(secondSheet?.sheetId ?? 1);
  const mutualFundsSheetId = Number(thirdSheet?.sheetId ?? 2);
  const etfsSheetId = Number(fourthSheet?.sheetId ?? 3);
  const watchlistSheetId = Number(fifthSheet?.sheetId ?? 4);
  const holdingsSheetId = Number(sixthSheet?.sheetId ?? 5);

  await initializeTabHeaders(accessToken, spreadsheetId, tabName);
  await initializeDividendHeaders(accessToken, spreadsheetId, DIVIDEND_TAB_NAME);
  await initializeFundHeaders(accessToken, spreadsheetId, MUTUAL_FUNDS_TAB_NAME);
  await initializeFundHeaders(accessToken, spreadsheetId, ETFS_TAB_NAME);
  await initializeWatchlistHeaders(accessToken, spreadsheetId, WATCHLIST_TAB_NAME);
  await initializeHoldingsHeaders(accessToken, spreadsheetId, HOLDINGS_TAB_NAME);

  // Apply clean bold header styling so all tabs are immediately readable
  try {
    await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          requests: [
            {
              repeatCell: {
                range: {
                  sheetId,
                  startRowIndex: 0,
                  endRowIndex: 1,
                  startColumnIndex: 0,
                  endColumnIndex: DEFAULT_HEADERS.length,
                },
                cell: {
                  userEnteredFormat: {
                    backgroundColor: { red: 0.94, green: 0.96, blue: 0.98 },
                    textFormat: { bold: true },
                  },
                },
                fields: 'userEnteredFormat(backgroundColor,textFormat.bold)',
              },
            },
            {
              repeatCell: {
                range: {
                  sheetId: dividendSheetId,
                  startRowIndex: 0,
                  endRowIndex: 1,
                  startColumnIndex: 0,
                  endColumnIndex: DIVIDEND_HEADERS.length,
                },
                cell: {
                  userEnteredFormat: {
                    backgroundColor: { red: 0.94, green: 0.98, blue: 0.95 },
                    textFormat: { bold: true },
                  },
                },
                fields: 'userEnteredFormat(backgroundColor,textFormat.bold)',
              },
            },
            {
              repeatCell: {
                range: {
                  sheetId: mutualFundsSheetId,
                  startRowIndex: 0,
                  endRowIndex: 1,
                  startColumnIndex: 0,
                  endColumnIndex: FUND_HEADERS.length,
                },
                cell: {
                  userEnteredFormat: {
                    backgroundColor: { red: 0.95, green: 0.94, blue: 0.99 },
                    textFormat: { bold: true },
                  },
                },
                fields: 'userEnteredFormat(backgroundColor,textFormat.bold)',
              },
            },
            {
              repeatCell: {
                range: {
                  sheetId: etfsSheetId,
                  startRowIndex: 0,
                  endRowIndex: 1,
                  startColumnIndex: 0,
                  endColumnIndex: FUND_HEADERS.length,
                },
                cell: {
                  userEnteredFormat: {
                    backgroundColor: { red: 0.93, green: 0.97, blue: 0.99 },
                    textFormat: { bold: true },
                  },
                },
                fields: 'userEnteredFormat(backgroundColor,textFormat.bold)',
              },
            },
            {
              repeatCell: {
                range: {
                  sheetId: watchlistSheetId,
                  startRowIndex: 0,
                  endRowIndex: 1,
                  startColumnIndex: 0,
                  endColumnIndex: WATCHLIST_HEADERS.length,
                },
                cell: {
                  userEnteredFormat: {
                    backgroundColor: { red: 0.98, green: 0.96, blue: 0.91 },
                    textFormat: { bold: true },
                  },
                },
                fields: 'userEnteredFormat(backgroundColor,textFormat.bold)',
              },
            },
            {
              repeatCell: {
                range: {
                  sheetId: holdingsSheetId,
                  startRowIndex: 0,
                  endRowIndex: 1,
                  startColumnIndex: 0,
                  endColumnIndex: HOLDINGS_HEADERS.length,
                },
                cell: {
                  userEnteredFormat: {
                    backgroundColor: { red: 0.92, green: 0.95, blue: 0.99 },
                    textFormat: { bold: true },
                  },
                },
                fields: 'userEnteredFormat(backgroundColor,textFormat.bold)',
              },
            },
          ],
        }),
      }
    );
  } catch {
    // Non-fatal: headers are already written even if optional formatting fails
  }

  return {
    spreadsheetId,
    title: String(created.properties?.title || cleanTitle),
    url: String(created.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}`),
    tabName,
    sheetId,
    tabs: [
      {
        sheetId,
        title: tabName,
        rowCount: Number(firstSheet?.gridProperties?.rowCount ?? 1000),
        columnCount: Number(firstSheet?.gridProperties?.columnCount ?? 26),
      },
      {
        sheetId: dividendSheetId,
        title: DIVIDEND_TAB_NAME,
        rowCount: Number(secondSheet?.gridProperties?.rowCount ?? 1000),
        columnCount: Number(secondSheet?.gridProperties?.columnCount ?? 26),
      },
      {
        sheetId: mutualFundsSheetId,
        title: MUTUAL_FUNDS_TAB_NAME,
        rowCount: Number(thirdSheet?.gridProperties?.rowCount ?? 1000),
        columnCount: Number(thirdSheet?.gridProperties?.columnCount ?? 26),
      },
      {
        sheetId: etfsSheetId,
        title: ETFS_TAB_NAME,
        rowCount: Number(fourthSheet?.gridProperties?.rowCount ?? 1000),
        columnCount: Number(fourthSheet?.gridProperties?.columnCount ?? 26),
      },
      {
        sheetId: watchlistSheetId,
        title: WATCHLIST_TAB_NAME,
        rowCount: Number(fifthSheet?.gridProperties?.rowCount ?? 1000),
        columnCount: Number(fifthSheet?.gridProperties?.columnCount ?? 26),
      },
      {
        sheetId: holdingsSheetId,
        title: HOLDINGS_TAB_NAME,
        rowCount: Number(sixthSheet?.gridProperties?.rowCount ?? 1000),
        columnCount: Number(sixthSheet?.gridProperties?.columnCount ?? 26),
      },
    ],
  };
}

export async function initializeDividendHeaders(
  accessToken: string,
  spreadsheetId: string,
  tabName = DIVIDEND_TAB_NAME
): Promise<void> {
  const lastCol = colIndexToLetter(DIVIDEND_HEADERS.length - 1);
  const range = `${escapeTabName(tabName)}!A1:${lastCol}1`;
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        range,
        majorDimension: 'ROWS',
        values: [DIVIDEND_HEADERS],
      }),
    }
  );
}

export async function ensureDividendsTab(
  accessToken: string,
  spreadsheetId: string,
  existingTabs: SheetTabInfo[]
): Promise<{ tab: SheetTabInfo; created: boolean }> {
  const existing = existingTabs.find((t) => /dividend/i.test(t.title));
  if (existing) {
    return { tab: existing, created: false };
  }

  const res = await googleFetch<any>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            addSheet: {
              properties: {
                title: DIVIDEND_TAB_NAME,
                gridProperties: { frozenRowCount: 1 },
              },
            },
          },
        ],
      }),
    }
  );

  const props = res?.replies?.[0]?.addSheet?.properties;
  const newTab: SheetTabInfo = {
    sheetId: Number(props?.sheetId ?? 0),
    title: String(props?.title || DIVIDEND_TAB_NAME),
    rowCount: Number(props?.gridProperties?.rowCount ?? 1000),
    columnCount: Number(props?.gridProperties?.columnCount ?? 26),
  };

  await initializeDividendHeaders(accessToken, spreadsheetId, newTab.title);

  try {
    await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          requests: [
            {
              repeatCell: {
                range: {
                  sheetId: newTab.sheetId,
                  startRowIndex: 0,
                  endRowIndex: 1,
                  startColumnIndex: 0,
                  endColumnIndex: DIVIDEND_HEADERS.length,
                },
                cell: {
                  userEnteredFormat: {
                    backgroundColor: { red: 0.94, green: 0.98, blue: 0.95 },
                    textFormat: { bold: true },
                  },
                },
                fields: 'userEnteredFormat(backgroundColor,textFormat.bold)',
              },
            },
          ],
        }),
      }
    );
  } catch {
    // optional formatting
  }

  return { tab: newTab, created: true };
}

export async function initializeTabHeaders(
  accessToken: string,
  spreadsheetId: string,
  tabName: string
): Promise<void> {
  const lastCol = colIndexToLetter(DEFAULT_HEADERS.length - 1);
  const range = `${escapeTabName(tabName)}!A1:${lastCol}1`;
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        range,
        majorDimension: 'ROWS',
        values: [DEFAULT_HEADERS],
      }),
    }
  );
}

function detectColumnMapping(headerRow: string[]): { mapping: ColumnMapping; hasRecognizedHeaders: boolean } {
  const normalized = headerRow.map((h) => String(h || '').trim().toLowerCase());

  const findCol = (patterns: string[], excludePatterns: string[] = []): number =>
    normalized.findIndex(
      (h) =>
        h.length > 0 &&
        !excludePatterns.some((ex) => h.includes(ex)) &&
        patterns.some((p) => h === p || h.includes(p))
    );

  const date = findCol(['date', 'trade date', 'executed', 'time']);
  const ticker = findCol(['ticker', 'symbol'], ['name', 'full name', 'company']);
  const stockName = findCol(
    ['stock name', 'full name', 'company name', 'company', 'security', 'name', 'stock', 'asset'],
    ['ticker', 'symbol', 'tab', 'file']
  );
  const type = findCol(['type', 'action', 'side', 'buy/sell', 'direction']);
  const shares = findCol(['shares', 'quantity', 'qty', 'units', 'amount']);
  const priceSek = findCol(['pricesek', 'price sek', 'price in sek', 'sek price', 'price_sek']);
  const price = findCol(
    ['price', 'unit price', 'cost', 'exec price', 'fill'],
    ['sek', 'pricesek']
  );
  const currency = findCol(['currency', 'cur', 'ccy', 'orig currency']);
  const pe = normalized.findIndex((h) => {
    const clean = h.replace(/[^a-z0-9]/g, '');
    return clean === 'pe' || clean === 'peratio' || clean === 'trailingpe' || h.includes('p/e');
  });
  const rsi14 = findCol(['rsi14', 'rsi 14', 'rsi_14', 'rsi']);
  const fees = findCol(['fees', 'fee', 'commission', 'brokerage']);
  const notes = findCol(['notes', 'note', 'memo', 'comment', 'description']);

  const hasIdentifier = stockName !== -1 || ticker !== -1;
  const matchedCoreCount = [hasIdentifier, shares !== -1, price !== -1].filter(Boolean).length;
  if (matchedCoreCount >= 2) {
    return {
      hasRecognizedHeaders: true,
      mapping: {
        date: date !== -1 ? date : 0,
        stockName: stockName !== -1 ? stockName : undefined,
        ticker: ticker !== -1 ? ticker : stockName !== -1 ? -1 : 1,
        type: type !== -1 ? type : 2,
        shares: shares !== -1 ? shares : 3,
        price: price !== -1 ? price : 4,
        priceSek: priceSek !== -1 ? priceSek : undefined,
        currency: currency !== -1 ? currency : undefined,
        pe: pe !== -1 ? pe : undefined,
        rsi14: rsi14 !== -1 ? rsi14 : undefined,
        fees: fees !== -1 ? fees : 5,
        notes: notes !== -1 ? notes : 6,
      },
    };
  }

  return {
    hasRecognizedHeaders: false,
    mapping: { ...DEFAULT_COLUMN_MAP },
  };
}

/**
 * Ensures an existing Trades sheet has 'Stock Name' in Column 2 plus PriceSEK, Currency,
 * PE, RSI14, and Ticker columns. Existing columns (Price, Fees, Notes, etc.) are NEVER
 * shifted or overwritten; missing columns are appended safely to the right.
 */
export async function ensureTradeMetricColumns(
  accessToken: string,
  spreadsheetId: string,
  tabName: string,
  currentMapping: ColumnMapping
): Promise<ColumnMapping> {
  const needsUpgrade =
    currentMapping.stockName === undefined ||
    currentMapping.ticker < 0 ||
    currentMapping.priceSek === undefined ||
    currentMapping.currency === undefined ||
    currentMapping.pe === undefined ||
    currentMapping.rsi14 === undefined;

  if (!needsUpgrade) return currentMapping;

  const headerRes = await googleFetch<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${escapeTabName(tabName)}!A1:R1`)}`,
    accessToken
  );
  const existingHeaders = (headerRes.values?.[0] || []).map((h) => String(h ?? ''));
  const nextHeaders = [...existingHeaders];
  const updated: ColumnMapping = { ...currentMapping };

  // Upgrade legacy column 2 header from 'Ticker' -> 'Stock Name' without shifting any other column
  if (updated.stockName === undefined) {
    if (updated.ticker === 1) {
      while (nextHeaders.length <= 1) nextHeaders.push('');
      nextHeaders[1] = 'Stock Name';
      updated.stockName = 1;
      updated.ticker = -1; // Will be appended safely to the right below
    } else if (nextHeaders.length > 1 && !nextHeaders[1].trim()) {
      nextHeaders[1] = 'Stock Name';
      updated.stockName = 1;
    } else {
      updated.stockName = nextHeaders.length;
      nextHeaders.push('Stock Name');
    }
  }

  const addIfMissing = (key: 'priceSek' | 'currency' | 'pe' | 'rsi14', label: string) => {
    if (updated[key] === undefined) {
      updated[key] = nextHeaders.length;
      nextHeaders.push(label);
    }
  };

  addIfMissing('priceSek', 'PriceSEK');
  addIfMissing('currency', 'Currency');
  addIfMissing('pe', 'PE');
  addIfMissing('rsi14', 'RSI14');

  if (updated.ticker < 0) {
    updated.ticker = nextHeaders.length;
    nextHeaders.push('Ticker');
  }

  const lastCol = colIndexToLetter(nextHeaders.length - 1);
  const range = `${escapeTabName(tabName)}!A1:${lastCol}1`;
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        range,
        majorDimension: 'ROWS',
        values: [nextHeaders],
      }),
    }
  );

  return updated;
}

function parseNumericCell(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  const cleaned = String(raw ?? '')
    .replace(/[$,%\s,]/g, '')
    .trim();
  const parsed = Number.parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeTradeType(raw: unknown, shares: number): TradeType {
  const s = String(raw ?? '')
    .trim()
    .toUpperCase();
  if (s.startsWith('S') || s.includes('SELL') || shares < 0) {
    return 'SELL';
  }
  return 'BUY';
}

function normalizeDateString(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return new Date().toISOString().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return s;
}

export async function readTradesFromSheet(
  accessToken: string,
  spreadsheetId: string,
  tabName: string
): Promise<{
  trades: Trade[];
  headers: string[];
  isEmpty: boolean;
  hasRecognizedHeaders: boolean;
  columnMap: ColumnMapping;
}> {
  const range = `${escapeTabName(tabName)}!A1:R2000`;
  const data = await googleFetch<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}`,
    accessToken
  );

  const rows = data.values || [];
  if (rows.length === 0) {
    return {
      trades: [],
      headers: [],
      isEmpty: true,
      hasRecognizedHeaders: false,
      columnMap: { ...DEFAULT_COLUMN_MAP },
    };
  }

  const headerRow = rows[0] || [];
  const { mapping, hasRecognizedHeaders } = detectColumnMapping(headerRow);
  const startRowIdx = hasRecognizedHeaders ? 1 : 0;

  const parseOptionalPositive = (idx: number | undefined, row: string[]): number | undefined => {
    if (idx === undefined) return undefined;
    const raw = String(row[idx] ?? '').trim();
    if (!raw) return undefined;
    const val = parseNumericCell(raw);
    return Number.isFinite(val) && val > 0 ? val : undefined;
  };

  const parseOptionalNumber = (idx: number | undefined, row: string[]): number | null | undefined => {
    if (idx === undefined) return undefined;
    const raw = String(row[idx] ?? '').trim();
    if (!raw) return null;
    const cleaned = raw.replace(/[$,%\s,]/g, '').trim();
    const parsed = Number.parseFloat(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
  };

  const trades: Trade[] = [];
  for (let i = startRowIdx; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.every((cell) => !String(cell ?? '').trim())) continue;

    const rawStockName =
      mapping.stockName !== undefined && mapping.stockName >= 0
        ? normalizeStockName(String(row[mapping.stockName] ?? ''))
        : '';
    const rawTicker =
      mapping.ticker >= 0 && mapping.ticker !== mapping.stockName
        ? normalizeStockName(String(row[mapping.ticker] ?? '')).toUpperCase()
        : '';

    const rawShares = parseNumericCell(row[mapping.shares]);
    const shares = Math.abs(rawShares);
    const price = Math.abs(parseNumericCell(row[mapping.price]));

    if ((!rawStockName && !rawTicker) || shares <= 0) {
      continue;
    }

    let ticker = '';
    if (rawTicker && looksLikeTicker(rawTicker)) {
      ticker = rawTicker;
    } else if (rawTicker) {
      const resolvedFromTicker = resolveTickerFromName(rawTicker, { existingTrades: trades });
      const resolvedFromName = rawStockName
        ? resolveTickerFromName(rawStockName, { existingTrades: trades })
        : null;
      ticker = resolvedFromTicker || resolvedFromName || rawTicker;
    } else if (rawStockName) {
      const resolved = resolveTickerFromName(rawStockName, { existingTrades: trades });
      ticker = resolved || rawStockName.toUpperCase();
    }

    if (!ticker) continue;

    const isKnownTicker = looksLikeTicker(ticker);
    const rawCandidateName =
      rawStockName && rawStockName.toUpperCase() !== ticker && !looksLikeTicker(rawStockName)
        ? rawStockName
        : undefined;

    if (isKnownTicker && rawCandidateName) {
      registerCanonicalStockName(ticker, rawCandidateName);
    }

    const stockName = isKnownTicker
      ? resolveCanonicalStockName(ticker, {
          candidateName: rawCandidateName,
          existingTrades: trades,
        })
      : rawStockName || ticker;

    const type = normalizeTradeType(row[mapping.type], rawShares);
    const fees = Math.abs(parseNumericCell(row[mapping.fees]));
    const date = normalizeDateString(row[mapping.date]);
    const notes = String(row[mapping.notes] ?? '').trim();
    const priceSek = parseOptionalPositive(mapping.priceSek, row);
    const currencyRaw =
      mapping.currency !== undefined
        ? String(row[mapping.currency] ?? '').trim().toUpperCase()
        : '';
    const pe = parseOptionalNumber(mapping.pe, row);
    const rsi14 = parseOptionalNumber(mapping.rsi14, row);

    trades.push({
      rowIndex: i + 1, // 1-based sheet row number
      date,
      ticker,
      stockName,
      type,
      shares,
      price,
      priceSek,
      currency: currencyRaw || undefined,
      pe,
      rsi14,
      fees,
      notes,
    });
  }

  // Consistency pass: ensure every row for the same ticker shares the exact same canonical full name
  const canonicalByTicker = new Map<string, string>();
  trades.forEach((t) => {
    const sym = t.ticker.toUpperCase();
    if (!looksLikeTicker(sym)) return;
    if (
      t.stockName &&
      t.stockName.toUpperCase() !== sym &&
      !looksLikeTicker(t.stockName) &&
      !canonicalByTicker.has(sym)
    ) {
      canonicalByTicker.set(sym, normalizeStockName(t.stockName));
    }
  });
  trades.forEach((t) => {
    const sym = t.ticker.toUpperCase();
    const unified = canonicalByTicker.get(sym);
    if (unified) {
      t.stockName = unified;
    }
  });

  return {
    trades,
    headers: headerRow.map((h) => String(h ?? '')),
    isEmpty: false,
    hasRecognizedHeaders,
    columnMap: mapping,
  };
}

function buildRowValues(trade: Omit<Trade, 'rowIndex'>, columnMap: ColumnMapping): (string | number)[] {
  const indices = [
    columnMap.date,
    columnMap.type,
    columnMap.shares,
    columnMap.price,
    columnMap.fees,
    columnMap.notes,
  ];
  if (columnMap.stockName !== undefined && columnMap.stockName >= 0) indices.push(columnMap.stockName);
  if (columnMap.ticker >= 0) indices.push(columnMap.ticker);
  if (columnMap.priceSek !== undefined) indices.push(columnMap.priceSek);
  if (columnMap.currency !== undefined) indices.push(columnMap.currency);
  if (columnMap.pe !== undefined) indices.push(columnMap.pe);
  if (columnMap.rsi14 !== undefined) indices.push(columnMap.rsi14);

  const cleanTicker = trade.ticker.trim().toUpperCase();
  const canonicalFullName = resolveCanonicalStockName(cleanTicker, {
    candidateName: trade.stockName,
  });
  if (canonicalFullName && canonicalFullName.toUpperCase() !== cleanTicker) {
    registerCanonicalStockName(cleanTicker, canonicalFullName);
  }

  const maxIdx = Math.max(...indices);
  const row: (string | number)[] = new Array(maxIdx + 1).fill('');
  row[columnMap.date] = trade.date;

  if (columnMap.stockName !== undefined && columnMap.stockName >= 0) {
    row[columnMap.stockName] = canonicalFullName || cleanTicker;
  }
  if (columnMap.ticker >= 0 && columnMap.ticker !== columnMap.stockName) {
    row[columnMap.ticker] = cleanTicker;
  } else if (columnMap.stockName === undefined && columnMap.ticker >= 0) {
    // Fallback if somehow no stockName column exists: still write canonical full name
    row[columnMap.ticker] = canonicalFullName || cleanTicker;
  }

  row[columnMap.type] = trade.type;
  row[columnMap.shares] = trade.shares;
  row[columnMap.price] = trade.price;
  if (columnMap.priceSek !== undefined) {
    row[columnMap.priceSek] =
      typeof trade.priceSek === 'number' && Number.isFinite(trade.priceSek)
        ? Number(trade.priceSek.toFixed(2))
        : '';
  }
  if (columnMap.currency !== undefined) {
    row[columnMap.currency] = trade.currency ? trade.currency.toUpperCase() : '';
  }
  if (columnMap.pe !== undefined) {
    row[columnMap.pe] =
      typeof trade.pe === 'number' && Number.isFinite(trade.pe) ? Number(trade.pe.toFixed(2)) : '';
  }
  if (columnMap.rsi14 !== undefined) {
    row[columnMap.rsi14] =
      typeof trade.rsi14 === 'number' && Number.isFinite(trade.rsi14)
        ? Number(trade.rsi14.toFixed(2))
        : '';
  }
  row[columnMap.fees] = trade.fees;
  row[columnMap.notes] = trade.notes;
  return row;
}

function colIndexToLetter(index: number): string {
  let n = index + 1;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

export async function appendTradeToSheet(
  accessToken: string,
  spreadsheetId: string,
  tabName: string,
  trade: Omit<Trade, 'rowIndex'>,
  columnMap: ColumnMapping = DEFAULT_COLUMN_MAP
): Promise<void> {
  const rowValues = buildRowValues(trade, columnMap);
  const lastCol = colIndexToLetter(rowValues.length - 1);
  const range = `${escapeTabName(tabName)}!A:${lastCol}`;

  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        majorDimension: 'ROWS',
        values: [rowValues],
      }),
    }
  );
}

export async function updateTradeInSheet(
  accessToken: string,
  spreadsheetId: string,
  tabName: string,
  trade: Trade,
  columnMap: ColumnMapping = DEFAULT_COLUMN_MAP
): Promise<void> {
  const rowValues = buildRowValues(trade, columnMap);
  const lastCol = colIndexToLetter(rowValues.length - 1);
  const range = `${escapeTabName(tabName)}!A${trade.rowIndex}:${lastCol}${trade.rowIndex}`;

  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        range,
        majorDimension: 'ROWS',
        values: [rowValues],
      }),
    }
  );
}

export async function deleteTradeFromSheet(
  accessToken: string,
  spreadsheetId: string,
  sheetId: number,
  rowIndex: number
): Promise<void> {
  // Google Sheets batchUpdate deleteDimension uses 0-based inclusive startIndex and exclusive endIndex
  const zeroBasedRow = rowIndex - 1;
  if (zeroBasedRow < 0) return;

  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            deleteDimension: {
              range: {
                sheetId,
                dimension: 'ROWS',
                startIndex: zeroBasedRow,
                endIndex: zeroBasedRow + 1,
              },
            },
          },
        ],
      }),
    }
  );
}

export async function readDividendsFromSheet(
  accessToken: string,
  spreadsheetId: string,
  tabs: SheetTabInfo[]
): Promise<{ dividends: DividendRecord[]; dividendTab: SheetTabInfo | null }> {
  const dividendTab = tabs.find((t) => /dividend/i.test(t.title)) || null;
  if (!dividendTab) {
    return { dividends: [], dividendTab: null };
  }

  const range = `${escapeTabName(dividendTab.title)}!A1:J2000`;
  const data = await googleFetch<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}`,
    accessToken
  );

  const rows = data.values || [];
  if (rows.length === 0) {
    return { dividends: [], dividendTab };
  }

  const headerRow = rows[0].map((h) => String(h || '').trim().toLowerCase());
  const hasHeader = headerRow.some(
    (h) => h.includes('ticker') || h.includes('symbol') || h.includes('amount') || h.includes('dividend')
  );
  const startIdx = hasHeader ? 1 : 0;

  const findCol = (patterns: string[], fallback: number): number => {
    const found = headerRow.findIndex((h) => patterns.some((p) => h === p || h.includes(p)));
    return found !== -1 ? found : fallback;
  };

  const colDate = hasHeader ? findCol(['date', 'pay'], 0) : 0;
  const colRecordDate = hasHeader ? findCol(['record', 'ex-div', 'exdate'], 1) : 1;
  const colTicker = hasHeader ? findCol(['ticker', 'symbol', 'stock'], 2) : 2;
  const colAmount = hasHeader ? findCol(['amount', 'gross', 'dividend'], 3) : 3;
  const colCurrency = hasHeader ? findCol(['currency', 'cur', 'ccy'], 4) : 4;
  const colTax = hasHeader ? findCol(['tax', 'withholding'], 5) : 5;
  const colNet = hasHeader ? findCol(['net'], 6) : 6;
  const colNotes = hasHeader ? findCol(['note', 'memo', 'comment'], 7) : 7;
  const colStatus = hasHeader ? findCol(['status', 'state'], 8) : 8;
  const colPerShare = hasHeader ? findCol(['pershare', 'per share', 'dps'], 9) : 9;

  const dividends: DividendRecord[] = [];
  for (let i = startIdx; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.every((cell) => !String(cell ?? '').trim())) continue;

    const ticker = String(row[colTicker] ?? '')
      .trim()
      .toUpperCase();
    const amount = Math.abs(parseNumericCell(row[colAmount]));
    if (!ticker || !/^[A-Z0-9.^=-]{1,16}$/.test(ticker) || amount <= 0) {
      continue;
    }

    const currency = inferCurrencyFromTicker(
      ticker,
      String(row[colCurrency] ?? '').trim() || undefined
    );
    const withholdingTax = Math.abs(parseNumericCell(row[colTax]));
    const parsedNet = Math.abs(parseNumericCell(row[colNet]));
    const netAmount = parsedNet > 0 ? parsedNet : Math.max(0, Number((amount - withholdingTax).toFixed(2)));
    const date = normalizeDateString(row[colDate]);
    const recordDate = normalizeDateString(row[colRecordDate]) || date;
    const notes = String(row[colNotes] ?? '').trim();
    const rawStatus = String(row[colStatus] ?? '').trim().toUpperCase();
    const status = rawStatus === 'UPCOMING' ? 'UPCOMING' : 'RECEIVED';
    const perShare = Math.abs(parseNumericCell(row[colPerShare]));

    dividends.push({
      rowIndex: i + 1,
      date,
      recordDate,
      ticker,
      amount,
      currency,
      withholdingTax,
      netAmount,
      notes,
      status,
      perShare: perShare > 0 ? perShare : undefined,
    });
  }

  return { dividends, dividendTab };
}

function buildDividendRowValues(dividend: Omit<DividendRecord, 'rowIndex'>): (string | number)[] {
  return [
    dividend.date,
    dividend.recordDate || dividend.date,
    dividend.ticker.trim().toUpperCase(),
    dividend.amount,
    dividend.currency.toUpperCase(),
    dividend.withholdingTax,
    dividend.netAmount,
    dividend.notes,
    dividend.status || 'RECEIVED',
    dividend.perShare ?? '',
  ];
}

export async function appendDividendToSheet(
  accessToken: string,
  spreadsheetId: string,
  tabName: string,
  dividend: Omit<DividendRecord, 'rowIndex'>
): Promise<void> {
  const lastCol = colIndexToLetter(DIVIDEND_HEADERS.length - 1);
  const range = `${escapeTabName(tabName)}!A:${lastCol}`;
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        majorDimension: 'ROWS',
        values: [buildDividendRowValues(dividend)],
      }),
    }
  );
}

export async function appendDividendsBatchToSheet(
  accessToken: string,
  spreadsheetId: string,
  tabName: string,
  dividends: Array<Omit<DividendRecord, 'rowIndex'>>
): Promise<void> {
  if (dividends.length === 0) return;
  const lastCol = colIndexToLetter(DIVIDEND_HEADERS.length - 1);
  const range = `${escapeTabName(tabName)}!A:${lastCol}`;
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        majorDimension: 'ROWS',
        values: dividends.map(buildDividendRowValues),
      }),
    }
  );
}

export async function updateDividendInSheet(
  accessToken: string,
  spreadsheetId: string,
  tabName: string,
  dividend: DividendRecord
): Promise<void> {
  const lastCol = colIndexToLetter(DIVIDEND_HEADERS.length - 1);
  const range = `${escapeTabName(tabName)}!A${dividend.rowIndex}:${lastCol}${dividend.rowIndex}`;
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        range,
        majorDimension: 'ROWS',
        values: [buildDividendRowValues(dividend)],
      }),
    }
  );
}

export async function deleteDividendFromSheet(
  accessToken: string,
  spreadsheetId: string,
  sheetId: number,
  rowIndex: number
): Promise<void> {
  await deleteTradeFromSheet(accessToken, spreadsheetId, sheetId, rowIndex);
}

function getFundTabMatcher(category: AssetCategory): RegExp {
  return category === 'MUTUAL_FUND' ? /mutual\s*fund/i : /\betf/i;
}

export function getDefaultFundTabName(category: AssetCategory): string {
  return category === 'MUTUAL_FUND' ? MUTUAL_FUNDS_TAB_NAME : ETFS_TAB_NAME;
}

export async function initializeFundHeaders(
  accessToken: string,
  spreadsheetId: string,
  tabName: string
): Promise<void> {
  const lastCol = colIndexToLetter(FUND_HEADERS.length - 1);
  const range = `${escapeTabName(tabName)}!A1:${lastCol}1`;
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        range,
        majorDimension: 'ROWS',
        values: [FUND_HEADERS],
      }),
    }
  );
}

export async function ensureFundTab(
  accessToken: string,
  spreadsheetId: string,
  existingTabs: SheetTabInfo[],
  category: AssetCategory
): Promise<{ tab: SheetTabInfo; created: boolean }> {
  const matcher = getFundTabMatcher(category);
  const targetName = getDefaultFundTabName(category);
  const existing = existingTabs.find((t) => matcher.test(t.title));
  if (existing) {
    return { tab: existing, created: false };
  }

  const res = await googleFetch<any>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            addSheet: {
              properties: {
                title: targetName,
                gridProperties: { frozenRowCount: 1 },
              },
            },
          },
        ],
      }),
    }
  );

  const props = res?.replies?.[0]?.addSheet?.properties;
  const newTab: SheetTabInfo = {
    sheetId: Number(props?.sheetId ?? 0),
    title: String(props?.title || targetName),
    rowCount: Number(props?.gridProperties?.rowCount ?? 1000),
    columnCount: Number(props?.gridProperties?.columnCount ?? 26),
  };

  await initializeFundHeaders(accessToken, spreadsheetId, newTab.title);

  try {
    await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          requests: [
            {
              repeatCell: {
                range: {
                  sheetId: newTab.sheetId,
                  startRowIndex: 0,
                  endRowIndex: 1,
                  startColumnIndex: 0,
                  endColumnIndex: FUND_HEADERS.length,
                },
                cell: {
                  userEnteredFormat: {
                    backgroundColor:
                      category === 'MUTUAL_FUND'
                        ? { red: 0.95, green: 0.94, blue: 0.99 }
                        : { red: 0.93, green: 0.97, blue: 0.99 },
                    textFormat: { bold: true },
                  },
                },
                fields: 'userEnteredFormat(backgroundColor,textFormat.bold)',
              },
            },
          ],
        }),
      }
    );
  } catch {
    // optional formatting
  }

  return { tab: newTab, created: true };
}

export async function readFundsFromSheet(
  accessToken: string,
  spreadsheetId: string,
  tabs: SheetTabInfo[],
  category: AssetCategory
): Promise<{ records: FundRecord[]; tab: SheetTabInfo | null }> {
  const matcher = getFundTabMatcher(category);
  const tab = tabs.find((t) => matcher.test(t.title)) || null;
  if (!tab) {
    return { records: [], tab: null };
  }

  const lastCol = colIndexToLetter(FUND_HEADERS.length - 1);
  const range = `${escapeTabName(tab.title)}!A1:${lastCol}2000`;
  const data = await googleFetch<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}`,
    accessToken
  );

  const rows = data.values || [];
  if (rows.length === 0) {
    return { records: [], tab };
  }

  const headerRow = rows[0].map((h) => String(h || '').trim().toLowerCase());
  const hasHeader = headerRow.some(
    (h) => h.includes('ticker') || h.includes('symbol') || h.includes('units') || h.includes('fund')
  );
  const startIdx = hasHeader ? 1 : 0;

  const findCol = (patterns: string[], fallback: number): number => {
    const found = headerRow.findIndex((h) => patterns.some((p) => h === p || h.includes(p)));
    return found !== -1 ? found : fallback;
  };

  const colDate = hasHeader ? findCol(['date'], 0) : 0;
  const colTicker = hasHeader ? findCol(['ticker', 'symbol', 'isin', 'code'], 1) : 1;
  const colName = hasHeader ? findCol(['name', 'fund', 'title'], 2) : 2;
  const colType = hasHeader ? findCol(['type', 'side', 'action'], 3) : 3;
  const colUnits = hasHeader ? findCol(['unit', 'share', 'qty', 'quantity'], 4) : 4;
  const colPrice = hasHeader ? findCol(['price', 'nav'], 5) : 5;
  const colCurrency = hasHeader ? findCol(['currency', 'cur', 'ccy'], 6) : 6;
  const colExpense = hasHeader ? findCol(['expense', 'ter', 'er', 'ratio'], 7) : 7;
  const colFees = hasHeader ? findCol(['fee', 'commission', 'courtage'], 8) : 8;
  const colNotes = hasHeader ? findCol(['note', 'memo', 'comment'], 9) : 9;

  const records: FundRecord[] = [];
  for (let i = startIdx; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.every((cell) => !String(cell ?? '').trim())) continue;

    const rawTicker = normalizeStockName(String(row[colTicker] ?? '')).toUpperCase();
    const rawName = normalizeStockName(String(row[colName] ?? ''));
    const rawUnits = parseNumericCell(row[colUnits]);
    const units = Math.abs(rawUnits);
    const price = Math.abs(parseNumericCell(row[colPrice]));

    if ((!rawTicker && !rawName) || units <= 0) {
      continue;
    }

    let ticker = '';
    if (rawTicker && looksLikeTicker(rawTicker)) {
      ticker = rawTicker;
    } else if (rawTicker) {
      ticker =
        resolveTickerFromName(rawTicker) ||
        (rawName ? resolveTickerFromName(rawName) : null) ||
        rawTicker;
    } else if (rawName) {
      ticker = resolveTickerFromName(rawName) || rawName.toUpperCase();
    }

    if (!ticker || !/^[A-Z0-9.^=-]{1,20}$/.test(ticker)) {
      continue;
    }

    const candidateName =
      rawName && rawName.toUpperCase() !== ticker && !looksLikeTicker(rawName)
        ? rawName
        : undefined;
    const name = resolveCanonicalStockName(ticker, { candidateName }) || rawName || ticker;
    const type = normalizeTradeType(row[colType], rawUnits);
    const currency = inferCurrencyFromTicker(
      ticker,
      String(row[colCurrency] ?? '').trim() || undefined
    );
    const expenseRatio = Math.max(0, parseNumericCell(row[colExpense]));
    const fees = Math.abs(parseNumericCell(row[colFees]));
    const date = normalizeDateString(row[colDate]);
    const notes = String(row[colNotes] ?? '').trim();

    records.push({
      rowIndex: i + 1,
      date,
      ticker,
      name,
      category,
      type,
      units,
      price,
      currency,
      expenseRatio,
      fees,
      notes,
    });
  }

  return { records, tab };
}

function buildFundRowValues(record: Omit<FundRecord, 'rowIndex'>): (string | number)[] {
  const rawSym = record.ticker.trim().toUpperCase();
  const sym = resolveTickerFromName(rawSym) || rawSym;
  const canonicalName = resolveCanonicalStockName(sym, { candidateName: record.name });
  return [
    record.date,
    sym,
    canonicalName || record.name.trim() || sym,
    record.type,
    record.units,
    record.price,
    record.currency.toUpperCase(),
    record.expenseRatio,
    record.fees,
    record.notes.trim(),
  ];
}

export async function appendFundToSheet(
  accessToken: string,
  spreadsheetId: string,
  tabName: string,
  record: Omit<FundRecord, 'rowIndex'>
): Promise<void> {
  const lastCol = colIndexToLetter(FUND_HEADERS.length - 1);
  const range = `${escapeTabName(tabName)}!A:${lastCol}`;
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        majorDimension: 'ROWS',
        values: [buildFundRowValues(record)],
      }),
    }
  );
}

export async function updateFundInSheet(
  accessToken: string,
  spreadsheetId: string,
  tabName: string,
  record: FundRecord
): Promise<void> {
  const lastCol = colIndexToLetter(FUND_HEADERS.length - 1);
  const range = `${escapeTabName(tabName)}!A${record.rowIndex}:${lastCol}${record.rowIndex}`;
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        range,
        majorDimension: 'ROWS',
        values: [buildFundRowValues(record)],
      }),
    }
  );
}

export async function deleteFundFromSheet(
  accessToken: string,
  spreadsheetId: string,
  sheetId: number,
  rowIndex: number
): Promise<void> {
  await deleteTradeFromSheet(accessToken, spreadsheetId, sheetId, rowIndex);
}

export async function initializeWatchlistHeaders(
  accessToken: string,
  spreadsheetId: string,
  tabName = WATCHLIST_TAB_NAME
): Promise<void> {
  const lastCol = colIndexToLetter(WATCHLIST_HEADERS.length - 1);
  const range = `${escapeTabName(tabName)}!A1:${lastCol}1`;
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        range,
        majorDimension: 'ROWS',
        values: [WATCHLIST_HEADERS],
      }),
    }
  );
}

export async function ensureWatchlistTab(
  accessToken: string,
  spreadsheetId: string,
  existingTabs: SheetTabInfo[] = []
): Promise<{ tab: SheetTabInfo; created: boolean; tabs: SheetTabInfo[] }> {
  // Always check live spreadsheet metadata first so we never collide with a tab created externally
  let freshTabs = existingTabs;
  try {
    const meta = await getSpreadsheetMetadata(accessToken, spreadsheetId);
    freshTabs = meta.tabs;
  } catch (err: any) {
    if (err?.name === 'AuthExpiredError') throw err;
    // Fall back to existingTabs if metadata refresh transiently failed
  }

  const existing = freshTabs.find((t) => /watch\s*list/i.test(t.title));
  if (existing) {
    // Make sure header row is populated or upgraded with AvgPE & UserTargetPrice columns
    try {
      const lastCol = colIndexToLetter(WATCHLIST_HEADERS.length - 1);
      const checkRange = `${escapeTabName(existing.title)}!A1:${lastCol}1`;
      const check = await googleFetch<{ values?: string[][] }>(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(checkRange)}`,
        accessToken
      );
      const firstRow = check.values?.[0] || [];
      if (firstRow.every((c) => !String(c ?? '').trim())) {
        await initializeWatchlistHeaders(accessToken, spreadsheetId, existing.title);
      } else {
        const lower = firstRow.map((c) => String(c ?? '').trim().toLowerCase());
        const nextHeaders = [...firstRow];
        let changed = false;
        if (!lower.some((h) => h.includes('avg') || h.includes('median') || h.includes('custompe'))) {
          while (nextHeaders.length < 7) nextHeaders.push('');
          nextHeaders[7] = 'AvgPE';
          changed = true;
        }
        if (!lower.some((h) => h.includes('target'))) {
          while (nextHeaders.length < 8) nextHeaders.push('');
          nextHeaders[8] = 'UserTargetPrice';
          changed = true;
        }
        if (changed) {
          const endCol = colIndexToLetter(nextHeaders.length - 1);
          const putRange = `${escapeTabName(existing.title)}!A1:${endCol}1`;
          await googleFetch(
            `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(putRange)}?valueInputOption=USER_ENTERED`,
            accessToken,
            {
              method: 'PUT',
              body: JSON.stringify({
                range: putRange,
                majorDimension: 'ROWS',
                values: [nextHeaders],
              }),
            }
          );
        }
      }
    } catch (err: any) {
      if (err?.name === 'AuthExpiredError') throw err;
    }
    return { tab: existing, created: false, tabs: freshTabs };
  }

  const res = await googleFetch<any>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            addSheet: {
              properties: {
                title: WATCHLIST_TAB_NAME,
                gridProperties: { frozenRowCount: 1 },
              },
            },
          },
        ],
      }),
    }
  );

  const props = res?.replies?.[0]?.addSheet?.properties;
  const newTab: SheetTabInfo = {
    sheetId: Number(props?.sheetId ?? 0),
    title: String(props?.title || WATCHLIST_TAB_NAME),
    rowCount: Number(props?.gridProperties?.rowCount ?? 1000),
    columnCount: Number(props?.gridProperties?.columnCount ?? 26),
  };

  await initializeWatchlistHeaders(accessToken, spreadsheetId, newTab.title);

  try {
    await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          requests: [
            {
              repeatCell: {
                range: {
                  sheetId: newTab.sheetId,
                  startRowIndex: 0,
                  endRowIndex: 1,
                  startColumnIndex: 0,
                  endColumnIndex: WATCHLIST_HEADERS.length,
                },
                cell: {
                  userEnteredFormat: {
                    backgroundColor: { red: 0.98, green: 0.96, blue: 0.91 },
                    textFormat: { bold: true },
                  },
                },
                fields: 'userEnteredFormat(backgroundColor,textFormat.bold)',
              },
            },
          ],
        }),
      }
    );
  } catch {
    // optional formatting
  }

  return { tab: newTab, created: true, tabs: [...freshTabs, newTab] };
}

function normalizeWatchlistAssetType(raw: unknown): WatchlistAssetType {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s.includes('MUTUAL') || s === 'FUND') return 'MUTUAL_FUND';
  if (s.includes('ETF')) return 'ETF';
  return 'STOCK';
}

export async function readWatchlistFromSheet(
  accessToken: string,
  spreadsheetId: string,
  tabs: SheetTabInfo[]
): Promise<{ items: WatchlistItem[]; tab: SheetTabInfo | null }> {
  const tab = tabs.find((t) => /watch\s*list/i.test(t.title)) || null;
  if (!tab) {
    return { items: [], tab: null };
  }

  const range = `${escapeTabName(tab.title)}!A1:Z2000`;
  const data = await googleFetch<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}`,
    accessToken
  );

  const rows = data.values || [];
  if (rows.length === 0) {
    return { items: [], tab };
  }

  const headerRow = rows[0].map((h) => String(h || '').trim().toLowerCase());
  const hasHeader = headerRow.some(
    (h) => h.includes('stock') || h.includes('name') || h.includes('ticker') || h.includes('symbol')
  );
  const startIdx = hasHeader ? 1 : 0;

  const findCol = (patterns: string[], fallback: number, exclude: string[] = []): number => {
    const found = headerRow.findIndex(
      (h) =>
        h.length > 0 &&
        !exclude.some((ex) => h.includes(ex)) &&
        patterns.some((p) => h === p || h.includes(p))
    );
    return found !== -1 ? found : fallback;
  };

  const colName = hasHeader ? findCol(['stock name', 'name', 'company'], 0, ['ticker']) : 0;
  const colTicker = hasHeader ? findCol(['ticker', 'symbol', 'isin', 'code'], 1, ['name']) : 1;
  const colType = hasHeader ? findCol(['assettype', 'type', 'category'], 2) : 2;
  const colExchange = hasHeader ? findCol(['exchange', 'market'], 3) : 3;
  const colCurrency = hasHeader ? findCol(['currency', 'cur', 'ccy'], 4) : 4;
  const colAddedAt = hasHeader ? findCol(['added', 'date'], 5) : 5;
  const colNotes = hasHeader ? findCol(['note', 'memo', 'comment', 'remark'], 6) : 6;
  const colCustomPe = hasHeader
    ? findCol(['avgpe', 'avg pe', 'median pe', 'custompe', 'custom pe'], 7)
    : 7;
  const colUserTarget = hasHeader
    ? findCol(['usertargetprice', 'user target', 'target price', 'my target'], 8)
    : 8;

  const parseOptionalFloat = (rawVal: unknown): number | null => {
    const raw = String(rawVal ?? '').trim();
    if (!raw) return null;
    const cleaned = raw.replace(/[,$\s]/g, '').trim();
    const num = Number.parseFloat(cleaned);
    return Number.isFinite(num) && num >= 0 ? num : null;
  };

  const items: WatchlistItem[] = [];
  for (let i = startIdx; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.every((cell) => !String(cell ?? '').trim())) continue;

    const rawName = normalizeStockName(String(row[colName] ?? ''));
    const rawTicker = normalizeStockName(String(row[colTicker] ?? '')).toUpperCase();
    let ticker = '';
    if (rawTicker && looksLikeTicker(rawTicker)) {
      ticker = rawTicker;
    } else if (rawTicker) {
      ticker =
        resolveTickerFromName(rawTicker) ||
        (rawName ? resolveTickerFromName(rawName) : null) ||
        (/^[A-Z0-9.^=-]{1,20}$/.test(rawTicker) ? rawTicker : '');
    } else if (rawName) {
      ticker =
        resolveTickerFromName(rawName) ||
        (looksLikeTicker(rawName) ? rawName.toUpperCase() : '');
    }

    if (!ticker) continue;

    const canonicalName = resolveCanonicalStockName(ticker, {
      candidateName: rawName && rawName.toUpperCase() !== ticker ? rawName : undefined,
    });
    if (canonicalName && canonicalName.toUpperCase() !== ticker) {
      registerCanonicalStockName(ticker, canonicalName);
    }

    const assetType = normalizeWatchlistAssetType(row[colType]);
    const exchange = String(row[colExchange] ?? '').trim() || undefined;
    const currency = inferCurrencyFromTicker(
      ticker,
      String(row[colCurrency] ?? '').trim() || undefined
    );
    const addedRaw = String(row[colAddedAt] ?? '').trim();
    const parsedTime = addedRaw ? Date.parse(addedRaw) : NaN;
    const addedAt = Number.isFinite(parsedTime) ? parsedTime : Date.now();
    const notes = String(row[colNotes] ?? '').trim() || undefined;
    const customPe = parseOptionalFloat(row[colCustomPe]);
    const userTargetPrice = parseOptionalFloat(row[colUserTarget]);

    items.push({
      id: `${ticker}-row-${i + 1}`,
      rowIndex: i + 1,
      ticker,
      name: canonicalName || ticker,
      assetType,
      exchange,
      currency,
      addedAt,
      notes,
      customPe,
      userTargetPrice,
    });
  }

  return { items, tab };
}

function buildWatchlistRowValues(item: Omit<WatchlistItem, 'id' | 'rowIndex'>): (string | number)[] {
  const rawSym = item.ticker.trim().toUpperCase();
  const sym = resolveTickerFromName(rawSym) || rawSym;
  const canonicalName = resolveCanonicalStockName(sym, { candidateName: item.name });
  if (canonicalName && canonicalName.toUpperCase() !== sym) {
    registerCanonicalStockName(sym, canonicalName);
  }
  return [
    canonicalName || sym,
    sym,
    item.assetType,
    item.exchange || '',
    item.currency ? item.currency.toUpperCase() : '',
    new Date(item.addedAt || Date.now()).toISOString().slice(0, 10),
    (item.notes || '').trim(),
    typeof item.customPe === 'number' && Number.isFinite(item.customPe) && item.customPe >= 0
      ? Number(item.customPe.toFixed(2))
      : '',
    typeof item.userTargetPrice === 'number' &&
    Number.isFinite(item.userTargetPrice) &&
    item.userTargetPrice >= 0
      ? Number(item.userTargetPrice.toFixed(2))
      : '',
  ];
}

export async function appendWatchlistItemToSheet(
  accessToken: string,
  spreadsheetId: string,
  tabName: string,
  item: Omit<WatchlistItem, 'id' | 'rowIndex'>
): Promise<void> {
  const lastCol = colIndexToLetter(WATCHLIST_HEADERS.length - 1);
  const range = `${escapeTabName(tabName)}!A:${lastCol}`;
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        majorDimension: 'ROWS',
        values: [buildWatchlistRowValues(item)],
      }),
    }
  );
}

export async function appendWatchlistItemsBatchToSheet(
  accessToken: string,
  spreadsheetId: string,
  tabName: string,
  items: Array<Omit<WatchlistItem, 'id' | 'rowIndex'>>
): Promise<void> {
  if (items.length === 0) return;
  const lastCol = colIndexToLetter(WATCHLIST_HEADERS.length - 1);
  const range = `${escapeTabName(tabName)}!A:${lastCol}`;
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        majorDimension: 'ROWS',
        values: items.map(buildWatchlistRowValues),
      }),
    }
  );
}

export async function updateWatchlistItemInSheet(
  accessToken: string,
  spreadsheetId: string,
  tabName: string,
  item: WatchlistItem
): Promise<void> {
  if (!item.rowIndex || item.rowIndex < 2) return;
  const lastCol = colIndexToLetter(WATCHLIST_HEADERS.length - 1);
  const range = `${escapeTabName(tabName)}!A${item.rowIndex}:${lastCol}${item.rowIndex}`;
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        range,
        majorDimension: 'ROWS',
        values: [buildWatchlistRowValues(item)],
      }),
    }
  );
}

export async function deleteWatchlistItemFromSheet(
  accessToken: string,
  spreadsheetId: string,
  sheetId: number,
  rowIndex: number
): Promise<void> {
  await deleteTradeFromSheet(accessToken, spreadsheetId, sheetId, rowIndex);
}

export async function initializeHoldingsHeaders(
  accessToken: string,
  spreadsheetId: string,
  tabName = HOLDINGS_TAB_NAME
): Promise<void> {
  const lastCol = colIndexToLetter(HOLDINGS_HEADERS.length - 1);
  const range = `${escapeTabName(tabName)}!A1:${lastCol}1`;
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        range,
        majorDimension: 'ROWS',
        values: [HOLDINGS_HEADERS],
      }),
    }
  );
}

export async function ensureHoldingsTab(
  accessToken: string,
  spreadsheetId: string,
  existingTabs: SheetTabInfo[] = []
): Promise<{ tab: SheetTabInfo; created: boolean; tabs: SheetTabInfo[] }> {
  let freshTabs = existingTabs;
  try {
    const meta = await getSpreadsheetMetadata(accessToken, spreadsheetId);
    freshTabs = meta.tabs;
  } catch (err: any) {
    if (err?.name === 'AuthExpiredError') throw err;
  }

  const existing =
    freshTabs.find((t) => /^holdings?$/i.test(t.title.trim())) ||
    freshTabs.find((t) => /\bholdings?\b/i.test(t.title));

  if (existing) {
    try {
      const lastCol = colIndexToLetter(HOLDINGS_HEADERS.length - 1);
      const checkRange = `${escapeTabName(existing.title)}!A1:${lastCol}1`;
      const check = await googleFetch<{ values?: string[][] }>(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(checkRange)}`,
        accessToken
      );
      const firstRow = check.values?.[0] || [];
      if (firstRow.every((c) => !String(c ?? '').trim())) {
        await initializeHoldingsHeaders(accessToken, spreadsheetId, existing.title);
      } else {
        const nextHeaders = [...firstRow];
        let changed = false;
        nextHeaders.forEach((cell, idx) => {
          const lower = String(cell ?? '').trim().toLowerCase();
          if (lower === 'cost basis' || lower === 'basis') {
            nextHeaders[idx] = 'Invested';
            changed = true;
          }
        });
        const hasUserTargetCol = nextHeaders.some((cell) => {
          const lower = String(cell ?? '').trim().toLowerCase();
          return (
            lower === 'user target' ||
            lower === 'user target price' ||
            lower === 'usertargetprice' ||
            lower === 'target price'
          );
        });
        if (!hasUserTargetCol) {
          while (nextHeaders.length < HOLDINGS_HEADERS.length - 1) {
            nextHeaders.push(HOLDINGS_HEADERS[nextHeaders.length]);
          }
          nextHeaders.push('User Target');
          changed = true;
        }
        if (changed) {
          const endCol = colIndexToLetter(nextHeaders.length - 1);
          const putRange = `${escapeTabName(existing.title)}!A1:${endCol}1`;
          await googleFetch(
            `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(putRange)}?valueInputOption=USER_ENTERED`,
            accessToken,
            {
              method: 'PUT',
              body: JSON.stringify({
                range: putRange,
                majorDimension: 'ROWS',
                values: [nextHeaders],
              }),
            }
          );
        }
      }
    } catch (err: any) {
      if (err?.name === 'AuthExpiredError') throw err;
    }
    return { tab: existing, created: false, tabs: freshTabs };
  }

  const res = await googleFetch<any>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            addSheet: {
              properties: {
                title: HOLDINGS_TAB_NAME,
                gridProperties: { frozenRowCount: 1 },
              },
            },
          },
        ],
      }),
    }
  );

  const props = res?.replies?.[0]?.addSheet?.properties;
  const newTab: SheetTabInfo = {
    sheetId: Number(props?.sheetId ?? 0),
    title: String(props?.title || HOLDINGS_TAB_NAME),
    rowCount: Number(props?.gridProperties?.rowCount ?? 1000),
    columnCount: Number(props?.gridProperties?.columnCount ?? 26),
  };

  await initializeHoldingsHeaders(accessToken, spreadsheetId, newTab.title);

  try {
    await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          requests: [
            {
              repeatCell: {
                range: {
                  sheetId: newTab.sheetId,
                  startRowIndex: 0,
                  endRowIndex: 1,
                  startColumnIndex: 0,
                  endColumnIndex: HOLDINGS_HEADERS.length,
                },
                cell: {
                  userEnteredFormat: {
                    backgroundColor: { red: 0.92, green: 0.95, blue: 0.99 },
                    textFormat: { bold: true },
                  },
                },
                fields: 'userEnteredFormat(backgroundColor,textFormat.bold)',
              },
            },
          ],
        }),
      }
    );
  } catch {
    // optional formatting
  }

  return { tab: newTab, created: true, tabs: [...freshTabs, newTab] };
}

export async function readHoldingsFromSheet(
  accessToken: string,
  spreadsheetId: string,
  tabs: SheetTabInfo[]
): Promise<{ records: SheetHoldingRecord[]; tab: SheetTabInfo | null }> {
  const tab =
    tabs.find((t) => /^holdings?$/i.test(t.title.trim())) ||
    tabs.find((t) => /\bholdings?\b/i.test(t.title)) ||
    null;
  if (!tab) {
    return { records: [], tab: null };
  }

  const range = `${escapeTabName(tab.title)}!A1:M2000`;
  const data = await googleFetch<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}`,
    accessToken
  );

  const rows = data.values || [];
  if (rows.length === 0) {
    return { records: [], tab };
  }

  const headerRow = rows[0].map((h) => String(h || '').trim().toLowerCase());
  const hasHeader = headerRow.some(
    (h) =>
      h.includes('stock') ||
      h.includes('ticker') ||
      h.includes('symbol') ||
      h.includes('shares') ||
      h.includes('qty')
  );
  const startIdx = hasHeader ? 1 : 0;

  const findCol = (patterns: string[], fallback: number, exclude: string[] = []): number => {
    const found = headerRow.findIndex(
      (h) =>
        h.length > 0 &&
        !exclude.some((ex) => h.includes(ex)) &&
        patterns.some((p) => h === p || h.includes(p))
    );
    return found !== -1 ? found : fallback;
  };

  const colName = hasHeader ? findCol(['stock name', 'name', 'company', 'stock'], 0, ['ticker']) : 0;
  const colTicker = hasHeader ? findCol(['ticker', 'symbol', 'code'], 1, ['name']) : 1;
  const colShares = hasHeader ? findCol(['shares', 'quantity', 'qty', 'units'], 2) : 2;
  const colAvgCost = hasHeader ? findCol(['avg cost', 'average cost', 'avg', 'cost/share', 'price'], 3, ['basis', 'last']) : 3;
  const colCurrency = hasHeader ? findCol(['currency', 'cur', 'ccy'], 4) : 4;
  const colCostBasis = hasHeader ? findCol(['invested', 'cost basis', 'basis'], 5) : 5;
  const colLastPrice = hasHeader ? findCol(['last price', 'current price'], 6) : 6;
  const colMarketVal = hasHeader ? findCol(['market value', 'value'], 7) : 7;
  const colTotalRet = hasHeader ? findCol(['total return', 'return', 'pnl'], 8, ['%']) : 8;
  const colRetPct = hasHeader ? findCol(['return %', 'return%', '%'], 9) : 9;
  const colSource = hasHeader ? findCol(['source', 'origin', 'note'], 10) : 10;
  const colUserTarget = hasHeader
    ? findCol(
        ['user target', 'user target price', 'usertargetprice', 'target price', 'my target'],
        -1,
        ['analyst']
      )
    : 11;

  const records: SheetHoldingRecord[] = [];
  for (let i = startIdx; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.every((cell) => !String(cell ?? '').trim())) continue;

    const rawName = normalizeStockName(String(row[colName] ?? ''));
    const rawTicker = normalizeStockName(String(row[colTicker] ?? '')).toUpperCase();
    const shares = Math.abs(parseNumericCell(row[colShares]));

    if ((!rawName && !rawTicker) || shares <= 0) continue;

    let ticker = '';
    if (rawTicker && looksLikeTicker(rawTicker)) {
      ticker = rawTicker;
    } else if (rawTicker) {
      ticker = resolveTickerFromName(rawTicker) || (rawName ? resolveTickerFromName(rawName) : null) || rawTicker;
    } else if (rawName) {
      ticker = resolveTickerFromName(rawName) || rawName.toUpperCase();
    }
    if (!ticker) continue;

    const isKnownTicker = looksLikeTicker(ticker);
    const candidateName =
      rawName && rawName.toUpperCase() !== ticker && !looksLikeTicker(rawName) ? rawName : undefined;
    if (isKnownTicker && candidateName) {
      registerCanonicalStockName(ticker, candidateName);
    }

    const stockName = isKnownTicker
      ? resolveCanonicalStockName(ticker, { candidateName })
      : rawName || ticker;

    const parsedAvgCost = Math.abs(parseNumericCell(row[colAvgCost]));
    const parsedBasis = Math.abs(parseNumericCell(row[colCostBasis]));
    const avgCost =
      parsedAvgCost > 0 ? parsedAvgCost : parsedBasis > 0 && shares > 0 ? parsedBasis / shares : 0;
    const costBasis = parsedBasis > 0 ? parsedBasis : shares * avgCost;

    const currencyRaw = String(row[colCurrency] ?? '').trim().toUpperCase();
    const currency = inferCurrencyFromTicker(ticker, currencyRaw || undefined);

    const lastPrice = Math.abs(parseNumericCell(row[colLastPrice])) || undefined;
    const marketValue = Math.abs(parseNumericCell(row[colMarketVal])) || undefined;
    const totalReturnRaw = String(row[colTotalRet] ?? '').trim();
    const totalReturn = totalReturnRaw ? parseNumericCell(totalReturnRaw) : undefined;
    const retPctRaw = String(row[colRetPct] ?? '').trim();
    const returnPercent = retPctRaw ? parseNumericCell(retPctRaw) : undefined;
    const source = String(row[colSource] ?? '').trim() || undefined;
    const rawUserTarget = colUserTarget >= 0 ? String(row[colUserTarget] ?? '').trim() : '';
    const parsedUserTarget = rawUserTarget ? parseNumericCell(rawUserTarget) : NaN;
    const userTargetPrice =
      rawUserTarget && Number.isFinite(parsedUserTarget) && parsedUserTarget >= 0
        ? Number(parsedUserTarget.toFixed(2))
        : null;

    records.push({
      rowIndex: i + 1,
      stockName,
      ticker,
      shares,
      avgCost,
      currency,
      costBasis,
      lastPrice,
      marketValue,
      totalReturn,
      returnPercent,
      source,
      userTargetPrice,
    });
  }

  return { records, tab };
}

function buildHoldingRowValues(h: Omit<SheetHoldingRecord, 'rowIndex'>): (string | number)[] {
  const ticker = h.ticker.trim().toUpperCase();
  const stockName = resolveCanonicalStockName(ticker, { candidateName: h.stockName }) || h.stockName || ticker;
  const lastPrice =
    typeof h.lastPrice === 'number' && Number.isFinite(h.lastPrice) && h.lastPrice > 0
      ? Number(h.lastPrice.toFixed(2))
      : '';
  const marketValue =
    typeof h.marketValue === 'number' && Number.isFinite(h.marketValue)
      ? Number(h.marketValue.toFixed(2))
      : '';
  const totalReturn =
    typeof h.totalReturn === 'number' && Number.isFinite(h.totalReturn)
      ? Number(h.totalReturn.toFixed(2))
      : '';
  const returnPercent =
    typeof h.returnPercent === 'number' && Number.isFinite(h.returnPercent)
      ? Number(h.returnPercent.toFixed(2))
      : '';

  const userTargetPrice =
    typeof h.userTargetPrice === 'number' && Number.isFinite(h.userTargetPrice) && h.userTargetPrice >= 0
      ? Number(h.userTargetPrice.toFixed(2))
      : '';

  return [
    stockName,
    ticker,
    Number(h.shares.toFixed(4)),
    Number(h.avgCost.toFixed(4)),
    (h.currency || inferCurrencyFromTicker(ticker)).toUpperCase(),
    Number(h.costBasis.toFixed(2)),
    lastPrice,
    marketValue,
    totalReturn,
    returnPercent,
    h.source || 'Trades Ledger',
    userTargetPrice,
  ];
}

export async function writeHoldingsToSheet(
  accessToken: string,
  spreadsheetId: string,
  tabName: string,
  rows: Array<Omit<SheetHoldingRecord, 'rowIndex'>>
): Promise<void> {
  const lastCol = colIndexToLetter(HOLDINGS_HEADERS.length - 1);
  const clearRange = `${escapeTabName(tabName)}!A2:${lastCol}2000`;

  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(clearRange)}:clear`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({}),
    }
  );

  if (rows.length === 0) return;

  const sorted = [...rows].sort((a, b) => (b.marketValue ?? b.costBasis) - (a.marketValue ?? a.costBasis));
  const writeRange = `${escapeTabName(tabName)}!A2:${lastCol}${sorted.length + 1}`;
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(writeRange)}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        range: writeRange,
        majorDimension: 'ROWS',
        values: sorted.map(buildHoldingRowValues),
      }),
    }
  );
}

export async function updateHoldingUserTargetInSheet(
  accessToken: string,
  spreadsheetId: string,
  tabName: string,
  rowIndex: number,
  userTargetPrice: number | null
): Promise<void> {
  const headerRange = `${escapeTabName(tabName)}!A1:M1`;
  const headerRes = await googleFetch<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(headerRange)}`,
    accessToken
  );
  const headerRow = (headerRes.values?.[0] || []).map((h) => String(h || '').trim().toLowerCase());
  let colIdx = headerRow.findIndex(
    (h) =>
      !h.includes('analyst') &&
      (h === 'user target' ||
        h === 'user target price' ||
        h === 'usertargetprice' ||
        h === 'target price' ||
        h === 'my target')
  );
  if (colIdx === -1) {
    colIdx = HOLDINGS_HEADERS.length - 1;
  }

  const colLetter = colIndexToLetter(colIdx);
  const cellRange = `${escapeTabName(tabName)}!${colLetter}${rowIndex}`;
  const formattedVal =
    typeof userTargetPrice === 'number' && Number.isFinite(userTargetPrice) && userTargetPrice >= 0
      ? Number(userTargetPrice.toFixed(2))
      : '';

  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(cellRange)}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        range: cellRange,
        majorDimension: 'ROWS',
        values: [[formattedVal]],
      }),
    }
  );
}
