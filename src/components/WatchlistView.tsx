import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bell,
  Briefcase,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  ChartRange,
  Holding,
  MarketChartData,
  TickerSearchResult,
  Trade,
  WatchlistAssetType,
  WatchlistItem,
  WatchlistMetrics,
} from '../types/portfolio';
import {
  ensureDirectoryLoaded,
  fetchMarketChart,
  fetchWatchlistMetrics,
  getDirectorySector,
  QuoteSource,
  searchMarketTickers,
} from '../services/marketApi';
import { inferCurrencyFromTicker } from '../utils/avanzaFees';
import {
  formatCurrency,
  formatPercent,
  formatSignedCurrency,
  getRsi14HighlightClass,
  resolveWatchlistSector,
  WATCHLIST_SECTOR_OPTIONS,
} from '../utils/portfolioMath';
import {
  looksLikeTicker,
  registerCanonicalStockName,
  resolveAliasTicker,
  resolveCanonicalStockName,
} from '../utils/stockNameResolver';
import { ColumnDef, useColumnOrder } from '../hooks/useColumnOrder';
import { ColumnOrderMenu } from './ColumnOrderMenu';
import { StockTechnicalChart } from './StockTechnicalChart';

interface WatchlistViewProps {
  items: WatchlistItem[];
  trades: Trade[];
  holdings?: Holding[];
  darkMode: boolean;
  connectedSheetTitle?: string | null;
  hasWatchlistTab?: boolean;
  localPendingCount?: number;
  loadingSheet?: boolean;
  onEnsureWatchlistTab?: () => void;
  onAddItem: (item: Omit<WatchlistItem, 'id' | 'addedAt'>) => void;
  onRemoveItem: (id: string) => void;
  onUpdateItemFields?: (
    id: string,
    patch: Partial<Pick<WatchlistItem, 'notes' | 'customPe' | 'userTargetPrice'>>
  ) => Promise<void> | void;
  onInspectTicker: (symbol: string) => void;
  onTradeTicker: (symbol: string, assetType: WatchlistAssetType) => void;
  onCreateAlertForTicker: (symbol: string) => void;
}

type EditableWatchlistField = 'customPe' | 'userTargetPrice' | 'notes';

type SortKey =
  | 'name'
  | 'price'
  | 'analystTargetPrice'
  | 'analystUpside'
  | 'userTargetPrice'
  | 'changePercent'
  | 'sma50'
  | 'sma200'
  | 'rsi14'
  | 'pe'
  | 'customPe'
  | 'netDebt'
  | 'debtToEbitda';

type FilterTab = 'ALL' | WatchlistAssetType;

type WatchlistColumnId =
  | 'name'
  | 'price'
  | 'analystTargetPrice'
  | 'analystUpside'
  | 'userTargetPrice'
  | 'sma50'
  | 'sma200'
  | 'rsi14'
  | 'pe'
  | 'customPe'
  | 'netDebt'
  | 'debtToEbitda'
  | 'notes'
  | 'actions';

const WATCHLIST_COLUMNS: ReadonlyArray<ColumnDef & { id: WatchlistColumnId }> = [
  { id: 'name', label: 'Instrument', align: 'left' },
  { id: 'price', label: 'Live Price', align: 'right' },
  { id: 'analystTargetPrice', label: 'Analyst Target', align: 'right' },
  { id: 'analystUpside', label: 'Analyst Upside', align: 'right' },
  { id: 'userTargetPrice', label: 'User Target', align: 'right' },
  { id: 'sma50', label: 'SMA50', align: 'right' },
  { id: 'sma200', label: 'SMA200', align: 'right' },
  { id: 'rsi14', label: 'RSI14', align: 'right' },
  { id: 'pe', label: 'P/E', align: 'right' },
  { id: 'customPe', label: 'Avg / Med P/E', align: 'right' },
  { id: 'netDebt', label: 'Net Debt', align: 'right' },
  { id: 'debtToEbitda', label: 'Debt/EBITDA', align: 'right' },
  { id: 'notes', label: 'Remarks', align: 'left' },
  { id: 'actions', label: 'Actions', align: 'right' },
];

const WATCHLIST_DEFAULT_ORDER: readonly WatchlistColumnId[] = WATCHLIST_COLUMNS.map((c) => c.id);

const QUICK_SUGGESTIONS: Array<{
  ticker: string;
  name: string;
  assetType: WatchlistAssetType;
  exchange: string;
}> = [
  { ticker: 'AAPL', name: 'Apple Inc.', assetType: 'STOCK', exchange: 'NASDAQ' },
  { ticker: 'INVE-B.ST', name: 'Investor AB ser. B', assetType: 'STOCK', exchange: 'STO' },
  { ticker: 'MSFT', name: 'Microsoft Corporation', assetType: 'STOCK', exchange: 'NASDAQ' },
  { ticker: 'NOVO-B.CO', name: 'Novo Nordisk A/S', assetType: 'STOCK', exchange: 'CPH' },
  { ticker: 'VOO', name: 'Vanguard S&P 500 ETF', assetType: 'ETF', exchange: 'ARCA' },
  { ticker: 'QQQ', name: 'Invesco QQQ Trust', assetType: 'ETF', exchange: 'NASDAQ' },
];

const CHART_RANGES: Array<{ value: ChartRange; label: string }> = [
  { value: '1mo', label: '1M' },
  { value: '3mo', label: '3M' },
  { value: '6mo', label: '6M' },
  { value: '1y', label: '1Y' },
  { value: '5y', label: '5Y' },
];

function mapQuoteTypeToAssetType(quoteType?: string): WatchlistAssetType {
  const t = String(quoteType || '').toUpperCase();
  if (t.includes('MUTUAL')) return 'MUTUAL_FUND';
  if (t.includes('ETF')) return 'ETF';
  return 'STOCK';
}

function assetTypeLabel(assetType: WatchlistAssetType): string {
  if (assetType === 'MUTUAL_FUND') return 'FUND';
  if (assetType === 'ETF') return 'ETF';
  return 'STOCK';
}

