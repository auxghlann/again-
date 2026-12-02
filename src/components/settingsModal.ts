import { getState, setState, setTheme, type Theme } from '../state';
import { getHealth, testMssqlConnection } from '../api';
import { escapeHtml, icon } from './icons';

export const MSSQL_CONN_STORAGE_KEY = 'again_mssql_conn_str';
export const MSSQL_CONFIG_CHANGED_EVENT = 'again:mssql-config-changed';

export function getStoredMssqlConnectionString(): string {
  try {
    return (localStorage.getItem(MSSQL_CONN_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function setStoredMssqlConnectionString(value: string): void {
  const trimmed = value.trim();
  try {
    if (trimmed) {
      localStorage.setItem(MSSQL_CONN_STORAGE_KEY, trimmed);
    } else {
      localStorage.removeItem(MSSQL_CONN_STORAGE_KEY);
    }
  } catch {
    // ignore storage quota errors
  }
  window.dispatchEvent(new CustomEvent(MSSQL_CONFIG_CHANGED_EVENT));
}

let modalContainer: HTMLDivElement | null = null;
let keydownListener: ((e: KeyboardEvent) => void) | null = null;

export function openSettingsModal(): void {
  closeSettingsModal();

  modalContainer = document.createElement('div');
  modalContainer.id = 'settings-modal-backdrop';
  modalContainer.className =
    'fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 transition-opacity duration-150';
  modalContainer.setAttribute('role', 'dialog');
  modalContainer.setAttribute('aria-modal', 'true');
  modalContainer.setAttribute('aria-labelledby', 'settings-dialog-title');

  let draftMssqlConn = getStoredMssqlConnectionString();
  let showMssqlConn = false;
  let isTestingMssql = false;
  let mssqlStatusTone: 'neutral' | 'success' | 'error' = 'neutral';
  let mssqlStatusText = draftMssqlConn
    ? 'Saved locally in this browser.'
    : 'Not configured. Runs against your own local SQL Server instance.';

  function renderModalContent(theme: Theme): string {
    const isLight = theme === 'light';
    const isDark = theme === 'dark';
    const isConnected = getState().backendConnected;
    const health = getState().healthData;

    const isApiOnline =
      isConnected &&
      (health?.api === 'online' || health?.status === 'healthy' || health?.status === 'ok');
    const isDbOnline =
      isConnected &&
      (health?.db === 'connected');
    const isRunnerOnline =
      isConnected &&
      (health?.runner === 'connected' || health?.runner_python === 'ready');

    const lightBtnClasses = isLight
      ? 'border-emerald-500 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold shadow-xs'
      : 'border-brand-line bg-brand-surface2 text-brand-muted hover:text-brand-text hover:border-brand-muted/50';

    const darkBtnClasses = isDark
      ? 'border-emerald-500 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold shadow-xs'
      : 'border-brand-line bg-brand-surface2 text-brand-muted hover:text-brand-text hover:border-brand-muted/50';

    const mssqlStatusClass =
      mssqlStatusTone === 'success'
        ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/20'
        : mssqlStatusTone === 'error'
        ? 'text-rose-600 dark:text-rose-400 bg-rose-500/10 border-rose-500/20'
        : 'text-brand-muted bg-brand-surface2/50 border-brand-line';

    return `
      <div class="bg-brand-surface border border-brand-line rounded-2xl w-full max-w-md shadow-2xl overflow-hidden text-brand-text font-sans transform transition-all duration-150 max-h-[90vh] flex flex-col" id="settings-dialog-card">
        <!-- Header -->
        <div class="flex items-center justify-between px-6 py-4 border-b border-brand-line bg-brand-surface2/40 flex-none">
          <div class="flex items-center gap-2">
            ${icon('gear', 17)}
            <h2 id="settings-dialog-title" class="text-sm font-bold tracking-tight text-brand-text">Workspace Settings</h2>
          </div>
          <button type="button" id="settings-close-btn" class="p-1.5 rounded-lg text-brand-muted hover:text-brand-text hover:bg-brand-line/50 transition-colors cursor-pointer" aria-label="Close settings">
            <span class="text-lg leading-none">&times;</span>
          </button>
        </div>

        <!-- Body -->
        <div class="p-6 space-y-6 overflow-y-auto flex-1">
          <!-- Theme Appearance -->
          <div>
            <label class="block text-xs font-semibold text-brand-text mb-1">Theme Appearance</label>
            <p class="text-[11px] text-brand-muted mb-3">Choose how the coding workspace and catalogs appear on your display.</p>
            <div class="grid grid-cols-2 gap-3" id="theme-selector-group" role="radiogroup" aria-label="Theme selection">
              <button type="button" id="theme-btn-light" class="flex items-center justify-center gap-2 p-3 rounded-xl border text-xs transition-colors cursor-pointer ${lightBtnClasses}" role="radio" aria-checked="${isLight}" data-theme="light">
                ${icon('sun', 16)}
                <span>Light</span>
              </button>
              <button type="button" id="theme-btn-dark" class="flex items-center justify-center gap-2 p-3 rounded-xl border text-xs transition-colors cursor-pointer ${darkBtnClasses}" role="radio" aria-checked="${isDark}" data-theme="dark">
                ${icon('moon', 16)}
                <span>Dark</span>
              </button>
            </div>
          </div>

          <!-- External SQL Server (MSSQL) Connection -->
          <div>
            <label for="mssql-conn-input" class="block text-xs font-semibold text-brand-text mb-1">External SQL Server (MSSQL)</label>
            <p class="text-[11px] text-brand-muted mb-2.5 leading-relaxed">
              Point at a scratch database (e.g. <code class="font-mono text-[10px]">again_sandbox</code>). Use
              <code class="font-mono text-[10px]">host.docker.internal,1433</code> if the backend runs in Docker, or
              <code class="font-mono text-[10px]">localhost,1433</code> natively. All runs roll back cleanly.
            </p>
            <div class="flex items-center gap-1.5">
              <input
                type="${showMssqlConn ? 'text' : 'password'}"
                id="mssql-conn-input"
                value="${escapeHtml(draftMssqlConn)}"
                placeholder="Server=host.docker.internal,1433;Database=again_sandbox;UID=sa;PWD=...;Encrypt=yes;TrustServerCertificate=yes;"
                autocomplete="off"
                spellcheck="false"
                class="flex-1 min-w-0 px-3 py-2 rounded-lg border border-brand-line bg-brand-surface2 text-xs font-mono text-brand-text placeholder:text-brand-muted/60 focus:outline-none focus:border-emerald-500"
              />
              <button
                type="button"
                id="mssql-conn-toggle-btn"
                class="px-2.5 py-2 rounded-lg border border-brand-line bg-brand-surface2 text-[11px] font-medium text-brand-muted hover:text-brand-text transition-colors cursor-pointer shrink-0"
              >
                ${showMssqlConn ? 'Hide' : 'Show'}
              </button>
            </div>
            <div class="flex items-center gap-2 mt-2">
              <button
                type="button"
                id="mssql-test-btn"
                ${isTestingMssql ? 'disabled' : ''}
                class="px-3 py-1.5 rounded-lg border border-brand-line bg-brand-surface2 hover:border-brand-muted/50 text-xs font-semibold text-brand-text transition-colors cursor-pointer disabled:opacity-50"
              >
                ${isTestingMssql ? 'Testing...' : 'Test Connection'}
              </button>
              <button
                type="button"
                id="mssql-save-btn"
                class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors cursor-pointer"
              >
                Save
              </button>
              <button
                type="button"
                id="mssql-clear-btn"
                class="px-2.5 py-1.5 rounded-lg text-xs font-medium text-brand-muted hover:text-rose-500 transition-colors cursor-pointer ml-auto"
              >
                Clear
              </button>
            </div>
            <div id="mssql-test-status" class="mt-2 px-3 py-2 rounded-lg border text-[11px] font-mono break-words ${mssqlStatusClass}">
              ${escapeHtml(mssqlStatusText)}
            </div>
          </div>

          <!-- Shortcuts -->
          <div>
            <label class="block text-xs font-semibold text-brand-text mb-1">Editor Keyboard Shortcuts</label>
            <div class="divide-y divide-brand-line rounded-xl border border-brand-line overflow-hidden bg-brand-surface2/30 text-xs">
              <div class="flex items-center justify-between px-3.5 py-2">
                <span class="text-brand-muted">Run solution in sandbox</span>
                <kbd class="px-2 py-0.5 rounded bg-brand-surface border border-brand-line font-mono text-[11px] text-brand-text shadow-xs">Ctrl + '</kbd>
              </div>
              <div class="flex items-center justify-between px-3.5 py-2">
                <span class="text-brand-muted">Submit solution</span>
                <span class="text-[11px] text-brand-text font-semibold">Submit button</span>
              </div>
              <div class="flex items-center justify-between px-3.5 py-2">
                <span class="text-brand-muted">Close active modal</span>
                <kbd class="px-2 py-0.5 rounded bg-brand-surface border border-brand-line font-mono text-[11px] text-brand-text shadow-xs">Esc</kbd>
              </div>
            </div>
          </div>

          <!-- Environment Diagnostics -->
          <div>
            <div class="flex items-center justify-between mb-2">
              <div>
                <label class="block text-xs font-semibold text-brand-text">Environment Diagnostics</label>
                <p class="text-[11px] text-brand-muted">Live health status of API services and execution runners.</p>
              </div>
              <button type="button" id="refresh-diagnostics-btn" class="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-brand-line bg-brand-surface2/50 text-[11px] font-medium text-brand-muted hover:text-brand-text hover:border-brand-muted/40 transition-colors cursor-pointer" title="Refresh health diagnostics">
                ${icon('reset', 11)}
              </button>
            </div>
            <div class="space-y-2">
              <!-- Backend API Service -->
              <div class="p-3 rounded-xl border border-brand-line bg-brand-surface2/30 flex items-center justify-between text-xs">
                <div class="flex items-center gap-2.5">
                  <span class="w-2 h-2 rounded-full ${isApiOnline ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]' : 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.5)]'}"></span>
                  <div>
                    <div class="text-brand-text font-medium leading-none">FastAPI Backend Service</div>
                    <div class="text-[10px] text-brand-muted mt-0.5">Port 8000 / REST &amp; Healthz</div>
                  </div>
                </div>
                <span class="text-[11px] font-mono px-2 py-0.5 rounded ${isApiOnline ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20' : 'bg-rose-500/10 text-rose-500 border border-rose-500/20'}">
                  ${isApiOnline ? 'Online' : 'Offline'}
                </span>
              </div>

              <!-- Database Engine -->
              <div class="p-3 rounded-xl border border-brand-line bg-brand-surface2/30 flex items-center justify-between text-xs">
                <div class="flex items-center gap-2.5">
                  <span class="w-2 h-2 rounded-full ${isDbOnline ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]' : 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.5)]'}"></span>
                  <div>
                    <div class="text-brand-text font-medium leading-none">Application Database</div>
                    <div class="text-[10px] text-brand-muted mt-0.5">PostgreSQL 16 &amp; SQLAlchemy</div>
                  </div>
                </div>
                <span class="text-[11px] font-mono px-2 py-0.5 rounded ${isDbOnline ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20' : 'bg-rose-500/10 text-rose-500 border border-rose-500/20'}">
                  ${isDbOnline ? 'Connected' : 'Offline'}
                </span>
              </div>

              <!-- Execution Runner Sandbox -->
              <div class="p-3 rounded-xl border border-brand-line bg-brand-surface2/30 flex items-center justify-between text-xs">
                <div class="flex items-center gap-2.5">
                  <span class="w-2 h-2 rounded-full ${isRunnerOnline ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]' : 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.5)]'}"></span>
                  <div>
                    <div class="text-brand-text font-medium leading-none">Execution Runner Sandbox</div>
                    <div class="text-[10px] text-brand-muted mt-0.5">PostgreSQL, External MSSQL &amp; Python Engine</div>
                  </div>
                </div>
                <span class="text-[11px] font-mono px-2 py-0.5 rounded ${isRunnerOnline ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20' : 'bg-rose-500/10 text-rose-500 border border-rose-500/20'}">
                  ${isRunnerOnline ? 'Ready' : 'Offline'}
                </span>
              </div>
            </div>
          </div>
        </div>

        <!-- Footer -->
        <div class="px-6 py-3.5 border-t border-brand-line bg-brand-surface2/40 flex justify-end flex-none">
          <button type="button" id="settings-done-btn" class="px-4 py-2 rounded-lg text-xs font-semibold bg-[#0e1a2c] dark:bg-white text-white dark:text-[#0e1a2c] hover:opacity-90 transition-opacity cursor-pointer">
            Done
          </button>
        </div>
      </div>
    `;
  }

  function updateModal(): void {
    if (!modalContainer) return;
    // Preserve unsaved input draft across background diagnostics re-renders
    const existingInput = modalContainer.querySelector('#mssql-conn-input') as HTMLInputElement | null;
    if (existingInput) {
      draftMssqlConn = existingInput.value;
    }
    const wasFocused = document.activeElement === existingInput;
    const selStart = existingInput?.selectionStart ?? null;
    const selEnd = existingInput?.selectionEnd ?? null;

    modalContainer.innerHTML = renderModalContent(getState().theme);
    attachModalEvents();

    if (wasFocused) {
      const nextInput = modalContainer.querySelector('#mssql-conn-input') as HTMLInputElement | null;
      if (nextInput) {
        nextInput.focus();
        if (selStart !== null && selEnd !== null) {
          nextInput.setSelectionRange(selStart, selEnd);
        }
      }
    }
  }

  async function refreshHealthDiagnostics(refreshBtn?: HTMLButtonElement | null): Promise<void> {
    if (refreshBtn) {
      refreshBtn.disabled = true;
      refreshBtn.classList.add('opacity-50', 'pointer-events-none');
    }
    try {
      const res = await getHealth();
      const isHealthy = res.status === 'healthy' || res.status === 'ok';
      setState({ backendConnected: isHealthy, healthData: res });
    } catch {
      setState({ backendConnected: false, healthData: null });
    } finally {
      updateModal();
    }
  }

  function attachModalEvents(): void {
    if (!modalContainer) return;

    // Backdrop click dismisses
    modalContainer.onclick = (e) => {
      if (e.target === modalContainer) {
        closeSettingsModal();
      }
    };

    const closeBtn = modalContainer.querySelector('#settings-close-btn') as HTMLButtonElement | null;
    if (closeBtn) closeBtn.onclick = () => closeSettingsModal();

    const doneBtn = modalContainer.querySelector('#settings-done-btn') as HTMLButtonElement | null;
    if (doneBtn) doneBtn.onclick = () => closeSettingsModal();

    const themeGroup = modalContainer.querySelector('#theme-selector-group');
    if (themeGroup) {
      themeGroup.addEventListener('click', (e) => {
        const btn = (e.target as HTMLElement).closest('[data-theme]') as HTMLButtonElement | null;
        if (btn?.dataset.theme) {
          setTheme(btn.dataset.theme as Theme);
          updateModal();
        }
      });
    }

    const connInput = modalContainer.querySelector('#mssql-conn-input') as HTMLInputElement | null;
    if (connInput) {
      connInput.oninput = () => {
        draftMssqlConn = connInput.value;
      };
    }

    const toggleBtn = modalContainer.querySelector('#mssql-conn-toggle-btn') as HTMLButtonElement | null;
    if (toggleBtn) {
      toggleBtn.onclick = () => {
        showMssqlConn = !showMssqlConn;
        updateModal();
      };
    }

    const saveBtn = modalContainer.querySelector('#mssql-save-btn') as HTMLButtonElement | null;
    if (saveBtn) {
      saveBtn.onclick = () => {
        const val = connInput ? connInput.value.trim() : draftMssqlConn.trim();
        draftMssqlConn = val;
        setStoredMssqlConnectionString(val);
        mssqlStatusTone = val ? 'success' : 'neutral';
        mssqlStatusText = val
          ? 'Connection string saved locally.'
          : 'Connection string cleared.';
        updateModal();
      };
    }

    const clearBtn = modalContainer.querySelector('#mssql-clear-btn') as HTMLButtonElement | null;
    if (clearBtn) {
      clearBtn.onclick = () => {
        draftMssqlConn = '';
        setStoredMssqlConnectionString('');
        mssqlStatusTone = 'neutral';
        mssqlStatusText = 'Connection string cleared.';
        updateModal();
      };
    }

    const testBtn = modalContainer.querySelector('#mssql-test-btn') as HTMLButtonElement | null;
    if (testBtn) {
      testBtn.onclick = async () => {
        const val = connInput ? connInput.value.trim() : draftMssqlConn.trim();
        draftMssqlConn = val;
        isTestingMssql = true;
        mssqlStatusTone = 'neutral';
        mssqlStatusText = 'Connecting to SQL Server...';
        updateModal();

        try {
          const res = await testMssqlConnection(val || undefined);
          if (res.connected) {
            mssqlStatusTone = 'success';
            mssqlStatusText = res.server_version || 'Connected to SQL Server.';
          } else {
            mssqlStatusTone = 'error';
            mssqlStatusText = res.error || 'Connection failed.';
          }
        } catch (err) {
          mssqlStatusTone = 'error';
          mssqlStatusText = err instanceof Error ? err.message : 'Connection test failed.';
        } finally {
          isTestingMssql = false;
          updateModal();
        }
      };
    }

    const refreshBtn = modalContainer.querySelector('#refresh-diagnostics-btn') as HTMLButtonElement | null;
    if (refreshBtn) {
      refreshBtn.onclick = () => refreshHealthDiagnostics(refreshBtn);
    }
  }

  updateModal();
  document.body.appendChild(modalContainer);

  // Escape key listener
  keydownListener = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      closeSettingsModal();
    }
  };
  window.addEventListener('keydown', keydownListener);

  // Fresh background check to update modal immediately with live status
  refreshHealthDiagnostics();
}

export function closeSettingsModal(): void {
  if (keydownListener) {
    window.removeEventListener('keydown', keydownListener);
    keydownListener = null;
  }
  if (modalContainer && modalContainer.parentElement) {
    modalContainer.parentElement.removeChild(modalContainer);
    modalContainer = null;
  }
}
