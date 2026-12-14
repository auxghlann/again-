import { createMemo, createSignal, onSettled, Show } from 'solid-js';
import { Portal } from '@solidjs/web';
import { getHealth, testMssqlConnection } from '../api';
import {
  backendConnected,
  checkMssqlHealth,
  closeSettingsModal,
  healthData,
  mssqlConnStr,
  setBackendConnected,
  setHealthData,
  setMssqlConnected,
  setStoredMssqlConnectionString,
  setTheme,
  settingsOpen,
  theme,
} from '../state';
import { Icon } from './Icon';

function SettingsModalDialog() {
  const [draftMssqlConn, setDraftMssqlConn] = createSignal(() => mssqlConnStr());
  const [showMssqlConn, setShowMssqlConn] = createSignal(false);
  const [isTestingMssql, setIsTestingMssql] = createSignal(false);
  const [isRefreshingHealth, setIsRefreshingHealth] = createSignal(false);
  const [mssqlStatusTone, setMssqlStatusTone] = createSignal<'neutral' | 'success' | 'error'>(
    'neutral'
  );
  const [mssqlStatusText, setMssqlStatusText] = createSignal<string>(() =>
    mssqlConnStr()
      ? 'Saved locally in this browser.'
      : 'Not configured. Runs against your own local SQL Server instance.'
  );

  const isLight = createMemo(() => theme() === 'light');
  const isDark = createMemo(() => theme() === 'dark');

  const isApiOnline = createMemo(() => {
    const h = healthData();
    return (
      backendConnected() &&
      (h?.api === 'online' || h?.status === 'healthy' || h?.status === 'ok')
    );
  });

  const isDbOnline = createMemo(() => backendConnected() && healthData()?.db === 'connected');

  const isRunnerOnline = createMemo(() => {
    const h = healthData();
    return backendConnected() && (h?.runner === 'connected' || h?.runner_python === 'ready');
  });

  async function refreshHealthDiagnostics(): Promise<void> {
    setIsRefreshingHealth(true);
    try {
      const res = await getHealth();
      const isHealthy = res.status === 'healthy' || res.status === 'ok';
      setBackendConnected(isHealthy);
      setHealthData(res);
    } catch {
      setBackendConnected(false);
      setHealthData(null);
    } finally {
      setIsRefreshingHealth(false);
    }
  }

  async function handleTestMssql(): Promise<void> {
    const val = draftMssqlConn().trim();
    setIsTestingMssql(true);
    setMssqlStatusTone('neutral');
    setMssqlStatusText('Connecting to SQL Server...');
    try {
      const res = await testMssqlConnection(val || undefined);
      setMssqlConnected(Boolean(res.connected));
      if (res.connected) {
        setMssqlStatusTone('success');
        setMssqlStatusText(res.server_version || 'Connected to SQL Server.');
      } else {
        setMssqlStatusTone('error');
        setMssqlStatusText(res.error || 'Connection failed.');
      }
    } catch (err) {
      setMssqlConnected(false);
      setMssqlStatusTone('error');
      setMssqlStatusText(err instanceof Error ? err.message : 'Connection test failed.');
    } finally {
      setIsTestingMssql(false);
    }
  }

  function handleSaveMssql(): void {
    const val = draftMssqlConn().trim();
    setDraftMssqlConn(val);
    setStoredMssqlConnectionString(val);
    setMssqlStatusTone(val ? 'success' : 'neutral');
    setMssqlStatusText(val ? 'Connection string saved locally.' : 'Connection string cleared.');
    void checkMssqlHealth(val);
  }

  function handleClearMssql(): void {
    setDraftMssqlConn('');
    setStoredMssqlConnectionString('');
    setMssqlStatusTone('neutral');
    setMssqlStatusText('Connection string cleared.');
    void checkMssqlHealth('');
  }

  onSettled(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeSettingsModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    void refreshHealthDiagnostics();
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  });

  return (
    <div
      id="settings-modal-backdrop"
      class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 transition-opacity duration-150"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          closeSettingsModal();
        }
      }}
    >
      <div
        id="settings-dialog-card"
        class="bg-brand-surface border border-brand-line rounded-2xl w-full max-w-md shadow-2xl overflow-hidden text-brand-text font-sans transform transition-all duration-150 max-h-[90vh] flex flex-col"
      >
        <div class="flex items-center justify-between px-6 py-4 border-b border-brand-line bg-brand-surface2/40 flex-none">
          <div class="flex items-center gap-2">
            <Icon name="gear" size={17} />
            <h2 id="settings-dialog-title" class="text-sm font-bold tracking-tight text-brand-text">
              Workspace Settings
            </h2>
          </div>
          <button
            type="button"
            id="settings-close-btn"
            class="p-1.5 rounded-lg text-brand-muted hover:text-brand-text hover:bg-brand-line/50 transition-colors cursor-pointer"
            aria-label="Close settings"
            onClick={() => closeSettingsModal()}
          >
            <span class="text-lg leading-none">&times;</span>
          </button>
        </div>

        <div class="p-6 space-y-6 overflow-y-auto flex-1">
          <div>
            <label class="block text-xs font-semibold text-brand-text mb-1">Theme Appearance</label>
            <p class="text-[11px] text-brand-muted mb-3">
              Choose how the coding workspace and catalogs appear on your display.
            </p>
            <div
              class="grid grid-cols-2 gap-3"
              id="theme-selector-group"
              role="radiogroup"
              aria-label="Theme selection"
            >
              <button
                type="button"
                id="theme-btn-light"
                class={[
                  'flex items-center justify-center gap-2 p-3 rounded-xl border text-xs transition-colors cursor-pointer',
                  {
                    'border-emerald-500 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold shadow-xs':
                      isLight(),
                    'border-brand-line bg-brand-surface2 text-brand-muted hover:text-brand-text hover:border-brand-muted/50':
                      !isLight(),
                  },
                ]}
                role="radio"
                aria-checked={isLight() ? 'true' : 'false'}
                data-theme="light"
                onClick={() => setTheme('light')}
              >
                <Icon name="sun" size={16} />
                <span>Light</span>
              </button>
              <button
                type="button"
                id="theme-btn-dark"
                class={[
                  'flex items-center justify-center gap-2 p-3 rounded-xl border text-xs transition-colors cursor-pointer',
                  {
                    'border-emerald-500 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold shadow-xs':
                      isDark(),
                    'border-brand-line bg-brand-surface2 text-brand-muted hover:text-brand-text hover:border-brand-muted/50':
                      !isDark(),
                  },
                ]}
                role="radio"
                aria-checked={isDark() ? 'true' : 'false'}
                data-theme="dark"
                onClick={() => setTheme('dark')}
              >
                <Icon name="moon" size={16} />
                <span>Dark</span>
              </button>
            </div>
          </div>

          <div>
            <label for="mssql-conn-input" class="block text-xs font-semibold text-brand-text mb-1">
              External SQL Server (MSSQL)
            </label>
            <p class="text-[11px] text-brand-muted mb-2.5 leading-relaxed">
              Point at a scratch database (e.g.{' '}
              <code class="font-mono text-[10px]">again_sandbox</code>). Use{' '}
              <code class="font-mono text-[10px]">host.docker.internal,1433</code> if the backend
              runs in Docker, or <code class="font-mono text-[10px]">localhost,1433</code>{' '}
              natively. All runs roll back cleanly.
            </p>
            <div class="flex items-center gap-1.5">
              <input
                type={showMssqlConn() ? 'text' : 'password'}
                id="mssql-conn-input"
                value={draftMssqlConn()}
                onInput={(e) => setDraftMssqlConn(e.currentTarget.value)}
                placeholder="Server=host.docker.internal,1433;Database=again_sandbox;UID=sa;PWD=...;Encrypt=yes;TrustServerCertificate=yes;"
                autocomplete="off"
                spellcheck={false}
                class="flex-1 min-w-0 px-3 py-2 rounded-lg border border-brand-line bg-brand-surface2 text-xs font-mono text-brand-text placeholder:text-brand-muted/60 focus:outline-none focus:border-emerald-500"
              />
              <button
                type="button"
                id="mssql-conn-toggle-btn"
                class="px-2.5 py-2 rounded-lg border border-brand-line bg-brand-surface2 text-[11px] font-medium text-brand-muted hover:text-brand-text transition-colors cursor-pointer shrink-0"
                onClick={() => setShowMssqlConn((v) => !v)}
              >
                {showMssqlConn() ? 'Hide' : 'Show'}
              </button>
            </div>
            <div class="flex items-center gap-2 mt-2">
              <button
                type="button"
                id="mssql-test-btn"
                disabled={isTestingMssql()}
                class="px-3 py-1.5 rounded-lg border border-brand-line bg-brand-surface2 hover:border-brand-muted/50 text-xs font-semibold text-brand-text transition-colors cursor-pointer disabled:opacity-50"
                onClick={() => void handleTestMssql()}
              >
                {isTestingMssql() ? 'Testing...' : 'Test Connection'}
              </button>
              <button
                type="button"
                id="mssql-save-btn"
                class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors cursor-pointer"
                onClick={handleSaveMssql}
              >
                Save
              </button>
              <button
                type="button"
                id="mssql-clear-btn"
                class="px-2.5 py-1.5 rounded-lg text-xs font-medium text-brand-muted hover:text-rose-500 transition-colors cursor-pointer ml-auto"
                onClick={handleClearMssql}
              >
                Clear
              </button>
            </div>
            <div
              id="mssql-test-status"
              class={[
                'mt-2 px-3 py-2 rounded-lg border text-[11px] font-mono break-words',
                {
                  'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/20':
                    mssqlStatusTone() === 'success',
                  'text-rose-600 dark:text-rose-400 bg-rose-500/10 border-rose-500/20':
                    mssqlStatusTone() === 'error',
                  'text-brand-muted bg-brand-surface2/50 border-brand-line':
                    mssqlStatusTone() === 'neutral',
                },
              ]}
            >
              {mssqlStatusText()}
            </div>
          </div>

          <div>
            <label class="block text-xs font-semibold text-brand-text mb-1">
              Editor Keyboard Shortcuts
            </label>
            <div class="divide-y divide-brand-line rounded-xl border border-brand-line overflow-hidden bg-brand-surface2/30 text-xs">
              <div class="flex items-center justify-between px-3.5 py-2">
                <span class="text-brand-muted">Run solution in sandbox</span>
                <kbd class="px-2 py-0.5 rounded bg-brand-surface border border-brand-line font-mono text-[11px] text-brand-text shadow-xs">
                  Ctrl + '
                </kbd>
              </div>
              <div class="flex items-center justify-between px-3.5 py-2">
                <span class="text-brand-muted">Submit solution</span>
                <span class="text-[11px] text-brand-text font-semibold">Submit button</span>
              </div>
              <div class="flex items-center justify-between px-3.5 py-2">
                <span class="text-brand-muted">Close active modal</span>
                <kbd class="px-2 py-0.5 rounded bg-brand-surface border border-brand-line font-mono text-[11px] text-brand-text shadow-xs">
                  Esc
                </kbd>
              </div>
            </div>
          </div>

          <div>
            <div class="flex items-center justify-between mb-2">
              <div>
                <label class="block text-xs font-semibold text-brand-text">
                  Environment Diagnostics
                </label>
                <p class="text-[11px] text-brand-muted">
                  Live health status of API services and execution runners.
                </p>
              </div>
              <button
                type="button"
                id="refresh-diagnostics-btn"
                disabled={isRefreshingHealth()}
                class={[
                  'flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-brand-line bg-brand-surface2/50 text-[11px] font-medium text-brand-muted hover:text-brand-text hover:border-brand-muted/40 transition-colors cursor-pointer',
                  { 'opacity-50 pointer-events-none': isRefreshingHealth() },
                ]}
                title="Refresh health diagnostics"
                onClick={() => void refreshHealthDiagnostics()}
              >
                <Icon name="reset" size={11} />
              </button>
            </div>
            <div class="space-y-2">
              <div class="p-3 rounded-xl border border-brand-line bg-brand-surface2/30 flex items-center justify-between text-xs">
                <div class="flex items-center gap-2.5">
                  <span
                    class={[
                      'w-2 h-2 rounded-full',
                      {
                        'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]': isApiOnline(),
                        'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.5)]': !isApiOnline(),
                      },
                    ]}
                  />
                  <div>
                    <div class="text-brand-text font-medium leading-none">
                      FastAPI Backend Service
                    </div>
                    <div class="text-[10px] text-brand-muted mt-0.5">
                      Port 8000 / REST &amp; Healthz
                    </div>
                  </div>
                </div>
                <span
                  class={[
                    'text-[11px] font-mono px-2 py-0.5 rounded border',
                    {
                      'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20':
                        isApiOnline(),
                      'bg-rose-500/10 text-rose-500 border-rose-500/20': !isApiOnline(),
                    },
                  ]}
                >
                  {isApiOnline() ? 'Online' : 'Offline'}
                </span>
              </div>

              <div class="p-3 rounded-xl border border-brand-line bg-brand-surface2/30 flex items-center justify-between text-xs">
                <div class="flex items-center gap-2.5">
                  <span
                    class={[
                      'w-2 h-2 rounded-full',
                      {
                        'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]': isDbOnline(),
                        'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.5)]': !isDbOnline(),
                      },
                    ]}
                  />
                  <div>
                    <div class="text-brand-text font-medium leading-none">Application Database</div>
                    <div class="text-[10px] text-brand-muted mt-0.5">
                      PostgreSQL 16 &amp; SQLAlchemy
                    </div>
                  </div>
                </div>
                <span
                  class={[
                    'text-[11px] font-mono px-2 py-0.5 rounded border',
                    {
                      'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20':
                        isDbOnline(),
                      'bg-rose-500/10 text-rose-500 border-rose-500/20': !isDbOnline(),
                    },
                  ]}
                >
                  {isDbOnline() ? 'Connected' : 'Offline'}
                </span>
              </div>

              <div class="p-3 rounded-xl border border-brand-line bg-brand-surface2/30 flex items-center justify-between text-xs">
                <div class="flex items-center gap-2.5">
                  <span
                    class={[
                      'w-2 h-2 rounded-full',
                      {
                        'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]': isRunnerOnline(),
                        'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.5)]': !isRunnerOnline(),
                      },
                    ]}
                  />
                  <div>
                    <div class="text-brand-text font-medium leading-none">
                      Execution Runner Sandbox
                    </div>
                    <div class="text-[10px] text-brand-muted mt-0.5">
                      PostgreSQL, External MSSQL &amp; Python Engine
                    </div>
                  </div>
                </div>
                <span
                  class={[
                    'text-[11px] font-mono px-2 py-0.5 rounded border',
                    {
                      'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20':
                        isRunnerOnline(),
                      'bg-rose-500/10 text-rose-500 border-rose-500/20': !isRunnerOnline(),
                    },
                  ]}
                >
                  {isRunnerOnline() ? 'Ready' : 'Offline'}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div class="px-6 py-3.5 border-t border-brand-line bg-brand-surface2/40 flex justify-end flex-none">
          <button
            type="button"
            id="settings-done-btn"
            class="px-4 py-2 rounded-lg text-xs font-semibold bg-[#0e1a2c] dark:bg-white text-white dark:text-[#0e1a2c] hover:opacity-90 transition-opacity cursor-pointer"
            onClick={() => closeSettingsModal()}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

export function SettingsModal() {
  return (
    <Show when={settingsOpen()}>
      <Portal>
        <SettingsModalDialog />
      </Portal>
    </Show>
  );
}
