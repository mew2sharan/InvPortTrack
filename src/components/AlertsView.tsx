import { useEffect, useState } from 'react';
import { Bell, BellRing, CheckCheck, Plus, Trash2, Volume2, VolumeX } from 'lucide-react';
import {
  AlertCondition,
  AlertEvent,
  Holding,
  MarketQuote,
  PriceAlertRule,
} from '../types/portfolio';
import { BrowserNotificationPermission } from '../services/notifications';
import { resolveSecurityCurrency } from '../utils/avanzaFees';
import { formatCurrency, formatPercent, formatTimeShort } from '../utils/portfolioMath';

interface AlertsViewProps {
  permission: BrowserNotificationPermission;
  soundEnabled: boolean;
  globalMoveThreshold: number;
  globalMoveEnabled: boolean;
  rules: PriceAlertRule[];
  events: AlertEvent[];
  holdings: Holding[];
  quotes: Record<string, MarketQuote>;
  prefillTicker?: string;
  onRequestPermission: () => Promise<void>;
  onToggleSound: () => void;
  onUpdateGlobalMove: (enabled: boolean, threshold: number) => void;
  onAddRule: (rule: Omit<PriceAlertRule, 'id' | 'createdAt'>) => void;
  onToggleRule: (id: string) => void;
  onDeleteRule: (id: string) => void;
  onSendTestNotification: () => void;
  onMarkAllRead: () => void;
  onClearEvents: () => void;
}