function formatCompactMoney(value: number | null, currency?: string | null): string {
  if (value === null || !Number.isFinite(value)) return 'N/A';
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  let formatted = '';
  if (abs >= 1e12) formatted = `${(abs / 1e12).toFixed(2)}T`;
  else if (abs >= 1e9) formatted = `${(abs / 1e9).toFixed(2)}B`;
  else if (abs >= 1e6) formatted = `${(abs / 1e6).toFixed(1)}M`;
  else if (abs >= 1e3) formatted = `${(abs / 1e3).toFixed(1)}K`;
  else formatted = abs.toFixed(0);

  const cur = (currency || '').toUpperCase();
  if (cur === 'USD') return `${sign}$${formatted}`;
  if (cur === 'EUR') return `${sign}€${formatted}`;
  if (cur === 'GBP') return `${sign}£${formatted}`;
  if (cur) return `${sign}${formatted} ${cur}`;
  return `${sign}${formatted}`;
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

const SECTOR_GROUP_STORAGE_KEY = 'meridian_watchlist_group_sector_v1';
const SECTOR_OVERRIDES_STORAGE_KEY = 'meridian_watchlist_sector_overrides_v1';

const SECTOR_TAIL_ORDER: Record<string, number> = {
  'ETFs & Index Funds': 1,
  'Mutual Funds': 2,
  Commodities: 3,
  'Digital Assets': 4,
  Other: 5,
};

function toSectorAnchorId(sector: string): string {
  return `watchlist-sector-${sector.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
}

export function WatchlistView({
  items,
  trades,
  holdings = [],
  darkMode,
  connectedSheetTitle,
  hasWatchlistTab,
  localPendingCount = 0,
  loadingSheet = false,
  onEnsureWatchlistTab,
  onAddItem,
  onRemoveItem,
  onUpdateItemFields,
  onInspectTicker,
  onTradeTicker,
  onCreateAlertForTicker,
}: WatchlistViewProps) {
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<TickerSearchResult[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [searching, setSearching] = useState(false);
  const [addingItem, setAddingItem] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const [filterTab, setFilterTab] = useState<FilterTab>('ALL');
  const [tableFilter, setTableFilter] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const [metricsMap, setMetricsMap] = useState<Record<string, WatchlistMetrics>>({});
  const [metricsSource, setMetricsSource] = useState<QuoteSource | null>(null);
  const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null);
  const [loadingMetrics, setLoadingMetrics] = useState(false);

  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [chartRange, setChartRange] = useState<ChartRange>('6mo');
  const [chartData, setChartData] = useState<MarketChartData | null>(null);
  const [loadingChart, setLoadingChart] = useState(false);

  const [editingCell, setEditingCell] = useState<{
    id: string;
    field: EditableWatchlistField;
  } | null>(null);
  const [cellDraft, setCellDraft] = useState('');
  const [savingCellKey, setSavingCellKey] = useState<string | null>(null);
  const [expandedDrafts, setExpandedDrafts] = useState<
    Record<string, { customPe?: string; userTargetPrice?: string; notes?: string }>
  >({});

  const [groupBySector, setGroupBySector] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem(SECTOR_GROUP_STORAGE_KEY);
      if (saved === 'false') return false;
    } catch {
      // Ignore storage access errors
    }
    return true;
  });
  const [collapsedSectors, setCollapsedSectors] = useState<Record<string, boolean>>({});
  const [sectorOverrides, setSectorOverrides] = useState<Record<string, string>>(() => {
    try {
      const raw = window.localStorage.getItem(SECTOR_OVERRIDES_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const clean: Record<string, string> = {};
        Object.entries(parsed).forEach(([k, v]) => {
          if (typeof v === 'string' && v.trim()) {
            clean[k.toUpperCase()] = v.trim();
          }
        });
        return clean;
      }
    } catch {
      // Ignore storage parse errors
    }
    return {};
  });

  const reqIdRef = useRef(0);
  const searchReqIdRef = useRef(0);
  const lastSearchQueryRef = useRef('');
  const prevSymbolsRef = useRef<Set<string>>(new Set());
  const [directoryReadyTick, setDirectoryReadyTick] = useState(0);

  const heldTickersSet = useMemo(() => {
    const set = new Set<string>();
    for (const h of holdings) {
      const upper = h.ticker?.trim().toUpperCase();
      if (!upper) continue;
      set.add(upper);
      const alias = resolveAliasTicker(upper);
      if (alias) set.add(alias.toUpperCase());
    }
    return set;
  }, [holdings]);

  useEffect(() => {
    let active = true;
    void ensureDirectoryLoaded().then((loaded) => {
      if (active && loaded) {
        setDirectoryReadyTick((n) => n + 1);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(SECTOR_GROUP_STORAGE_KEY, groupBySector ? 'true' : 'false');
    } catch {
      // Ignore storage errors
    }
  }, [groupBySector]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SECTOR_OVERRIDES_STORAGE_KEY, JSON.stringify(sectorOverrides));
    } catch {
      // Ignore storage errors
    }
  }, [sectorOverrides]);

  const {
    columnOrder,
    draggedColId,
    dragOverColId,
    isCustomized: isColsCustomized,
    reorderColumns,
    moveColumn,
    resetColumnOrder,
    getHeaderDragProps,
  } = useColumnOrder('meridian_col_order_watchlist_v1', WATCHLIST_DEFAULT_ORDER);
  const symbolsKey = useMemo(
    () =>
      Array.from(new Set(items.map((i) => i.ticker.trim().toUpperCase())))
        .sort()
        .join(','),
    [items]
  );

  const refreshMetrics = useCallback(
    async (forceLive = false) => {
      const symbols = symbolsKey ? symbolsKey.split(',').filter(Boolean) : [];
      if (symbols.length === 0) {
        setMetricsMap({});
        setMetricsSource(null);
        setLastFetchedAt(null);
        return;
      }

      const reqId = ++reqIdRef.current;
      setLoadingMetrics(true);
      try {
        const res = await fetchWatchlistMetrics(symbols, { forceLive });
        if (reqId !== reqIdRef.current) return;
        setMetricsMap((prev) => ({ ...prev, ...res.metrics }));
        setMetricsSource(res.source);
        setLastFetchedAt(res.fetchedAt);
      } finally {
        if (reqId === reqIdRef.current) {
          setLoadingMetrics(false);
        }
      }
    },
    [symbolsKey]
  );

  // Fetch on mount & force fresh fetch whenever a new item is added so analyst target prices are immediately current
  useEffect(() => {
    const current = new Set(symbolsKey ? symbolsKey.split(',').filter(Boolean) : []);
    let hasNewSymbol = false;
    current.forEach((s) => {
      if (!prevSymbolsRef.current.has(s)) hasNewSymbol = true;
    });
    prevSymbolsRef.current = current;
    void refreshMetrics(hasNewSymbol);
  }, [symbolsKey, refreshMetrics]);

  // Auto-refresh live metrics & analyst target prices every 60s while viewing Watchlist
  useEffect(() => {
    if (!symbolsKey) return;
    const id = window.setInterval(() => {
      void refreshMetrics(true);
    }, 60_000);
    return () => window.clearInterval(id);
  }, [symbolsKey, refreshMetrics]);

  // Autocomplete search for Stocks, ETFs, and Mutual Funds
  useEffect(() => {
    const clean = query.trim();
    const cleanLower = clean.toLowerCase();
    if (!cleanLower) {
      searchReqIdRef.current += 1;
      lastSearchQueryRef.current = '';
      setSearchResults([]);
      setSearching(false);
      return;
    }
    const reqId = ++searchReqIdRef.current;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const results = await searchMarketTickers(clean).catch(() => []);
        if (reqId !== searchReqIdRef.current) return;
        lastSearchQueryRef.current = cleanLower;
        setSearchResults(results);
      } finally {
        if (reqId === searchReqIdRef.current) {
          setSearching(false);
        }
      }
    }, 200);
    return () => window.clearTimeout(timer);
  }, [query]);

  // Load inline chart when a row is expanded
  useEffect(() => {
    if (!expandedTicker) {
      setChartData(null);
      return;
    }
    let cancelled = false;
    setLoadingChart(true);
    fetchMarketChart(expandedTicker, chartRange)
      .then((data) => {
        if (!cancelled) setChartData(data);
      })
      .catch(() => {
        if (!cancelled) setChartData(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingChart(false);
      });
    return () => {
      cancelled = true;
    };
  }, [expandedTicker, chartRange]);

  const handleSelectSuggestion = (item: {
    ticker: string;
    name: string;
    assetType: WatchlistAssetType;
    exchange?: string;
  }) => {
    const sym = item.ticker.trim().toUpperCase();
    if (!sym) return;
    if (items.some((existing) => existing.ticker.toUpperCase() === sym)) {
      setAddError(`${sym} is already in your watchlist.`);
      setShowDropdown(false);
      return;
    }

    const canonicalName = resolveCanonicalStockName(sym, {
      candidateName: item.name,
      existingTrades: trades,
    });
    if (canonicalName && canonicalName.toUpperCase() !== sym) {
      registerCanonicalStockName(sym, canonicalName);
    }

    setAddError(null);
    setQuery('');
    setSearchResults([]);
    setShowDropdown(false);
    onAddItem({
      ticker: sym,
      name: canonicalName || item.name || sym,
      assetType: item.assetType,
      exchange: item.exchange,
    });
  };

  const handleManualAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (addingItem) return;
    setAddError(null);
    const raw = query.trim();
    if (!raw) return;

    const cleanLower = raw.toLowerCase();
    const upper = raw.toUpperCase();
    const dotClass = upper.match(/^([A-Z]{1,5})\.([AB])$/);
    const hyphenUpper = dotClass ? `${dotClass[1]}-${dotClass[2]}` : upper;
    const aliasResolved = resolveAliasTicker(raw);

    let hits: TickerSearchResult[] =
      lastSearchQueryRef.current === cleanLower && !searching ? searchResults : [];

    if (hits.length === 0 || (aliasResolved && !hits.some((h) => h.symbol.toUpperCase() === aliasResolved))) {
      setAddingItem(true);
      try {
        hits = await searchMarketTickers(aliasResolved || raw).catch(() => []);
        if (hits.length === 0 && aliasResolved) {
          hits = await searchMarketTickers(raw).catch(() => []);
        }
      } finally {
        setAddingItem(false);
      }
    }

    const exactHit = hits.find((r) => {
      const symUp = r.symbol.toUpperCase();
      const isinUp = (r.isin || '').toUpperCase();
      return (
        symUp === upper ||
        symUp === hyphenUpper ||
        (isinUp !== '' && isinUp === upper) ||
        (aliasResolved !== null && symUp === aliasResolved)
      );
    });

    if (exactHit) {
      handleSelectSuggestion({
        ticker: exactHit.symbol,
        name: exactHit.name,
        assetType: mapQuoteTypeToAssetType(exactHit.type),
        exchange: exactHit.exchange,
      });
      return;
    }

    if (aliasResolved) {
      handleSelectSuggestion({
        ticker: aliasResolved,
        name: resolveCanonicalStockName(aliasResolved),
        assetType: aliasResolved.startsWith('GBSE.') || aliasResolved === 'XACTHDIV.ST' ? 'ETF' : 'STOCK',
      });
      return;
    }

    const prefixExchangeHit = hits.find((r) => r.symbol.toUpperCase().startsWith(`${upper}.`));
    if (prefixExchangeHit) {
      handleSelectSuggestion({
        ticker: prefixExchangeHit.symbol,
        name: prefixExchangeHit.name,
        assetType: mapQuoteTypeToAssetType(prefixExchangeHit.type),
        exchange: prefixExchangeHit.exchange,
      });
      return;
    }

    const isLikelyRawTicker =
      looksLikeTicker(raw) &&
      (/[.^=-]/.test(upper) || raw === upper);

    if (hits.length > 0 && (!isLikelyRawTicker || hits[0].symbol.toUpperCase() === upper)) {
      const best = hits[0];
      handleSelectSuggestion({
        ticker: best.symbol,
        name: best.name,
        assetType: mapQuoteTypeToAssetType(best.type),
        exchange: best.exchange,
      });
      return;
    }

    if (looksLikeTicker(raw) && /^[A-Z0-9.^=-]{1,20}$/.test(hyphenUpper)) {
      handleSelectSuggestion({
        ticker: hyphenUpper,
        name: resolveCanonicalStockName(hyphenUpper) || hyphenUpper,
        assetType: 'STOCK',
      });
      return;
    }

    setAddError(
      `No matching stock, ETF, or mutual fund found for "${raw}". Select a suggestion or include the exchange suffix (e.g. AAPL, INVE-B.ST, GBSE.MI).`
    );
  };

  const startInlineEdit = (item: WatchlistItem, field: EditableWatchlistField) => {
    setEditingCell({ id: item.id, field });
    if (field === 'notes') {
      setCellDraft(item.notes || '');
    } else if (field === 'customPe') {
      setCellDraft(
        typeof item.customPe === 'number' && Number.isFinite(item.customPe)
          ? String(item.customPe)
          : ''
      );
    } else {
      setCellDraft(
        typeof item.userTargetPrice === 'number' && Number.isFinite(item.userTargetPrice)
          ? String(item.userTargetPrice)
          : ''
      );
    }
  };

  const cancelInlineEdit = () => {
    setEditingCell(null);
    setCellDraft('');
  };

  const parseNumericInput = (raw: string): number | null => {
    const trimmed = raw.trim().replace(',', '.');
    if (!trimmed) return null;
    const val = Number.parseFloat(trimmed);
    return Number.isFinite(val) && val >= 0 ? Number(val.toFixed(2)) : null;
  };

  const saveInlineField = async (itemId: string, field: EditableWatchlistField, rawValue: string) => {
    if (!onUpdateItemFields) return;
    const key = `${itemId}:${field}`;
    setSavingCellKey(key);
    try {
      const patch =
        field === 'notes'
          ? { notes: rawValue }
          : field === 'customPe'
            ? { customPe: parseNumericInput(rawValue) }
            : { userTargetPrice: parseNumericInput(rawValue) };
      await onUpdateItemFields(itemId, patch);
      setEditingCell(null);
      setCellDraft('');
    } catch {
      // Keep draft open if save fails
    } finally {
      setSavingCellKey((curr) => (curr === key ? null : curr));
    }
  };

  const saveExpandedFields = async (item: WatchlistItem) => {
    if (!onUpdateItemFields) return;
    const draft = expandedDrafts[item.id];
    if (!draft) return;
    const key = `${item.id}:expanded`;
    setSavingCellKey(key);
    try {
      const patch: Partial<Pick<WatchlistItem, 'notes' | 'customPe' | 'userTargetPrice'>> = {};
      if (draft.customPe !== undefined) patch.customPe = parseNumericInput(draft.customPe);
      if (draft.userTargetPrice !== undefined)
        patch.userTargetPrice = parseNumericInput(draft.userTargetPrice);
      if (draft.notes !== undefined) patch.notes = draft.notes;
      await onUpdateItemFields(item.id, patch);
      setExpandedDrafts((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    } catch {
      // Keep draft intact if save fails
    } finally {
      setSavingCellKey((curr) => (curr === key ? null : curr));
    }
  };

  const handleSort = (nextKey: SortKey) => {
    if (sortKey === nextKey) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(nextKey);
      setSortDir(nextKey === 'name' ? 'asc' : 'desc');
    }
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return <ArrowUpDown className="ml-1 inline h-3 w-3 opacity-40" />;
    return sortDir === 'asc' ? (
      <ArrowUp className="ml-1 inline h-3 w-3 text-blue-600 dark:text-blue-400" />
    ) : (
      <ArrowDown className="ml-1 inline h-3 w-3 text-blue-600 dark:text-blue-400" />
    );
  };

  const rows = useMemo(() => {
    const q = tableFilter.trim().toLowerCase();
    const mapped = items
      .filter((item) => filterTab === 'ALL' || item.assetType === filterTab)
      .map((item) => {
        const sym = item.ticker.toUpperCase();
        const m = metricsMap[sym];
        const displayName = m?.name && m.name !== item.ticker ? m.name : item.name;
        const autoSector = resolveWatchlistSector({
          ticker: sym,
          name: displayName,
          assetType: item.assetType,
          liveSector: m?.sector || getDirectorySector(sym),
        });
        const sector = sectorOverrides[sym] || autoSector;
        return { item, m, displayName, autoSector, sector };
      })
      .filter(({ item, displayName, sector }) => {
        if (!q) return true;
        return (
          item.ticker.toLowerCase().includes(q) ||
          displayName.toLowerCase().includes(q) ||
          sector.toLowerCase().includes(q) ||
          (item.exchange || '').toLowerCase().includes(q) ||
          (item.notes || '').toLowerCase().includes(q)
        );
      });

    mapped.sort((a, b) => {
      const mul = sortDir === 'asc' ? 1 : -1;
      if (sortKey === 'name') {
        return a.displayName.localeCompare(b.displayName) * mul;
      }
      const getVal = (row: typeof a): number | null => {
        if (sortKey === 'customPe') {
          return row.item.customPe ?? row.m?.medianPe ?? row.m?.avgPe ?? null;
        }
        if (sortKey === 'userTargetPrice') {
          return row.item.userTargetPrice ?? null;
        }
        const m = row.m;
        if (!m) return null;
        if (sortKey === 'price') return m.price;
        if (sortKey === 'analystTargetPrice') return m.analystTargetPrice;
        if (sortKey === 'analystUpside') {
          return m.analystTargetPrice !== null && m.price > 0
            ? ((m.analystTargetPrice - m.price) / m.price) * 100
            : null;
        }
        if (sortKey === 'changePercent') return m.changePercent;
        if (sortKey === 'sma50') return m.sma50;
        if (sortKey === 'sma200') return m.sma200;
        if (sortKey === 'rsi14') return m.rsi14;
        if (sortKey === 'pe') return m.pe;
        if (sortKey === 'netDebt') return m.netDebt;
        if (sortKey === 'debtToEbitda') return m.debtToEbitda;
        return null;
      };
      const av = getVal(a);
      const bv = getVal(b);
      if (av === null && bv === null) return 0;
      if (av === null) return 1; // keep N/A rows at bottom regardless of sort dir
      if (bv === null) return -1;
      return (av - bv) * mul;
    });

    return mapped;
  }, [items, metricsMap, sectorOverrides, filterTab, tableFilter, sortKey, sortDir, directoryReadyTick]);

  const sectorSections = useMemo(() => {
    const groups = new Map<string, typeof rows>();
    rows.forEach((row) => {
      const bucket = groups.get(row.sector);
      if (bucket) {
        bucket.push(row);
      } else {
        groups.set(row.sector, [row]);
      }
    });

    return Array.from(groups.entries())
      .sort(([secA, rowsA], [secB, rowsB]) => {
        const tailA = SECTOR_TAIL_ORDER[secA] ?? 0;
        const tailB = SECTOR_TAIL_ORDER[secB] ?? 0;
        if (tailA !== tailB) return tailA - tailB;
        if (tailA === 0 && rowsB.length !== rowsA.length) {
          return rowsB.length - rowsA.length;
        }
        return secA.localeCompare(secB);
      })
      .map(([sector, secRows]) => {
        let belowBothCount = 0;
        let belowOneSmaCount = 0;
        let oversoldCount = 0;
        const peVals: number[] = [];

        secRows.forEach(({ m }) => {
          if (!m) return;
          const live = m.price > 0 ? m.price : null;
          const b50 = live !== null && m.sma50 !== null && live < m.sma50;
          const b200 = live !== null && m.sma200 !== null && live < m.sma200;
          if (b50 && b200) belowBothCount += 1;
          else if (b50 || b200) belowOneSmaCount += 1;
          if (m.rsi14 !== null && m.rsi14 <= 30) oversoldCount += 1;
          if (m.pe !== null && m.pe > 0) peVals.push(m.pe);
        });

        const avgPe =
          peVals.length > 0 ? peVals.reduce((acc, v) => acc + v, 0) / peVals.length : null;

        return {
          sector,
          anchorId: toSectorAnchorId(sector),
          rows: secRows,
          belowBothCount,
          belowOneSmaCount,
          oversoldCount,
          avgPe,
        };
      });
  }, [rows]);

  const allSectorsCollapsed =
    sectorSections.length > 0 && sectorSections.every((s) => Boolean(collapsedSectors[s.sector]));

  const toggleSectorCollapsed = (sector: string) => {
    setCollapsedSectors((prev) => ({ ...prev, [sector]: !prev[sector] }));
  };

  const handleToggleAllSectors = () => {
    if (allSectorsCollapsed) {
      setCollapsedSectors({});
    } else {
      const next: Record<string, boolean> = {};
      sectorSections.forEach((s) => {
        next[s.sector] = true;
      });
      setCollapsedSectors(next);
    }
  };

  const jumpToSector = (sector: string, anchorId: string) => {
    setCollapsedSectors((prev) => ({ ...prev, [sector]: false }));
    window.requestAnimationFrame(() => {
      const el = document.getElementById(anchorId);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  };

  const setTickerSectorOverride = (sym: string, value: string) => {
    const cleanSym = sym.toUpperCase();
    const trimmed = value.trim();
    setSectorOverrides((prev) => {
      const next = { ...prev };
      if (!trimmed) {
        delete next[cleanSym];
      } else {
        next[cleanSym] = trimmed;
      }
      return next;
    });
  };

  const counts = useMemo(() => {
    let stocks = 0;
    let etfs = 0;
    let funds = 0;
    let aboveSma50 = 0;
    let aboveSma200 = 0;
    let oversold = 0;
    let overbought = 0;
    const peValues: number[] = [];

    items.forEach((item) => {
      if (item.assetType === 'ETF') etfs += 1;
      else if (item.assetType === 'MUTUAL_FUND') funds += 1;
      else stocks += 1;

      const m = metricsMap[item.ticker.toUpperCase()];
      if (!m) return;
      if (m.sma50 !== null && m.price >= m.sma50) aboveSma50 += 1;
      if (m.sma200 !== null && m.price >= m.sma200) aboveSma200 += 1;
      if (m.rsi14 !== null && m.rsi14 <= 30) oversold += 1;
      if (m.rsi14 !== null && m.rsi14 >= 70) overbought += 1;
      if (m.pe !== null && m.pe > 0) peValues.push(m.pe);
    });

    const avgPe =
      peValues.length > 0
        ? peValues.reduce((acc, v) => acc + v, 0) / peValues.length
        : null;

    return { stocks, etfs, funds, aboveSma50, aboveSma200, oversold, overbought, avgPe };
  }, [items, metricsMap]);

  const renderWatchlistTable = (tableRows: typeof rows) => (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
            {columnOrder.map((rawColId, colIdx) => {
              const colId = rawColId as WatchlistColumnId;
              const pad =
                colIdx === 0
                  ? 'pl-5 pr-3'
                  : colIdx === columnOrder.length - 1
                    ? 'pl-3 pr-5'
                    : 'px-3';
              const isDragging = draggedColId === colId;
              const isDragOver = dragOverColId === colId && draggedColId !== colId;
              const dragClass = isDragging
                ? 'opacity-40'
                : isDragOver
                  ? 'bg-blue-50/80 dark:bg-blue-950/40 border-l-2 border-l-blue-500'
                  : '';

              const headerContent = (() => {
                switch (colId) {
                  case 'name':
                    return (
                      <button type="button" onClick={() => handleSort('name')} className="hover:text-slate-900 dark:hover:text-white">
                        Instrument {renderSortIcon('name')}
                      </button>
                    );
                  case 'price':
                    return (
                      <button type="button" onClick={() => handleSort('price')} className="hover:text-slate-900 dark:hover:text-white">
                        Live Price {renderSortIcon('price')}
                      </button>
                    );
                  case 'analystTargetPrice':
                    return (
                      <button type="button" onClick={() => handleSort('analystTargetPrice')} className="hover:text-slate-900 dark:hover:text-white">
                        Analyst Target {renderSortIcon('analystTargetPrice')}
                      </button>
                    );
                  case 'analystUpside':
                    return (
                      <button type="button" onClick={() => handleSort('analystUpside')} className="hover:text-slate-900 dark:hover:text-white">
                        Analyst Upside {renderSortIcon('analystUpside')}
                      </button>
                    );
                  case 'userTargetPrice':
                    return (
                      <button type="button" onClick={() => handleSort('userTargetPrice')} className="hover:text-slate-900 dark:hover:text-white">
                        User Target {renderSortIcon('userTargetPrice')}
                      </button>
                    );
                  case 'sma50':
                    return (
                      <button type="button" onClick={() => handleSort('sma50')} className="hover:text-slate-900 dark:hover:text-white">
                        SMA50 {renderSortIcon('sma50')}
                      </button>
                    );
                  case 'sma200':
                    return (
                      <button type="button" onClick={() => handleSort('sma200')} className="hover:text-slate-900 dark:hover:text-white">
                        SMA200 {renderSortIcon('sma200')}
                      </button>
                    );
                  case 'rsi14':
                    return (
                      <button type="button" onClick={() => handleSort('rsi14')} className="hover:text-slate-900 dark:hover:text-white">
                        RSI14 {renderSortIcon('rsi14')}
                      </button>
                    );
                  case 'pe':
                    return (
                      <button type="button" onClick={() => handleSort('pe')} className="hover:text-slate-900 dark:hover:text-white">
                        P/E {renderSortIcon('pe')}
                      </button>
                    );
                  case 'customPe':
                    return (
                      <button type="button" onClick={() => handleSort('customPe')} className="hover:text-slate-900 dark:hover:text-white">
                        Avg / Med P/E {renderSortIcon('customPe')}
                      </button>
                    );
                  case 'netDebt':
                    return (
                      <button type="button" onClick={() => handleSort('netDebt')} className="hover:text-slate-900 dark:hover:text-white">
                        Net Debt {renderSortIcon('netDebt')}
                      </button>
                    );
                  case 'debtToEbitda':
                    return (
                      <button type="button" onClick={() => handleSort('debtToEbitda')} className="hover:text-slate-900 dark:hover:text-white">
                        Debt/EBITDA {renderSortIcon('debtToEbitda')}
                      </button>
                    );
                  case 'notes':
                    return 'Remarks';
                  case 'actions':
                    return 'Actions';
                }
              })();

              const alignClass =
                colId === 'name' || colId === 'notes' ? 'text-left' : 'text-right';

              return (
                <th
                  key={colId}
                  {...getHeaderDragProps(colId)}
                  title="Drag column header to reorder"
                  className={`${pad} py-3 ${alignClass} font-medium whitespace-nowrap cursor-grab active:cursor-grabbing select-none transition-colors ${dragClass}`}
                >
                  {headerContent}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
          {tableRows.map(({ item, m, displayName, autoSector, sector }) => {
            const sym = item.ticker.toUpperCase();
            const verifiedMetricCur = m && m.source !== 'fallback' ? m.currency : undefined;
            const currency = inferCurrencyFromTicker(sym, verifiedMetricCur || item.currency);
            const finCurrency = m?.financialCurrency || currency;
            const isExpanded = expandedTicker === sym;
            const isLoadingRow = loadingMetrics && !m;

            const peTitle =
              m && (m.trailingPE !== null || m.forwardPE !== null)
                ? `Trailing P/E: ${m.trailingPE ?? 'N/A'} · Forward P/E: ${m.forwardPE ?? 'N/A'}`
                : 'P/E ratio unavailable';
            const hasCustomPe = typeof item.customPe === 'number' && Number.isFinite(item.customPe);
            const customPeVal = hasCustomPe ? item.customPe! : null;
            const histPeHint = m?.medianPe ?? m?.avgPe ?? null;
            const customPeTitle = [
              hasCustomPe ? `Your Avg/Med P/E: ${customPeVal!.toFixed(2)}` : 'Click to set your own Avg / Med P/E',
              m && (m.medianPe !== null || m.avgPe !== null)
                ? `Market ref — Median: ${m.medianPe !== null ? m.medianPe.toFixed(1) : 'N/A'} · Avg: ${m.avgPe !== null ? m.avgPe.toFixed(1) : 'N/A'}`
                : '',
              m?.peHistory && m.peHistory.length > 0
                ? `Annual P/E: ${m.peHistory.map((h) => `${h.year}: ${h.pe.toFixed(1)}`).join(' · ')}`
                : '',
            ]
              .filter(Boolean)
              .join('\n');

            const analystTarget = m?.analystTargetPrice ?? null;
            const analystDiffPct =
              analystTarget !== null && m && m.price > 0
                ? ((analystTarget - m.price) / m.price) * 100
                : null;
            const analystDiffAmt =
              analystTarget !== null && m && m.price > 0
                ? analystTarget - m.price
                : null;
            const analystUpsideTitle =
              analystDiffPct !== null && analystDiffAmt !== null
                ? `Upside / Downside vs Live Price: ${formatPercent(analystDiffPct)} (${formatSignedCurrency(analystDiffAmt, currency)})`
                : 'Analyst target upside/downside unavailable for this instrument';
            const analystTitle =
              analystTarget !== null
                ? [
                    `Mean Target: ${formatCurrency(analystTarget, currency)}`,
                    m?.analystTargetMedian !== null && m?.analystTargetMedian !== undefined
                      ? `Median Target: ${formatCurrency(m.analystTargetMedian, currency)}`
                      : '',
                    m?.analystTargetLow !== null &&
                    m?.analystTargetHigh !== null &&
                    m?.analystTargetLow !== undefined &&
                    m?.analystTargetHigh !== undefined
                      ? `Range: ${formatCurrency(m.analystTargetLow, currency)} – ${formatCurrency(m.analystTargetHigh, currency)}`
                      : '',
                    m?.analystCount ? `Analysts: ${m.analystCount}` : '',
                    m?.recommendationKey ? `Consensus: ${m.recommendationKey.toUpperCase()}` : '',
                  ]
                    .filter(Boolean)
                    .join('\n')
                : 'Analyst target price unavailable for this instrument';

            const livePrice = m && m.price > 0 ? m.price : null;
            const hasSma50 = m?.sma50 !== null && m?.sma50 !== undefined;
            const hasSma200 = m?.sma200 !== null && m?.sma200 !== undefined;
            const belowSma50 = livePrice !== null && hasSma50 && livePrice < m!.sma50!;
            const belowSma200 = livePrice !== null && hasSma200 && livePrice < m!.sma200!;
            const belowBothSma = belowSma50 && belowSma200;

            const smaLightGreen =
              'bg-emerald-100/85 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300';
            const smaBrightGreen =
              'bg-emerald-400 text-emerald-950 font-semibold dark:bg-emerald-500 dark:text-slate-950 font-semibold';

            const sma50BgClass = belowBothSma
              ? smaBrightGreen
              : belowSma50
                ? smaLightGreen
                : 'text-slate-800 dark:text-slate-200';
            const sma200BgClass = belowBothSma
              ? smaBrightGreen
              : belowSma200
                ? smaLightGreen
                : 'text-slate-800 dark:text-slate-200';

            const sma50Title = belowBothSma
              ? 'Live price is below both SMA50 and SMA200'
              : belowSma50
                ? 'Live price is below SMA50'
                : undefined;
            const sma200Title = belowBothSma
              ? 'Live price is below both SMA50 and SMA200'
              : belowSma200
                ? 'Live price is below SMA200'
                : undefined;

            const rsiHighlightClass = getRsi14HighlightClass(m?.rsi14);
            const rsiTitle =
              m?.rsi14 !== null && m?.rsi14 !== undefined
                ? m.rsi14 < 35
                  ? `RSI14 ${m.rsi14.toFixed(1)} (< 35 oversold threshold)`
                  : m.rsi14 >= 65
                    ? `RSI14 ${m.rsi14.toFixed(1)} (≥ 65 elevated threshold)`
                    : `RSI14 ${m.rsi14.toFixed(1)}`
                : undefined;

            const hasUserTarget =
              typeof item.userTargetPrice === 'number' && Number.isFinite(item.userTargetPrice);
            const userTargetVal = hasUserTarget ? item.userTargetPrice! : null;
            const userTargetDiffPct =
              userTargetVal !== null && m && m.price > 0
                ? ((userTargetVal - m.price) / m.price) * 100
                : null;

            const isEditingCustomPe = editingCell?.id === item.id && editingCell.field === 'customPe';
            const isEditingUserTarget =
              editingCell?.id === item.id && editingCell.field === 'userTargetPrice';
            const isEditingNote = editingCell?.id === item.id && editingCell.field === 'notes';
            const isSavingCustomPe = savingCellKey === `${item.id}:customPe`;
            const isSavingUserTarget = savingCellKey === `${item.id}:userTargetPrice`;
            const isSavingNote = savingCellKey === `${item.id}:notes`;
            const isSavingExpanded = savingCellKey === `${item.id}:expanded`;

            const netDebtTitle =
              m && m.totalDebt !== null && m.totalCash !== null
                ? `Total Debt: ${formatCompactMoney(m.totalDebt, finCurrency)} · Cash: ${formatCompactMoney(m.totalCash, finCurrency)} · Net Debt: ${formatCompactMoney(m.netDebt, finCurrency)}`
                : 'Balance sheet data unavailable (typical for ETFs & mutual funds)';
            const debtEbitdaTitle =
              m && m.debtToEbitda !== null
                ? `Total Debt / EBITDA: ${m.debtToEbitda.toFixed(2)}x · Net Debt / EBITDA: ${m.netDebtToEbitda !== null ? `${m.netDebtToEbitda.toFixed(2)}x` : 'N/A'} · EBITDA: ${formatCompactMoney(m.ebitda, finCurrency)}`
                : 'Debt/EBITDA unavailable (typical for ETFs, mutual funds, or negative EBITDA)';

            const expDraft = expandedDrafts[item.id];
            const expPeStr =
              expDraft?.customPe !== undefined
                ? expDraft.customPe
                : hasCustomPe
                  ? String(customPeVal)
                  : '';
            const expTargetStr =
              expDraft?.userTargetPrice !== undefined
                ? expDraft.userTargetPrice
                : hasUserTarget
                  ? String(userTargetVal)
                  : '';
            const expNotesStr = expDraft?.notes !== undefined ? expDraft.notes : item.notes || '';
            const hasExpChanges = Boolean(
              expDraft &&
                (expPeStr !== (hasCustomPe ? String(customPeVal) : '') ||
                  expTargetStr !== (hasUserTarget ? String(userTargetVal) : '') ||
                  expNotesStr !== (item.notes || ''))
            );

            const sectorOptionsList = WATCHLIST_SECTOR_OPTIONS.includes(sector)
              ? WATCHLIST_SECTOR_OPTIONS
              : [sector, ...WATCHLIST_SECTOR_OPTIONS];

            const isHeld =
              heldTickersSet.has(sym) ||
              heldTickersSet.has((resolveAliasTicker(sym) || '').toUpperCase());

            const renderCell = (colId: WatchlistColumnId, pad: string) => {
              switch (colId) {
                case 'name':
                  return (
                    <td key={colId} className={`${pad} py-3`}>
                      <button
                        type="button"
                        onClick={() => {
                          if (isExpanded) {
                            setExpandedTicker(null);
                            return;
                          }
                          const symTrades = trades.filter((t) => t.ticker.toUpperCase() === sym);
                          if (symTrades.length > 0) {
                            const earliest = symTrades.map((t) => t.date).filter(Boolean).sort()[0];
                            if (earliest) {
                              const ageDays = (Date.now() - Date.parse(`${earliest}T00:00:00Z`)) / 86_400_000;
                              if (ageDays > 365) setChartRange('5y');
                              else if (ageDays > 180) setChartRange('1y');
                            }
                          }
                          setExpandedTicker(sym);
                        }}
                        className="flex items-center gap-2 text-left group"
                      >
                        <span className="text-slate-400 group-hover:text-slate-700 dark:group-hover:text-slate-200">
                          {isExpanded ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="max-w-[180px] truncate text-xs font-semibold text-slate-900 dark:text-white">
                              {displayName}
                            </span>
                            {isHeld && (
                              <span
                                title="Already in your Holdings"
                                aria-label="Already in your Holdings"
                                className="inline-flex shrink-0 items-center text-blue-600 dark:text-blue-400"
                              >
                                <Briefcase className="h-3.5 w-3.5" />
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[10px] text-slate-400">
                            {sym} · {assetTypeLabel(item.assetType)} · {currency}
                            {!groupBySector ? ` · ${sector}` : ''}
                          </div>
                        </div>
                      </button>
                    </td>
                  );
                case 'price':
                  return (
                    <td key={colId} className={`${pad} py-3 text-right font-mono tabular-nums`}>
                      {isLoadingRow ? (
                        <div className="ml-auto h-4 w-16 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                      ) : m ? (
                        <>
                          <div className="text-xs font-semibold text-slate-900 dark:text-white">
                            {formatCurrency(m.price, currency)}
                          </div>
                          <div
                            className={`text-[10px] ${
                              m.changePercent >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {formatPercent(m.changePercent)}
                          </div>
                        </>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>
                  );
                case 'analystTargetPrice':
                  return (
                    <td key={colId} className={`${pad} py-3 text-right font-mono tabular-nums`} title={analystTitle}>
                      {isLoadingRow ? (
                        <div className="ml-auto h-4 w-16 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                      ) : analystTarget !== null ? (
                        <span className="text-xs text-slate-800 dark:text-slate-200">
                          {formatCurrency(analystTarget, currency)}
                        </span>
                      ) : (
                        <span className="text-xs text-slate-400">N/A</span>
                      )}
                    </td>
                  );
                case 'analystUpside':
                  return (
                    <td
                      key={colId}
                      className={`${pad} py-3 text-right font-mono tabular-nums whitespace-nowrap`}
                      title={analystUpsideTitle}
                    >
                      {isLoadingRow ? (
                        <div className="ml-auto h-4 w-14 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                      ) : analystDiffPct !== null ? (
                        <span
                          className={`text-xs font-semibold ${
                            analystDiffPct >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {formatPercent(analystDiffPct)}
                        </span>
                      ) : (
                        <span className="text-xs text-slate-400">N/A</span>
                      )}
                    </td>
                  );
                case 'userTargetPrice':
                  return (
                    <td key={colId} className={`${pad} py-3 text-right font-mono tabular-nums`}>
                      {isEditingUserTarget ? (
                        <div className="flex items-center justify-end gap-1">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            autoFocus
                            value={cellDraft}
                            disabled={isSavingUserTarget}
                            onChange={(e) => setCellDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void saveInlineField(item.id, 'userTargetPrice', cellDraft);
                              } else if (e.key === 'Escape') {
                                cancelInlineEdit();
                              }
                            }}
                            placeholder="Target"
                            className="w-20 rounded border border-blue-500 bg-white px-1.5 py-0.5 text-right text-xs text-slate-900 focus:outline-none dark:bg-slate-900 dark:text-slate-100"
                          />
                          <button
                            type="button"
                            disabled={isSavingUserTarget}
                            onClick={() => void saveInlineField(item.id, 'userTargetPrice', cellDraft)}
                            aria-label="Save user target price"
                            className="rounded p-0.5 text-emerald-600 hover:bg-emerald-50 disabled:opacity-50 dark:text-emerald-400 dark:hover:bg-emerald-950/50"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isSavingUserTarget}
                            onClick={cancelInlineEdit}
                            aria-label="Cancel edit"
                            className="rounded p-0.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => startInlineEdit(item, 'userTargetPrice')}
                          title={
                            hasUserTarget
                              ? `Your Target: ${formatCurrency(userTargetVal!, currency)} (click to edit)`
                              : 'Click to set your own target price'
                          }
                          className="group/cell ml-auto block text-right"
                        >
                          {hasUserTarget ? (
                            <>
                              <div className="inline-flex items-center gap-1 text-xs font-medium text-slate-900 dark:text-white">
                                <Pencil className="h-2.5 w-2.5 text-slate-400 opacity-0 transition-opacity group-hover/cell:opacity-80" />
                                <span>{formatCurrency(userTargetVal!, currency)}</span>
                              </div>
                              {userTargetDiffPct !== null && (
                                <div
                                  className={`text-[10px] ${
                                    userTargetDiffPct >= 0
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                  }`}
                                >
                                  {formatPercent(userTargetDiffPct)}
                                </div>
                              )}
                            </>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-sans text-xs text-slate-400 italic hover:text-slate-700 dark:hover:text-slate-200">
                              Set target
                              <Pencil className="h-2.5 w-2.5 opacity-0 transition-opacity group-hover/cell:opacity-70" />
                            </span>
                          )}
                        </button>
                      )}
                    </td>
                  );
                case 'sma50':
                  return (
                    <td
                      key={colId}
                      title={sma50Title}
                      className={`${pad} py-3 text-right font-mono tabular-nums transition-colors ${
                        hasSma50 && !isLoadingRow ? sma50BgClass : ''
                      }`}
                    >
                      {isLoadingRow ? (
                        <div className="ml-auto h-4 w-14 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                      ) : hasSma50 ? (
                        <span className="text-xs">
                          {formatCurrency(m!.sma50!, currency)}
                        </span>
                      ) : (
                        <span className="text-xs text-slate-400">N/A</span>
                      )}
                    </td>
                  );
                case 'sma200':
                  return (
                    <td
                      key={colId}
                      title={sma200Title}
                      className={`${pad} py-3 text-right font-mono tabular-nums transition-colors ${
                        hasSma200 && !isLoadingRow ? sma200BgClass : ''
                      }`}
                    >
                      {isLoadingRow ? (
                        <div className="ml-auto h-4 w-14 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                      ) : hasSma200 ? (
                        <span className="text-xs">
                          {formatCurrency(m!.sma200!, currency)}
                        </span>
                      ) : (
                        <span className="text-xs text-slate-400">N/A</span>
                      )}
                    </td>
                  );
                case 'rsi14':
                  return (
                    <td
                      key={colId}
                      title={rsiTitle}
                      className={`${pad} py-3 text-right font-mono tabular-nums transition-colors ${
                        !isLoadingRow && rsiHighlightClass
                          ? rsiHighlightClass
                          : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {isLoadingRow ? (
                        <div className="ml-auto h-4 w-10 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                      ) : m?.rsi14 !== null && m?.rsi14 !== undefined ? (
                        <span className="text-xs">{m.rsi14.toFixed(1)}</span>
                      ) : (
                        <span className="text-xs text-slate-400">N/A</span>
                      )}
                    </td>
                  );
                case 'pe':
                  return (
                    <td
                      key={colId}
                      className={`${pad} py-3 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300`}
                      title={peTitle}
                    >
                      {isLoadingRow ? (
                        <div className="ml-auto h-4 w-10 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                      ) : m?.pe !== null && m?.pe !== undefined ? (
                        m.pe.toFixed(2)
                      ) : (
                        <span className="text-slate-400">N/A</span>
                      )}
                    </td>
                  );
                case 'customPe':
                  return (
                    <td
                      key={colId}
                      className={`${pad} py-3 text-right font-mono tabular-nums`}
                      title={customPeTitle}
                    >
                      {isEditingCustomPe ? (
                        <div className="flex items-center justify-end gap-1">
                          <input
                            type="number"
                            step="0.1"
                            min="0"
                            autoFocus
                            value={cellDraft}
                            disabled={isSavingCustomPe}
                            onChange={(e) => setCellDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void saveInlineField(item.id, 'customPe', cellDraft);
                              } else if (e.key === 'Escape') {
                                cancelInlineEdit();
                              }
                            }}
                            placeholder="P/E"
                            className="w-16 rounded border border-blue-500 bg-white px-1.5 py-0.5 text-right text-xs text-slate-900 focus:outline-none dark:bg-slate-900 dark:text-slate-100"
                          />
                          <button
                            type="button"
                            disabled={isSavingCustomPe}
                            onClick={() => void saveInlineField(item.id, 'customPe', cellDraft)}
                            aria-label="Save Avg/Med P/E"
                            className="rounded p-0.5 text-emerald-600 hover:bg-emerald-50 disabled:opacity-50 dark:text-emerald-400 dark:hover:bg-emerald-950/50"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isSavingCustomPe}
                            onClick={cancelInlineEdit}
                            aria-label="Cancel edit"
                            className="rounded p-0.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => startInlineEdit(item, 'customPe')}
                          className="group/cell ml-auto block text-right"
                        >
                          {hasCustomPe ? (
                            <>
                              <div
                                className={`inline-flex items-center gap-1 text-xs font-medium ${
                                  m?.pe !== null &&
                                  m?.pe !== undefined &&
                                  m.pe > 0 &&
                                  m.pe < customPeVal! * 0.9
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : m?.pe !== null &&
                                        m?.pe !== undefined &&
                                        m.pe > customPeVal! * 1.15
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : 'text-slate-900 dark:text-white'
                                }`}
                              >
                                <Pencil className="h-2.5 w-2.5 text-slate-400 opacity-0 transition-opacity group-hover/cell:opacity-80" />
                                <span>{customPeVal!.toFixed(1)}</span>
                              </div>
                              {histPeHint !== null && (
                                <div className="text-[10px] text-slate-400">
                                  Mkt {histPeHint.toFixed(1)}
                                </div>
                              )}
                            </>
                          ) : (
                            <>
                              <div className="inline-flex items-center gap-1 font-sans text-xs text-slate-400 italic hover:text-slate-700 dark:hover:text-slate-200">
                                <span>Set P/E</span>
                                <Pencil className="h-2.5 w-2.5 opacity-0 transition-opacity group-hover/cell:opacity-70" />
                              </div>
                              {histPeHint !== null && (
                                <div className="text-[10px] text-slate-400">
                                  Auto {histPeHint.toFixed(1)}
                                </div>
                              )}
                            </>
                          )}
                        </button>
                      )}
                    </td>
                  );
                case 'netDebt':
                  return (
                    <td
                      key={colId}
                      className={`${pad} py-3 text-right font-mono text-xs tabular-nums`}
                      title={netDebtTitle}
                    >
                      {isLoadingRow ? (
                        <div className="ml-auto h-4 w-14 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                      ) : m?.netDebt !== null && m?.netDebt !== undefined ? (
                        <span
                          className={
                            m.netDebt < 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-700 dark:text-slate-300'
                          }
                        >
                          {formatCompactMoney(m.netDebt, finCurrency)}
                        </span>
                      ) : (
                        <span className="text-slate-400">N/A</span>
                      )}
                    </td>
                  );
                case 'debtToEbitda':
                  return (
                    <td
                      key={colId}
                      className={`${pad} py-3 text-right font-mono text-xs tabular-nums`}
                      title={debtEbitdaTitle}
                    >
                      {isLoadingRow ? (
                        <div className="ml-auto h-4 w-12 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                      ) : m?.debtToEbitda !== null && m?.debtToEbitda !== undefined ? (
                        <span
                          className={
                            m.debtToEbitda >= 4.5
                              ? 'font-semibold text-rose-600 dark:text-rose-400'
                              : m.debtToEbitda >= 3
                                ? 'font-semibold text-amber-600 dark:text-amber-400'
                                : 'text-slate-700 dark:text-slate-300'
                          }
                        >
                          {m.debtToEbitda.toFixed(2)}x
                        </span>
                      ) : (
                        <span className="text-slate-400">N/A</span>
                      )}
                    </td>
                  );
                case 'notes':
                  return (
                    <td key={colId} className={`${pad} py-3 max-w-[200px]`}>
                      {isEditingNote ? (
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            autoFocus
                            value={cellDraft}
                            disabled={isSavingNote}
                            onChange={(e) => setCellDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void saveInlineField(item.id, 'notes', cellDraft);
                              } else if (e.key === 'Escape') {
                                cancelInlineEdit();
                              }
                            }}
                            placeholder="Add remark..."
                            className="w-36 rounded border border-blue-500 bg-white px-2 py-1 text-xs text-slate-900 focus:outline-none dark:bg-slate-900 dark:text-slate-100"
                          />
                          <button
                            type="button"
                            disabled={isSavingNote}
                            onClick={() => void saveInlineField(item.id, 'notes', cellDraft)}
                            aria-label="Save remark"
                            title="Save remark"
                            className="rounded p-1 text-emerald-600 hover:bg-emerald-50 disabled:opacity-50 dark:text-emerald-400 dark:hover:bg-emerald-950/50"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isSavingNote}
                            onClick={cancelInlineEdit}
                            aria-label="Cancel remark edit"
                            title="Cancel"
                            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => startInlineEdit(item, 'notes')}
                          title={item.notes || 'Click to add a remark'}
                          className="group/note flex max-w-[180px] items-center gap-1.5 text-left text-xs text-slate-600 transition-colors hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                        >
                          {item.notes ? (
                            <span className="truncate">{item.notes}</span>
                          ) : (
                            <span className="text-slate-400 italic">Add remark</span>
                          )}
                          <Pencil className="h-3 w-3 shrink-0 opacity-0 transition-opacity group-hover/note:opacity-70" />
                        </button>
                      )}
                    </td>
                  );
                case 'actions':
                  return (
                    <td key={colId} className={`${pad} py-3 text-right`}>
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onInspectTicker(sym)}
                          title={`Open ${sym} in Market Trends`}
                          aria-label={`Open ${sym} chart`}
                          className="rounded p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-blue-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-blue-400"
                        >
                          <TrendingUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onCreateAlertForTicker(sym)}
                          title={`Create price alert for ${sym}`}
                          aria-label={`Alert ${sym}`}
                          className="rounded p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-amber-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-amber-400"
                        >
                          <Bell className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onTradeTicker(sym, item.assetType)}
                          title={`Log buy/sell for ${sym}`}
                          aria-label={`Trade ${sym}`}
                          className="rounded p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-emerald-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-emerald-400"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (expandedTicker === sym) setExpandedTicker(null);
                            onRemoveItem(item.id);
                          }}
                          title={`Remove ${sym} from watchlist`}
                          aria-label={`Remove ${sym}`}
                          className="rounded p-1.5 text-slate-500 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-rose-950/50 dark:hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  );
              }
            };

            return (
              <Fragment key={item.id}>
                <tr
                  className={`transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40 ${
                    isExpanded ? 'bg-slate-50/60 dark:bg-slate-900/50' : ''
                  }`}
                >
                  {columnOrder.map((rawColId, colIdx) => {
                    const pad =
                      colIdx === 0
                        ? 'pl-5 pr-3'
                        : colIdx === columnOrder.length - 1
                          ? 'pl-3 pr-5'
                          : 'px-3';
                    return renderCell(rawColId as WatchlistColumnId, pad);
                  })}
                </tr>

                {isExpanded && (
                  <tr>
                    <td
                      colSpan={columnOrder.length}
                      className="border-t border-slate-200 bg-slate-50/70 px-5 py-4 dark:border-slate-800 dark:bg-[#050507]"
                    >
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-4 text-xs">
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {displayName} ({sym})
                          </span>
                          <label className="inline-flex items-center gap-1.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            <span>Sector:</span>
                            <select
                              value={sectorOverrides[sym] || ''}
                              onChange={(e) => setTickerSectorOverride(sym, e.target.value)}
                              aria-label={`Sector for ${sym}`}
                              className="rounded border border-slate-300 bg-white px-2 py-0.5 font-sans text-[11px] text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                            >
                              <option value="">Auto ({autoSector})</option>
                              {sectorOptionsList.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          </label>
                          {analystTarget !== null && (
                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              Analyst Target: {formatCurrency(analystTarget, currency)}
                              {m?.analystCount ? ` (${m.analystCount} analysts` : ''}
                              {m?.recommendationKey
                                ? `${m?.analystCount ? ' · ' : ' ('}${m.recommendationKey.toUpperCase()})`
                                : m?.analystCount
                                  ? ')'
                                  : ''}
                            </span>
                          )}
                          {m && m.medianPe !== null && (
                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              Mkt Med P/E: {m.medianPe.toFixed(2)}
                              {m.avgPe !== null ? ` · Avg: ${m.avgPe.toFixed(2)}` : ''}
                            </span>
                          )}
                          {m && m.totalDebt !== null && (
                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              Total Debt: {formatCompactMoney(m.totalDebt, finCurrency)}
                            </span>
                          )}
                          {m && m.totalCash !== null && (
                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              Cash: {formatCompactMoney(m.totalCash, finCurrency)}
                            </span>
                          )}
                          {m && m.ebitda !== null && (
                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              EBITDA: {formatCompactMoney(m.ebitda, finCurrency)}
                            </span>
                          )}
                          {m && m.netDebtToEbitda !== null && (
                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              Net Debt/EBITDA: {m.netDebtToEbitda.toFixed(2)}x
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1 rounded-md bg-slate-200/70 p-0.5 dark:bg-slate-900">
                          {CHART_RANGES.map((r) => (
                            <button
                              key={r.value}
                              type="button"
                              onClick={() => setChartRange(r.value)}
                              className={`rounded px-2.5 py-1 font-mono text-[11px] font-medium transition-colors ${
                                chartRange === r.value
                                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                              }`}
                            >
                              {r.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {m?.peHistory && m.peHistory.length > 0 && (
                        <div className="mb-3 flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="font-sans font-medium text-slate-600 dark:text-slate-300">
                            Annual P/E reference:
                          </span>
                          {m.peHistory.map((h) => (
                            <span key={h.year}>
                              {h.year}: <span className="text-slate-800 dark:text-slate-200">{h.pe.toFixed(1)}</span>
                            </span>
                          ))}
                        </div>
                      )}

                      {loadingChart ? (
                        <div className="h-[260px] animate-pulse rounded-md bg-slate-200/60 dark:bg-slate-900" />
                      ) : chartData && chartData.points.length > 0 ? (
                        <StockTechnicalChart
                          chartData={chartData}
                          trades={trades.filter((t) => t.ticker.toUpperCase() === sym)}
                          holding={holdings.find((h) => h.ticker.toUpperCase() === sym)}
                          darkMode={darkMode}
                          priceHeight={240}
                          showVolume={false}
                          showRsiPanel
                          showMacdPanel={false}
                          onRequestRange={setChartRange}
                        />
                      ) : (
                        <div className="rounded-md border border-slate-200 py-10 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                          Historical chart data unavailable for {sym}.
                        </div>
                      )}

                      <div className="mt-4 grid grid-cols-1 gap-3 border-t border-slate-200 pt-3 sm:grid-cols-12 sm:items-end dark:border-slate-800">
                        <div className="sm:col-span-2">
                          <label
                            htmlFor={`watchlist-pe-${item.id}`}
                            className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300"
                          >
                            Avg / Med P/E
                          </label>
                          <input
                            id={`watchlist-pe-${item.id}`}
                            type="number"
                            step="0.1"
                            min="0"
                            value={expPeStr}
                            onChange={(e) =>
                              setExpandedDrafts((prev) => ({
                                ...prev,
                                [item.id]: { ...prev[item.id], customPe: e.target.value },
                              }))
                            }
                            placeholder="e.g. 22.5"
                            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <label
                            htmlFor={`watchlist-target-${item.id}`}
                            className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300"
                          >
                            User Target ({currency})
                          </label>
                          <input
                            id={`watchlist-target-${item.id}`}
                            type="number"
                            step="0.01"
                            min="0"
                            value={expTargetStr}
                            onChange={(e) =>
                              setExpandedDrafts((prev) => ({
                                ...prev,
                                [item.id]: { ...prev[item.id], userTargetPrice: e.target.value },
                              }))
                            }
                            placeholder={`Target in ${currency}`}
                            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div className="sm:col-span-5">
                          <label
                            htmlFor={`watchlist-note-${item.id}`}
                            className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300"
                          >
                            Remarks
                          </label>
                          <input
                            id={`watchlist-note-${item.id}`}
                            type="text"
                            value={expNotesStr}
                            onChange={(e) =>
                              setExpandedDrafts((prev) => ({
                                ...prev,
                                [item.id]: { ...prev[item.id], notes: e.target.value },
                              }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && hasExpChanges) {
                                e.preventDefault();
                                void saveExpandedFields(item);
                              }
                            }}
                            placeholder="Add thesis, entry plan, valuation notes..."
                            className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div className="sm:col-span-2 flex justify-end">
                          <button
                            type="button"
                            disabled={isSavingExpanded || !hasExpChanges}
                            onClick={() => void saveExpandedFields(item)}
                            className="w-full rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                          >
                            {isSavingExpanded ? 'Saving...' : 'Save'}
                          </button>
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Add to Watchlist Search Bar */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
        {connectedSheetTitle && !hasWatchlistTab && onEnsureWatchlistTab && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900/70">
            <span className="text-slate-600 dark:text-slate-300">
              {localPendingCount > 0
                ? `Create the "Watchlist" tab in "${connectedSheetTitle}" to sync your ${localPendingCount} saved watchlist ${localPendingCount === 1 ? 'item' : 'items'}.`
                : `Create a "Watchlist" tab in "${connectedSheetTitle}" so watchlist items persist in your Google Sheet.`}
            </span>
            <button
              type="button"
              onClick={onEnsureWatchlistTab}
              disabled={loadingSheet}
              className="rounded-md bg-blue-600 px-3 py-1.5 font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {localPendingCount > 0
                ? `Create Tab & Save ${localPendingCount} ${localPendingCount === 1 ? 'Item' : 'Items'}`
                : 'Create "Watchlist" Tab'}
            </button>
          </div>
        )}

        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Track Stocks, ETFs & Mutual Funds
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {connectedSheetTitle && hasWatchlistTab
                ? `Synced with ${connectedSheetTitle} · Tab Watchlist`
                : connectedSheetTitle
                  ? `Connected to ${connectedSheetTitle} · Create "Watchlist" tab to store in Sheet`
                  : 'Stored locally until you connect a Google Sheet'}
              {metricsSource === 'live' && lastFetchedAt && (
                <span className="ml-2 font-mono text-emerald-600 dark:text-emerald-400">
                  Live · {formatTime(lastFetchedAt)}
                </span>
              )}
              {metricsSource === 'snapshot' && lastFetchedAt && (
                <span className="ml-2 font-mono text-amber-600 dark:text-amber-400">
                  Snapshot · {formatTime(lastFetchedAt)}
                </span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <form onSubmit={handleManualAdd} className="relative flex items-center gap-2">
              <div className="relative w-72 sm:w-80">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={query}
                  onFocus={() => setShowDropdown(true)}
                  onBlur={() => window.setTimeout(() => setShowDropdown(false), 180)}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setAddError(null);
                    setShowDropdown(true);
                  }}
                  placeholder="Search stock, ETF, or fund (e.g. AAPL, VOO)..."
                  autoComplete="off"
                  className="w-full rounded-md border border-slate-300 bg-white py-2 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />

                {showDropdown && query.trim().length > 0 && (
                  <div className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-md border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-900">
                    {searching && searchResults.length === 0 ? (
                      <div className="px-3 py-2.5 text-xs text-slate-500 dark:text-slate-400">
                        Searching global markets...
                      </div>
                    ) : searchResults.length === 0 ? (
                      <div className="px-3 py-2.5 text-xs text-slate-500 dark:text-slate-400">
                        No matches found. For non-US listings, try adding the exchange suffix (e.g. .ST, .MI, .DE, .L).
                      </div>
                    ) : (
                      searchResults.map((res) => {
                        const aType = mapQuoteTypeToAssetType(res.type);
                        const exists = items.some(
                          (it) => it.ticker.toUpperCase() === res.symbol.toUpperCase()
                        );
                        return (
                          <button
                            key={`${res.symbol}-${res.exchange}`}
                            type="button"
                            disabled={exists}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleSelectSuggestion({
                                ticker: res.symbol,
                                name: res.name,
                                assetType: aType,
                                exchange: res.exchange,
                              });
                            }}
                            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-slate-100 disabled:opacity-50 dark:hover:bg-slate-800"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-medium text-slate-900 dark:text-slate-100">
                                {res.name}
                              </div>
                              <div className="truncate font-mono text-[10px] text-slate-400">
                                {res.symbol} · {assetTypeLabel(aType)}
                                {res.isin && res.isin !== res.symbol ? ` · ${res.isin}` : ''}
                                {typeof res.fee === 'number' ? ` · Fee ${res.fee.toFixed(2)}%` : ''}
                                {res.exchange ? ` · ${res.exchange}` : ''}
                              </div>
                            </div>
                            <span className="shrink-0 font-mono text-[11px] font-medium text-blue-600 dark:text-blue-400">
                              {exists ? 'Added' : '+ Add'}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={!query.trim() || addingItem}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                {addingItem ? 'Finding...' : 'Add'}
              </button>
            </form>

            <button
              type="button"
              onClick={() => void refreshMetrics(true)}
              disabled={loadingMetrics || items.length === 0}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingMetrics ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {addError && (
          <div className="mt-3 rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
            {addError}
          </div>
        )}

        {/* Summary KPI Strip */}
        {items.length > 0 && (
          <div className="mt-5 grid grid-cols-2 gap-4 border-t border-slate-200 pt-4 sm:grid-cols-4 dark:border-slate-800">
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Watched Instruments
              </div>
              <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-white">
                {items.length}
              </div>
              <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {counts.stocks} stock · {counts.etfs} ETF · {counts.funds} fund
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Above Moving Averages
              </div>
              <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-white">
                {counts.aboveSma50} / {counts.aboveSma200}
              </div>
              <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                above SMA50 / SMA200
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                RSI14 Extremes
              </div>
              <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-white">
                <span className="text-emerald-600 dark:text-emerald-400">{counts.oversold}</span>
                <span className="mx-1.5 text-slate-400">/</span>
                <span className="text-rose-600 dark:text-rose-400">{counts.overbought}</span>
              </div>
              <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                oversold (≤30) / overbought (≥70)
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Average P/E Ratio
              </div>
              <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-white">
                {counts.avgPe !== null ? counts.avgPe.toFixed(1) : 'N/A'}
              </div>
              <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                across items with P/E
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Watchlist Filter Bar & Sector Sections */}
      <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#09090b]">
        <div className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-900">
              {(
                [
                  { id: 'ALL', label: `All (${items.length})` },
                  { id: 'STOCK', label: `Stocks (${counts.stocks})` },
                  { id: 'ETF', label: `ETFs (${counts.etfs})` },
                  { id: 'MUTUAL_FUND', label: `Mutual Funds (${counts.funds})` },
                ] as Array<{ id: FilterTab; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterTab(tab.id)}
                  className={`rounded px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    filterTab === tab.id
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {items.length > 0 && (
              <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-900">
                <button
                  type="button"
                  onClick={() => setGroupBySector(true)}
                  className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    groupBySector
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  By Sector ({sectorSections.length})
                </button>
                <button
                  type="button"
                  onClick={() => setGroupBySector(false)}
                  className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    !groupBySector
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  All Together
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {groupBySector && sectorSections.length > 1 && (
              <button
                type="button"
                onClick={handleToggleAllSectors}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                {allSectorsCollapsed ? 'Expand All' : 'Collapse All'}
              </button>
            )}
            <ColumnOrderMenu
              columns={WATCHLIST_COLUMNS}
              columnOrder={columnOrder}
              isCustomized={isColsCustomized}
              onMoveColumn={moveColumn}
              onReorderColumns={reorderColumns}
              onReset={resetColumnOrder}
            />
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={tableFilter}
                onChange={(e) => setTableFilter(e.target.value)}
                placeholder="Filter ticker, name, sector..."
                className="w-52 rounded-md border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
        </div>

        {groupBySector && sectorSections.length > 1 && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-slate-200 px-5 py-2.5 text-xs dark:border-slate-800">
            <span className="font-medium text-slate-500 dark:text-slate-400">Sectors:</span>
            {sectorSections.map((sec) => (
              <button
                key={sec.sector}
                type="button"
                onClick={() => jumpToSector(sec.sector, sec.anchorId)}
                className="inline-flex items-baseline gap-1 font-medium text-slate-700 transition-colors hover:text-blue-600 dark:text-slate-300 dark:hover:text-blue-400 whitespace-nowrap"
              >
                <span>{sec.sector}</span>
                <span className="font-mono text-[11px] text-slate-400">({sec.rows.length})</span>
              </button>
            ))}
          </div>
        )}

        {items.length === 0 ? (
          <div className="border-t border-slate-200 px-5 py-14 text-center dark:border-slate-800">
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
              Your watchlist is empty
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Search above to add any stock, ETF, or mutual fund, or start with a popular pick:
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {QUICK_SUGGESTIONS.map((s) => (
                <button
                  key={s.ticker}
                  type="button"
                  onClick={() => handleSelectSuggestion(s)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-600 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-500 dark:hover:text-blue-400"
                >
                  <Plus className="h-3 w-3" />
                  <span className="font-mono">{s.ticker}</span>
                  <span className="text-slate-400">·</span>
                  <span>{s.name}</span>
                </button>
              ))}
            </div>
          </div>
        ) : rows.length === 0 ? (
          <div className="border-t border-slate-200 px-5 py-12 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            No watchlist entries match your active filter.
          </div>
        ) : !groupBySector ? (
          <div className="border-t border-slate-200 dark:border-slate-800">
            {renderWatchlistTable(rows)}
          </div>
        ) : null}
      </section>

      {groupBySector &&
        rows.length > 0 &&
        sectorSections.map((sec) => {
          const isCollapsed = Boolean(collapsedSectors[sec.sector]);
          return (
            <section
              key={sec.sector}
              id={sec.anchorId}
              className="scroll-mt-4 overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#09090b]"
            >
              <button
                type="button"
                onClick={() => toggleSectorCollapsed(sec.sector)}
                aria-expanded={!isCollapsed}
                className="flex w-full flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-3 text-left transition-colors hover:bg-slate-100/80 dark:border-slate-800 dark:bg-slate-900/50 dark:hover:bg-slate-900"
              >
                <div className="flex items-center gap-2.5">
                  <span className="text-slate-400">
                    {isCollapsed ? (
                      <ChevronRight className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )}
                  </span>
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    {sec.sector}
                  </h3>
                  <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                    {sec.rows.length} {sec.rows.length === 1 ? 'instrument' : 'instruments'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-4 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {sec.belowBothCount > 0 && (
                    <span className="text-emerald-700 dark:text-emerald-400">
                      {sec.belowBothCount} below SMA50 & SMA200
                    </span>
                  )}
                  {sec.belowOneSmaCount > 0 && (
                    <span className="text-emerald-600 dark:text-emerald-300">
                      {sec.belowOneSmaCount} below 1 SMA
                    </span>
                  )}
                  {sec.avgPe !== null && <span>Avg P/E {sec.avgPe.toFixed(1)}</span>}
                </div>
              </button>

              {!isCollapsed && renderWatchlistTable(sec.rows)}
            </section>
          );
        })}
    </div>
  );
}
