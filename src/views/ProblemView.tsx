import { createEffect, createMemo, createSignal, onSettled, Show } from 'solid-js';
import {
  deleteSubmission,
  getCodingProblemDetail,
  getProblemSubmissions,
  getStudyPlanDetail,
  runPython,
  runSql,
} from '../api';
import { Icon } from '../components/Icon';
import { WorkbenchShell } from '../components/WorkbenchShell';
import { bindCodeEditor, type EditorController } from '../editor/editor';
import { navigate } from '../router';
import {
  checkMssqlHealth,
  getStoredMssqlConnectionString,
  mssqlConnected,
  setStudyPlans,
  showToast,
} from '../state';
import type {
  CodingProblemDetailResponse,
  PlanProblemChecklistItem,
  PythonRunResponse,
  SqlDialect,
  SqlRunRequest,
  SqlRunResponse,
  SubmissionItem,
  TestCaseItem,
} from '../types';
import { renderMarkdown } from '../utils/markdown';
import {
  buildSqlConsoleTables,
  ConsoleHeader,
  TestCasePanel,
  TestResultPanel,
  type ConsoleOutputState,
  type ConsoleTabType,
} from './workbench/WorkbenchConsole';
import { getStoredSplitPercentages, setupBentoResizers } from './workbench/workbenchResizer';
import {
  LeftPanelTabs,
  PendingSubmissionView,
  SubmissionDetailView,
  SubmissionsList,
  type LeftTabType,
} from './workbench/WorkbenchSubmissions';

const SQL_DIALECT_STORAGE_KEY = 'again_sql_dialect';

function ProblemDescription(props: { problem: CodingProblemDetailResponse }) {
  const diff = () => props.problem.difficulty;
  return (
    <div class="max-w-[64ch]">
      <div class="tags flex items-center gap-2 mb-1.5 text-xs">
        <span class="tg lang font-medium text-brand-muted">{props.problem.language || ''}</span>
        <span class="text-brand-line">&middot;</span>
        <span
          class={[
            'tg font-semibold',
            {
              'text-emerald-600 dark:text-emerald-400': diff() === 'Easy',
              'text-amber-600 dark:text-amber-400': diff() === 'Medium',
              'text-rose-600 dark:text-rose-400': diff() !== 'Easy' && diff() !== 'Medium',
            },
          ]}
        >
          {diff() || ''}
        </span>
      </div>
      <h2 class="text-lg font-bold tracking-tight text-brand-text mb-4">
        {props.problem.title || ''}
      </h2>
      <div
        class="text-sm leading-relaxed space-y-2.5"
        innerHTML={renderMarkdown(props.problem.description_md || '')}
      />
    </div>
  );
}

