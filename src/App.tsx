import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from './services/auth';
import {
  ArrowLeftRight,
  Bell,
  Briefcase,
  Clock,
  DollarSign,
  Eye,
  FilePlus2,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  PieChart,
  Plus,
  RefreshCw,
  Sun,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  AlertEvent,
  AssetCategory,
  AvanzaCourtageClass,
  ColumnMapping,
  ConfirmDialogState,
  ConnectedSheet,
  DividendRecord,
  FundHolding,
  FundRecord,
  Holding,
  MarketQuote,
  NavSection,
  PriceAlertRule,
  SheetHoldingRecord,
  SheetTabInfo,
  Trade,
  WatchlistAssetType,
  WatchlistItem,
} from './types/portfolio';
import { clearAccessToken, googleSignIn, initAuth, logout, requestSilentToken } from './services/auth';
import {
  DEFAULT_COLUMN_MAP,
  DEFAULT_HEADERS,
  DIVIDEND_TAB_NAME,
  HOLDINGS_TAB_NAME,
  WATCHLIST_TAB_NAME,
  appendDividendsBatchToSheet,
  appendFundToSheet,
  appendTradeToSheet,
  appendWatchlistItemToSheet,
  appendWatchlistItemsBatchToSheet,
  createPortfolioSpreadsheet,
  deleteDividendFromSheet,
  deleteFundFromSheet,
  deleteTradeFromSheet,
  deleteWatchlistItemFromSheet,
  ensureDividendsTab,
  ensureFundTab,
  ensureHoldingsTab,
  ensureTradeMetricColumns,
  ensureWatchlistTab,
  getDefaultFundTabName,
  getSpreadsheetMetadata,
  readDividendsFromSheet,
  readFundsFromSheet,
  readHoldingsFromSheet,
  readTradesFromSheet,
  readWatchlistFromSheet,
  updateFundInSheet,
  updateHoldingUserTargetInSheet,
  updateTradeInSheet,
  updateWatchlistItemInSheet,
  writeHoldingsToSheet,
} from './services/googleSheets';
import { fetchFxRates, fetchMarketQuotes, searchMarketTickers } from './services/marketApi';
import { inferCurrencyFromTicker, resolveSecurityCurrency } from './utils/avanzaFees';
import {
  looksLikeTicker,
  registerCanonicalStockName,
  resolveAliasTicker,
  resolveCanonicalStockName,
  resolveTickerFromName,
} from './utils/stockNameResolver';
import {
  BrowserNotificationPermission,
  getNotificationPermission,
  playAlertChime,
  requestNotificationPermission,
  sendBrowserNotification,
} from './services/notifications';
import {
  buildUpdatedSheetHoldings,
  computePortfolio,
  computePortfolioWithHoldingsTab,
  formatCurrency,
  formatPercent,
  formatTimeShort,
} from './utils/portfolioMath';
import { AuthGateway } from './components/AuthGateway';
import { ConfirmModal } from './components/ConfirmModal';
import { SheetSelectorView } from './components/SheetSelectorView';
import { OverviewSection } from './components/OverviewSection';
import { HoldingsView } from './components/HoldingsView';
import { HoldingsAnalysisView } from './components/HoldingsAnalysisView';
import { WatchlistView } from './components/WatchlistView';
import { MarketTrendsView } from './components/MarketTrendsView';
import { TransactionsView } from './components/TransactionsView';
import { DividendHistoryView } from './components/DividendHistoryView';
import { AlertsView } from './components/AlertsView';
import { computeFundPortfolio, convertAmount } from './utils/fundMath';
import { FundTradeModal } from './components/FundTradeModal';
import { TradeModal } from './components/TradeModal';
import { CreateSheetModal } from './components/CreateSheetModal';
import { BENCHMARK_SYMBOLS } from './constants/benchmarks';

const ALERT_COOLDOWN_MS = 15 * 60 * 1000;

const STORAGE_THEME_KEY = 'meridian_theme';
const STORAGE_SHEET_KEY = 'meridian_last_sheet';
const STORAGE_ALERT_RULES_KEY = 'meridian_alert_rules';
const STORAGE_ALERT_PREFS_KEY = 'meridian_alert_prefs';
const STORAGE_WATCHLIST_KEY = 'meridian_watchlist_v1';
const STORAGE_HOLDING_TARGETS_KEY = 'meridian_holding_user_targets_v1';

const NAV_ITEMS: { id: NavSection; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'holdings', label: 'Holdings', icon: Briefcase },
  { id: 'analysis', label: 'Holdings Analysis', icon: PieChart },
  { id: 'watchlist', label: 'Watchlist', icon: Eye },
  { id: 'trends', label: 'Market Trends', icon: TrendingUp },
  { id: 'transactions', label: 'Transactions', icon: ArrowLeftRight },
  { id: 'dividends', label: 'Dividend History', icon: DollarSign },
  { id: 'alerts', label: 'Price Alerts', icon: Bell },
  { id: 'sheet', label: 'Google Sheet', icon: FileSpreadsheet },
];

interface ToastMessage {
  id: string;
  title: string;
  body: string;
  tone: 'info' | 'gain' | 'loss';
}

