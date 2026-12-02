/**
 * Bento Coding Workbench View (Controller & Orchestrator)
 * Lightweight orchestrator composing layout, resizers, editor, submissions, and console sub-modules.
 */

import {
  deleteSubmission,
  getCodingProblemDetail,
  getProblemSubmissions,
  runPython,
  runSql,
} from '../api';
import { attachShellEvents, renderShell } from '../components/shell';
import { escapeHtml } from '../components/icons';
import {
  getStoredMssqlConnectionString,
  MSSQL_CONFIG_CHANGED_EVENT,
  openSettingsModal,
} from '../components/settingsModal';
import { showToast } from '../components/toast';
import { bindCodeEditor, type EditorController } from '../editor/editor';
import { navigate } from '../router';
import { setState } from '../state';
import type {
  CodingProblemDetailResponse,
  PythonRunResponse,
  SqlDialect,
  SqlRunRequest,
  SqlRunResponse,
  SubmissionItem,
  TestCaseItem,
} from '../types';
import { renderMarkdown } from '../utils/markdown';

import { getStoredSplitPercentages, setupBentoResizers } from './workbench/workbenchResizer';
import {
  renderLeftPanelTabs,
  renderPendingSubmissionView,
  renderSubmissionDetailView,
  renderSubmissionsList,
  type LeftTabType,
} from './workbench/workbenchSubmissions';
import {
  buildSqlConsoleTables,
  renderConsoleTabsBar,
  renderTestCaseBox,
  renderTestCaseTabs,
  renderTestResultOutput,
  type ConsoleTabType,
} from './workbench/workbenchConsole';
import { renderWorkbenchLayout } from './workbench/workbenchLayout';

function renderProblemDescription(problem: CodingProblemDetailResponse | null): string {
  const descMarkdown = problem?.description_md || '';
  const diffBadgeColor =
    problem?.difficulty === 'Easy'
      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
      : problem?.difficulty === 'Medium'
      ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
      : 'bg-rose-500/10 text-rose-600 dark:text-rose-400';

  return `
    <div class="tags flex items-center gap-2 mb-3">
      <span class="tg lang text-xs font-semibold px-2.5 py-0.5 rounded bg-brand-surface2 border border-brand-line text-brand-text">${escapeHtml(problem?.language || '')}</span>
      <span class="tg text-xs font-semibold px-2.5 py-0.5 rounded ${diffBadgeColor}">${escapeHtml(problem?.difficulty || '')}</span>
    </div>
    <h2 class="text-xl font-bold tracking-tight text-brand-text mb-4">${escapeHtml(problem?.title || '')}</h2>
    <div class="text-sm leading-relaxed space-y-2">
      ${renderMarkdown(descMarkdown)}
    </div>
  `;
}