function ProblemWorkbench(props: {
  problem: CodingProblemDetailResponse;
  initialSubmissions: SubmissionItem[];
  planProblems: PlanProblemChecklistItem[];
}) {
  const { splitX, splitY } = getStoredSplitPercentages();

  const isSql = createMemo(() => props.problem.language.toLowerCase() === 'sql');
  const kind = createMemo<'sql' | 'py'>(() => (isSql() ? 'sql' : 'py'));

  const [activeSqlDialect, setActiveSqlDialect] = createSignal<SqlDialect>(
    localStorage.getItem(SQL_DIALECT_STORAGE_KEY) === 'mssql' ? 'mssql' : 'postgresql'
  );
  const [currentLeftTab, setCurrentLeftTab] = createSignal<LeftTabType>('desc');
  const [currentConsoleTab, setCurrentConsoleTab] = createSignal<ConsoleTabType>('testcase');
  const [submissions, setSubmissions] = createSignal<SubmissionItem[]>(() => props.initialSubmissions);
  const [selectedSubmission, setSelectedSubmission] = createSignal<SubmissionItem | null>(null);
  const [pendingSubmittedCode, setPendingSubmittedCode] = createSignal('');
  const [deletingSub, setDeletingSub] = createSignal(false);
  const [activeCaseIdx, setActiveCaseIdx] = createSignal(0);
  const [customInputActive, setCustomInputActive] = createSignal(false);
  const [customInputValue, setCustomInputValue] = createSignal('');
  const [testResults, setTestResults] = createSignal<(boolean | null)[]>(() =>
    (props.problem.cases || []).map(() => null)
  );
  const [execState, setExecState] = createSignal<'READY' | 'RUNNING' | 'ERROR'>('READY');
  const [consoleStatusText, setConsoleStatusText] = createSignal('Idle');
  const [consoleStatusClass, setConsoleStatusClass] = createSignal('text-brand-muted');
  const [consoleOutput, setConsoleOutput] = createSignal<ConsoleOutputState>({ kind: 'idle' });
  const [cursorPos, setCursorPos] = createSignal('Ln 1, Col 1');

  const casesList = createMemo<TestCaseItem[]>(() => props.problem.cases || []);
  const currentPlanIdx = createMemo(() =>
    props.planProblems.findIndex((p) => p.id === props.problem.id)
  );
  const prevProblem = createMemo<PlanProblemChecklistItem | null>(() => {
    const idx = currentPlanIdx();
    return idx > 0 ? props.planProblems[idx - 1] : null;
  });
  const nextProblem = createMemo<PlanProblemChecklistItem | null>(() => {
    const idx = currentPlanIdx();
    return idx >= 0 && idx + 1 < props.planProblems.length
      ? props.planProblems[idx + 1]
      : null;
  });

  function getDialectCodeKey(dialect: SqlDialect): string {
    return dialect === 'mssql'
      ? `again_code_${props.problem.id}_mssql`
      : `again_code_${props.problem.id}`;
  }

  function getDialectStarter(dialect: SqlDialect): string {
    if (!isSql()) {
      return props.problem.starter_code || '';
    }
    if (dialect === 'mssql') {
      return '-- Write your T-SQL query statement below\n';
    }
    return props.problem.starter_code || '-- Write your PostgreSQL query statement below\n';
  }

  function getActiveLanguageLabel(): string {
    if (!isSql()) return 'Python 3';
    return activeSqlDialect() === 'mssql' ? 'T-SQL' : 'PostgreSQL';
  }

  let currentCode = '';
  let workspaceRootEl: HTMLDivElement | undefined;
  let editorMountEl: HTMLDivElement | undefined;
  let textareaEl: HTMLTextAreaElement | undefined;
  let editorController: EditorController | null = null;

  function buildSqlRunPayload(isSubmission: boolean): SqlRunRequest {
    const dialect = activeSqlDialect();
    const connStr = dialect === 'mssql' ? getStoredMssqlConnectionString() : '';
    return {
      problem_id: props.problem.id,
      user_sql: currentCode,
      is_submission: isSubmission,
      dialect,
      connection_string: dialect === 'mssql' && connStr ? connStr : undefined,
    };
  }

  function handleExecutionResult(
    res: SqlRunResponse | PythonRunResponse,
    isSubmission: boolean
  ): void {
    setExecState('READY');
    setTestResults((prev) => prev.map(() => res.passed));

    const ms = res.runtime_ms ?? 0;
    const isAccepted = res.passed && res.status === 'Accepted';

    if (isSubmission) {
      const nextSub: SubmissionItem = {
        id: `sub_${Date.now()}`,
        problem_id: props.problem.id,
        language: getActiveLanguageLabel(),
        status: res.status,
        runtime_ms: ms,
        submitted_code: currentCode,
        created_at: new Date().toLocaleTimeString(),
      };
      setSelectedSubmission(nextSub);
      setSubmissions((prev) => [nextSub, ...prev]);
      setCurrentLeftTab('detail');

      if (isAccepted) {
        setStudyPlans([]);
        showToast(
          isSql()
            ? 'Accepted. Query matches canonical solution.'
            : 'Accepted. All test cases passed.'
        );
      } else {
        showToast(
          isSql() && res.status === 'Wrong Answer'
            ? 'Wrong answer. Query did not match expected dataset.'
            : 'Execution failed.'
        );
      }

      getProblemSubmissions(props.problem.id)
        .then((updated) => {
          setSubmissions(updated);
        })
        .catch(() => {});
      return;
    }

    if (isAccepted) {
      if (isSql()) {
        runSql(buildSqlRunPayload(true)).catch(() => {});
      } else {
        runPython({
          problem_id: props.problem.id,
          user_code: currentCode,
          is_submission: true,
        }).catch(() => {});
      }
      setStudyPlans([]);
    }

    setConsoleStatusText(`${res.status} (${ms}ms)`);
    setConsoleStatusClass(
      isAccepted ? 'text-emerald-500 font-semibold' : 'text-rose-500 font-semibold'
    );

    if (isSql()) {
      const sqlRes = res as SqlRunResponse;
      const tc = casesList()[activeCaseIdx()];
      const { inputTable, outputTable, expectedTable } = buildSqlConsoleTables(sqlRes, tc);
      setConsoleOutput({
        kind: 'sql',
        status: res.status,
        runtimeMs: ms,
        isAccepted,
        inputTable,
        outputTable,
        expectedTable,
        diff: sqlRes.diff || undefined,
        error: sqlRes.error || undefined,
      });
    } else {
      setConsoleOutput({
        kind: 'python',
        result: res as PythonRunResponse,
        isAccepted,
        runtimeMs: ms,
      });
    }
  }

  async function executeCode(isSubmission: boolean): Promise<void> {
    if (editorController) {
      currentCode = editorController.getValue();
    } else if (textareaEl) {
      currentCode = textareaEl.value;
    }

    if (isSubmission) {
      setPendingSubmittedCode(currentCode);
      setCurrentLeftTab('pending');
    } else {
      setCurrentConsoleTab('result');
      setConsoleStatusText('Running...');
      setConsoleStatusClass('text-amber-500');
      setConsoleOutput({ kind: 'running' });
    }

    setExecState('RUNNING');

    try {
      if (isSql()) {
        const res = await runSql(buildSqlRunPayload(isSubmission));
        handleExecutionResult(res, isSubmission);
      } else {
        const res = await runPython({
          problem_id: props.problem.id,
          user_code: currentCode,
          is_submission: isSubmission,
        });
        handleExecutionResult(res, isSubmission);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Execution failed';
      setExecState('ERROR');
      if (isSubmission) {
        setSelectedSubmission({
          id: `err_${Date.now()}`,
          problem_id: props.problem.id,
          language: getActiveLanguageLabel(),
          status: 'Runtime Error',
          runtime_ms: 0,
          submitted_code: currentCode,
          created_at: new Date().toLocaleTimeString(),
        });
        setCurrentLeftTab('detail');
        showToast(`Submission error: ${msg}`);
      } else {
        setConsoleStatusText('Execution Error');
        setConsoleStatusClass('text-rose-500');
        setConsoleOutput({ kind: 'error', message: msg });
      }
    }
  }

  function handleDialectChange(nextDialect: SqlDialect): void {
    const prevDialect = activeSqlDialect();
    if (nextDialect === prevDialect) return;

    const codeToSave = editorController ? editorController.getValue() : currentCode;
    try {
      localStorage.setItem(getDialectCodeKey(prevDialect), codeToSave);
      localStorage.setItem(SQL_DIALECT_STORAGE_KEY, nextDialect);
    } catch {
      // ignore
    }

    setActiveSqlDialect(nextDialect);
    const nextCode =
      localStorage.getItem(getDialectCodeKey(nextDialect)) || getDialectStarter(nextDialect);
    currentCode = nextCode;

    if (editorController) {
      editorController.setSqlDialect(nextDialect);
      editorController.setValue(nextCode);
    } else if (textareaEl) {
      textareaEl.value = nextCode;
    }

    if (nextDialect === 'mssql') {
      void checkMssqlHealth();
    }

    showToast(
      nextDialect === 'mssql' ? 'Switched to SQL Server (T-SQL).' : 'Switched to PostgreSQL.'
    );
  }

  function handleReset(): void {
    if (!confirm('Reset code to starter template?')) return;
    const starter = getDialectStarter(activeSqlDialect());
    currentCode = starter;
    if (editorController) {
      editorController.setValue(starter);
    } else if (textareaEl) {
      textareaEl.value = starter;
    }
    showToast('Code reset to starter template.');
  }

  function handleFormat(): void {
    const raw = editorController ? editorController.getValue() : textareaEl?.value || currentCode;
    const formatted = raw
      .split('\n')
      .map((l) => l.trimEnd())
      .join('\n');
    currentCode = formatted;
    if (editorController) {
      editorController.setValue(formatted);
    } else if (textareaEl) {
      textareaEl.value = formatted;
    }
    showToast('Formatted whitespace.');
  }

  async function handleDeleteSubmission(subId: string): Promise<void> {
    setDeletingSub(true);
    try {
      await deleteSubmission(subId);
      const wasAccepted = selectedSubmission()?.status === 'Accepted';
      setSubmissions((prev) => prev.filter((s) => s.id !== subId));
      if (wasAccepted) {
        setStudyPlans([]);
      }
      setSelectedSubmission(null);
      setCurrentLeftTab('subs');
      showToast('Submission deleted');
    } catch {
      showToast('Failed to delete submission');
    } finally {
      setDeletingSub(false);
    }
  }

  onSettled(() => {
    const initialDialect: SqlDialect = isSql() ? activeSqlDialect() : 'postgresql';
    if (isSql() && initialDialect === 'mssql') {
      void checkMssqlHealth();
    }
    const initialCode =
      localStorage.getItem(getDialectCodeKey(initialDialect)) || getDialectStarter(initialDialect);
    currentCode = initialCode;

    if (workspaceRootEl) {
      setupBentoResizers(workspaceRootEl);
    }

    if (editorMountEl && textareaEl) {
      textareaEl.value = initialCode;
      editorController = bindCodeEditor(
        editorMountEl,
        textareaEl,
        kind(),
        (updated) => {
          currentCode = updated;
          try {
            localStorage.setItem(getDialectCodeKey(activeSqlDialect()), updated);
          } catch {
            // ignore
          }
        },
        (line, col) => {
          setCursorPos(`Ln ${line}, Col ${col}`);
        },
        initialDialect
      );
    }

    const keydownHandler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "'") {
        e.preventDefault();
        void executeCode(false);
      }
    };
    window.addEventListener('keydown', keydownHandler);

    return () => {
      window.removeEventListener('keydown', keydownHandler);
      if (editorController) {
        editorController.destroy();
        editorController = null;
      }
    };
  });

  return (
    <WorkbenchShell
      title={props.problem.title || ''}
      execState={execState()}
      runButtonId="run-code-btn"
      runTitle="Run code (Ctrl + ')"
      onRun={() => void executeCode(false)}
      submitButtonId="submit-code-btn"
      submitTitle="Submit solution"
      onSubmit={() => void executeCode(true)}
      leftExtra={
        <div class="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            id="prev-problem-btn"
            disabled={!prevProblem()}
            title={prevProblem() ? `Previous: ${prevProblem()!.title}` : 'No previous problem'}
            aria-label="Previous problem"
            onClick={() => {
              const prev = prevProblem();
              if (prev) navigate(`#/problem/${encodeURIComponent(prev.id)}`);
            }}
            class="w-7 h-7 inline-flex items-center justify-center rounded-md text-brand-muted hover:text-brand-text hover:bg-brand-surface2 transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
          >
            <Icon name="left" size={15} />
          </button>
          <button
            type="button"
            id="next-problem-btn"
            disabled={!nextProblem()}
            title={nextProblem() ? `Next: ${nextProblem()!.title}` : 'No next problem'}
            aria-label="Next problem"
            onClick={() => {
              const next = nextProblem();
              if (next) navigate(`#/problem/${encodeURIComponent(next.id)}`);
            }}
            class="w-7 h-7 inline-flex items-center justify-center rounded-md text-brand-muted hover:text-brand-text hover:bg-brand-surface2 transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
          >
            <Icon name="right" size={15} />
          </button>
        </div>
      }
    >
      <div
        ref={(el) => {
          workspaceRootEl = el;
        }}
        class="prob flex-1 flex flex-col h-full max-h-full min-h-0 overflow-hidden w-full"
      >
        <div
          class="bento-workspace flex-1 flex flex-col md:flex-row p-2 gap-1.5 min-h-0 h-full max-h-full overflow-y-auto md:overflow-hidden bg-brand-bg select-none-during-drag"
          id="bento-workspace"
        >
        <section
          id="bento-left"
          class="flex flex-col max-md:!w-full max-md:h-[380px] min-w-0 md:min-w-[280px] md:max-w-[80%] h-full max-h-full min-h-0 rounded-lg border border-brand-line bg-brand-surface overflow-hidden shrink-0"
          style={{ width: `${splitX}%` }}
        >
          <div
            class="h-10 flex items-center border-b border-brand-line px-4 shrink-0 gap-5"
            id="left-panel-tabs"
          >
            <LeftPanelTabs
              currentTab={currentLeftTab()}
              selectedSubmission={selectedSubmission()}
              onSelectTab={(tab) => setCurrentLeftTab(tab)}
            />
          </div>
          <div class="flex-1 min-h-0 px-6 py-5 overflow-y-auto scrollbar-thin" id="left-card-body">
            <Show when={currentLeftTab() === 'desc'}>
              <ProblemDescription problem={props.problem} />
            </Show>
            <Show when={currentLeftTab() === 'pending'}>
              <PendingSubmissionView
                problemLang={getActiveLanguageLabel()}
                code={pendingSubmittedCode() || currentCode}
              />
            </Show>
            <Show when={currentLeftTab() === 'detail'}>
              <SubmissionDetailView
                submission={selectedSubmission()}
                problemLang={getActiveLanguageLabel()}
                fallbackCode={currentCode}
                deleting={deletingSub()}
                onBack={() => setCurrentLeftTab('subs')}
                onDelete={(id) => void handleDeleteSubmission(id)}
              />
            </Show>
            <Show when={currentLeftTab() === 'subs'}>
              <SubmissionsList
                submissions={submissions()}
                onSelect={(sub) => {
                  setSelectedSubmission(sub);
                  setCurrentLeftTab('detail');
                }}
              />
            </Show>
          </div>
        </section>

        <div
          id="bento-col-resizer"
          class="hidden md:flex w-1.5 shrink-0 items-center justify-center cursor-col-resize group select-none touch-none"
          title="Drag to resize panels"
        >
          <div class="w-0.5 h-8 rounded-full bg-brand-line group-hover:bg-emerald-500 group-hover:h-12 transition-all duration-150" />
        </div>

        <section
          id="bento-right"
          class="flex-1 flex flex-col w-full md:w-auto min-w-0 md:min-w-[320px] min-h-0 h-auto md:h-full md:max-h-full gap-1.5 overflow-visible md:overflow-hidden"
        >
          <div
            id="bento-editor-card"
            class="flex flex-col max-md:!h-[360px] min-h-[140px] md:max-h-[85%] rounded-lg border border-brand-line bg-[#081120] overflow-hidden shrink-0"
            style={{ height: `${splitY}%` }}
          >
            <div class="h-10 flex-none flex items-center justify-between px-3 text-xs bg-[#0c1626] border-b border-[#1b2740] gap-2">
              <div class="flex items-center gap-2.5">
                <Show
                  when={isSql()}
                  fallback={
                    <span class="text-[#c9d3e4] font-medium text-xs">Python 3</span>
                  }
                >
                  <select
                    id="sql-dialect-select"
                    aria-label="SQL dialect"
                    value={activeSqlDialect()}
                    onChange={(e) =>
                      handleDialectChange(
                        e.currentTarget.value === 'mssql' ? 'mssql' : 'postgresql'
                      )
                    }
                    class="bg-transparent text-[#c9d3e4] hover:text-white font-medium text-xs outline-none cursor-pointer"
                  >
                    <option class="bg-[#0c1626] text-white" value="postgresql">
                      PostgreSQL
                    </option>
                    <option class="bg-[#0c1626] text-white" value="mssql">
                      SQL Server (T-SQL)
                    </option>
                  </select>
                  <Show when={activeSqlDialect() === 'mssql'}>
                    <span
                      id="mssql-status-dot"
                      role="status"
                      title={
                        mssqlConnected() === true
                          ? 'SQL Server running'
                          : mssqlConnected() === false
                          ? 'SQL Server not running'
                          : 'Checking SQL Server...'
                      }
                      aria-label={
                        mssqlConnected() === true
                          ? 'SQL Server running'
                          : mssqlConnected() === false
                          ? 'SQL Server not running'
                          : 'Checking SQL Server'
                      }
                      class={[
                        'inline-block w-2 h-2 rounded-full shrink-0 transition-colors',
                        {
                          'bg-emerald-500': mssqlConnected() === true,
                          'bg-rose-500': mssqlConnected() === false,
                          'bg-[#6c7b95] animate-pulse': mssqlConnected() === null,
                        },
                      ]}
                    />
                  </Show>
                </Show>
              </div>

              <div class="flex items-center gap-1">
                <button
                  type="button"
                  id="editor-format-btn"
                  title="Format code"
                  onClick={handleFormat}
                  class="p-1.5 rounded hover:bg-white/5 text-[#8d9bb3] hover:text-white transition-colors cursor-pointer"
                >
                  <Icon name="brackets" size={14} />
                </button>
                <button
                  type="button"
                  id="editor-reset-btn"
                  title="Reset starter code"
                  onClick={handleReset}
                  class="p-1.5 rounded hover:bg-white/5 text-[#8d9bb3] hover:text-white transition-colors cursor-pointer"
                >
                  <Icon name="reset" size={14} />
                </button>
              </div>
            </div>

            <div
              class="ed flex-1 min-h-0 relative flex overflow-hidden font-mono text-xs"
              id="code-editor-mount"
            >
              <div
                ref={(el) => {
                  editorMountEl = el;
                }}
                class="code flex-1 relative overflow-hidden h-full w-full z-10"
                id="editor-mount"
              />
              <textarea
                ref={(el) => {
                  textareaEl = el;
                }}
                id="code-textarea"
                class="absolute bottom-0 right-0 w-4 h-4 bg-transparent border-0 outline-none resize-none z-0 text-transparent opacity-[0.01]"
                spellcheck={false}
                wrap="off"
                autocapitalize="off"
                autocomplete="off"
                aria-label="Code editor"
              />
            </div>

            <div class="h-6 flex-none flex items-center justify-between px-3 border-t border-[#1b2740] bg-[#0a1322] text-[11px] font-mono text-[#6c7b95] select-none">
              <span>Saved</span>
              <span id="editor-cursor-pos">{cursorPos()}</span>
            </div>
          </div>

          <div
            id="bento-row-resizer"
            class="hidden md:flex h-1.5 shrink-0 items-center justify-center cursor-row-resize group select-none touch-none"
            title="Drag to resize console"
          >
            <div class="h-0.5 w-8 rounded-full bg-brand-line group-hover:bg-emerald-500 group-hover:w-12 transition-all duration-150" />
          </div>

          <div
            id="bento-console-card"
            class="flex-1 flex flex-col min-h-[260px] md:min-h-0 rounded-lg border border-brand-line bg-brand-surface overflow-hidden shrink-0 md:shrink"
          >
            <div
              class="h-9 flex-none flex items-center justify-between px-4 border-b border-brand-line text-xs"
              id="console-header-container"
            >
              <ConsoleHeader
                currentTab={currentConsoleTab()}
                statusText={consoleStatusText()}
                statusClass={consoleStatusClass()}
                onSelectTab={(tab) => setCurrentConsoleTab(tab)}
              />
            </div>
            <div
              class="flex-1 min-h-0 overflow-y-auto p-4 font-mono text-xs scrollbar-thin"
              id="console-card-body"
            >
              <Show
                when={currentConsoleTab() === 'testcase'}
                fallback={<TestResultPanel output={consoleOutput()} />}
              >
                <TestCasePanel
                  casesList={casesList()}
                  activeCaseIdx={activeCaseIdx()}
                  customInputActive={customInputActive()}
                  customInputValue={customInputValue()}
                  testResults={testResults()}
                  onSelectCase={(idx) => {
                    setCustomInputActive(false);
                    setActiveCaseIdx(idx);
                  }}
                  onSelectCustom={() => setCustomInputActive(true)}
                  onCustomInput={(val) => setCustomInputValue(val)}
                />
              </Show>
            </div>
          </div>
        </section>
        </div>
      </div>
    </WorkbenchShell>
  );
}