export default function App() {
  // Theme state (Light / Dark)
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_THEME_KEY);
      return saved ? saved === 'dark' : true;
    } catch {
      return true;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(STORAGE_THEME_KEY, darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  // Auth state (strict in-memory accessToken)
  const [user, setUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [tokenExpiresAt, setTokenExpiresAt] = useState<number | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [inactivityLoggedOut, setInactivityLoggedOut] = useState(false);
  const [sessionWarningDeadline, setSessionWarningDeadline] = useState<number | null>(null);
  const [sessionSecondsLeft, setSessionSecondsLeft] = useState<number>(300);
  const [renewingSession, setRenewingSession] = useState(false);
  const [sessionRenewError, setSessionRenewError] = useState<string | null>(null);

  // Navigation & UI chrome
  const [activeNav, setActiveNav] = useState<NavSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmDialogState | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Connected Google Sheet & Ledger state
  const [connectedSheet, setConnectedSheet] = useState<ConnectedSheet | null>(null);
  const [trades, setTrades] = useState<Trade[]>([]);
  const [dividends, setDividends] = useState<DividendRecord[]>([]);
  const [dividendTab, setDividendTab] = useState<SheetTabInfo | null>(null);
  const hasDividendsTab = Boolean(dividendTab);

  // Mutual Funds & ETFs ledger state
  const [mutualFunds, setMutualFunds] = useState<FundRecord[]>([]);
  const [mutualFundsTab, setMutualFundsTab] = useState<SheetTabInfo | null>(null);
  const [etfs, setEtfs] = useState<FundRecord[]>([]);
  const [etfsTab, setEtfsTab] = useState<SheetTabInfo | null>(null);
  const [sheetWatchlist, setSheetWatchlist] = useState<WatchlistItem[]>([]);
  const [watchlistTab, setWatchlistTab] = useState<SheetTabInfo | null>(null);
  const watchlistAutoSyncKeyRef = useRef<string>('');
  const [sheetHoldings, setSheetHoldings] = useState<SheetHoldingRecord[]>([]);
  const [holdingsTab, setHoldingsTab] = useState<SheetTabInfo | null>(null);
  const [syncingHoldingsTab, setSyncingHoldingsTab] = useState(false);
  const holdingsAutoInitKeyRef = useRef<string>('');

  const [columnMap, setColumnMap] = useState<ColumnMapping>(DEFAULT_COLUMN_MAP);
  const [sheetIsEmpty, setSheetIsEmpty] = useState(false);
  const [hasRecognizedHeaders, setHasRecognizedHeaders] = useState(true);
  const [loadingSheet, setLoadingSheet] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [avanzaClass, setAvanzaClass] = useState<AvanzaCourtageClass>('MINI');

  // Trade & Create Sheet modal state
  const [tradeModalOpen, setTradeModalOpen] = useState(false);
  const [editingTrade, setEditingTrade] = useState<Trade | null>(null);
  const [defaultTradeTicker, setDefaultTradeTicker] = useState('');
  const [createSheetModalOpen, setCreateSheetModalOpen] = useState(false);

  // Mutual Fund / ETF Trade modal state
  const [fundModalOpen, setFundModalOpen] = useState(false);
  const [fundModalCategory, setFundModalCategory] = useState<AssetCategory>('MUTUAL_FUND');
  const [editingFundRecord, setEditingFundRecord] = useState<FundRecord | null>(null);
  const [defaultFundTicker, setDefaultFundTicker] = useState('');

  // Market data & real-time polling state
  const [quotes, setQuotes] = useState<Record<string, MarketQuote>>({});
  const [fxRatesToSek, setFxRatesToSek] = useState<Record<string, number>>({ SEK: 1 });
  const [loadingQuotes, setLoadingQuotes] = useState(false);
  const [lastQuoteAt, setLastQuoteAt] = useState<number | null>(null);
  const [pollIntervalSec, setPollIntervalSec] = useState<number>(0);
  const [selectedTrendSymbol, setSelectedTrendSymbol] = useState<string>('^GSPC');
  const [inspectToken, setInspectToken] = useState<number>(0);

  // Automated Push Notifications & Price Alert state
  const [notifPermission, setNotifPermission] = useState<BrowserNotificationPermission>(() =>
    getNotificationPermission()
  );
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_ALERT_PREFS_KEY);
      if (raw) return JSON.parse(raw).soundEnabled !== false;
    } catch {}
    return true;
  });
  const [globalMoveEnabled, setGlobalMoveEnabled] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_ALERT_PREFS_KEY);
      if (raw) return JSON.parse(raw).globalMoveEnabled !== false;
    } catch {}
    return true;
  });
  const [globalMoveThreshold, setGlobalMoveThreshold] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_ALERT_PREFS_KEY);
      if (raw) {
        const parsed = Number(JSON.parse(raw).globalMoveThreshold);
        if (parsed > 0) return parsed;
      }
    } catch {}
    return 3;
  });
  const [alertRules, setAlertRules] = useState<PriceAlertRule[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_ALERT_RULES_KEY);
      if (raw) return JSON.parse(raw) as PriceAlertRule[];
    } catch {}
    return [];
  });
  const [watchlistItems, setWatchlistItems] = useState<WatchlistItem[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_WATCHLIST_KEY);
      if (raw) return JSON.parse(raw) as WatchlistItem[];
    } catch {}
    return [];
  });
  const [localHoldingTargets, setLocalHoldingTargets] = useState<Record<string, number | null>>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_HOLDING_TARGETS_KEY);
      if (raw) return JSON.parse(raw) as Record<string, number | null>;
    } catch {}
    return {};
  });
  const [alertEvents, setAlertEvents] = useState<AlertEvent[]>([]);
  const [alertPrefillTicker, setAlertPrefillTicker] = useState<string>('');

  const cooldownMapRef = useRef<Map<string, number>>(new Map());

  const pushToast = useCallback((title: string, body: string, tone: ToastMessage['tone'] = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [{ id, title, body, tone }, ...prev].slice(0, 4));
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 6000);
  }, []);

  // Persist non-sensitive alert prefs, rules, and watchlist
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_ALERT_PREFS_KEY,
        JSON.stringify({ soundEnabled, globalMoveEnabled, globalMoveThreshold })
      );
    } catch {}
  }, [soundEnabled, globalMoveEnabled, globalMoveThreshold]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_ALERT_RULES_KEY, JSON.stringify(alertRules));
    } catch {}
  }, [alertRules]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_WATCHLIST_KEY, JSON.stringify(watchlistItems));
    } catch {}
  }, [watchlistItems]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_HOLDING_TARGETS_KEY, JSON.stringify(localHoldingTargets));
    } catch {}
  }, [localHoldingTargets]);

  const holdingUserTargets = useMemo(() => {
    const map: Record<string, number | null> = {};
    const activeWatchlist = connectedSheet && watchlistTab ? sheetWatchlist : watchlistItems;
    for (const item of activeWatchlist) {
      if (typeof item.userTargetPrice === 'number' && Number.isFinite(item.userTargetPrice)) {
        map[item.ticker.toUpperCase()] = item.userTargetPrice;
      }
    }
    for (const [k, v] of Object.entries(localHoldingTargets)) {
      if (v === null) {
        map[k.toUpperCase()] = null;
      } else if (typeof v === 'number' && Number.isFinite(v)) {
        map[k.toUpperCase()] = v;
      }
    }
    for (const row of sheetHoldings) {
      if (typeof row.userTargetPrice === 'number' && Number.isFinite(row.userTargetPrice)) {
        map[row.ticker.toUpperCase()] = row.userTargetPrice;
      }
    }
    return map;
  }, [connectedSheet, watchlistTab, sheetWatchlist, watchlistItems, localHoldingTargets, sheetHoldings]);

  // Auth initialization
  useEffect(() => {
    const unsub = initAuth(
      (authedUser, token, expiresAt) => {
        setUser(authedUser);
        setAccessToken(token);
        setTokenExpiresAt(expiresAt);
        setSessionExpired(false);
        setInactivityLoggedOut(false);
        setSessionWarningDeadline(null);
        setAuthReady(true);
      },
      () => {
        setAccessToken(null);
        setTokenExpiresAt(null);
        setSessionWarningDeadline(null);
        setAuthReady(true);
      }
    );
    return () => unsub();
  }, []);

  const handleAuthExpired = useCallback(() => {
    clearAccessToken();
    setAccessToken(null);
    setTokenExpiresAt(null);
    setSessionWarningDeadline(null);
    setInactivityLoggedOut(false);
    setSessionExpired(true);
  }, []);

  const handleInactivityLogout = useCallback(async () => {
    await logout();
    setUser(null);
    setAccessToken(null);
    setTokenExpiresAt(null);
    setSessionWarningDeadline(null);
    setSessionRenewError(null);
    setRenewingSession(false);
    setConnectedSheet(null);
    setTrades([]);
    setSheetHoldings([]);
    setHoldingsTab(null);
    holdingsAutoInitKeyRef.current = '';
    setInactivityLoggedOut(true);
    setSessionExpired(true);
  }, []);

  const handleKeepSessionActive = useCallback(async () => {
    setRenewingSession(true);
    setSessionRenewError(null);
    try {
      const silent = await requestSilentToken();
      if (silent) {
        setUser(silent.user);
        setAccessToken(silent.accessToken);
        setTokenExpiresAt(silent.expiresAt);
        setSessionWarningDeadline(null);
        setSessionExpired(false);
        setInactivityLoggedOut(false);
        pushToast('Session Extended', 'Your Google session has been kept active.', 'info');
        return;
      }

      const interactive = await googleSignIn();
      setUser(interactive.user);
      setAccessToken(interactive.accessToken);
      setTokenExpiresAt(interactive.expiresAt);
      setSessionWarningDeadline(null);
      setSessionExpired(false);
      setInactivityLoggedOut(false);
      pushToast('Session Extended', 'Your Google session has been refreshed.', 'info');
    } catch (err: any) {
      setSessionRenewError(
        err?.message || 'Unable to refresh Google session right now. Please try again or sign in.'
      );
    } finally {
      setRenewingSession(false);
    }
  }, [pushToast]);

  // Monitor Google OAuth token expiration: warn 5 minutes before expiry and auto-logout if no response within 5 mins
  useEffect(() => {
    if (!accessToken || !tokenExpiresAt) return;

    const WARNING_WINDOW_MS = 5 * 60 * 1000;

    const checkExpiry = () => {
      const now = Date.now();
      if (sessionWarningDeadline !== null) {
        const remainingMs = sessionWarningDeadline - now;
        const left = Math.max(0, Math.ceil(remainingMs / 1000));
        setSessionSecondsLeft(left);
        if (remainingMs <= 0) {
          void handleInactivityLogout();
        }
        return;
      }

      const msUntilExpiry = tokenExpiresAt - now;
      if (msUntilExpiry <= 0) {
        void handleInactivityLogout();
        return;
      }
      if (msUntilExpiry <= WARNING_WINDOW_MS) {
        const deadline = now + Math.min(WARNING_WINDOW_MS, msUntilExpiry);
        setSessionWarningDeadline(deadline);
        setSessionSecondsLeft(Math.max(1, Math.ceil((deadline - now) / 1000)));
        setSessionRenewError(null);
      }
    };

    checkExpiry();
    const timerId = window.setInterval(checkExpiry, 1000);
    return () => window.clearInterval(timerId);
  }, [accessToken, tokenExpiresAt, sessionWarningDeadline, handleInactivityLogout]);

  // Load trades, holdings, dividends, funds, and watchlist from Google Sheet
  const loadTrades = useCallback(
    async (token: string, sheet: ConnectedSheet) => {
      setLoadingSheet(true);
      setSheetError(null);
      try {
        const [tradeRes, divRes, mfRes, etfRes, wlRes, holdingsRes] = await Promise.all([
          readTradesFromSheet(token, sheet.spreadsheetId, sheet.tabName),
          readDividendsFromSheet(token, sheet.spreadsheetId, sheet.tabs),
          readFundsFromSheet(token, sheet.spreadsheetId, sheet.tabs, 'MUTUAL_FUND'),
          readFundsFromSheet(token, sheet.spreadsheetId, sheet.tabs, 'ETF'),
          readWatchlistFromSheet(token, sheet.spreadsheetId, sheet.tabs),
          readHoldingsFromSheet(token, sheet.spreadsheetId, sheet.tabs),
        ]);
        let resolvedTrades = tradeRes.trades;
        let resolvedSheetHoldings = holdingsRes.records;
        const unresolvedNameHints = new Map<string, string>();
        for (const t of resolvedTrades) {
          if (!looksLikeTicker(t.ticker) && (t.stockName || t.ticker)) {
            const key = t.stockName || t.ticker;
            if (!unresolvedNameHints.has(key)) {
              unresolvedNameHints.set(key, t.currency ? t.currency.trim().toUpperCase() : '');
            }
          }
        }
        for (const h of resolvedSheetHoldings) {
          if (!looksLikeTicker(h.ticker) && (h.stockName || h.ticker)) {
            const key = h.stockName || h.ticker;
            if (!unresolvedNameHints.has(key)) {
              unresolvedNameHints.set(key, h.currency ? h.currency.trim().toUpperCase() : '');
            }
          }
        }
        const unresolvedNames = Array.from(unresolvedNameHints.keys());
        if (unresolvedNames.length > 0) {
          const searchEntries = await Promise.all(
            unresolvedNames.map(async (name) => {
              const alias = resolveAliasTicker(name);
              if (alias) return [name, alias] as const;
              const hits = await searchMarketTickers(name).catch(() => []);
              const expectedCur = unresolvedNameHints.get(name);
              const currencyMatched =
                expectedCur
                  ? hits.find(
                      (h) =>
                        (h.type === 'EQUITY' || h.type === 'ETF') &&
                        inferCurrencyFromTicker(h.symbol) === expectedCur
                    ) ||
                    hits.find((h) => inferCurrencyFromTicker(h.symbol) === expectedCur)
                  : undefined;
              const best =
                currencyMatched ||
                hits.find((h) => h.type === 'EQUITY' || h.type === 'ETF') ||
                hits[0];
              return best ? ([name, best.symbol.toUpperCase()] as const) : null;
            })
          );
          const resolvedMap = new Map<string, string>();
          searchEntries.forEach((entry) => {
            if (entry) {
              const [name, sym] = entry;
              resolvedMap.set(name, sym);
              registerCanonicalStockName(sym, name);
            }
          });
          if (resolvedMap.size > 0) {
            resolvedTrades = resolvedTrades.map((t) => {
              const key = t.stockName || t.ticker;
              if (!looksLikeTicker(t.ticker) && key && resolvedMap.has(key)) {
                return { ...t, ticker: resolvedMap.get(key)! };
              }
              return t;
            });
            resolvedSheetHoldings = resolvedSheetHoldings.map((h) => {
              const key = h.stockName || h.ticker;
              if (!looksLikeTicker(h.ticker) && key && resolvedMap.has(key)) {
                return { ...h, ticker: resolvedMap.get(key)! };
              }
              return h;
            });
          }
        }

        setTrades(resolvedTrades);
        setColumnMap(tradeRes.columnMap);
        setSheetIsEmpty(tradeRes.isEmpty);
        setHasRecognizedHeaders(tradeRes.hasRecognizedHeaders);

        setDividends(divRes.dividends);
        setDividendTab(divRes.dividendTab);

        setMutualFunds(mfRes.records);
        setMutualFundsTab(mfRes.tab);

        setEtfs(etfRes.records);
        setEtfsTab(etfRes.tab);

        setSheetWatchlist(wlRes.items);
        setWatchlistTab(wlRes.tab);

        setSheetHoldings(resolvedSheetHoldings);
        setHoldingsTab(holdingsRes.tab);
      } catch (err: any) {
        if (err?.name === 'AuthExpiredError') {
          handleAuthExpired();
          return;
        }
        setSheetError(err?.message || 'Unable to read transactions from the connected Google Sheet.');
      } finally {
        setLoadingSheet(false);
      }
    },
    [handleAuthExpired]
  );

  const handleEnsureDividendsTab = async () => {
    if (!accessToken || !connectedSheet) return;
    try {
      await ensureDividendsTab(accessToken, connectedSheet.spreadsheetId, connectedSheet.tabs);
      const meta = await getSpreadsheetMetadata(accessToken, connectedSheet.spreadsheetId);
      setConnectedSheet((prev) => (prev ? { ...prev, tabs: meta.tabs } : prev));
      await loadTrades(accessToken, connectedSheet);
      pushToast('Dividends Tab Ready', `Created or connected "${DIVIDEND_TAB_NAME}" tab.`, 'info');
    } catch (err: any) {
      if (err?.name === 'AuthExpiredError') {
        handleAuthExpired();
        return;
      }
      pushToast('Error', err?.message || 'Failed to create Dividends tab.', 'loss');
    }
  };

  const handleAutoSyncDividends = useCallback(
    async (records: Array<Omit<DividendRecord, 'rowIndex'>>) => {
      if (!accessToken || !connectedSheet || records.length === 0) return;
      let targetTabName = dividendTab?.title || DIVIDEND_TAB_NAME;
      if (!dividendTab) {
        const ensured = await ensureDividendsTab(accessToken, connectedSheet.spreadsheetId, connectedSheet.tabs);
        const meta = await getSpreadsheetMetadata(accessToken, connectedSheet.spreadsheetId);
        setConnectedSheet((prev) => (prev ? { ...prev, tabs: meta.tabs } : prev));
        targetTabName = ensured.tab.title || DIVIDEND_TAB_NAME;
      }
      try {
        await appendDividendsBatchToSheet(accessToken, connectedSheet.spreadsheetId, targetTabName, records);
        await loadTrades(accessToken, connectedSheet);
        pushToast(
          'Dividends Auto-Synced',
          `Recorded ${records.length} historical dividend payout${records.length === 1 ? '' : 's'} in "${targetTabName}".`,
          'gain'
        );
      } catch (err: any) {
        if (err?.name === 'AuthExpiredError') {
          handleAuthExpired();
          return;
        }
        pushToast('Failed to Sync Dividends', err?.message || 'Google Sheets API error.', 'loss');
        throw err;
      }
    },
    [accessToken, connectedSheet, dividendTab, loadTrades, pushToast, handleAuthExpired]
  );

  // Auto-ensure the "Watchlist" tab exists and migrate any local watchlist items into the sheet
  useEffect(() => {
    if (!accessToken || !connectedSheet || loadingSheet) return;
    if (activeNav !== 'watchlist' && watchlistItems.length === 0) return;

    const syncKey = `${connectedSheet.spreadsheetId}:${watchlistTab?.sheetId ?? 'none'}:${watchlistItems.length}`;
    if (watchlistAutoSyncKeyRef.current === syncKey) return;
    if (watchlistTab && watchlistItems.length === 0) {
      watchlistAutoSyncKeyRef.current = syncKey;
      return;
    }

    watchlistAutoSyncKeyRef.current = syncKey;
    let cancelled = false;

    const syncWatchlistToSheet = async () => {
      try {
        const ensured = await ensureWatchlistTab(
          accessToken,
          connectedSheet.spreadsheetId,
          connectedSheet.tabs
        );
        if (cancelled) return;

        const existingRes = await readWatchlistFromSheet(
          accessToken,
          connectedSheet.spreadsheetId,
          ensured.tabs
        );
        if (cancelled) return;

        const existingTickers = new Set(existingRes.items.map((w) => w.ticker.toUpperCase()));
        const toMigrate = watchlistItems
          .filter((w) => !existingTickers.has(w.ticker.toUpperCase()))
          .map(({ id: _id, rowIndex: _r, ...rest }) => rest);

        if (toMigrate.length > 0) {
          await appendWatchlistItemsBatchToSheet(
            accessToken,
            connectedSheet.spreadsheetId,
            ensured.tab.title,
            toMigrate
          );
          if (cancelled) return;
        }

        if (watchlistItems.length > 0) {
          setWatchlistItems([]);
        }

        const finalRes =
          toMigrate.length > 0
            ? await readWatchlistFromSheet(accessToken, connectedSheet.spreadsheetId, ensured.tabs)
            : existingRes;
        if (cancelled) return;

        setConnectedSheet((prev) => (prev ? { ...prev, tabs: ensured.tabs } : prev));
        setWatchlistTab(ensured.tab);
        setSheetWatchlist(finalRes.items);

        if (ensured.created || toMigrate.length > 0) {
          pushToast(
            'Watchlist Synced to Google Sheet',
            toMigrate.length > 0
              ? `Saved ${toMigrate.length} watchlist ${toMigrate.length === 1 ? 'item' : 'items'} to "${ensured.tab.title}".`
              : `Created "${ensured.tab.title}" tab in "${connectedSheet.title}".`,
            'gain'
          );
        }
      } catch (err: any) {
        if (err?.name === 'AuthExpiredError') {
          handleAuthExpired();
          return;
        }
        watchlistAutoSyncKeyRef.current = '';
        if (!cancelled) {
          const msg = err?.message || 'Unable to sync Watchlist tab with Google Sheets.';
          setSheetError(msg);
          pushToast('Watchlist Sync Failed', msg, 'loss');
        }
      }
    };

    void syncWatchlistToSheet();
    return () => {
      cancelled = true;
    };
  }, [accessToken, connectedSheet, activeNav, watchlistTab, watchlistItems, loadingSheet, handleAuthExpired, pushToast]);

  // Auto-ensure the "Holdings" tab exists in Google Sheets and populate from Trades when empty
  useEffect(() => {
    if (!accessToken || !connectedSheet || loadingSheet) return;
    if (holdingsTab && (sheetHoldings.length > 0 || trades.length === 0)) {
      holdingsAutoInitKeyRef.current = `${connectedSheet.spreadsheetId}:${holdingsTab.sheetId}:${sheetHoldings.length}:${trades.length}`;
      return;
    }

    const syncKey = `${connectedSheet.spreadsheetId}:${holdingsTab?.sheetId ?? 'none'}:${sheetHoldings.length}:${trades.length}`;
    if (holdingsAutoInitKeyRef.current === syncKey) return;
    holdingsAutoInitKeyRef.current = syncKey;

    let cancelled = false;

    const initHoldingsTab = async () => {
      try {
        const ensured = await ensureHoldingsTab(
          accessToken,
          connectedSheet.spreadsheetId,
          connectedSheet.tabs
        );
        if (cancelled) return;

        const existingRes = await readHoldingsFromSheet(
          accessToken,
          connectedSheet.spreadsheetId,
          ensured.tabs
        );
        if (cancelled) return;

        let finalRecords = existingRes.records;
        let populated = false;

        if (finalRecords.length === 0 && trades.length > 0) {
          const initialRows = buildUpdatedSheetHoldings({
            mode: 'init',
            prevTrades: [],
            nextTrades: trades,
            prevSheetHoldings: [],
            quotes,
            avanzaClass,
            fxRatesToSek,
            userTargets: holdingUserTargets,
          });
          if (initialRows.length > 0) {
            await writeHoldingsToSheet(
              accessToken,
              connectedSheet.spreadsheetId,
              ensured.tab.title,
              initialRows
            );
            if (cancelled) return;
            const reread = await readHoldingsFromSheet(
              accessToken,
              connectedSheet.spreadsheetId,
              ensured.tabs
            );
            if (cancelled) return;
            finalRecords = reread.records;
            populated = true;
          }
        }

        setConnectedSheet((prev) => (prev ? { ...prev, tabs: ensured.tabs } : prev));
        setHoldingsTab(ensured.tab);
        setSheetHoldings(finalRecords);

        if (ensured.created || populated) {
          pushToast(
            'Holdings Tab Ready',
            populated
              ? `Saved ${finalRecords.length} open position${finalRecords.length === 1 ? '' : 's'} into "${ensured.tab.title}".`
              : `Created "${ensured.tab.title}" tab in "${connectedSheet.title}".`,
            'gain'
          );
        }
      } catch (err: any) {
        if (err?.name === 'AuthExpiredError') {
          handleAuthExpired();
          return;
        }
        holdingsAutoInitKeyRef.current = '';
      }
    };

    void initHoldingsTab();
    return () => {
      cancelled = true;
    };
  }, [
    accessToken,
    connectedSheet,
    holdingsTab,
    sheetHoldings.length,
    trades,
    loadingSheet,
    quotes,
    avanzaClass,
    fxRatesToSek,
    handleAuthExpired,
    pushToast,
  ]);

  const handleDeleteDividend = async (dividend: DividendRecord) => {
    if (!accessToken || !connectedSheet || !dividendTab) return;
    try {
      await deleteDividendFromSheet(accessToken, connectedSheet.spreadsheetId, dividendTab.sheetId, dividend.rowIndex);
      await loadTrades(accessToken, connectedSheet);
      pushToast('Dividend Deleted', `Removed ${dividend.ticker} dividend record (#${dividend.rowIndex}).`, 'info');
    } catch (err: any) {
      if (err?.name === 'AuthExpiredError') {
        handleAuthExpired();
        return;
      }
      pushToast('Failed to Delete Dividend', err?.message || 'Google Sheets API error.', 'loss');
    }
  };

  // Auto-reconnect last used spreadsheet after login
  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;

    const restoreLastSheet = async () => {
      try {
        const raw = localStorage.getItem(STORAGE_SHEET_KEY);
        if (!raw) {
          setActiveNav('sheet');
          return;
        }
        const saved = JSON.parse(raw) as { spreadsheetId?: string; tabName?: string };
        if (!saved?.spreadsheetId) {
          setActiveNav('sheet');
          return;
        }
        const meta = await getSpreadsheetMetadata(accessToken, saved.spreadsheetId);
        if (cancelled) return;
        const matchedTab =
          meta.tabs.find((t) => t.title === saved.tabName) ||
          meta.tabs.find((t) => /trade|portfolio|stock/i.test(t.title)) ||
          meta.tabs[0];

        if (!matchedTab) {
          setActiveNav('sheet');
          return;
        }
        const sheetObj: ConnectedSheet = {
          spreadsheetId: meta.spreadsheetId,
          title: meta.title,
          url: meta.url,
          tabName: matchedTab.title,
          sheetId: matchedTab.sheetId,
          tabs: meta.tabs,
        };
        setConnectedSheet(sheetObj);
        await loadTrades(accessToken, sheetObj);
      } catch (err: any) {
        if (err?.name === 'AuthExpiredError') {
          handleAuthExpired();
          return;
        }
        if (!cancelled) {
          setActiveNav('sheet');
        }
      }
    };

    restoreLastSheet();
    return () => {
      cancelled = true;
    };
  }, [accessToken]);

  // Refresh live FX rates (to SEK base) for all active portfolio currencies
  const fxCurrenciesKey = useMemo(() => {
    const set = new Set<string>([
      'USD',
      'EUR',
      'INR',
      'GBP',
      'NOK',
      'DKK',
      'CAD',
      'CHF',
      'JPY',
      'HKD',
      'SGD',
      'AUD',
    ]);
    trades.forEach((t) => {
      if (t.currency) set.add(t.currency.toUpperCase());
      if (t.ticker) {
        const inferred = inferCurrencyFromTicker(t.ticker);
        if (inferred) set.add(inferred);
      }
    });
    sheetHoldings.forEach((h) => {
      if (h.currency) set.add(h.currency.toUpperCase());
      if (h.ticker) {
        const inferred = inferCurrencyFromTicker(h.ticker);
        if (inferred) set.add(inferred);
      }
    });
    mutualFunds.forEach((r) => {
      if (r.currency) set.add(r.currency.toUpperCase());
    });
    etfs.forEach((r) => {
      if (r.currency) set.add(r.currency.toUpperCase());
    });
    Object.values(quotes).forEach((q) => {
      if (q && !q.isFallback && q.currency) set.add(q.currency.toUpperCase());
    });
    return Array.from(set).sort().join(',');
  }, [trades, sheetHoldings, mutualFunds, etfs, quotes]);

  useEffect(() => {
    let active = true;
    const currencies = fxCurrenciesKey.split(',').filter(Boolean);
    const loadFx = async () => {
      try {
        const rates = await fetchFxRates(currencies);
        if (active && rates && Object.keys(rates).length > 0) {
          setFxRatesToSek(rates);
        }
      } catch {
        // Keep prior FX rates if transient failure occurs
      }
    };
    void loadFx();
    const timer = window.setInterval(() => {
      void loadFx();
    }, 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [fxCurrenciesKey]);

  // Compute holdings & portfolio summary using Google Sheets Holdings tab (supporting pre-existing holdings) + dividends + courtage
  const { holdings, summary } = useMemo(
    () =>
      sheetHoldings.length > 0
        ? computePortfolioWithHoldingsTab(
            trades,
            sheetHoldings,
            quotes,
            avanzaClass,
            fxRatesToSek,
            dividends
          )
        : computePortfolio(trades, quotes, avanzaClass, fxRatesToSek, dividends),
    [trades, sheetHoldings, quotes, avanzaClass, fxRatesToSek, dividends]
  );

  // Compute Mutual Fund & ETF holdings and summaries
  const { holdings: mutualFundHoldings, summary: mutualFundSummary } = useMemo(
    () => computeFundPortfolio(mutualFunds, quotes, fxRatesToSek),
    [mutualFunds, quotes, fxRatesToSek]
  );

  const { holdings: etfHoldings, summary: etfSummary } = useMemo(
    () => computeFundPortfolio(etfs, quotes, fxRatesToSek),
    [etfs, quotes, fxRatesToSek]
  );

  // Unified trades & holdings (Stocks + Mutual Funds + ETFs) so chart markers work for every asset class
  const allTradesForCharts = useMemo<Trade[]>(() => {
    const mapFund = (r: FundRecord): Trade => ({
      rowIndex: r.rowIndex,
      date: r.date,
      ticker: r.ticker,
      stockName: r.name,
      type: r.type,
      shares: r.units,
      price: r.price,
      currency: r.currency,
      fees: r.fees,
      notes: r.notes,
    });
    return [...trades, ...mutualFunds.map(mapFund), ...etfs.map(mapFund)];
  }, [trades, mutualFunds, etfs]);

  const allHoldingsForCharts = useMemo<Holding[]>(() => {
    const mapFundHolding = (h: FundHolding): Holding => ({
      ticker: h.ticker,
      name: h.name,
      exchange: h.exchange,
      currency: h.currency,
      shares: h.units,
      avgCost: h.avgCost,
      costBasis: h.costBasis,
      currentPrice: h.currentPrice,
      previousClose: h.previousClose,
      marketValue: h.marketValue,
      dayChange: h.dayChange,
      dayChangePercent: h.dayChangePercent,
      totalReturn: h.totalReturn,
      totalReturnPercent: h.totalReturnPercent,
      dividendsReceived: 0,
      dividendYieldOnCost: 0,
      totalReturnWithDividends: h.totalReturn,
      totalReturnWithDividendsPercent: h.totalReturnPercent,
      realizedPnl: h.realizedPnl,
      weight: h.weight,
      sparkline: h.sparkline,
      hasLiveQuote: h.hasLiveQuote,
    });
    return [
      ...holdings,
      ...mutualFundHoldings.map(mapFundHolding),
      ...etfHoldings.map(mapFundHolding),
    ];
  }, [holdings, mutualFundHoldings, etfHoldings]);

  // Combined summary accounting for Stocks + Mutual Funds + ETFs so Overview reflects total wealth
  const combinedSummary = useMemo(() => {
    if (mutualFundHoldings.length === 0 && etfHoldings.length === 0 && mutualFunds.length === 0 && etfs.length === 0) {
      return summary;
    }
    const currencies = new Set<string>();
    if (holdings.length > 0 || trades.length > 0) currencies.add(summary.currency.toUpperCase());
    if (mutualFundHoldings.length > 0 || mutualFunds.length > 0) currencies.add(mutualFundSummary.currency.toUpperCase());
    if (etfHoldings.length > 0 || etfs.length > 0) currencies.add(etfSummary.currency.toUpperCase());

    const base = currencies.size === 1 ? Array.from(currencies)[0] : 'SEK';
    const fx = fxRatesToSek;

    const totalValue =
      convertAmount(summary.totalValue, summary.currency, base, fx) +
      convertAmount(mutualFundSummary.totalValue, mutualFundSummary.currency, base, fx) +
      convertAmount(etfSummary.totalValue, etfSummary.currency, base, fx);
    const totalCostBasis =
      convertAmount(summary.totalCostBasis, summary.currency, base, fx) +
      convertAmount(mutualFundSummary.totalCostBasis, mutualFundSummary.currency, base, fx) +
      convertAmount(etfSummary.totalCostBasis, etfSummary.currency, base, fx);
    const unrealizedPnl = totalValue - totalCostBasis;
    const unrealizedPnlPercent = totalCostBasis > 0 ? (unrealizedPnl / totalCostBasis) * 100 : 0;
    const realizedPnl =
      convertAmount(summary.realizedPnl, summary.currency, base, fx) +
      convertAmount(mutualFundSummary.realizedPnl, mutualFundSummary.currency, base, fx) +
      convertAmount(etfSummary.realizedPnl, etfSummary.currency, base, fx);
    const totalFees =
      convertAmount(summary.totalFees, summary.currency, base, fx) +
      convertAmount(mutualFundSummary.totalFees, mutualFundSummary.currency, base, fx) +
      convertAmount(etfSummary.totalFees, etfSummary.currency, base, fx);
    const dayChange =
      convertAmount(summary.dayChange, summary.currency, base, fx) +
      convertAmount(mutualFundSummary.dayChange, mutualFundSummary.currency, base, fx) +
      convertAmount(etfSummary.dayChange, etfSummary.currency, base, fx);
    const prevValue = totalValue - dayChange;
    const dayChangePercent = prevValue > 0 ? (dayChange / prevValue) * 100 : 0;
    const totalDividends = convertAmount(summary.totalDividends, summary.currency, base, fx);
    const totalReturnWithDividends = unrealizedPnl + totalDividends;

    return {
      ...summary,
      currency: base,
      isMultiCurrency: currencies.size > 1 || summary.isMultiCurrency || mutualFundSummary.isMultiCurrency || etfSummary.isMultiCurrency,
      totalValue,
      totalCostBasis,
      unrealizedPnl,
      unrealizedPnlPercent,
      totalDividends,
      dividendYieldPercent: totalValue > 0 ? (totalDividends / totalValue) * 100 : 0,
      yieldOnCostPercent: totalCostBasis > 0 ? (totalDividends / totalCostBasis) * 100 : 0,
      totalReturnWithDividends,
      totalReturnWithDividendsPercent: totalCostBasis > 0 ? (totalReturnWithDividends / totalCostBasis) * 100 : 0,
      realizedPnl,
      totalFees,
      dayChange,
      dayChangePercent,
      holdingsCount: summary.holdingsCount + mutualFundSummary.holdingsCount + etfSummary.holdingsCount,
      tradesCount: summary.tradesCount + mutualFundSummary.tradesCount + etfSummary.tradesCount,
    };
  }, [summary, holdings.length, trades.length, mutualFunds.length, mutualFundHoldings.length, mutualFundSummary, etfs.length, etfHoldings.length, etfSummary, fxRatesToSek]);

  // Gather all symbols to stream / load quotes for (all global indexes & gold + stocks + pre-existing holdings + mutual funds + ETFs)
  const watchedSymbols = useMemo(() => {
    const set = new Set<string>(BENCHMARK_SYMBOLS);
    trades.forEach((t) => {
      if (t.ticker && looksLikeTicker(t.ticker)) set.add(t.ticker.trim().toUpperCase());
    });
    sheetHoldings.forEach((h) => {
      if (h.ticker && looksLikeTicker(h.ticker)) set.add(h.ticker.trim().toUpperCase());
    });
    mutualFunds.forEach((r) => {
      if (r.ticker) set.add(r.ticker.trim().toUpperCase());
    });
    etfs.forEach((r) => {
      if (r.ticker) set.add(r.ticker.trim().toUpperCase());
    });
    return Array.from(set);
  }, [trades, sheetHoldings, mutualFunds, etfs]);

  // Evaluate automated price alerts against newly fetched real-time quotes
  const evaluatePriceAlerts = useCallback(
    (latestQuotes: Record<string, MarketQuote>) => {
      const now = Date.now();
      const heldTickers = new Set(holdings.map((h) => h.ticker));
      const newlyTriggered: AlertEvent[] = [];

      const triggerAlert = (
        cooldownKey: string,
        ruleId: string,
        ticker: string,
        title: string,
        message: string,
        quote: MarketQuote
      ) => {
        const last = cooldownMapRef.current.get(cooldownKey) || 0;
        if (now - last < ALERT_COOLDOWN_MS) return;
        cooldownMapRef.current.set(cooldownKey, now);

        const direction: 'up' | 'down' = quote.changePercent >= 0 ? 'up' : 'down';
        const ev: AlertEvent = {
          id: `${now}-${cooldownKey}`,
          ruleId,
          ticker,
          currency: quote.currency,
          title,
          message,
          price: quote.price,
          changePercent: quote.changePercent,
          triggeredAt: now,
          read: false,
          direction,
        };
        newlyTriggered.push(ev);

        sendBrowserNotification(`${ticker}: ${title}`, message, cooldownKey);
        if (soundEnabled) playAlertChime(direction);
        pushToast(`${ticker} · ${title}`, message, direction === 'up' ? 'gain' : 'loss');
      };

      // 1. Global significant intraday move monitor across all portfolio holdings
      if (globalMoveEnabled && globalMoveThreshold > 0) {
        for (const ticker of heldTickers) {
          const q = latestQuotes[ticker];
          if (!q) continue;
          if (Math.abs(q.changePercent) >= globalMoveThreshold) {
            const verb = q.changePercent >= 0 ? 'surged' : 'dropped';
            triggerAlert(
              `global:${ticker}:${q.changePercent >= 0 ? 'up' : 'down'}`,
              'global',
              ticker,
              `Significant Intraday Move (${formatPercent(q.changePercent)})`,
              `${ticker} ${verb} ${formatPercent(q.changePercent)} to ${formatCurrency(q.price, q.currency)} (threshold ±${globalMoveThreshold}%).`,
              q
            );
          }
        }
      }

      // 2. Custom ticker alert rules
      for (const rule of alertRules) {
        if (!rule.enabled) continue;
        const q = latestQuotes[rule.ticker];
        if (!q) continue;

        if (rule.condition === 'ABOVE' && q.price >= rule.threshold) {
          triggerAlert(
            `rule:${rule.id}`,
            rule.id,
            rule.ticker,
            `Crossed Above ${formatCurrency(rule.threshold, q.currency)}`,
            `${rule.ticker} is trading at ${formatCurrency(q.price, q.currency)} (${formatPercent(q.changePercent)} today).`,
            q
          );
        } else if (rule.condition === 'BELOW' && q.price <= rule.threshold) {
          triggerAlert(
            `rule:${rule.id}`,
            rule.id,
            rule.ticker,
            `Dropped Below ${formatCurrency(rule.threshold, q.currency)}`,
            `${rule.ticker} is trading at ${formatCurrency(q.price, q.currency)} (${formatPercent(q.changePercent)} today).`,
            q
          );
        } else if (rule.condition === 'PCT_MOVE' && Math.abs(q.changePercent) >= rule.threshold) {
          triggerAlert(
            `rule:${rule.id}`,
            rule.id,
            rule.ticker,
            `Moved ${formatPercent(q.changePercent)} Intraday`,
            `${rule.ticker} exceeded your ±${rule.threshold}% alert threshold at ${formatCurrency(q.price, q.currency)}.`,
            q
          );
        }
      }

      if (newlyTriggered.length > 0) {
        setAlertEvents((prev) => [...newlyTriggered, ...prev].slice(0, 60));
      }
    },
    [globalMoveEnabled, globalMoveThreshold, alertRules, soundEnabled, pushToast]
  );

  const refreshQuotes = useCallback(async () => {
    if (watchedSymbols.length === 0) return;
    setLoadingQuotes(true);
    try {
      const res = await fetchMarketQuotes(watchedSymbols);
      setQuotes((prev) => {
        const next = { ...prev };
        for (const [sym, q] of Object.entries(res.quotes)) {
          const isFallback = res.sources[sym] === 'fallback' || Boolean(q.isFallback);
          if (isFallback && next[sym] && !next[sym].isFallback) {
            continue;
          }
          next[sym] = q;
        }
        return next;
      });
      setLastQuoteAt(res.fetchedAt);
      evaluatePriceAlerts(res.quotes);
    } catch {
      // Keep prior quotes if transient network hiccup occurs
    } finally {
      setLoadingQuotes(false);
    }
  }, [watchedSymbols, evaluatePriceAlerts]);

  // Real-time quote polling loop when signed in
  useEffect(() => {
    if (!accessToken) return;
    refreshQuotes();
    if (pollIntervalSec <= 0) return;
    const timer = window.setInterval(refreshQuotes, pollIntervalSec * 1000);
    return () => window.clearInterval(timer);
  }, [accessToken, pollIntervalSec, refreshQuotes]);

  // Auth handlers
  const handleSignIn = async () => {
    setIsSigningIn(true);
    setAuthError(null);
    try {
      const result = await googleSignIn();
      setUser(result.user);
      setAccessToken(result.accessToken);
      setTokenExpiresAt(result.expiresAt);
      setSessionWarningDeadline(null);
      setSessionRenewError(null);
      setInactivityLoggedOut(false);
      setSessionExpired(false);
    } catch (err: any) {
      if (err?.code === 'auth/popup-closed-by-user') {
        setAuthError('Sign-in popup was closed before completing authentication.');
      } else {
        setAuthError(err?.message || 'Unable to sign in with Google. Please try again.');
      }
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await logout();
    setUser(null);
    setAccessToken(null);
    setTokenExpiresAt(null);
    setSessionWarningDeadline(null);
    setSessionRenewError(null);
    setConnectedSheet(null);
    setTrades([]);
    setSheetHoldings([]);
    setHoldingsTab(null);
    holdingsAutoInitKeyRef.current = '';
    setInactivityLoggedOut(false);
    setSessionExpired(false);
  };

  // Sheet connection handlers
  const handleSheetConnected = async (sheet: ConnectedSheet) => {
    if (!accessToken) return;
    setConnectedSheet(sheet);
    try {
      localStorage.setItem(
        STORAGE_SHEET_KEY,
        JSON.stringify({ spreadsheetId: sheet.spreadsheetId, tabName: sheet.tabName })
      );
    } catch {}
    await loadTrades(accessToken, sheet);
    pushToast('Google Sheet Connected', `Synced "${sheet.title}" (${sheet.tabName}).`, 'info');
    if (activeNav === 'sheet') {
      setActiveNav('overview');
    }
  };

  const handleSwitchTab = async (tab: SheetTabInfo) => {
    if (!accessToken || !connectedSheet) return;
    const updated: ConnectedSheet = {
      ...connectedSheet,
      tabName: tab.title,
      sheetId: tab.sheetId,
    };
    setConnectedSheet(updated);
    try {
      localStorage.setItem(
        STORAGE_SHEET_KEY,
        JSON.stringify({ spreadsheetId: updated.spreadsheetId, tabName: updated.tabName })
      );
    } catch {}
    await loadTrades(accessToken, updated);
  };

  const handleRequestCreateNewSheet = (title: string, tabName: string) => {
    if (!accessToken) return;
    setConfirmRequest({
      title: 'Create New Google Spreadsheet',
      description: `Create a brand-new Google Sheet named "${title}" in your Google Drive with a pre-formatted "${tabName}" ledger tab and switch your portfolio to it?`,
      details: [
        `Spreadsheet: ${title}`,
        `Worksheet Tab: ${tabName}`,
        `Columns (Row 1 frozen): ${DEFAULT_HEADERS.join(' · ')}`,
      ],
      confirmLabel: 'Create & Connect Sheet',
      variant: 'primary',
      onConfirm: async () => {
        try {
          const created = await createPortfolioSpreadsheet(accessToken, title, tabName);
          setCreateSheetModalOpen(false);
          await handleSheetConnected({
            spreadsheetId: created.spreadsheetId,
            title: created.title,
            url: created.url,
            tabName: created.tabName,
            sheetId: created.sheetId,
            tabs: created.tabs,
          });
        } catch (err: any) {
          if (err?.name === 'AuthExpiredError') {
            handleAuthExpired();
            return;
          }
          setSheetError(err?.message || 'Failed to create new Google Sheet.');
        }
      },
    });
  };

  // Trade CRUD handlers — EVERY Google Sheet write is gated behind ConfirmModal!
  const handleOpenNewTrade = (ticker = '') => {
    if (!connectedSheet) {
      setActiveNav('sheet');
      pushToast('Select a Google Sheet First', 'Connect or create a portfolio Google Sheet before logging trades.', 'info');
      return;
    }
    setEditingTrade(null);
    setDefaultTradeTicker(ticker);
    setTradeModalOpen(true);
  };

  const handleOpenEditTrade = (trade: Trade) => {
    setEditingTrade(trade);
    setDefaultTradeTicker(trade.ticker);
    setTradeModalOpen(true);
  };

  const syncHoldingsTabAfterTradeMutation = useCallback(
    async (
      token: string,
      sheet: ConnectedSheet,
      params: {
        mode: 'add' | 'edit' | 'delete';
        prevTrades: Trade[];
        addedOrUpdatedTrade?: Omit<Trade, 'rowIndex'>;
        oldTrade?: Trade;
      }
    ): Promise<ConnectedSheet> => {
      const ensured = await ensureHoldingsTab(token, sheet.spreadsheetId, sheet.tabs);
      const updatedSheet: ConnectedSheet = { ...sheet, tabs: ensured.tabs };
      const [freshTradesRes, freshHoldingsRes] = await Promise.all([
        readTradesFromSheet(token, sheet.spreadsheetId, sheet.tabName),
        readHoldingsFromSheet(token, sheet.spreadsheetId, ensured.tabs),
      ]);

      const nextTrades = freshTradesRes.trades.map((t) => {
        if (looksLikeTicker(t.ticker)) return t;
        const resolved = resolveTickerFromName(t.stockName || t.ticker, { quotes, existingTrades: params.prevTrades });
        return resolved ? { ...t, ticker: resolved } : t;
      });
      const prevSheetHoldings = freshHoldingsRes.records.map((h) => {
        if (looksLikeTicker(h.ticker)) return h;
        const resolved = resolveTickerFromName(h.stockName || h.ticker, { quotes, existingTrades: nextTrades });
        return resolved ? { ...h, ticker: resolved } : h;
      });

      const nextRows = buildUpdatedSheetHoldings({
        mode: params.mode,
        prevTrades: params.prevTrades,
        nextTrades,
        addedOrUpdatedTrade: params.addedOrUpdatedTrade,
        oldTrade: params.oldTrade,
        prevSheetHoldings,
        quotes,
        avanzaClass,
        fxRatesToSek,
        userTargets: holdingUserTargets,
      });

      await writeHoldingsToSheet(token, sheet.spreadsheetId, ensured.tab.title, nextRows);
      setConnectedSheet(updatedSheet);
      setHoldingsTab(ensured.tab);
      return updatedSheet;
    },
    [quotes, avanzaClass, fxRatesToSek, holdingUserTargets]
  );

  const handleSyncHoldingsToSheet = useCallback(async () => {
    if (!accessToken || !connectedSheet) return;
    setSyncingHoldingsTab(true);
    try {
      const ensured = await ensureHoldingsTab(
        accessToken,
        connectedSheet.spreadsheetId,
        connectedSheet.tabs
      );
      const updatedSheet: ConnectedSheet = { ...connectedSheet, tabs: ensured.tabs };
      const [freshTradesRes, freshHoldingsRes] = await Promise.all([
        readTradesFromSheet(accessToken, connectedSheet.spreadsheetId, connectedSheet.tabName),
        readHoldingsFromSheet(accessToken, connectedSheet.spreadsheetId, ensured.tabs),
      ]);

      const nextRows =
        freshHoldingsRes.records.length === 0
          ? buildUpdatedSheetHoldings({
              mode: 'init',
              prevTrades: [],
              nextTrades: freshTradesRes.trades,
              prevSheetHoldings: [],
              quotes,
              avanzaClass,
              fxRatesToSek,
              userTargets: holdingUserTargets,
            })
          : buildUpdatedSheetHoldings({
              mode: 'edit',
              prevTrades: freshTradesRes.trades,
              nextTrades: freshTradesRes.trades,
              prevSheetHoldings: freshHoldingsRes.records,
              quotes,
              avanzaClass,
              fxRatesToSek,
              userTargets: holdingUserTargets,
            });

      await writeHoldingsToSheet(
        accessToken,
        connectedSheet.spreadsheetId,
        ensured.tab.title,
        nextRows
      );
      setConnectedSheet(updatedSheet);
      setHoldingsTab(ensured.tab);
      await loadTrades(accessToken, updatedSheet);
      pushToast(
        'Holdings Tab Synced',
        `Saved ${nextRows.length} position${nextRows.length === 1 ? '' : 's'} with live valuations into "${ensured.tab.title}".`,
        'gain'
      );
    } catch (err: any) {
      if (err?.name === 'AuthExpiredError') {
        handleAuthExpired();
        return;
      }
      const msg = err?.message || `Failed to sync "${HOLDINGS_TAB_NAME}" tab.`;
      setSheetError(msg);
      pushToast('Holdings Sync Failed', msg, 'loss');
    } finally {
      setSyncingHoldingsTab(false);
    }
  }, [
    accessToken,
    connectedSheet,
    quotes,
    avanzaClass,
    fxRatesToSek,
    holdingUserTargets,
    loadTrades,
    pushToast,
    handleAuthExpired,
  ]);

  const handleUpdateHoldingUserTarget = useCallback(
    async (ticker: string, target: number | null) => {
      const sym = ticker.trim().toUpperCase();
      const normalized =
        typeof target === 'number' && Number.isFinite(target) && target >= 0
          ? Number(target.toFixed(2))
          : null;

      setLocalHoldingTargets((prev) => ({ ...prev, [sym]: normalized }));
      setSheetHoldings((prev) =>
        prev.map((row) =>
          row.ticker.toUpperCase() === sym ? { ...row, userTargetPrice: normalized } : row
        )
      );

      // Keep local watchlist item in sync if present
      setWatchlistItems((prev) =>
        prev.map((w) =>
          w.ticker.toUpperCase() === sym ? { ...w, userTargetPrice: normalized } : w
        )
      );

      if (accessToken && connectedSheet) {
        try {
          const ensured = await ensureHoldingsTab(
            accessToken,
            connectedSheet.spreadsheetId,
            connectedSheet.tabs
          );
          const freshRes = await readHoldingsFromSheet(
            accessToken,
            connectedSheet.spreadsheetId,
            ensured.tabs
          );
          const matchingRows = freshRes.records.filter((r) => r.ticker.toUpperCase() === sym);
          if (matchingRows.length > 0) {
            await Promise.all(
              matchingRows.map((row) =>
                updateHoldingUserTargetInSheet(
                  accessToken,
                  connectedSheet.spreadsheetId,
                  ensured.tab.title,
                  row.rowIndex,
                  normalized
                )
              )
            );
            setSheetHoldings(
              freshRes.records.map((r) =>
                r.ticker.toUpperCase() === sym ? { ...r, userTargetPrice: normalized } : r
              )
            );
          } else {
            const nextRows = buildUpdatedSheetHoldings({
              mode: freshRes.records.length === 0 ? 'init' : 'edit',
              prevTrades: trades,
              nextTrades: trades,
              prevSheetHoldings: freshRes.records,
              quotes,
              avanzaClass,
              fxRatesToSek,
              userTargets: { ...holdingUserTargets, [sym]: normalized },
            });
            if (nextRows.some((r) => r.ticker.toUpperCase() === sym)) {
              await writeHoldingsToSheet(
                accessToken,
                connectedSheet.spreadsheetId,
                ensured.tab.title,
                nextRows
              );
              const reread = await readHoldingsFromSheet(
                accessToken,
                connectedSheet.spreadsheetId,
                ensured.tabs
              );
              setSheetHoldings(reread.records);
            }
          }

          setConnectedSheet((prev) => (prev ? { ...prev, tabs: ensured.tabs } : prev));
          setHoldingsTab(ensured.tab);

          // Also keep Watchlist sheet row in sync if same ticker is in Watchlist
          const watchMatch = sheetWatchlist.find(
            (w) => w.ticker.toUpperCase() === sym && w.rowIndex
          );
          if (watchMatch && watchlistTab) {
            const updatedWatchItem: WatchlistItem = {
              ...watchMatch,
              userTargetPrice: normalized,
            };
            await updateWatchlistItemInSheet(
              accessToken,
              connectedSheet.spreadsheetId,
              watchlistTab.title,
              updatedWatchItem
            );
            setSheetWatchlist((prev) =>
              prev.map((w) => (w.id === watchMatch.id ? updatedWatchItem : w))
            );
          }

          pushToast(
            'Target Price Saved',
            normalized !== null
              ? `Saved target price for ${sym} in "${ensured.tab.title}".`
              : `Cleared target price for ${sym} in "${ensured.tab.title}".`,
            'info'
          );
        } catch (err: any) {
          if (err?.name === 'AuthExpiredError') {
            handleAuthExpired();
            return;
          }
          const msg = err?.message || 'Failed to save target price in Google Sheet.';
          setSheetError(msg);
          pushToast('Save Failed', msg, 'loss');
          throw err;
        }
        return;
      }

      pushToast(
        'Target Price Saved',
        normalized !== null
          ? `Saved target price for ${sym} locally.`
          : `Cleared target price for ${sym}.`,
        'info'
      );
    },
    [
      accessToken,
      connectedSheet,
      trades,
      quotes,
      avanzaClass,
      fxRatesToSek,
      holdingUserTargets,
      sheetWatchlist,
      watchlistTab,
      pushToast,
      handleAuthExpired,
    ]
  );

  const handleSubmitTradeForm = (
    tradeInput: Omit<Trade, 'rowIndex'>,
    currency: string,
    editingRowIndex?: number
  ) => {
    if (!accessToken || !connectedSheet) return;

    const origCurrency = tradeInput.currency || currency || 'USD';
    const gross = tradeInput.shares * tradeInput.price;
    const net = tradeInput.type === 'BUY' ? gross + tradeInput.fees : Math.max(0, gross - tradeInput.fees);
    const sekLabel =
      typeof tradeInput.priceSek === 'number'
        ? formatCurrency(tradeInput.priceSek, 'SEK')
        : origCurrency === 'SEK'
          ? formatCurrency(tradeInput.price, 'SEK')
          : 'N/A';
    const peLabel = typeof tradeInput.pe === 'number' ? tradeInput.pe.toFixed(2) : 'N/A';
    const rsiLabel = typeof tradeInput.rsi14 === 'number' ? tradeInput.rsi14.toFixed(2) : 'N/A';

    const canonicalStockName = resolveCanonicalStockName(tradeInput.ticker, {
      candidateName: tradeInput.stockName,
      existingTrades: trades,
      quotes,
    });
    if (canonicalStockName && canonicalStockName.toUpperCase() !== tradeInput.ticker.toUpperCase()) {
      registerCanonicalStockName(tradeInput.ticker, canonicalStockName);
    }
    const tradeToSave: Omit<Trade, 'rowIndex'> = {
      ...tradeInput,
      stockName: canonicalStockName || tradeInput.ticker,
      currency: origCurrency,
    };

    if (editingRowIndex) {
      const oldTradeSnapshot = trades.find((t) => t.rowIndex === editingRowIndex);
      const prevTradesSnapshot = [...trades];
      setConfirmRequest({
        title: `Update Row #${editingRowIndex} in Google Sheet`,
        description: `Overwrite row #${editingRowIndex} in "${connectedSheet.title}" (${connectedSheet.tabName}) and update the "${holdingsTab?.title || HOLDINGS_TAB_NAME}" tab?`,
        details: [
          `Stock (Col B): ${tradeToSave.stockName} (${tradeToSave.ticker})`,
          `Action: ${tradeToSave.type} ${tradeToSave.shares} @ ${formatCurrency(tradeToSave.price, origCurrency)} (${sekLabel})`,
          `Live Metrics: P/E ${peLabel} · RSI14 ${rsiLabel}`,
          `Date: ${tradeToSave.date} · Fees: ${formatCurrency(tradeToSave.fees, origCurrency)}`,
          `Net Total: ${formatCurrency(net, origCurrency)}`,
          tradeToSave.notes ? `Notes: ${tradeToSave.notes}` : 'Notes: (empty)',
        ],
        confirmLabel: 'Update Row & Holdings',
        variant: 'primary',
        onConfirm: async () => {
          try {
            const activeMapping = await ensureTradeMetricColumns(
              accessToken,
              connectedSheet.spreadsheetId,
              connectedSheet.tabName,
              columnMap
            );
            setColumnMap(activeMapping);
            await updateTradeInSheet(
              accessToken,
              connectedSheet.spreadsheetId,
              connectedSheet.tabName,
              { ...tradeToSave, rowIndex: editingRowIndex },
              activeMapping
            );
            const updatedSheet = await syncHoldingsTabAfterTradeMutation(
              accessToken,
              connectedSheet,
              {
                mode: 'edit',
                prevTrades: prevTradesSnapshot,
                addedOrUpdatedTrade: tradeToSave,
                oldTrade: oldTradeSnapshot,
              }
            );
            setTradeModalOpen(false);
            setEditingTrade(null);
            await loadTrades(accessToken, updatedSheet);
            void fetchMarketQuotes([tradeToSave.ticker], { forceLive: true }).then((res) => {
              const q = res.quotes[tradeToSave.ticker.toUpperCase()];
              if (q && res.sources[tradeToSave.ticker.toUpperCase()] !== 'fallback') {
                setQuotes((prev) => ({ ...prev, [tradeToSave.ticker.toUpperCase()]: q }));
              }
            });
            pushToast(
              'Trade & Holdings Updated',
              `Row #${editingRowIndex} (${tradeToSave.stockName}) and "${HOLDINGS_TAB_NAME}" tab synced.`,
              'info'
            );
          } catch (err: any) {
            if (err?.name === 'AuthExpiredError') {
              handleAuthExpired();
              return;
            }
            setSheetError(err?.message || 'Failed to update row in Google Sheet.');
          }
        },
      });
    } else {
      const prevTradesSnapshot = [...trades];
      setConfirmRequest({
        title: `Append ${tradeToSave.type} Order to Google Sheet`,
        description: `Add this transaction row to "${connectedSheet.title}" (${connectedSheet.tabName}) and auto-update the "${holdingsTab?.title || HOLDINGS_TAB_NAME}" tab?`,
        details: [
          `Stock (Col B): ${tradeToSave.stockName} (${tradeToSave.ticker})`,
          `Order: ${tradeToSave.type} ${tradeToSave.shares} @ ${formatCurrency(tradeToSave.price, origCurrency)} (${sekLabel})`,
          `Live Metrics: P/E ${peLabel} · RSI14 ${rsiLabel}`,
          `Date: ${tradeToSave.date} · Fees: ${formatCurrency(tradeToSave.fees, origCurrency)}`,
          `Net Total: ${formatCurrency(net, origCurrency)}`,
          tradeToSave.notes ? `Notes: ${tradeToSave.notes}` : 'Notes: (none)',
        ],
        confirmLabel: 'Save Trade & Update Holdings',
        variant: 'primary',
        onConfirm: async () => {
          try {
            const activeMapping = await ensureTradeMetricColumns(
              accessToken,
              connectedSheet.spreadsheetId,
              connectedSheet.tabName,
              columnMap
            );
            setColumnMap(activeMapping);
            await appendTradeToSheet(
              accessToken,
              connectedSheet.spreadsheetId,
              connectedSheet.tabName,
              tradeToSave,
              activeMapping
            );
            const updatedSheet = await syncHoldingsTabAfterTradeMutation(
              accessToken,
              connectedSheet,
              {
                mode: 'add',
                prevTrades: prevTradesSnapshot,
                addedOrUpdatedTrade: tradeToSave,
              }
            );
            setTradeModalOpen(false);
            await loadTrades(accessToken, updatedSheet);
            void fetchMarketQuotes([tradeInput.ticker], { forceLive: true }).then((res) => {
              const q = res.quotes[tradeInput.ticker.toUpperCase()];
              if (q && res.sources[tradeInput.ticker.toUpperCase()] !== 'fallback') {
                setQuotes((prev) => ({ ...prev, [tradeInput.ticker.toUpperCase()]: q }));
              }
            });
            pushToast(
              `${tradeInput.type} Order & Holdings Synced`,
              `${tradeInput.shares} ${tradeInput.ticker} saved and "${HOLDINGS_TAB_NAME}" tab updated.`,
              tradeInput.type === 'BUY' ? 'gain' : 'info'
            );
          } catch (err: any) {
            if (err?.name === 'AuthExpiredError') {
              handleAuthExpired();
              return;
            }
            setSheetError(err?.message || 'Failed to append trade to Google Sheet.');
          }
        },
      });
    }
  };

  const handleRequestDeleteTrade = (trade: Trade) => {
    if (!accessToken || !connectedSheet) return;
    const prevTradesSnapshot = [...trades];
    setConfirmRequest({
      title: `Delete Row #${trade.rowIndex} from Google Sheet?`,
      description: `Permanently delete this transaction row from "${connectedSheet.title}" (${connectedSheet.tabName}) and recalculate the "${holdingsTab?.title || HOLDINGS_TAB_NAME}" tab?`,
      details: [
        `Sheet Row: #${trade.rowIndex}`,
        `Trade: ${trade.type} ${trade.shares} ${trade.ticker} @ ${formatCurrency(trade.price, resolveSecurityCurrency(trade.ticker, quotes[trade.ticker], trade.currency))}`,
        `Date: ${trade.date}`,
      ],
      confirmLabel: 'Delete Row & Update Holdings',
      variant: 'danger',
      onConfirm: async () => {
        try {
          await deleteTradeFromSheet(
            accessToken,
            connectedSheet.spreadsheetId,
            connectedSheet.sheetId,
            trade.rowIndex
          );
          const updatedSheet = await syncHoldingsTabAfterTradeMutation(
            accessToken,
            connectedSheet,
            {
              mode: 'delete',
              prevTrades: prevTradesSnapshot,
              oldTrade: trade,
            }
          );
          await loadTrades(accessToken, updatedSheet);
          pushToast(
            'Row Deleted & Holdings Updated',
            `Removed ${trade.ticker} row #${trade.rowIndex} and updated "${HOLDINGS_TAB_NAME}" tab.`,
            'loss'
          );
        } catch (err: any) {
          if (err?.name === 'AuthExpiredError') {
            handleAuthExpired();
            return;
          }
          setSheetError(err?.message || 'Failed to delete row from Google Sheet.');
        }
      },
    });
  };

  // Mutual Fund & ETF CRUD handlers (all Google Sheet writes gated behind ConfirmModal)
  const handleEnsureFundTab = async (category: AssetCategory) => {
    if (!accessToken || !connectedSheet) return;
    const defaultName = getDefaultFundTabName(category);
    try {
      await ensureFundTab(accessToken, connectedSheet.spreadsheetId, connectedSheet.tabs, category);
      const meta = await getSpreadsheetMetadata(accessToken, connectedSheet.spreadsheetId);
      const refreshed: ConnectedSheet = { ...connectedSheet, tabs: meta.tabs };
      setConnectedSheet(refreshed);
      await loadTrades(accessToken, refreshed);
      pushToast(
        `${category === 'MUTUAL_FUND' ? 'Mutual Funds' : 'ETFs'} Tab Ready`,
        `Connected "${defaultName}" tab in "${connectedSheet.title}".`,
        'info'
      );
    } catch (err: any) {
      if (err?.name === 'AuthExpiredError') {
        handleAuthExpired();
        return;
      }
      pushToast('Error', err?.message || `Failed to create ${defaultName} tab.`, 'loss');
    }
  };

  const handleOpenNewFundTrade = (category: AssetCategory, ticker = '') => {
    if (!connectedSheet) {
      setActiveNav('sheet');
      pushToast(
        'Select a Google Sheet First',
        `Connect or create a portfolio Google Sheet before logging ${
          category === 'MUTUAL_FUND' ? 'mutual funds' : 'ETFs'
        }.`,
        'info'
      );
      return;
    }
    setFundModalCategory(category);
    setEditingFundRecord(null);
    setDefaultFundTicker(ticker);
    setFundModalOpen(true);
  };

  const handleOpenEditFundRecord = (record: FundRecord) => {
    setFundModalCategory(record.category);
    setEditingFundRecord(record);
    setDefaultFundTicker(record.ticker);
    setFundModalOpen(true);
  };

  const handleSubmitFundForm = (
    recordInput: Omit<FundRecord, 'rowIndex'>,
    editingRowIndex?: number
  ) => {
    if (!accessToken || !connectedSheet) return;
    const isMutual = recordInput.category === 'MUTUAL_FUND';
    const catLabel = isMutual ? 'Mutual Fund' : 'ETF';
    const existingTab = isMutual ? mutualFundsTab : etfsTab;
    const targetTabName = existingTab?.title || getDefaultFundTabName(recordInput.category);
    const gross = recordInput.units * recordInput.price;
    const net = recordInput.type === 'BUY' ? gross + recordInput.fees : Math.max(0, gross - recordInput.fees);

    if (editingRowIndex) {
      setConfirmRequest({
        title: `Update ${catLabel} Row #${editingRowIndex}`,
        description: `Overwrite row #${editingRowIndex} in "${connectedSheet.title}" (${targetTabName})?`,
        details: [
          `Order: ${recordInput.type} ${recordInput.units} ${recordInput.ticker} @ ${formatCurrency(recordInput.price, recordInput.currency)}`,
          `Date: ${recordInput.date} · ER: ${recordInput.expenseRatio}% · Fee: ${formatCurrency(recordInput.fees, recordInput.currency)}`,
          `Net Total: ${formatCurrency(net, recordInput.currency)}`,
        ],
        confirmLabel: 'Update Row in Sheet',
        variant: 'primary',
        onConfirm: async () => {
          try {
            let activeSheet = connectedSheet;
            let activeTabName = targetTabName;
            if (!existingTab) {
              const ensured = await ensureFundTab(accessToken, connectedSheet.spreadsheetId, connectedSheet.tabs, recordInput.category);
              const meta = await getSpreadsheetMetadata(accessToken, connectedSheet.spreadsheetId);
              activeSheet = { ...connectedSheet, tabs: meta.tabs };
              activeTabName = ensured.tab.title;
              setConnectedSheet(activeSheet);
            }
            await updateFundInSheet(accessToken, activeSheet.spreadsheetId, activeTabName, {
              ...recordInput,
              rowIndex: editingRowIndex,
            });
            setFundModalOpen(false);
            setEditingFundRecord(null);
            await loadTrades(accessToken, activeSheet);
            void fetchMarketQuotes([recordInput.ticker], { forceLive: true }).then((res) => {
              const q = res.quotes[recordInput.ticker.toUpperCase()];
              if (q && res.sources[recordInput.ticker.toUpperCase()] !== 'fallback') {
                setQuotes((prev) => ({ ...prev, [recordInput.ticker.toUpperCase()]: q }));
              }
            });
            pushToast(`${catLabel} Updated`, `Row #${editingRowIndex} (${recordInput.ticker}) saved.`, 'info');
          } catch (err: any) {
            if (err?.name === 'AuthExpiredError') {
              handleAuthExpired();
              return;
            }
            setSheetError(err?.message || `Failed to update ${catLabel.toLowerCase()} row.`);
          }
        },
      });
    } else {
      setConfirmRequest({
        title: `Log ${catLabel} ${recordInput.type} Order`,
        description: `Append this transaction to "${connectedSheet.title}" (${targetTabName})?${
          !existingTab ? ` The "${targetTabName}" tab will be created automatically.` : ''
        }`,
        details: [
          `Order: ${recordInput.type} ${recordInput.units} ${recordInput.ticker} @ ${formatCurrency(recordInput.price, recordInput.currency)}`,
          `Fund: ${recordInput.name}`,
          `Date: ${recordInput.date} · ER: ${recordInput.expenseRatio}% · Fee: ${formatCurrency(recordInput.fees, recordInput.currency)}`,
          `Net Total: ${formatCurrency(net, recordInput.currency)}`,
        ],
        confirmLabel: `Save ${catLabel} to Sheet`,
        variant: 'primary',
        onConfirm: async () => {
          try {
            let activeSheet = connectedSheet;
            let activeTabName = targetTabName;
            if (!existingTab) {
              const ensured = await ensureFundTab(accessToken, connectedSheet.spreadsheetId, connectedSheet.tabs, recordInput.category);
              const meta = await getSpreadsheetMetadata(accessToken, connectedSheet.spreadsheetId);
              activeSheet = { ...connectedSheet, tabs: meta.tabs };
              activeTabName = ensured.tab.title;
              setConnectedSheet(activeSheet);
            }
            await appendFundToSheet(accessToken, activeSheet.spreadsheetId, activeTabName, recordInput);
            setFundModalOpen(false);
            await loadTrades(accessToken, activeSheet);
            void fetchMarketQuotes([recordInput.ticker], { forceLive: true }).then((res) => {
              const q = res.quotes[recordInput.ticker.toUpperCase()];
              if (q && res.sources[recordInput.ticker.toUpperCase()] !== 'fallback') {
                setQuotes((prev) => ({ ...prev, [recordInput.ticker.toUpperCase()]: q }));
              }
            });
            pushToast(
              `${catLabel} ${recordInput.type} Recorded`,
              `${recordInput.units} ${recordInput.ticker} appended to "${activeTabName}".`,
              recordInput.type === 'BUY' ? 'gain' : 'info'
            );
          } catch (err: any) {
            if (err?.name === 'AuthExpiredError') {
              handleAuthExpired();
              return;
            }
            setSheetError(err?.message || `Failed to save ${catLabel.toLowerCase()} transaction.`);
          }
        },
      });
    }
  };

  const handleRequestDeleteFundRecord = (record: FundRecord) => {
    if (!accessToken || !connectedSheet) return;
    const isMutual = record.category === 'MUTUAL_FUND';
    const targetTab = isMutual ? mutualFundsTab : etfsTab;
    if (!targetTab) return;
    const catLabel = isMutual ? 'Mutual Fund' : 'ETF';

    setConfirmRequest({
      title: `Delete ${catLabel} Row #${record.rowIndex}?`,
      description: `Permanently delete this row from "${connectedSheet.title}" (${targetTab.title})?`,
      details: [
        `Sheet Row: #${record.rowIndex}`,
        `Order: ${record.type} ${record.units} ${record.ticker} @ ${formatCurrency(record.price, record.currency)}`,
        `Date: ${record.date}`,
      ],
      confirmLabel: 'Delete Row',
      variant: 'danger',
      onConfirm: async () => {
        try {
          await deleteFundFromSheet(accessToken, connectedSheet.spreadsheetId, targetTab.sheetId, record.rowIndex);
          await loadTrades(accessToken, connectedSheet);
          pushToast(`${catLabel} Deleted`, `Removed ${record.ticker} row #${record.rowIndex}.`, 'loss');
        } catch (err: any) {
          if (err?.name === 'AuthExpiredError') {
            handleAuthExpired();
            return;
          }
          setSheetError(err?.message || `Failed to delete ${catLabel.toLowerCase()} row.`);
        }
      },
    });
  };

  // Alert handlers
  const handleRequestNotificationPermission = async () => {
    const next = await requestNotificationPermission();
    setNotifPermission(next);
    if (next === 'granted') {
      pushToast('Push Notifications Enabled', 'Meridian will notify you automatically on significant stock price moves.', 'gain');
    }
  };

  const handleSendTestNotification = () => {
    const sampleHolding = holdings[0];
    const ticker = sampleHolding?.ticker || 'AAPL';
    const q = quotes[ticker];
    const price = q?.price ?? sampleHolding?.currentPrice ?? 225.0;
    const pct = q?.changePercent ?? 3.45;
    const testCurrency = resolveSecurityCurrency(ticker, q, sampleHolding?.currency);
    const title = 'Test Price Change Alert';
    const message = `${ticker} is trading at ${formatCurrency(price, testCurrency)} (${formatPercent(pct)} today). Push notifications are working.`;

    const sentNative = sendBrowserNotification(`Meridian · ${ticker}`, message, `test-${Date.now()}`);
    if (soundEnabled) playAlertChime(pct >= 0 ? 'up' : 'down');
    pushToast(`${ticker} · ${title}`, sentNative ? `${message} (Browser notification sent)` : message, pct >= 0 ? 'gain' : 'loss');

    setAlertEvents((prev) => [
      {
        id: `test-${Date.now()}`,
        ruleId: 'test',
        ticker,
        currency: testCurrency,
        title,
        message,
        price,
        changePercent: pct,
        triggeredAt: Date.now(),
        read: false,
        direction: pct >= 0 ? 'up' : 'down',
      },
      ...prev,
    ]);
  };

  const unreadAlertsCount = useMemo(
    () => alertEvents.filter((e) => !e.read).length,
    [alertEvents]
  );

  // Loading initial Firebase auth check
  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-[#000000]">
        <div className="text-center">
          <div className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white">
            Meridian
          </div>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Initializing workspace...
          </p>
        </div>
      </div>
    );
  }

  // Unauthenticated Gateway
  if (!accessToken) {
    return (
      <AuthGateway
        onSignIn={handleSignIn}
        isSigningIn={isSigningIn}
        authError={authError}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode((prev) => !prev)}
        sessionExpired={sessionExpired}
        inactivityLoggedOut={inactivityLoggedOut}
      />
    );
  }

  const activeNavTitle = NAV_ITEMS.find((item) => item.id === activeNav)?.label || 'Overview';

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 transition-colors dark:bg-[#000000] dark:text-slate-100">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/60 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Left Sidebar Navigation (256px) */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-slate-200 bg-white transition-transform duration-200 lg:static lg:translate-x-0 dark:border-slate-800/90 dark:bg-[#000000] ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-200 px-5 dark:border-slate-800/90">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
            Meridian
          </span>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation"
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveNav(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-md px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-blue-600/15 dark:text-blue-300'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.id === 'alerts' && unreadAlertsCount > 0 && (
                  <span className="font-mono text-xs font-semibold text-amber-500 dark:text-amber-400">
                    {unreadAlertsCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom Workspace Controls: Sheet Info, Dark Mode, Account */}
        <div className="space-y-3 border-t border-slate-200 p-4 dark:border-slate-800/90">
          <div className="rounded-md border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900/60">
            <button
              type="button"
              onClick={() => {
                setActiveNav('sheet');
                setMobileMenuOpen(false);
              }}
              className="w-full text-left"
            >
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Google Sheet Backend
              </div>
              <div className="mt-0.5 truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                {connectedSheet ? connectedSheet.title : 'Not connected'}
              </div>
              <div className="mt-0.5 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {connectedSheet ? `Tab: ${connectedSheet.tabName}` : 'Choose existing or create new'}
              </div>
            </button>
            <div className="mt-2.5 flex items-center gap-1.5 border-t border-slate-200 pt-2.5 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setCreateSheetModalOpen(true);
                  setMobileMenuOpen(false);
                }}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 transition-colors hover:border-blue-600 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-400 dark:hover:text-blue-400 whitespace-nowrap"
              >
                <FilePlus2 className="h-3 w-3 shrink-0" />
                New Sheet
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveNav('sheet');
                  setMobileMenuOpen(false);
                }}
                className="inline-flex flex-1 items-center justify-center rounded border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 transition-colors hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-slate-600 whitespace-nowrap"
              >
                Switch
              </button>
            </div>
          </div>

          {user && (
            <div className="flex items-center gap-2.5">
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || 'Google user avatar'}
                  referrerPolicy="no-referrer"
                  className="h-7 w-7 shrink-0 rounded-full border border-slate-200 object-cover dark:border-slate-700"
                />
              ) : (
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-600 text-xs font-semibold text-white">
                  {(user.displayName || user.email || 'U').charAt(0).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                  {user.displayName || 'Google Account'}
                </div>
                <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                  {user.email}
                </div>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setDarkMode((prev) => !prev)}
              className="flex flex-1 items-center justify-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              {darkMode ? 'Light Mode' : 'Dark Mode'}
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              title="Sign out"
              aria-label="Sign out"
              className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:border-rose-300 hover:text-rose-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-rose-800 dark:hover:text-rose-400 whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clean SaaS Dashboard Top Bar Contract */}
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur-xs sm:px-6 dark:border-slate-800/90 dark:bg-[#000000]/95">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-md p-2 text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="flex items-center gap-2 truncate text-sm">
              <span className="hidden sm:inline text-slate-400 dark:text-slate-500">Meridian</span>
              <span className="hidden sm:inline text-slate-300 dark:text-slate-700" aria-hidden="true">
                /
              </span>
              <h1 className="truncate font-display text-sm font-semibold text-slate-900 dark:text-white">
                {activeNavTitle}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <div className="hidden md:flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <label htmlFor="poll-cadence" className="sr-only">
                Live refresh cadence
              </label>
              <select
                id="poll-cadence"
                value={pollIntervalSec}
                onChange={(e) => setPollIntervalSec(Number(e.target.value))}
                className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-xs text-slate-700 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
              >
                <option value={10}>Live 10s</option>
                <option value={15}>Live 15s</option>
                <option value={30}>Live 30s</option>
                <option value={60}>Live 60s</option>
                <option value={0}>Manual</option>
              </select>
              {lastQuoteAt && (
                <span className="font-mono text-[11px] tabular-nums whitespace-nowrap">
                  {formatTimeShort(lastQuoteAt)}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={async () => {
                await refreshQuotes();
                if (connectedSheet && accessToken) {
                  await loadTrades(accessToken, connectedSheet);
                }
              }}
              disabled={loadingQuotes || loadingSheet}
              aria-label="Sync sheet and refresh quotes"
              title="Sync Google Sheet & refresh quotes"
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loadingQuotes || loadingSheet ? 'animate-spin' : ''}`}
              />
              <span className="hidden sm:inline">Sync</span>
            </button>

            <button
              type="button"
              onClick={() => handleOpenNewTrade()}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Log Trade
            </button>
          </div>
        </header>

        {/* Main Scrollable Viewport */}
        <main className="mx-auto w-full max-w-[1360px] flex-1 px-4 py-6 sm:px-6">
          {sheetError && (
            <div className="mb-6 flex items-center justify-between gap-4 rounded-md border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-200">
              <span>{sheetError}</span>
              <button
                type="button"
                onClick={() => setSheetError(null)}
                aria-label="Dismiss error"
                className="rounded p-1 hover:bg-rose-100 dark:hover:bg-rose-900/50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {!connectedSheet && activeNav !== 'sheet' && (
            <div className="mb-6 flex flex-col gap-3 rounded-lg border border-blue-200 bg-blue-50/70 px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-blue-900/60 dark:bg-blue-950/30">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Choose or create a Google Sheet for your portfolio
                </h2>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                  Start fresh in a brand-new formatted Google Sheet, or point to an existing spreadsheet in your Google Drive.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setCreateSheetModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
                >
                  <FilePlus2 className="h-3.5 w-3.5" />
                  Create New Sheet
                </button>
                <button
                  type="button"
                  onClick={() => setActiveNav('sheet')}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  Use Existing Sheet
                </button>
              </div>
            </div>
          )}

          {activeNav === 'overview' && (
            <OverviewSection
              summary={combinedSummary}
              holdings={holdings}
              watchlist={connectedSheet && watchlistTab ? sheetWatchlist : watchlistItems}
              trades={allTradesForCharts}
              quotes={quotes}
              fxRatesToSek={fxRatesToSek}
              dividends={dividends}
              loadingSheet={loadingSheet}
              darkMode={darkMode}
              onNavigate={setActiveNav}
              onInspectTicker={(sym) => {
                setSelectedTrendSymbol(sym);
                setInspectToken((n) => n + 1);
                setActiveNav('trends');
              }}
              onOpenNewTrade={handleOpenNewTrade}
            />
          )}

          {activeNav === 'holdings' && (
            <HoldingsView
              holdings={holdings}
              summary={summary}
              hasHoldingsTab={Boolean(holdingsTab)}
              holdingsTabName={holdingsTab?.title || null}
              syncingHoldingsTab={syncingHoldingsTab}
              onSyncHoldingsTab={handleSyncHoldingsToSheet}
              mutualFunds={mutualFunds}
              mutualFundHoldings={mutualFundHoldings}
              mutualFundSummary={mutualFundSummary}
              hasMutualFundsTab={Boolean(mutualFundsTab)}
              mutualFundsTabName={mutualFundsTab?.title || null}
              etfs={etfs}
              etfHoldings={etfHoldings}
              etfSummary={etfSummary}
              hasEtfsTab={Boolean(etfsTab)}
              etfsTabName={etfsTab?.title || null}
              quotes={quotes}
              fxRatesToSek={fxRatesToSek}
              connectedSheet={connectedSheet}
              loading={loadingSheet}
              darkMode={darkMode}
              onInspectTicker={(sym) => {
                const resolvedSym =
                  resolveAliasTicker(sym) ||
                  resolveTickerFromName(sym, { quotes, existingTrades: trades }) ||
                  sym;
                setSelectedTrendSymbol(resolvedSym);
                setInspectToken((n) => n + 1);
                setActiveNav('trends');
              }}
              onOpenNewTrade={handleOpenNewTrade}
              onCreateAlertForTicker={(sym) => {
                setAlertPrefillTicker(sym);
                setActiveNav('alerts');
              }}
              onEnsureFundTab={handleEnsureFundTab}
              onOpenNewFundTrade={handleOpenNewFundTrade}
              onEditFundRecord={handleOpenEditFundRecord}
              onDeleteFundRecord={handleRequestDeleteFundRecord}
              userTargets={holdingUserTargets}
              onUpdateUserTarget={handleUpdateHoldingUserTarget}
            />
          )}

          {activeNav === 'analysis' && (
            <HoldingsAnalysisView
              summary={combinedSummary}
              holdings={holdings}
              etfHoldings={etfHoldings}
              mutualFundHoldings={mutualFundHoldings}
              trades={allTradesForCharts}
              fxRatesToSek={fxRatesToSek}
              loadingSheet={loadingSheet}
              darkMode={darkMode}
              onNavigate={setActiveNav}
              onInspectTicker={(sym) => {
                const resolvedSym =
                  resolveAliasTicker(sym) ||
                  resolveTickerFromName(sym, { quotes, existingTrades: trades }) ||
                  sym;
                setSelectedTrendSymbol(resolvedSym);
                setInspectToken((n) => n + 1);
                setActiveNav('trends');
              }}
              onOpenNewTrade={handleOpenNewTrade}
            />
          )}

          {activeNav === 'watchlist' && (
            <WatchlistView
              items={connectedSheet && watchlistTab ? sheetWatchlist : watchlistItems}
              trades={allTradesForCharts}
              holdings={allHoldingsForCharts}
              darkMode={darkMode}
              connectedSheetTitle={connectedSheet?.title || null}
              hasWatchlistTab={Boolean(watchlistTab)}
              localPendingCount={connectedSheet && !watchlistTab ? watchlistItems.length : 0}
              loadingSheet={loadingSheet}
              onEnsureWatchlistTab={() => {
                if (!accessToken || !connectedSheet) return;
                void (async () => {
                  try {
                    const ensured = await ensureWatchlistTab(
                      accessToken,
                      connectedSheet.spreadsheetId,
                      connectedSheet.tabs
                    );
                    const existingRes = await readWatchlistFromSheet(
                      accessToken,
                      connectedSheet.spreadsheetId,
                      ensured.tabs
                    );
                    const existingTickers = new Set(existingRes.items.map((w) => w.ticker.toUpperCase()));
                    const localToMigrate = watchlistItems
                      .filter((w) => !existingTickers.has(w.ticker.toUpperCase()))
                      .map(({ id: _id, rowIndex: _r, ...rest }) => rest);

                    if (localToMigrate.length > 0) {
                      await appendWatchlistItemsBatchToSheet(
                        accessToken,
                        connectedSheet.spreadsheetId,
                        ensured.tab.title,
                        localToMigrate
                      );
                    }
                    if (watchlistItems.length > 0) {
                      setWatchlistItems([]);
                    }
                    const refreshed: ConnectedSheet = { ...connectedSheet, tabs: ensured.tabs };
                    setConnectedSheet(refreshed);
                    await loadTrades(accessToken, refreshed);
                    pushToast(
                      'Watchlist Tab Ready',
                      localToMigrate.length > 0
                        ? `Created "${ensured.tab.title}" and saved ${localToMigrate.length} items.`
                        : `Connected "${ensured.tab.title}" tab in "${connectedSheet.title}".`,
                      'gain'
                    );
                  } catch (err: any) {
                    if (err?.name === 'AuthExpiredError') {
                      handleAuthExpired();
                      return;
                    }
                    const msg = err?.message || 'Failed to create Watchlist tab.';
                    setSheetError(msg);
                    pushToast('Watchlist Tab Error', msg, 'loss');
                  }
                })();
              }}
              onAddItem={(item) => {
                const rawSym = item.ticker.trim().toUpperCase();
                const sym = resolveTickerFromName(rawSym) || rawSym;
                const currentList = connectedSheet && watchlistTab ? sheetWatchlist : watchlistItems;
                if (currentList.some((w) => w.ticker.toUpperCase() === sym)) return;

                const canonicalName = resolveCanonicalStockName(sym, {
                  candidateName: item.name,
                  existingTrades: trades,
                  quotes,
                });

                if (accessToken && connectedSheet) {
                  const tempId = `${sym}-pending-${Date.now()}`;
                  const newRow: Omit<WatchlistItem, 'id' | 'rowIndex'> = {
                    ...item,
                    ticker: sym,
                    name: canonicalName || item.name || sym,
                    addedAt: Date.now(),
                  };

                  // Show optimistically immediately while persisting to Google Sheets
                  setSheetWatchlist((prev) => [
                    { ...newRow, id: tempId },
                    ...prev,
                  ]);

                  void (async () => {
                    try {
                      setSheetError(null);
                      const ensured = await ensureWatchlistTab(
                        accessToken,
                        connectedSheet.spreadsheetId,
                        connectedSheet.tabs
                      );
                      const existingRes = await readWatchlistFromSheet(
                        accessToken,
                        connectedSheet.spreadsheetId,
                        ensured.tabs
                      );
                      const existingTickers = new Set(
                        existingRes.items.map((w) => w.ticker.toUpperCase())
                      );
                      const localToMigrate = watchlistItems
                        .filter(
                          (w) =>
                            w.ticker.toUpperCase() !== sym &&
                            !existingTickers.has(w.ticker.toUpperCase())
                        )
                        .map(({ id: _id, rowIndex: _r, ...rest }) => rest);

                      const rowsToAppend = existingTickers.has(sym)
                        ? localToMigrate
                        : [...localToMigrate, newRow];

                      if (rowsToAppend.length > 0) {
                        if (rowsToAppend.length === 1) {
                          await appendWatchlistItemToSheet(
                            accessToken,
                            connectedSheet.spreadsheetId,
                            ensured.tab.title,
                            rowsToAppend[0]
                          );
                        } else {
                          await appendWatchlistItemsBatchToSheet(
                            accessToken,
                            connectedSheet.spreadsheetId,
                            ensured.tab.title,
                            rowsToAppend
                          );
                        }
                      }

                      if (watchlistItems.length > 0) {
                        setWatchlistItems([]);
                      }

                      const finalRes = await readWatchlistFromSheet(
                        accessToken,
                        connectedSheet.spreadsheetId,
                        ensured.tabs
                      );
                      setConnectedSheet((prev) => (prev ? { ...prev, tabs: ensured.tabs } : prev));
                      setWatchlistTab(ensured.tab);
                      setSheetWatchlist(finalRes.items);

                      pushToast(
                        'Saved to Watchlist Sheet',
                        `${newRow.name} (${sym}) added to "${ensured.tab.title}" tab.`,
                        'gain'
                      );

                      void fetchMarketQuotes([sym], { forceLive: true }).then((res) => {
                        const q = res.quotes[sym];
                        if (q && res.sources[sym] !== 'fallback') {
                          setQuotes((prev) => ({ ...prev, [sym]: q }));
                        }
                      });
                    } catch (err: any) {
                      setSheetWatchlist((prev) => prev.filter((w) => w.id !== tempId));
                      if (err?.name === 'AuthExpiredError') {
                        handleAuthExpired();
                        return;
                      }
                      const msg = err?.message || 'Failed to save watchlist item to Google Sheet.';
                      setSheetError(msg);
                      pushToast('Failed to Save Watchlist Item', msg, 'loss');
                    }
                  })();
                  return;
                }

                // Fallback when no Google Sheet is connected yet
                const next: WatchlistItem = {
                  ...item,
                  ticker: sym,
                  name: canonicalName || item.name || sym,
                  id: `${sym}-${Date.now()}`,
                  addedAt: Date.now(),
                };
                setWatchlistItems((prev) => [next, ...prev]);
                pushToast('Added to Watchlist', `${next.name} (${sym}) saved locally.`, 'info');
                void fetchMarketQuotes([sym], { forceLive: true }).then((res) => {
                  const q = res.quotes[sym];
                  if (q && res.sources[sym] !== 'fallback') {
                    setQuotes((prev) => ({ ...prev, [sym]: q }));
                  }
                });
              }}
              onRemoveItem={(id) => {
                if (accessToken && connectedSheet && watchlistTab) {
                  const target = sheetWatchlist.find((w) => w.id === id);
                  if (!target?.rowIndex) return;
                  setConfirmRequest({
                    title: 'Remove Watchlist Item',
                    description: `Delete row #${target.rowIndex} (${target.name} · ${target.ticker}) from the "${watchlistTab.title}" tab in "${connectedSheet.title}"?`,
                    details: [
                      `Stock Name: ${target.name}`,
                      `Ticker: ${target.ticker} · Row #${target.rowIndex}`,
                    ],
                    confirmLabel: 'Delete Row',
                    variant: 'danger',
                    onConfirm: async () => {
                      try {
                        await deleteWatchlistItemFromSheet(
                          accessToken,
                          connectedSheet.spreadsheetId,
                          watchlistTab.sheetId,
                          target.rowIndex!
                        );
                        await loadTrades(accessToken, connectedSheet);
                        pushToast(
                          'Removed from Watchlist',
                          `${target.name} (${target.ticker}) deleted from "${watchlistTab.title}".`,
                          'info'
                        );
                      } catch (err: any) {
                        if (err?.name === 'AuthExpiredError') {
                          handleAuthExpired();
                          return;
                        }
                        const msg = err?.message || 'Failed to delete watchlist item from Google Sheet.';
                        setSheetError(msg);
                        pushToast('Delete Failed', msg, 'loss');
                      }
                    },
                  });
                  return;
                }

                const removed = watchlistItems.find((w) => w.id === id);
                setWatchlistItems((prev) => prev.filter((w) => w.id !== id));
                if (removed) {
                  pushToast('Removed from Watchlist', `${removed.name} (${removed.ticker}) removed.`, 'info');
                }
              }}
              onUpdateItemFields={async (id, patch) => {
                const normalizedPatch: Partial<
                  Pick<WatchlistItem, 'notes' | 'customPe' | 'userTargetPrice'>
                > = {};
                if (patch.notes !== undefined) {
                  normalizedPatch.notes = patch.notes.trim();
                }
                if (patch.customPe !== undefined) {
                  normalizedPatch.customPe =
                    typeof patch.customPe === 'number' && Number.isFinite(patch.customPe) && patch.customPe >= 0
                      ? Number(patch.customPe.toFixed(2))
                      : null;
                }
                if (patch.userTargetPrice !== undefined) {
                  normalizedPatch.userTargetPrice =
                    typeof patch.userTargetPrice === 'number' &&
                    Number.isFinite(patch.userTargetPrice) &&
                    patch.userTargetPrice >= 0
                      ? Number(patch.userTargetPrice.toFixed(2))
                      : null;
                }

                const toastTitle =
                  patch.customPe !== undefined && patch.notes === undefined && patch.userTargetPrice === undefined
                    ? 'Avg / Med P/E Saved'
                    : patch.userTargetPrice !== undefined && patch.notes === undefined && patch.customPe === undefined
                      ? 'Target Price Saved'
                      : 'Watchlist Updated';

                if (accessToken && connectedSheet) {
                  const target = sheetWatchlist.find((w) => w.id === id);
                  if (!target) return;
                  try {
                    const ensured = await ensureWatchlistTab(
                      accessToken,
                      connectedSheet.spreadsheetId,
                      connectedSheet.tabs
                    );
                    let rowTarget = target;
                    if (!rowTarget.rowIndex) {
                      const existingRes = await readWatchlistFromSheet(
                        accessToken,
                        connectedSheet.spreadsheetId,
                        ensured.tabs
                      );
                      const matched = existingRes.items.find(
                        (w) => w.ticker.toUpperCase() === target.ticker.toUpperCase()
                      );
                      if (!matched?.rowIndex) {
                        throw new Error(`Could not locate ${target.ticker} in "${ensured.tab.title}".`);
                      }
                      rowTarget = matched;
                    }
                    const updatedItem: WatchlistItem = { ...rowTarget, ...normalizedPatch };
                    await updateWatchlistItemInSheet(
                      accessToken,
                      connectedSheet.spreadsheetId,
                      ensured.tab.title,
                      updatedItem
                    );
                    setSheetWatchlist((prev) =>
                      prev.map((w) => (w.id === id ? updatedItem : w))
                    );
                    if (normalizedPatch.userTargetPrice !== undefined) {
                      const sym = updatedItem.ticker.toUpperCase();
                      setLocalHoldingTargets((prev) => ({
                        ...prev,
                        [sym]: normalizedPatch.userTargetPrice ?? null,
                      }));
                      const holdingMatch = sheetHoldings.find(
                        (h) => h.ticker.toUpperCase() === sym
                      );
                      if (holdingMatch && holdingsTab) {
                        void updateHoldingUserTargetInSheet(
                          accessToken,
                          connectedSheet.spreadsheetId,
                          holdingsTab.title,
                          holdingMatch.rowIndex,
                          normalizedPatch.userTargetPrice ?? null
                        ).catch(() => {});
                        setSheetHoldings((prev) =>
                          prev.map((h) =>
                            h.ticker.toUpperCase() === sym
                              ? { ...h, userTargetPrice: normalizedPatch.userTargetPrice ?? null }
                              : h
                          )
                        );
                      }
                    }
                    setConnectedSheet((prev) => (prev ? { ...prev, tabs: ensured.tabs } : prev));
                    setWatchlistTab(ensured.tab);
                    pushToast(
                      toastTitle,
                      `Saved updates for ${target.ticker} in "${ensured.tab.title}".`,
                      'info'
                    );
                  } catch (err: any) {
                    if (err?.name === 'AuthExpiredError') {
                      handleAuthExpired();
                      return;
                    }
                    const msg = err?.message || 'Failed to save changes to Google Sheet.';
                    setSheetError(msg);
                    pushToast('Save Failed', msg, 'loss');
                    throw err;
                  }
                  return;
                }

                const target = watchlistItems.find((w) => w.id === id);
                setWatchlistItems((prev) =>
                  prev.map((w) => (w.id === id ? { ...w, ...normalizedPatch } : w))
                );
                if (target && normalizedPatch.userTargetPrice !== undefined) {
                  setLocalHoldingTargets((prev) => ({
                    ...prev,
                    [target.ticker.toUpperCase()]: normalizedPatch.userTargetPrice ?? null,
                  }));
                }
                if (target) {
                  pushToast(
                    toastTitle,
                    `Saved updates for ${target.ticker} locally.`,
                    'info'
                  );
                }
              }}
              onInspectTicker={(sym) => {
                setSelectedTrendSymbol(sym);
                setInspectToken((n) => n + 1);
                setActiveNav('trends');
              }}
              onTradeTicker={(sym, assetType: WatchlistAssetType) => {
                if (assetType === 'MUTUAL_FUND') {
                  handleOpenNewFundTrade('MUTUAL_FUND', sym);
                } else if (assetType === 'ETF') {
                  handleOpenNewFundTrade('ETF', sym);
                } else {
                  handleOpenNewTrade(sym);
                }
              }}
              onCreateAlertForTicker={(sym) => {
                setAlertPrefillTicker(sym);
                setActiveNav('alerts');
              }}
            />
          )}

          {activeNav === 'trends' && (
            <MarketTrendsView
              activeSymbol={selectedTrendSymbol}
              inspectToken={inspectToken}
              onSelectSymbol={setSelectedTrendSymbol}
              holdings={allHoldingsForCharts}
              trades={allTradesForCharts}
              quotes={quotes}
              darkMode={darkMode}
              onOpenNewTrade={handleOpenNewTrade}
              onCreateAlertForTicker={(sym) => {
                setAlertPrefillTicker(sym);
                setActiveNav('alerts');
              }}
            />
          )}

          {activeNav === 'transactions' && (
            <TransactionsView
              trades={trades}
              quotes={quotes}
              avanzaClass={avanzaClass}
              loading={loadingSheet}
              sheetTitle={connectedSheet?.title || 'Not Connected'}
              tabName={connectedSheet?.tabName || '—'}
              onAddTrade={() => handleOpenNewTrade()}
              onEditTrade={handleOpenEditTrade}
              onDeleteTrade={handleRequestDeleteTrade}
            />
          )}

          {activeNav === 'dividends' && (
            <DividendHistoryView
              dividends={dividends}
              holdings={holdings}
              trades={trades}
              loading={loadingSheet}
              connectedSheet={connectedSheet}
              hasDividendsTab={hasDividendsTab}
              onEnsureDividendsTab={handleEnsureDividendsTab}
              onAutoSyncDividends={handleAutoSyncDividends}
              onDeleteDividend={handleDeleteDividend}
              onRequestConfirm={setConfirmRequest}
            />
          )}

          {activeNav === 'alerts' && (
            <AlertsView
              permission={notifPermission}
              soundEnabled={soundEnabled}
              globalMoveThreshold={globalMoveThreshold}
              globalMoveEnabled={globalMoveEnabled}
              rules={alertRules}
              events={alertEvents}
              holdings={holdings}
              quotes={quotes}
              prefillTicker={alertPrefillTicker}
              onRequestPermission={handleRequestNotificationPermission}
              onToggleSound={() => setSoundEnabled((prev) => !prev)}
              onUpdateGlobalMove={(enabled, threshold) => {
                setGlobalMoveEnabled(enabled);
                setGlobalMoveThreshold(threshold);
              }}
              onAddRule={(rule) => {
                setAlertRules((prev) => [
                  {
                    ...rule,
                    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    createdAt: Date.now(),
                  },
                  ...prev,
                ]);
                pushToast(
                  'Alert Rule Created',
                  `Monitoring ${rule.ticker} automatically on every live price tick.`,
                  'info'
                );
              }}
              onToggleRule={(id) =>
                setAlertRules((prev) =>
                  prev.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r))
                )
              }
              onDeleteRule={(id) =>
                setAlertRules((prev) => prev.filter((r) => r.id !== id))
              }
              onSendTestNotification={handleSendTestNotification}
              onMarkAllRead={() =>
                setAlertEvents((prev) => prev.map((e) => ({ ...e, read: true })))
              }
              onClearEvents={() => setAlertEvents([])}
            />
          )}

          {activeNav === 'sheet' && (
            <SheetSelectorView
              accessToken={accessToken}
              connectedSheet={connectedSheet}
              sheetIsEmpty={sheetIsEmpty}
              hasRecognizedHeaders={hasRecognizedHeaders}
              onSheetConnected={handleSheetConnected}
              onSwitchTab={handleSwitchTab}
              onHeadersInitialized={async () => {
                if (connectedSheet) {
                  await loadTrades(accessToken, connectedSheet);
                  pushToast('Headers Written', `Initialized A1:L1 in "${connectedSheet.tabName}".`, 'info');
                }
              }}
              onRequestConfirm={setConfirmRequest}
              onAuthExpired={handleAuthExpired}
            />
          )}
        </main>
      </div>

      {/* Trade Entry / Edit Modal */}
      <TradeModal
        open={tradeModalOpen}
        editingTrade={editingTrade}
        defaultTicker={defaultTradeTicker}
        sheetLabel={connectedSheet ? `${connectedSheet.title} · ${connectedSheet.tabName}` : 'Google Sheet'}
        avanzaClass={avanzaClass}
        onChangeAvanzaClass={setAvanzaClass}
        existingQuotes={quotes}
        existingTrades={trades}
        onQuoteFetched={(quote) => {
          setQuotes((prev) => ({ ...prev, [quote.symbol.toUpperCase()]: quote }));
        }}
        onClose={() => {
          setTradeModalOpen(false);
          setEditingTrade(null);
        }}
        onSubmitTrade={handleSubmitTradeForm}
      />

      {/* Mutual Fund / ETF Trade Entry / Edit Modal */}
      <FundTradeModal
        open={fundModalOpen}
        category={fundModalCategory}
        editingRecord={editingFundRecord}
        defaultTicker={defaultFundTicker}
        sheetLabel={
          connectedSheet
            ? `${connectedSheet.title} · ${
                (fundModalCategory === 'MUTUAL_FUND' ? mutualFundsTab?.title : etfsTab?.title) ||
                getDefaultFundTabName(fundModalCategory)
              }`
            : 'Google Sheet'
        }
        existingQuotes={quotes}
        onQuoteFetched={(quote) => {
          setQuotes((prev) => ({ ...prev, [quote.symbol.toUpperCase()]: quote }));
        }}
        onClose={() => {
          setFundModalOpen(false);
          setEditingFundRecord(null);
        }}
        onSubmit={handleSubmitFundForm}
      />

      {/* Create Brand-New Google Sheet Modal */}
      <CreateSheetModal
        open={createSheetModalOpen}
        onClose={() => setCreateSheetModalOpen(false)}
        onSubmit={handleRequestCreateNewSheet}
      />

      {/* Mandatory Explicit Confirmation Modal for ALL Google Sheets Mutations */}
      <ConfirmModal request={confirmRequest} onClose={() => setConfirmRequest(null)} />

      {/* Google Session Expiry Check Modal (prompts 5 mins before token expiration) */}
      {sessionWarningDeadline !== null && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="session-expiry-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#0c0e14]">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-amber-200 bg-amber-50 text-amber-600 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-400">
                <Clock className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3
                  id="session-expiry-title"
                  className="font-display text-base font-semibold text-slate-900 dark:text-white"
                >
                  Are you still active?
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                  Your Google account session is about to expire. Would you like to keep the page active?
                </p>
                <div className="mt-3 flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900/70">
                  <span className="text-slate-500 dark:text-slate-400">
                    Automatic sign-out in
                  </span>
                  <span className="font-mono text-sm font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                    {String(Math.floor(sessionSecondsLeft / 60)).padStart(2, '0')}:
                    {String(sessionSecondsLeft % 60).padStart(2, '0')}
                  </span>
                </div>
                {sessionRenewError && (
                  <p className="mt-2.5 text-xs text-rose-600 dark:text-rose-400">
                    {sessionRenewError}
                  </p>
                )}
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => void handleSignOut()}
                disabled={renewingSession}
                className="rounded-md border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Sign Out Now
              </button>
              <button
                type="button"
                onClick={() => void handleKeepSessionActive()}
                disabled={renewingSession}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
              >
                {renewingSession && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
                <span>{renewingSession ? 'Refreshing Session...' : 'Yes, Keep Active'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Live Push Alert & Sync Toast Stack */}
      {toasts.length > 0 && (
        <div
          className="fixed right-4 bottom-4 z-50 flex w-full max-w-sm flex-col gap-2"
          aria-live="polite"
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3.5 shadow-lg dark:border-slate-700 dark:bg-[#131a27]"
            >
              <div className="min-w-0">
                <div
                  className={`text-xs font-semibold ${
                    toast.tone === 'gain'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : toast.tone === 'loss'
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-900 dark:text-white'
                  }`}
                >
                  {toast.title}
                </div>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">{toast.body}</p>
              </div>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((t) => t.id !== toast.id))}
                aria-label="Dismiss notification"
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
