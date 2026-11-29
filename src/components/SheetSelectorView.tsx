import { useEffect, useState } from 'react';
import {
  Check,
  ExternalLink,
  FilePlus2,
  FileSpreadsheet,
  Link2,
  RefreshCw,
  Search,
  Table2,
} from 'lucide-react';
import {
  ConnectedSheet,
  ConfirmDialogState,
  DriveSpreadsheet,
  SheetTabInfo,
} from '../types/portfolio';
import {
  DEFAULT_HEADERS,
  createPortfolioSpreadsheet,
  getSpreadsheetMetadata,
  initializeTabHeaders,
  listDriveSpreadsheets,
  parseSpreadsheetId,
} from '../services/googleSheets';

interface SheetSelectorViewProps {
  accessToken: string;
  connectedSheet: ConnectedSheet | null;
  sheetIsEmpty: boolean;
  hasRecognizedHeaders: boolean;
  onSheetConnected: (sheet: ConnectedSheet) => Promise<void>;
  onSwitchTab: (tab: SheetTabInfo) => Promise<void>;
  onHeadersInitialized: () => Promise<void>;
  onRequestConfirm: (req: ConfirmDialogState) => void;
  onAuthExpired: () => void;
}

export function SheetSelectorView({
  accessToken,
  connectedSheet,
  sheetIsEmpty,
  hasRecognizedHeaders,
  onSheetConnected,
  onSwitchTab,
  onHeadersInitialized,
  onRequestConfirm,
  onAuthExpired,
}: SheetSelectorViewProps) {
  const [driveFiles, setDriveFiles] = useState<DriveSpreadsheet[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [newSheetName, setNewSheetName] = useState(`Stock Portfolio ${new Date().getFullYear()}`);
  const [newTabName, setNewTabName] = useState('Trades');
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadFiles = async (query = '') => {
    setLoadingFiles(true);
    setError(null);
    try {
      const files = await listDriveSpreadsheets(accessToken, query);
      setDriveFiles(files);
    } catch (err: any) {
      if (err?.name === 'AuthExpiredError') {
        onAuthExpired();
        return;
      }
      setError(err?.message || 'Unable to list spreadsheets from Google Drive.');
    } finally {
      setLoadingFiles(false);
    }
  };

  useEffect(() => {
    loadFiles();
  }, [accessToken]);

  const handleConnectById = async (spreadsheetId: string) => {
    setConnectingId(spreadsheetId);
    setError(null);
    try {
      const meta = await getSpreadsheetMetadata(accessToken, spreadsheetId);
      if (meta.tabs.length === 0) {
        throw new Error('This spreadsheet has no accessible sheet tabs.');
      }
      const preferredTab =
        meta.tabs.find((t) => /trade|portfolio|stock|transaction/i.test(t.title)) || meta.tabs[0];

      await onSheetConnected({
        spreadsheetId: meta.spreadsheetId,
        title: meta.title,
        url: meta.url,
        tabName: preferredTab.title,
        sheetId: preferredTab.sheetId,
        tabs: meta.tabs,
      });
    } catch (err: any) {
      if (err?.name === 'AuthExpiredError') {
        onAuthExpired();
        return;
      }
      setError(err?.message || 'Unable to connect to that Google Sheet. Verify your access permissions.');
    } finally {
      setConnectingId(null);
    }
  };

  const handleConnectUrlSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = parseSpreadsheetId(urlInput);
    if (!id) {
      setError('Enter a valid Google Sheets URL (https://docs.google.com/spreadsheets/d/...) or Spreadsheet ID.');
      return;
    }
    await handleConnectById(id);
    setUrlInput('');
  };

  const handleCreateNewSheet = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = newSheetName.trim() || `Stock Portfolio ${new Date().getFullYear()}`;
    const cleanTab = newTabName.trim() || 'Trades';
    onRequestConfirm({
      title: 'Create New Google Spreadsheet',
      description: `Create a brand-new Google Sheet named "${cleanTitle}" in your Google Drive with a pre-formatted "${cleanTab}" ledger tab and immediately connect your portfolio to it?`,
      details: [
        `Spreadsheet: ${cleanTitle}`,
        `Worksheet Tab: ${cleanTab}`,
        `Columns (Row 1 frozen): ${DEFAULT_HEADERS.join(' · ')}`,
      ],
      confirmLabel: 'Create & Connect Sheet',
      variant: 'primary',
      onConfirm: async () => {
        setError(null);
        try {
          const created = await createPortfolioSpreadsheet(accessToken, cleanTitle, cleanTab);
          await onSheetConnected({
            spreadsheetId: created.spreadsheetId,
            title: created.title,
            url: created.url,
            tabName: created.tabName,
            sheetId: created.sheetId,
            tabs: created.tabs,
          });
          await loadFiles(searchQuery);
        } catch (err: any) {
          if (err?.name === 'AuthExpiredError') {
            onAuthExpired();
            return;
          }
          setError(err?.message || 'Failed to create spreadsheet.');
        }
      },
    });
  };

  const handleInitializeHeaders = () => {
    if (!connectedSheet) return;
    onRequestConfirm({
      title: 'Write Portfolio Column Headers',
      description: `Write the standard header row into cells A1:G1 of "${connectedSheet.tabName}" in "${connectedSheet.title}"?`,
      details: [
        `Target Range: ${connectedSheet.tabName}!A1:G1`,
        `Columns: ${DEFAULT_HEADERS.join(' · ')}`,
      ],
      confirmLabel: 'Write Headers',
      variant: 'primary',
      onConfirm: async () => {
        try {
          await initializeTabHeaders(accessToken, connectedSheet.spreadsheetId, connectedSheet.tabName);
          await onHeadersInitialized();
        } catch (err: any) {
          if (err?.name === 'AuthExpiredError') {
            onAuthExpired();
            return;
          }
          setError(err?.message || 'Failed to write headers to sheet.');
        }
      },
    });
  };

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-md border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-200">
          {error}
        </div>
      )}

      {connectedSheet && (
        <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#111722]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <div className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                Active Portfolio Backend
              </div>
              <h2 className="mt-1 font-display text-lg font-semibold text-slate-900 dark:text-white">
                {connectedSheet.title}
              </h2>
              <p className="mt-1 font-mono text-xs text-slate-500 dark:text-slate-400">
                ID: {connectedSheet.spreadsheetId} · Tab: {connectedSheet.tabName}
              </p>
            </div>
            <a
              href={connectedSheet.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Open in Google Sheets
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>

          <div className="mt-5 border-t border-slate-200 pt-4 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <Table2 className="h-3.5 w-3.5" />
                  Worksheet Tab:
                </span>
                <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-900">
                  {connectedSheet.tabs.map((tab) => {
                    const active = tab.title === connectedSheet.tabName;
                    return (
                      <button
                        key={tab.sheetId}
                        type="button"
                        onClick={() => onSwitchTab(tab)}
                        className={`rounded px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                        }`}
                      >
                        {tab.title}
                      </button>
                    );
                  })}
                </div>
              </div>

              {(sheetIsEmpty || !hasRecognizedHeaders) && (
                <button
                  type="button"
                  onClick={handleInitializeHeaders}
                  className="rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
                >
                  Initialize Ledger Headers (A1:G1)
                </button>
              )}
            </div>

            <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
              Expected columns (auto-detected by header name):{' '}
              <span className="font-mono text-slate-700 dark:text-slate-300">
                {DEFAULT_HEADERS.join(' / ')}
              </span>
            </p>
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#111722]">
          <div className="flex items-center gap-2">
            <FilePlus2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Start Fresh in a New Google Sheet
            </h3>
          </div>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Create a brand-new spreadsheet in your Google Drive with frozen, formatted ledger headers and connect it automatically.
          </p>
          <form onSubmit={handleCreateNewSheet} className="mt-4 space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label
                  htmlFor="sheet-new-title"
                  className="block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                >
                  Spreadsheet Name
                </label>
                <input
                  id="sheet-new-title"
                  type="text"
                  value={newSheetName}
                  onChange={(e) => setNewSheetName(e.target.value)}
                  placeholder="Stock Portfolio 2026"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </div>
              <div>
                <label
                  htmlFor="sheet-new-tab"
                  className="block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                >
                  Tab Name
                </label>
                <input
                  id="sheet-new-tab"
                  type="text"
                  value={newTabName}
                  onChange={(e) => setNewTabName(e.target.value)}
                  placeholder="Trades"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                Columns: {DEFAULT_HEADERS.join(' · ')}
              </span>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
              >
                <FilePlus2 className="h-4 w-4" />
                Create New Sheet
              </button>
            </div>
          </form>
        </section>

        <section className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#111722]">
          <div>
            <div className="flex items-center gap-2">
              <Link2 className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Connect an Existing Sheet by URL or ID
              </h3>
            </div>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
              Already tracking trades in Google Sheets? Paste any Google Sheets link or ID from your Google Drive to load and sync its data.
            </p>
          </div>
          <form onSubmit={handleConnectUrlSubmit} className="mt-4 flex flex-col gap-3 sm:flex-row">
            <input
              type="text"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://docs.google.com/spreadsheets/d/..."
              className="flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
            />
            <button
              type="submit"
              disabled={!urlInput.trim() || connectingId !== null}
              className="rounded-md border border-slate-300 bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white whitespace-nowrap shrink-0"
            >
              Connect Sheet
            </button>
          </form>
        </section>
      </div>

      <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111722]">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Your Google Drive Spreadsheets
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Select any spreadsheet to use as your live buy/sell ledger
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') loadFiles(searchQuery);
                }}
                placeholder="Filter sheets..."
                className="w-48 rounded-md border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="button"
              onClick={() => loadFiles(searchQuery)}
              disabled={loadingFiles}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingFiles ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
          {loadingFiles ? (
            Array.from({ length: 5 }).map((_, idx) => (
              <div key={idx} className="flex items-center justify-between px-5 py-3.5">
                <div className="space-y-1.5">
                  <div className="h-4 w-52 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                  <div className="h-3 w-32 animate-pulse rounded bg-slate-100 dark:bg-slate-800/70" />
                </div>
                <div className="h-8 w-20 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
              </div>
            ))
          ) : driveFiles.length === 0 ? (
            <div className="px-5 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No Google Spreadsheets found matching your query. Create a new portfolio sheet above or paste a direct Google Sheet URL.
            </div>
          ) : (
            driveFiles.map((file) => {
              const isConnected = connectedSheet?.spreadsheetId === file.id;
              const isBusy = connectingId === file.id;
              return (
                <div
                  key={file.id}
                  className="flex flex-col gap-3 px-5 py-3.5 transition-colors hover:bg-slate-50/70 sm:flex-row sm:items-center sm:justify-between dark:hover:bg-slate-800/35"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <FileSpreadsheet className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                        {file.name}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        Modified {new Date(file.modifiedTime).toLocaleDateString('en-US', {
                          year: 'numeric',
                          month: 'short',
                          day: 'numeric',
                        })}
                        <span aria-hidden="true"> · </span>
                        <span className="font-mono">{file.id.slice(0, 14)}…</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {isConnected ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400 px-2">
                        <Check className="h-3.5 w-3.5" />
                        Connected
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleConnectById(file.id)}
                        disabled={connectingId !== null}
                        className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-600 hover:text-blue-600 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-500 dark:hover:text-blue-400 whitespace-nowrap shrink-0"
                      >
                        {isBusy ? 'Connecting...' : 'Use Sheet'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