export function AlertsView({
  permission,
  soundEnabled,
  globalMoveThreshold,
  globalMoveEnabled,
  rules,
  events,
  holdings,
  quotes,
  prefillTicker = '',
  onRequestPermission,
  onToggleSound,
  onUpdateGlobalMove,
  onAddRule,
  onToggleRule,
  onDeleteRule,
  onSendTestNotification,
  onMarkAllRead,
  onClearEvents,
}: AlertsViewProps) {
  const [ticker, setTicker] = useState(prefillTicker || holdings[0]?.ticker || 'AAPL');
  const [condition, setCondition] = useState<AlertCondition>('PCT_MOVE');
  const [threshold, setThreshold] = useState('3');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (prefillTicker) {
      setTicker(prefillTicker.toUpperCase());
      const q = quotes[prefillTicker.toUpperCase()];
      if (q && condition !== 'PCT_MOVE') {
        setThreshold(q.price.toFixed(2));
      }
    }
  }, [prefillTicker]);

  const cleanInputTicker = ticker.trim().toUpperCase() || 'AAPL';
  const inputCurrency = resolveSecurityCurrency(cleanInputTicker, quotes[cleanInputTicker]);

  const handleConditionChange = (next: AlertCondition) => {
    setCondition(next);
    if (next === 'PCT_MOVE') {
      setThreshold('3');
    } else {
      const q = quotes[ticker.toUpperCase()];
      if (q) {
        const suggested = next === 'ABOVE' ? q.price * 1.03 : q.price * 0.97;
        setThreshold(suggested.toFixed(2));
      } else {
        setThreshold('');
      }
    }
  };

  const handleCreateRule = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const cleanTicker = ticker.trim().toUpperCase();
    const numThreshold = Number.parseFloat(threshold);

    if (!cleanTicker || !/^[A-Z0-9.^=-]{1,16}$/.test(cleanTicker)) {
      setFormError('Enter a valid ticker symbol (e.g., VOLV-B.ST, NVDA, AAPL).');
      return;
    }
    if (!(numThreshold > 0)) {
      setFormError('Enter a positive threshold value.');
      return;
    }

    onAddRule({
      ticker: cleanTicker,
      condition,
      threshold: numThreshold,
      enabled: true,
    });
    if (condition === 'PCT_MOVE') {
      setThreshold('3');
    } else {
      setThreshold('');
    }
  };

  return (
    <div className="space-y-6">
      {/* Browser Push Notification & Global Auto-Monitor Configuration */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Browser Push Notifications
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Receive native desktop & mobile alerts automatically whenever your stocks experience significant price movements.
              </p>
            </div>
            <BellRing className="h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400" />
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
            <div className="text-xs">
              <span className="text-slate-500 dark:text-slate-400">Permission status: </span>
              <span
                className={`font-semibold ${
                  permission === 'granted'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : permission === 'denied'
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {permission === 'granted'
                  ? 'Enabled'
                  : permission === 'denied'
                    ? 'Blocked in Browser Settings'
                    : permission === 'unsupported'
                      ? 'In-App Only (Browser Unsupported)'
                      : 'Not Yet Enabled'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {permission !== 'granted' && permission !== 'unsupported' && (
                <button
                  type="button"
                  onClick={onRequestPermission}
                  className="rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
                >
                  Enable Push Notifications
                </button>
              )}
              <button
                type="button"
                onClick={onToggleSound}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
                {soundEnabled ? 'Chime On' : 'Chime Off'}
              </button>
              <button
                type="button"
                onClick={onSendTestNotification}
                className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Send Test Alert
              </button>
            </div>
          </div>
        </section>

        {/* Global Portfolio Volatility Guard */}
        <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Automatic Significant Move Monitor
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Automatically notifies you if any open holding in your portfolio rises or drops beyond your intraday percentage threshold.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={globalMoveEnabled}
              onClick={() => onUpdateGlobalMove(!globalMoveEnabled, globalMoveThreshold)}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                globalMoveEnabled ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                  globalMoveEnabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-4 dark:border-slate-800">
            <span className="text-xs text-slate-600 dark:text-slate-400">
              Trigger push alert on intraday move exceeding:
            </span>
            <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-900">
              {[1.5, 2, 3, 5, 8].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => onUpdateGlobalMove(true, pct)}
                  className={`rounded px-2.5 py-1 font-mono text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    globalMoveThreshold === pct && globalMoveEnabled
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  ±{pct}%
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Custom Alert Rule Builder & Active Rules */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#09090b]">
        <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
          Custom Ticker Price Alerts
        </h3>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          Create exact local-currency price target or percentage-move rules for any portfolio holding or watchlist stock
        </p>

        <form onSubmit={handleCreateRule} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-12">
          <div className="sm:col-span-3">
            <label htmlFor="alert-ticker" className="block text-xs text-slate-500 dark:text-slate-400">
              Ticker
            </label>
            <input
              id="alert-ticker"
              type="text"
              value={ticker}
              onChange={(e) => setTicker(e.target.value.toUpperCase())}
              placeholder="VOLV-B.ST, NVDA"
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs uppercase text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="sm:col-span-4">
            <label htmlFor="alert-cond" className="block text-xs text-slate-500 dark:text-slate-400">
              Trigger Condition
            </label>
            <select
              id="alert-cond"
              value={condition}
              onChange={(e) => handleConditionChange(e.target.value as AlertCondition)}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="PCT_MOVE">Intraday Change Exceeds (±%)</option>
              <option value="ABOVE">Price Rises Above ({inputCurrency})</option>
              <option value="BELOW">Price Drops Below ({inputCurrency})</option>
            </select>
          </div>

          <div className="sm:col-span-3">
            <label htmlFor="alert-threshold" className="block text-xs text-slate-500 dark:text-slate-400">
              {condition === 'PCT_MOVE' ? 'Threshold (%)' : `Target Price (${inputCurrency})`}
            </label>
            <input
              id="alert-threshold"
              type="number"
              step="any"
              min="0"
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
              placeholder={condition === 'PCT_MOVE' ? '3.5' : '220.00'}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="flex items-end sm:col-span-2">
            <button
              type="submit"
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-blue-600 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Rule
            </button>
          </div>
        </form>

        {formError && (
          <div className="mt-3 text-xs text-rose-600 dark:text-rose-400">{formError}</div>
        )}

        <div className="mt-5 border-t border-slate-200 pt-4 dark:border-slate-800">
          {rules.length === 0 ? (
            <p className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">
              No custom ticker rules configured yet. The automatic significant move monitor above covers all open holdings.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {rules.map((rule) => {
                const live = quotes[rule.ticker];
                const ruleCurrency = resolveSecurityCurrency(rule.ticker, live);
                return (
                  <div
                    key={rule.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {rule.ticker}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        {rule.condition === 'ABOVE'
                          ? `rises above ${formatCurrency(rule.threshold, ruleCurrency)}`
                          : rule.condition === 'BELOW'
                            ? `drops below ${formatCurrency(rule.threshold, ruleCurrency)}`
                            : `moves ±${rule.threshold}% intraday`}
                      </span>
                      {live && (
                        <span className="font-mono text-slate-400 tabular-nums">
                          · Now {formatCurrency(live.price, ruleCurrency)} ({formatPercent(live.changePercent)})
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => onToggleRule(rule.id)}
                        className={`text-xs font-medium transition-colors ${
                          rule.enabled
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {rule.enabled ? 'Active' : 'Paused'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteRule(rule.id)}
                        aria-label={`Delete alert for ${rule.ticker}`}
                        className="rounded p-1 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50 dark:hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Triggered Alert History */}
      <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#09090b]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Triggered Notification Log
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Real-time price alerts dispatched during your session
            </p>
          </div>
          {events.length > 0 && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onMarkAllRead}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                Mark All Read
              </button>
              <button
                type="button"
                onClick={onClearEvents}
                className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Clear Log
              </button>
            </div>
          )}
        </div>

        {events.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <Bell className="mx-auto h-5 w-5 text-slate-400" />
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              No price alerts have triggered yet. Active monitors check live market quotes on every tick.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {events.map((ev) => (
              <div
                key={ev.id}
                className={`flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between ${
                  !ev.read ? 'bg-blue-50/40 dark:bg-blue-950/15' : ''
                }`}
              >
                <div>
                  <div className="flex items-center gap-2 text-xs">
                    <span
                      className={`font-mono font-semibold ${
                        ev.direction === 'up'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {ev.direction === 'up' ? '▲' : '▼'} {ev.ticker}
                    </span>
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {ev.title}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {ev.message}
                  </p>
                </div>
                <div className="shrink-0 text-right font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                  <div>
                    {formatCurrency(ev.price, ev.currency)} ({formatPercent(ev.changePercent)})
                  </div>
                  <div className="text-[11px]">{formatTimeShort(ev.triggeredAt)}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