export async function renderProblemView(container: HTMLElement, problemId: string): Promise<void> {
  container.innerHTML = renderShell(
    'code',
    `<div class="page"><div class="empty">Loading coding problem...</div></div>`,
    ['Code Library', 'Loading...'],
    'pm'
  );
  attachShellEvents(container);

  let problem: CodingProblemDetailResponse | null = null;
  let submissions: SubmissionItem[] = [];

  try {
    const [probRes, subsRes] = await Promise.all([
      getCodingProblemDetail(problemId),
      getProblemSubmissions(problemId).catch(() => []),
    ]);
    problem = probRes;
    submissions = subsRes;
  } catch {
    container.innerHTML = renderShell(
      'code',
      `
        <div class="page">
          <div class="empty">
            <h2>Problem not found</h2>
            <p class="sub">Could not load problem "${escapeHtml(problemId)}".</p>
            <div style="margin-top: 18px;">
              <a class="btn dark lg" href="#/code">Back to Code Library</a>
            </div>
          </div>
        </div>
      `,
      ['Code Library', 'Not Found']
    );
    attachShellEvents(container);
    return;
  }

  const isSql = problem.language.toLowerCase() === 'sql';
  const kind: 'sql' | 'py' = isSql ? 'sql' : 'py';
  const langLabel = isSql ? 'PostgreSQL' : 'Python 3';
  const SQL_DIALECT_STORAGE_KEY = 'again_sql_dialect';
  let activeSqlDialect: SqlDialect =
    isSql && localStorage.getItem(SQL_DIALECT_STORAGE_KEY) === 'mssql'
      ? 'mssql'
      : 'postgresql';

  function getDialectCodeKey(dialect: SqlDialect): string {
    return dialect === 'mssql' ? `again_code_${problem!.id}_mssql` : `again_code_${problem!.id}`;
  }

  function getDialectStarter(dialect: SqlDialect): string {
    if (!isSql) {
      return problem!.starter_code || '';
    }
    if (dialect === 'mssql') {
      return '-- Write your T-SQL query statement below\n';
    }
    return problem!.starter_code || '-- Write your PostgreSQL query statement below\n';
  }

  function getActiveLanguageLabel(): string {
    if (!isSql) return 'Python 3';
    return activeSqlDialect === 'mssql' ? 'T-SQL' : 'PostgreSQL';
  }

  function buildSqlRunPayload(isSubmission: boolean): SqlRunRequest {
    const connStr = activeSqlDialect === 'mssql' ? getStoredMssqlConnectionString() : '';
    return {
      problem_id: problemId,
      user_sql: userCode,
      is_submission: isSubmission,
      dialect: activeSqlDialect,
      connection_string: activeSqlDialect === 'mssql' && connStr ? connStr : undefined,
    };
  }

  // Navigation back breadcrumb
  const planId = problem.plan_id;
  const backHref = planId ? `#/plans/${encodeURIComponent(planId)}` : '#/code';
  const backLabel = planId ? 'Study Plan' : 'Code Library';

  // Tab & Inspector state
  let currentLeftTab: LeftTabType = 'desc';
  let currentConsoleTab: ConsoleTabType = 'testcase';
  let selectedSubmission: SubmissionItem | null = null;
  let pendingSubmittedCode = '';
  let hasRun = false;
  let activeCaseIdx = 0;
  let customInputActive = false;
  let customInputValue = '';

  const casesList: TestCaseItem[] = problem.cases || [];
  const testResults: (boolean | null)[] = casesList.map(() => null);

  // Stored split layout percentages
  const { splitX, splitY } = getStoredSplitPercentages();

  let userCode =
    localStorage.getItem(getDialectCodeKey(activeSqlDialect)) || getDialectStarter(activeSqlDialect);

  function renderLeftTabBody(): string {
    if (currentLeftTab === 'desc') {
      return renderProblemDescription(problem);
    }
    if (currentLeftTab === 'pending') {
      return renderPendingSubmissionView(problem?.language || '', pendingSubmittedCode || userCode);
    }
    if (currentLeftTab === 'detail') {
      return renderSubmissionDetailView(selectedSubmission, problem?.language || 'SQL', userCode);
    }
    return renderSubmissionsList(submissions);
  }

  const workbenchHtml = renderWorkbenchLayout({
    backHref,
    backLabel,
    problemLanguage: problem.language || '',
    problemTitle: problem.title || '',
    splitX,
    splitY,
    langLabel,
    isSql,
    sqlDialect: activeSqlDialect,
    hasMssqlConfig: Boolean(getStoredMssqlConnectionString()),
    leftPanelTabsHtml: renderLeftPanelTabs(currentLeftTab, selectedSubmission),
    leftPanelBodyHtml: renderLeftTabBody(),
    consoleHeaderHtml: renderConsoleTabsBar(currentConsoleTab, 'Idle', 'text-brand-muted'),
  });

  container.innerHTML = renderShell('code', workbenchHtml, ['Code Library', problem?.title || 'Problem'], 'pm');
  attachShellEvents(container);

  // Setup Bento resizers
  setupBentoResizers(container);

  // Grab interactive elements
  const editorMount = container.querySelector('#editor-mount') as HTMLElement | null;
  const textarea = container.querySelector('#code-textarea') as HTMLTextAreaElement | null;
  const cursorPosEl = container.querySelector('#editor-cursor-pos') as HTMLElement | null;
  const consoleBody = container.querySelector('#console-card-body') as HTMLElement | null;
  const consoleHeader = container.querySelector('#console-header-container') as HTMLElement | null;

  let lastConsoleOutputHtml = '';
  let consoleStatusText = 'Idle';
  let consoleStatusClass = 'text-brand-muted';

  function updateConsoleHeader(): void {
    if (consoleHeader) {
      consoleHeader.innerHTML = renderConsoleTabsBar(currentConsoleTab, consoleStatusText, consoleStatusClass);
      wireConsoleHeaderEvents();
    }
  }

  function renderConsoleBody(): void {
    if (!consoleBody) return;

    if (currentConsoleTab === 'testcase') {
      consoleBody.innerHTML = `
        <div class="flex flex-col gap-3 font-sans">
          <div class="tc-tabs flex items-center gap-2 flex-wrap" id="tc-tabs-bar">
            ${renderTestCaseTabs(casesList, activeCaseIdx, customInputActive, testResults)}
          </div>
          <div class="tc-box bg-brand-surface2 border border-brand-line rounded-lg p-3 flex flex-col gap-2">
            ${renderTestCaseBox(casesList, activeCaseIdx, customInputActive, customInputValue)}
          </div>
        </div>
      `;
      wireTestCaseEvents();
    } else {
      if (!hasRun) {
        consoleBody.innerHTML = `
          <div class="h-full flex items-center justify-center p-6 text-brand-muted text-sm text-center font-sans">
            <span>You must run your code first</span>
          </div>
        `;
      } else {
        consoleBody.innerHTML = `
          <div id="console-output-pre" class="h-full overflow-y-auto text-brand-text text-xs font-mono">${lastConsoleOutputHtml}</div>
        `;
      }
    }
  }

  function wireTestCaseEvents(): void {
    const tcBar = container.querySelector('#tc-tabs-bar');
    if (tcBar) {
      tcBar.addEventListener('click', (e) => {
        const btn = (e.target as HTMLElement).closest('[data-case]') as HTMLButtonElement | null;
        if (!btn) return;
        if (btn.dataset.case === 'custom') {
          customInputActive = true;
        } else {
          customInputActive = false;
          activeCaseIdx = parseInt(btn.dataset.case || '0', 10);
        }
        renderConsoleBody();
      });
    }

    const customInp = container.querySelector('#custom-input-field') as HTMLInputElement | null;
    if (customInp) {
      customInp.oninput = () => {
        customInputValue = customInp.value;
      };
    }
  }

  // Wire up CodeMirror 6 editor
  let editorController: EditorController | null = null;
  if (editorMount && textarea) {
    textarea.value = userCode;
    editorController = bindCodeEditor(
      editorMount,
      textarea,
      kind,
      (updated) => {
        userCode = updated;
        try {
          localStorage.setItem(getDialectCodeKey(activeSqlDialect), updated);
        } catch {
          // ignore
        }
      },
      (line, col) => {
        if (cursorPosEl) {
          cursorPosEl.textContent = `Ln ${line}, Col ${col}`;
        }
      },
      activeSqlDialect
    );
  }

  // Wire SQL dialect selector and MSSQL settings trigger
  const dialectSelect = container.querySelector('#sql-dialect-select') as HTMLSelectElement | null;
  const mssqlConfigBtn = container.querySelector('#mssql-config-btn') as HTMLButtonElement | null;

  function syncMssqlConfigButton(): void {
    if (!mssqlConfigBtn) return;
    const isMssql = activeSqlDialect === 'mssql';
    const hasConfig = Boolean(getStoredMssqlConnectionString());
    mssqlConfigBtn.className = `${isMssql ? 'inline-flex' : 'hidden'} items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-semibold border transition-colors cursor-pointer ${
      hasConfig
        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
        : 'border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
    }`;
    mssqlConfigBtn.innerHTML = `<span class="w-1.5 h-1.5 rounded-full ${hasConfig ? 'bg-emerald-400' : 'bg-amber-400'}"></span><span>${hasConfig ? 'MSSQL Configured' : 'Configure MSSQL'}</span>`;
  }

  if (dialectSelect) {
    dialectSelect.onchange = () => {
      const nextDialect: SqlDialect = dialectSelect.value === 'mssql' ? 'mssql' : 'postgresql';
      if (nextDialect === activeSqlDialect) return;

      // Save current dialect draft before switching
      const currentCode = editorController ? editorController.getValue() : userCode;
      try {
        localStorage.setItem(getDialectCodeKey(activeSqlDialect), currentCode);
        localStorage.setItem(SQL_DIALECT_STORAGE_KEY, nextDialect);
      } catch {
        // ignore
      }

      // Switch active dialect BEFORE calling setValue so onInput writes to the new dialect's key
      activeSqlDialect = nextDialect;
      const nextCode =
        localStorage.getItem(getDialectCodeKey(nextDialect)) || getDialectStarter(nextDialect);
      userCode = nextCode;

      if (editorController) {
        editorController.setSqlDialect(nextDialect);
        editorController.setValue(nextCode);
      } else if (textarea) {
        textarea.value = nextCode;
      }

      syncMssqlConfigButton();
      showToast(
        nextDialect === 'mssql'
          ? 'Switched to SQL Server (T-SQL).'
          : 'Switched to PostgreSQL.'
      );
    };
  }

  if (mssqlConfigBtn) {
    mssqlConfigBtn.onclick = () => openSettingsModal();
    const handleMssqlConfigChanged = () => {
      if (!document.body.contains(mssqlConfigBtn)) {
        window.removeEventListener(MSSQL_CONFIG_CHANGED_EVENT, handleMssqlConfigChanged);
        return;
      }
      syncMssqlConfigButton();
    };
    window.addEventListener(MSSQL_CONFIG_CHANGED_EVENT, handleMssqlConfigChanged);
  }

  function updateLeftPanel(): void {
    const tabsBar = container.querySelector('#left-panel-tabs');
    const bodyEl = container.querySelector('#left-card-body');
    if (tabsBar) {
      tabsBar.innerHTML = renderLeftPanelTabs(currentLeftTab, selectedSubmission);
    }
    if (bodyEl) {
      bodyEl.innerHTML = renderLeftTabBody();
    }
    wireLeftTabEvents();
  }

  function wireLeftTabEvents(): void {
    const tabsBar = container.querySelector('#left-panel-tabs');
    if (tabsBar) {
      tabsBar.querySelectorAll<HTMLElement>('[data-ltab]').forEach((btn) => {
        btn.onclick = (e) => {
          const target = (e.target as HTMLElement).closest('[data-ltab]') as HTMLElement | null;
          if (target && target.dataset.ltab) {
            currentLeftTab = target.dataset.ltab as LeftTabType;
            updateLeftPanel();
          }
        };
      });

      const closeDetailBtn = container.querySelector('#close-sub-detail-btn');
      if (closeDetailBtn) {
        (closeDetailBtn as HTMLElement).onclick = (e) => {
          e.stopPropagation();
          currentLeftTab = 'subs';
          updateLeftPanel();
        };
      }
    }

    const backToSubs = container.querySelector('#back-to-subs-btn');
    if (backToSubs) {
      (backToSubs as HTMLElement).onclick = () => {
        currentLeftTab = 'subs';
        updateLeftPanel();
      };
    }

    const deleteSubBtn = container.querySelector('#delete-sub-btn') as HTMLButtonElement | null;
    if (deleteSubBtn && deleteSubBtn.dataset.subId) {
      deleteSubBtn.onclick = async () => {
        const subId = deleteSubBtn.dataset.subId!;
        deleteSubBtn.disabled = true;
        try {
          await deleteSubmission(subId);
          submissions = submissions.filter((s) => s.id !== subId);
          if (selectedSubmission?.status === 'Accepted') {
            setState({ studyPlans: [] });
          }
          selectedSubmission = null;
          currentLeftTab = 'subs';
          showToast('Submission deleted');
          updateLeftPanel();
        } catch {
          deleteSubBtn.disabled = false;
          showToast('Failed to delete submission');
        }
      };
    }

    const subRows = container.querySelectorAll<HTMLElement>('[data-sub-idx]');
    subRows.forEach((row) => {
      row.onclick = () => {
        const idx = parseInt(row.dataset.subIdx || '0', 10);
        selectedSubmission = submissions[idx] || null;
        currentLeftTab = 'detail';
        updateLeftPanel();
      };
    });
  }

  wireLeftTabEvents();

  function wireConsoleHeaderEvents(): void {
    const consoleTabsBar = container.querySelector('#console-tabs-bar');
    if (consoleTabsBar) {
      consoleTabsBar.addEventListener('click', (e) => {
        const btn = (e.target as HTMLElement).closest('[data-ctab]') as HTMLButtonElement | null;
        if (btn && btn.dataset.ctab) {
          currentConsoleTab = btn.dataset.ctab as ConsoleTabType;
          updateConsoleHeader();
          renderConsoleBody();
        }
      });
    }
  }

  wireConsoleHeaderEvents();
  renderConsoleBody();

  // Reset & Format Buttons
  const resetBtn = container.querySelector('#editor-reset-btn') as HTMLButtonElement | null;
  if (resetBtn && textarea) {
    resetBtn.onclick = () => {
      if (confirm('Reset code to starter template?')) {
        const activeStarter = getDialectStarter(activeSqlDialect);
        if (editorController) {
          editorController.setValue(activeStarter);
        } else {
          textarea.value = activeStarter;
        }
        userCode = activeStarter;
        textarea.dispatchEvent(new Event('input'));
        showToast('Code reset to starter template.');
      }
    };
  }

  const formatBtn = container.querySelector('#editor-format-btn') as HTMLButtonElement | null;
  if (formatBtn && textarea) {
    formatBtn.onclick = () => {
      const codeVal = editorController ? editorController.getValue() : textarea.value;
      const lines = codeVal.split('\n').map((l) => l.trimEnd());
      const formatted = lines.join('\n');
      if (editorController) {
        editorController.setValue(formatted);
      } else {
        textarea.value = formatted;
      }
      userCode = formatted;
      textarea.dispatchEvent(new Event('input'));
      showToast('Formatted whitespace.');
    };
  }

  // Back button
  const crumbBack = container.querySelector('#crumb-back-btn') as HTMLAnchorElement | null;
  if (crumbBack) {
    crumbBack.onclick = (e) => {
      e.preventDefault();
      navigate(backHref);
    };
  }

  // Execute Code Logic
  async function executeCode(isSubmission: boolean): Promise<void> {
    if (editorController) {
      userCode = editorController.getValue();
    }
    if (isSubmission) {
      pendingSubmittedCode = userCode;
      currentLeftTab = 'pending';
      updateLeftPanel();
    } else {
      hasRun = true;
      currentConsoleTab = 'result';
      consoleStatusText = 'Running...';
      consoleStatusClass = 'text-amber-500';
      updateConsoleHeader();
      lastConsoleOutputHtml = '<span class="text-brand-muted">Executing in sandbox environment...</span>';
      renderConsoleBody();
    }

    const statusPill = container.querySelector('#execution-status-pill') as HTMLElement | null;
    if (statusPill) {
      statusPill.textContent = 'RUNNING';
      statusPill.className = 'ready ml-2 px-2 py-0.5 rounded text-[10px] font-bold tracking-wider bg-amber-500/10 text-amber-600 dark:text-amber-400';
    }

    try {
      if (isSql) {
        const res = await runSql(buildSqlRunPayload(isSubmission));
        handleExecutionResult(res, isSubmission);
      } else {
        const res = await runPython({ problem_id: problemId, user_code: userCode, is_submission: isSubmission });
        handleExecutionResult(res, isSubmission);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Execution failed';
      if (statusPill) {
        statusPill.textContent = 'ERROR';
        statusPill.className = 'ready ml-2 px-2 py-0.5 rounded text-[10px] font-bold tracking-wider bg-rose-500/10 text-rose-600 dark:text-rose-400';
      }
      if (isSubmission) {
        selectedSubmission = {
          id: `err_${Date.now()}`,
          problem_id: problemId,
          language: getActiveLanguageLabel(),
          status: 'Runtime Error',
          runtime_ms: 0,
          submitted_code: userCode,
          created_at: new Date().toLocaleTimeString(),
        };
        currentLeftTab = 'detail';
        updateLeftPanel();
        showToast(`Submission error: ${msg}`);
      } else {
        consoleStatusText = 'Execution Error';
        consoleStatusClass = 'text-rose-500';
        updateConsoleHeader();
        lastConsoleOutputHtml = `<span class="text-rose-500 font-semibold">${escapeHtml(msg)}</span>`;
        renderConsoleBody();
      }
    }
  }

  function handleExecutionResult(
    res: SqlRunResponse | PythonRunResponse,
    isSubmission: boolean
  ): void {
    const statusPill = container.querySelector('#execution-status-pill') as HTMLElement | null;
    if (statusPill) {
      statusPill.textContent = 'READY';
      statusPill.className = 'ready ml-2 px-2 py-0.5 rounded text-[10px] font-bold tracking-wider bg-emerald-500/10 text-emerald-600 dark:text-emerald-400';
    }

    for (let i = 0; i < testResults.length; i++) {
      testResults[i] = res.passed;
    }

    const ms = res.runtime_ms ?? 0;
    const isAccepted = res.passed && res.status === 'Accepted';

    if (isSubmission) {
      selectedSubmission = {
        id: `sub_${Date.now()}`,
        problem_id: problemId,
        language: getActiveLanguageLabel(),
        status: res.status,
        runtime_ms: ms,
        submitted_code: userCode,
        created_at: new Date().toLocaleTimeString(),
      };
      submissions = [selectedSubmission, ...submissions];
      currentLeftTab = 'detail';
      updateLeftPanel();

      if (isAccepted) {
        setState({ studyPlans: [] });
        showToast(isSql ? 'Accepted. Query matches canonical solution.' : 'Accepted. All test cases passed.');
      } else {
        showToast(isSql && res.status === 'Wrong Answer' ? 'Wrong answer. Query did not match expected dataset.' : 'Execution failed.');
      }

      getProblemSubmissions(problemId)
        .then((updated) => {
          submissions = updated;
        })
        .catch(() => {});
      return;
    }

    if (isAccepted) {
      if (isSql) {
        runSql(buildSqlRunPayload(true)).catch(() => {});
      } else {
        runPython({ problem_id: problemId, user_code: userCode, is_submission: true }).catch(() => {});
      }
      setState({ studyPlans: [] });
    }

    // Run action -> output to Test Result console
    consoleStatusText = `${res.status} (${ms}ms)`;
    consoleStatusClass = isAccepted ? 'text-emerald-500 font-semibold' : 'text-rose-500 font-semibold';
    updateConsoleHeader();

    if (isSql) {
      const sqlRes = res as SqlRunResponse;
      const tc = casesList[activeCaseIdx];
      const { inputTable, outputTable, expectedTable } = buildSqlConsoleTables(sqlRes, tc);

      lastConsoleOutputHtml = renderTestResultOutput(
        res.status,
        ms,
        isAccepted,
        inputTable,
        outputTable,
        expectedTable,
        sqlRes.diff || undefined,
        sqlRes.error || undefined
      );
    } else {
      const pyRes = res as PythonRunResponse;
      const errDetail = pyRes.error ? `\n\nError: ${escapeHtml(pyRes.error)}` : '';
      lastConsoleOutputHtml = `
        <div class="flex flex-col gap-3 font-mono text-xs">
          <div class="flex items-center gap-2">
            <span class="font-bold text-sm ${isAccepted ? 'text-emerald-500' : 'text-rose-500'}">${escapeHtml(pyRes.status)}</span>
            <span class="text-xs text-brand-muted">Runtime: ${ms} ms (${pyRes.passed_count}/${pyRes.total_count} test cases passed)</span>
          </div>
          <div>
            <div class="text-[11px] font-bold text-brand-muted uppercase tracking-wider mb-1 font-sans">Output</div>
            <pre class="p-3 rounded-xl bg-brand-surface2 border border-brand-line overflow-x-auto text-brand-text leading-relaxed whitespace-pre">${escapeHtml(pyRes.output || '(No stdout)')}${errDetail}</pre>
          </div>
        </div>
      `;
    }

    renderConsoleBody();
  }

  // Run & Submit button listeners
  const runBtn = container.querySelector('#run-code-btn') as HTMLButtonElement | null;
  if (runBtn) {
    runBtn.onclick = () => executeCode(false);
  }

  const submitBtn = container.querySelector('#submit-code-btn') as HTMLButtonElement | null;
  if (submitBtn) {
    submitBtn.onclick = () => executeCode(true);
  }

  // Global Ctrl + ' / Cmd + ' shortcut to run code
  const keydownHandler = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "'") {
      e.preventDefault();
      executeCode(false);
    }
  };
  window.addEventListener('keydown', keydownHandler);
}
