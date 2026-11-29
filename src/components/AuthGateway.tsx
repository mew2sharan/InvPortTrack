import { useEffect, useState } from 'react';
import { Bell, FileSpreadsheet, Moon, RefreshCw, Sun, TrendingUp } from 'lucide-react';
import { MarketQuote } from '../types/portfolio';
import { fetchMarketQuotes } from '../services/marketApi';
import { formatCurrency, formatPercent } from '../utils/portfolioMath';
import { GoogleSignInButton } from './GoogleSignInButton';
import { Sparkline } from './Sparkline';

const PREVIEW_SYMBOLS = ['^GSPC', '^IXIC', '^DJI', 'AAPL', 'MSFT', 'NVDA', 'GOOGL', 'AMZN'];

const INDEX_LABELS: Record<string, string> = {
  '^GSPC': 'S&P 500',
  '^IXIC': 'NASDAQ Composite',
  '^DJI': 'Dow Jones Industrial',
};

interface AuthGatewayProps {
  onSignIn: () => void;
  isSigningIn: boolean;
  authError: string | null;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  sessionExpired?: boolean;
}

export function AuthGateway({
  onSignIn,
  isSigningIn,
  authError,
  darkMode,
  onToggleDarkMode,
  sessionExpired = false,
}: AuthGatewayProps) {
  const [quotes, setQuotes] = useState<Record<string, MarketQuote>>({});
  const [loadingQuotes, setLoadingQuotes] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);

  const loadMarketPulse = async () => {
    setLoadingQuotes(true);
    try {
      const res = await fetchMarketQuotes(PREVIEW_SYMBOLS);
      setQuotes(res.quotes);
      setLastUpdated(res.fetchedAt);
    } catch {
      // keep existing quotes on transient failure
    } finally {
      setLoadingQuotes(false);
    }
  };

  useEffect(() => {
    loadMarketPulse();
    const timer = window.setInterval(loadMarketPulse, 20000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 transition-colors dark:bg-[#0B0F17] dark:text-slate-100">
      <header className="border-b border-slate-200 bg-white dark:border-slate-800/80 dark:bg-[#0E131D]">
        <div className="mx-auto flex max-w-[1360px] items-center justify-between gap-8 px-6 py-4">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
            Meridian
          </span>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-400">
            <a href="#workspace-overview" className="transition-colors hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
              Overview
            </a>
            <a href="#sheets-ledger" className="transition-colors hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
              Sheets Ledger
            </a>
            <a href="#live-market" className="transition-colors hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
              Live Market
            </a>
            <a href="#price-alerts" className="transition-colors hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
              Price Alerts
            </a>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onToggleDarkMode}
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              className="flex h-9 w-9 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1360px] px-6 py-12 lg:py-16">
        <div
          id="workspace-overview"
          className="grid grid-cols-1 items-stretch gap-10 lg:grid-cols-12"
        >
          <div className="flex flex-col justify-between lg:col-span-5">
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Google Sheets Portfolio Ledger · Real-Time Equities
              </p>

              <h1 className="mt-4 max-w-xl font-display text-4xl font-bold tracking-tight text-slate-900 [text-wrap:balance] dark:text-white lg:text-[42px] lg:leading-[1.12]">
                Your stock portfolio, backed by your own Google Sheet.
              </h1>

              <p className="mt-5 max-w-lg text-base leading-relaxed text-slate-600 dark:text-slate-400">
                Point Meridian to any spreadsheet in your Google Drive to log buy and sell executions, calculate cost basis and realized gains, stream live market trends, and trigger automated push notifications on sharp price moves.
              </p>

              {sessionExpired && (
                <div className="mt-6 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
                  Your Google Drive & Sheets session expired. Sign in again to reconnect your spreadsheet.
                </div>
              )}

              {authError && (
                <div className="mt-6 rounded-md border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-200">
                  {authError}
                </div>
              )}

              <div className="mt-8 flex flex-wrap items-center gap-4">
                <GoogleSignInButton
                  onClick={onSignIn}
                  disabled={isSigningIn}
                  label={isSigningIn ? 'Signing in...' : 'Sign in with Google'}
                />
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Connects Google Sheets & Drive file list
                </span>
              </div>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-6 border-t border-slate-200 pt-8 dark:border-slate-800 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
              <div id="sheets-ledger">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <FileSpreadsheet className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                  <span>Drive Sheet Storage</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  Pick any existing spreadsheet, paste a Sheet URL, or create a formatted trade ledger directly in Google Drive.
                </p>
              </div>

              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <TrendingUp className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <span>Live Trend Charts</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  Stream real-time quotes, intraday sparklines, multi-range OHLC history, and portfolio allocation weights.
                </p>
              </div>

              <div id="price-alerts">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <Bell className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                  <span>Push Price Alerts</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  Automated browser notifications whenever holdings cross target prices or move sharply intraday.
                </p>
              </div>
            </div>
          </div>

          <section
            id="live-market"
            className="flex flex-col rounded-lg border border-slate-200 bg-white dark:border-slate-800/90 dark:bg-[#111722] lg:col-span-7"
          >
            <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Live Market Benchmarks
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {lastUpdated
                    ? `Real-time feed · Updated ${new Date(lastUpdated).toLocaleTimeString('en-US', {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                        hour12: false,
                      })}`
                    : 'Fetching real-time quotes...'}
                </p>
              </div>
              <button
                type="button"
                onClick={loadMarketPulse}
                disabled={loadingQuotes}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingQuotes ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <th className="px-5 py-3 font-medium">Instrument</th>
                    <th className="px-4 py-3 text-right font-medium">Last Price</th>
                    <th className="px-4 py-3 text-right font-medium">Day Change</th>
                    <th className="hidden sm:table-cell px-5 py-3 text-right font-medium">Intraday</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {PREVIEW_SYMBOLS.map((sym) => {
                    const q = quotes[sym];
                    const isPositive = (q?.change ?? 0) >= 0;
                    const displayName = INDEX_LABELS[sym] || q?.name || sym;
                    const displayTicker = sym.startsWith('^') ? INDEX_LABELS[sym] || sym : sym;

                    if (!q && loadingQuotes) {
                      return (
                        <tr key={sym} className="h-[52px]">
                          <td className="px-5 py-3">
                            <div className="h-4 w-24 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                          </td>
                          <td className="px-4 py-3">
                            <div className="ml-auto h-4 w-16 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                          </td>
                          <td className="px-4 py-3">
                            <div className="ml-auto h-4 w-20 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                          </td>
                          <td className="hidden sm:table-cell px-5 py-3">
                            <div className="ml-auto h-5 w-20 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                          </td>
                        </tr>
                      );
                    }

                    return (
                      <tr
                        key={sym}
                        className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                      >
                        <td className="px-5 py-3">
                          <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {displayTicker}
                          </div>
                          <div className="max-w-[200px] truncate text-xs text-slate-500 dark:text-slate-400">
                            {displayName}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-sm font-medium text-slate-900 tabular-nums dark:text-slate-100">
                          {q ? formatCurrency(q.price, q.currency) : '—'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs font-medium tabular-nums">
                          {q ? (
                            <span
                              className={
                                isPositive
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }
                            >
                              {isPositive ? '▲' : '▼'} {formatPercent(q.changePercent)}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="hidden sm:table-cell px-5 py-3 text-right">
                          <div className="inline-flex justify-end">
                            <Sparkline points={q?.sparkline || []} positive={isPositive} width={84} height={26} />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
