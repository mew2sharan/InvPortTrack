import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Calendar, DollarSign, FileSpreadsheet, Plus, Search, Trash2, TrendingUp } from 'lucide-react';
import { ConnectedSheet, DividendRecord, Holding } from '../types/portfolio';
import { formatCurrency } from '../utils/portfolioMath';

interface DividendHistoryViewProps {
  dividends: DividendRecord[];
  holdings: Holding[];
  loading: boolean;
  connectedSheet: ConnectedSheet | null;
  hasDividendsTab: boolean;
  onEnsureDividendsTab: () => void;
  onAppendDividend: (dividend: Omit<DividendRecord, 'rowIndex'>) => void;
  onDeleteDividend: (dividend: DividendRecord) => void;
  onRequestConfirm: (request: any) => void;
}

export function DividendHistoryView({
  dividends,
  holdings,
  loading,
  connectedSheet,
  hasDividendsTab,
  onEnsureDividendsTab,
  onAppendDividend,
  onDeleteDividend,
  onRequestConfirm,
}: DividendHistoryViewProps) {
  const [search, setSearch] = useState('');
  const [selectedTickerFilter, setSelectedTickerFilter] = useState<string>('ALL');
  const [modalOpen, setModalOpen] = useState(false);

  // New dividend form state
  const [ticker, setTicker] = useState(holdings[0]?.ticker || '');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [recordDate, setRecordDate] = useState(new Date().toISOString().slice(0, 10));
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState(holdings[0]?.currency || 'USD');
  const [withholdingTax, setWithholdingTax] = useState('0');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);

  const totalCumulativeDividends = useMemo(
    () => dividends.reduce((acc, d) => acc + d.netAmount, 0),
    [dividends]
  );

  const filteredDividends = useMemo(() => {
    let list = dividends;
    if (selectedTickerFilter !== 'ALL') {
      list = list.filter((d) => d.ticker.toUpperCase() === selectedTickerFilter.toUpperCase());
    }
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (d) =>
          d.ticker.toLowerCase().includes(q) ||
          d.notes.toLowerCase().includes(q) ||
          d.date.includes(q) ||
          (d.recordDate && d.recordDate.includes(q))
      );
    }
    return [...list].sort((a, b) => b.date.localeCompare(a.date));
  }, [dividends, selectedTickerFilter, search]);

  const getQuarterKey = (dateStr: string) => {
    if (!dateStr || dateStr.length < 7) return 'Unknown';
    const year = dateStr.slice(0, 4);
    const month = Number.parseInt(dateStr.slice(5, 7), 10);
    const q = Math.ceil(month / 3);
    return `Q${q} ${year}`;
  };

  const quarterlyData = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of dividends) {
      const qKey = getQuarterKey(d.date);
      map.set(qKey, (map.get(qKey) || 0) + d.netAmount);
    }
    return Array.from(map.entries())
      .map(([quarter, total]) => ({ quarter, total: Number(total.toFixed(2)) }))
      .sort((a, b) => a.quarter.localeCompare(b.quarter));
  }, [dividends]);

  const groupedByYear = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of dividends) {
      const year = d.date.slice(0, 4) || 'Unknown';
      map.set(year, (map.get(year) || 0) + d.netAmount);
    }
    return Array.from(map.entries())
      .map(([year, total]) => ({ year, total }))
      .sort((a, b) => b.year.localeCompare(a.year));
  }, [dividends]);

  const groupedByTicker = useMemo(() => {
    const map = new Map<string, { totalNet: number; count: number }>();
    for (const d of dividends) {
      const t = d.ticker.toUpperCase();
      const prev = map.get(t) || { totalNet: 0, count: 0 };
      prev.totalNet += d.netAmount;
      prev.count += 1;
      map.set(t, prev);
    }
    return Array.from(map.entries())
      .map(([ticker, info]) => ({ ticker, ...info }))
      .sort((a, b) => b.totalNet - a.totalNet);
  }, [dividends]);

  const handleSubmitNewDividend = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTicker = ticker.trim().toUpperCase();
    if (!cleanTicker) {
      setError('Enter a valid stock ticker symbol.');
      return;
    }
    const grossNum = Number.parseFloat(amount);
    if (!(grossNum > 0)) {
      setError('Dividend gross amount must be greater than zero.');
      return;
    }
    const taxNum = Number.parseFloat(withholdingTax) || 0;
    const netNum = Math.max(0, grossNum - taxNum);

    onAppendDividend({
      date,
      recordDate: recordDate || date,
      ticker: cleanTicker,
      amount: grossNum,
      currency: currency.toUpperCase(),
      withholdingTax: taxNum,
      netAmount: netNum,
      notes: notes.trim(),
    });

    setModalOpen(false);
    setAmount('');
    setWithholdingTax('0');
    setNotes('');
    setError(null);
  };

  return (
    <div className="space-y-6">
      {/* Header & Metric Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#111722]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Cumulative Dividend Income
            </span>
            <DollarSign className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 text-2xl font-bold font-display text-slate-900 dark:text-white">
            {formatCurrency(totalCumulativeDividends)}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Net received across {dividends.length} dividend distributions
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#111722]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Active Dividend Payers
            </span>
            <TrendingUp className="h-4 w-4 text-blue-500" />
          </div>
          <div className="mt-2 text-2xl font-bold font-display text-slate-900 dark:text-white">
            {groupedByTicker.length}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Holdings with logged dividend payouts
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#111722]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Google Sheet Status
            </span>
            <FileSpreadsheet className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              {hasDividendsTab ? 'Dividends Tab Connected' : 'No Dividends Tab'}
            </span>
            {!hasDividendsTab && connectedSheet && (
              <button
                type="button"
                onClick={onEnsureDividendsTab}
                className="rounded bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700"
              >
                Create Tab
              </button>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {connectedSheet?.title || 'No Spreadsheet'}
          </p>
        </div>
      </div>

      {/* Quarterly Dividend Income Bar Chart */}
      {quarterlyData.length > 0 && (
        <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#111722]">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Cumulative Dividend Income by Quarter
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Quarterly breakdown of net dividend payouts received across all holdings
              </p>
            </div>
            <Calendar className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={quarterlyData} margin={{ top: 10, right: 20, left: 0, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.2} />
                <XAxis dataKey="quarter" stroke="#94a3b8" fontSize={11} tickLine={false} />
                <YAxis stroke="#94a3b8" fontSize={11} tickLine={false} tickFormatter={(v) => `$${v}`} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: '8px',
                    color: '#f8fafc',
                    fontSize: '12px',
                  }}
                  formatter={(value: any) => [formatCurrency(Number(value)), 'Net Dividend']}
                />
                <Bar dataKey="total" fill="#10b981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      {/* Main Table Section */}
      <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111722]">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Dividend History & Log
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Track payment date, record date, and distributions for each holding
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedTickerFilter}
              onChange={(e) => setSelectedTickerFilter(e.target.value)}
              className="rounded-md border border-slate-300 bg-white py-1.5 px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="ALL">All Tickers ({dividends.length})</option>
              {groupedByTicker.map((item) => (
                <option key={item.ticker} value={item.ticker}>
                  {item.ticker} ({formatCurrency(item.totalNet)})
                </option>
              ))}
            </select>

            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search dividend notes or dates..."
                className="w-52 rounded-md border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>

            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Log Dividend
            </button>
          </div>
        </div>

        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">Loading dividends...</div>
        ) : filteredDividends.length === 0 ? (
          <div className="px-5 py-14 text-center">
            <DollarSign className="mx-auto h-8 w-8 text-slate-400" />
            <p className="mt-3 text-sm font-medium text-slate-800 dark:text-slate-200">
              No dividend distributions recorded yet
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Log your received dividends with payment and record dates to boost portfolio yield accuracy.
            </p>
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
            >
              <Plus className="h-3.5 w-3.5" />
              Log First Dividend
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="px-5 py-3 font-medium">Payment Date</th>
                  <th className="px-3 py-3 font-medium">Record Date</th>
                  <th className="px-3 py-3 font-medium">Ticker</th>
                  <th className="px-3 py-3 text-right font-medium">Gross Amount</th>
                  <th className="px-3 py-3 text-right font-medium">Withholding Tax</th>
                  <th className="px-3 py-3 text-right font-medium">Net Received</th>
                  <th className="px-3 py-3 font-medium">Notes</th>
                  <th className="px-5 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
                {filteredDividends.map((div) => (
                  <tr key={`${div.ticker}-${div.date}-${div.rowIndex}`} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="px-5 py-3 text-slate-700 dark:text-slate-300 font-medium">
                      {div.date}
                    </td>
                    <td className="px-3 py-3 text-slate-500 dark:text-slate-400 font-mono">
                      {div.recordDate || div.date}
                    </td>
                    <td className="px-3 py-3 font-semibold text-slate-900 dark:text-white">
                      {div.ticker}
                    </td>
                    <td className="px-3 py-3 text-right text-slate-700 dark:text-slate-300">
                      {formatCurrency(div.amount, div.currency)}
                    </td>
                    <td className="px-3 py-3 text-right text-rose-600 dark:text-rose-400">
                      {div.withholdingTax > 0 ? `-${formatCurrency(div.withholdingTax, div.currency)}` : '-'}
                    </td>
                    <td className="px-3 py-3 text-right font-semibold text-emerald-600 dark:text-emerald-400">
                      {formatCurrency(div.netAmount, div.currency)}
                    </td>
                    <td className="px-3 py-3 text-slate-500 dark:text-slate-400 max-w-xs truncate">
                      {div.notes || '—'}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          onRequestConfirm({
                            title: `Delete Dividend Record (#${div.rowIndex})`,
                            description: `Permanently delete this dividend payout for ${div.ticker} (${formatCurrency(div.netAmount, div.currency)}) from your Google Sheet?`,
                            confirmLabel: 'Delete Dividend',
                            variant: 'danger',
                            onConfirm: () => onDeleteDividend(div),
                          });
                        }}
                        className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50 dark:hover:text-rose-400"
                        title="Delete dividend record"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Annual Summary Breakdown */}
      {groupedByYear.length > 0 && (
        <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#111722]">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white mb-3">
            Annual Dividend Income Breakdown
          </h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {groupedByYear.map((item) => (
              <div key={item.year} className="rounded-lg border border-slate-100 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-900">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Year {item.year}
                </span>
                <div className="mt-1 text-lg font-bold font-display text-emerald-600 dark:text-emerald-400">
                  {formatCurrency(item.total)}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Log Dividend Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#131a27]">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Log Received Dividend Payout
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Record payment and record dates for holdings. Saved directly to your Dividends sheet tab.
            </p>

            <form onSubmit={handleSubmitNewDividend} className="mt-4 space-y-4">
              {error && (
                <div className="rounded-md bg-rose-50 p-3 text-xs text-rose-600 dark:bg-rose-950/50 dark:text-rose-400">
                  {error}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Ticker Symbol
                </label>
                <input
                  type="text"
                  value={ticker}
                  onChange={(e) => {
                    const t = e.target.value.toUpperCase();
                    setTicker(t);
                    const match = holdings.find((h) => h.ticker === t);
                    if (match) setCurrency(match.currency);
                  }}
                  required
                  placeholder="e.g., AAPL, VOLV-B.ST"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Payment Date
                  </label>
                  <input
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    required
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Record Date (Ex-Date)
                  </label>
                  <input
                    type="date"
                    value={recordDate}
                    onChange={(e) => setRecordDate(e.target.value)}
                    required
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Gross Amount
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.001"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    required
                    placeholder="0.00"
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Currency
                  </label>
                  <input
                    type="text"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                    required
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Withholding Tax
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={withholdingTax}
                    onChange={(e) => setWithholdingTax(e.target.value)}
                    placeholder="0.00"
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Notes / Description
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g., Q3 Regular Dividend"
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="mt-5 flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
                >
                  Save Dividend
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