export function ProblemView(props: { problemId: string }) {
  const [loading, setLoading] = createSignal(true);
  const [notFound, setNotFound] = createSignal(false);
  const [loaded, setLoaded] = createSignal<{
    problem: CodingProblemDetailResponse;
    submissions: SubmissionItem[];
    planProblems: PlanProblemChecklistItem[];
  } | null>(null);

  createEffect(
    () => props.problemId,
    (id) => {
      let cancelled = false;
      setLoading(true);
      setNotFound(false);
      setLoaded(null);

      Promise.all([
        getCodingProblemDetail(id),
        getProblemSubmissions(id).catch(() => [] as SubmissionItem[]),
      ])
        .then(async ([probRes, subsRes]) => {
          if (cancelled) return;
          let planProblems: PlanProblemChecklistItem[] = [];
          if (probRes.plan_id) {
            try {
              const planDetail = await getStudyPlanDetail(probRes.plan_id);
              planProblems = planDetail.problems || [];
            } catch {
              planProblems = [];
            }
          }
          if (cancelled) return;
          setLoaded({ problem: probRes, submissions: subsRes, planProblems });
        })
        .catch(() => {
          if (!cancelled) {
            setNotFound(true);
          }
        })
        .finally(() => {
          if (!cancelled) {
            setLoading(false);
          }
        });

      return () => {
        cancelled = true;
      };
    }
  );

  return (
    <Show
      when={!loading() && !notFound() && loaded()}
      fallback={
        <WorkbenchShell
          title={notFound() ? 'Problem not found' : 'Loading...'}
          execState="READY"
          runButtonId="run-code-btn"
          runTitle="Run"
          onRun={() => {}}
          submitButtonId="submit-code-btn"
          submitTitle="Submit"
          onSubmit={() => {}}
          hideActions={true}
        >
          <Show
            when={!loading()}
            fallback={
              <div class="flex-1 flex items-center justify-center text-sm text-brand-muted">
                Loading coding problem...
              </div>
            }
          >
            <div class="flex-1 flex flex-col items-center justify-center p-6 text-center">
              <h2 class="text-lg font-bold text-brand-text">Problem not found</h2>
              <p class="text-xs text-brand-muted mt-1">
                {`Could not load problem "${props.problemId}".`}
              </p>
              <a
                class="mt-4 inline-flex items-center px-4 py-2 rounded-md text-xs font-semibold bg-brand-text text-brand-surface"
                href="#/code"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('#/code');
                }}
              >
                Back to Code Library
              </a>
            </div>
          </Show>
        </WorkbenchShell>
      }
    >
      {(data) => (
        <ProblemWorkbench
          problem={data().problem}
          initialSubmissions={data().submissions}
          planProblems={data().planProblems}
        />
      )}
    </Show>
  );
}
