import { createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import {
  deleteProjectSubmission,
  getProjectDetail,
  getProjectSubmissions,
  runPipeline,
} from '../api';
import { Icon } from '../components/Icon';
import { WorkbenchShell } from '../components/WorkbenchShell';
import { bindCodeEditor, type EditorController } from '../editor/editor';
import { navigate } from '../router';
import {
  checkMssqlHealth,
  getStoredMssqlConnectionString,
  mssqlConnected,
  setProjectsList,
  showToast,
} from '../state';
import type {
  PipelineRunResponse,
  PipelineStepRunResult,
  ProjectDetailResponse,
  ProjectStepItem,
  ProjectSubmissionItem,
  SqlDialect,
} from '../types';
import { renderMarkdown } from '../utils/markdown';
import { formatAsciiTable } from '../utils/tableFormatter';
import { getStoredSplitPercentages, setupBentoResizers } from './workbench/workbenchResizer';

const SQL_DIALECT_STORAGE_KEY = 'again_sql_dialect';

type ProjectLeftTab = 'overview' | 'spec' | 'subs' | 'sub-detail';
type ProjectConsoleTab = 'sources' | 'expected' | 'result';

function stepDotClass(status?: string): string {
  if (!status || status === 'Skipped') return 'bg-[#4b5b76]';
  if (status === 'Accepted') return 'bg-emerald-500';
  if (status === 'Blocked (Upstream Error)') return 'bg-amber-500';
  return 'bg-rose-500';
}

function formatStepOutputTable(res: PipelineStepRunResult): string {
  if (!res.columns || res.columns.length === 0) {
    return '(No rows returned)';
  }
  return formatAsciiTable(res.columns, res.rows || []);
}

function formatStepExpectedTable(step?: ProjectStepItem, res?: PipelineStepRunResult): string {
  if (res?.expected_rows && res.expected_rows.length > 0) {
    const cols = Object.keys(res.expected_rows[0]);
    return formatAsciiTable(cols, res.expected_rows);
  }
  if (step?.expected_output && step.expected_output.columns.length > 0) {
    return formatAsciiTable(step.expected_output.columns, step.expected_output.rows || []);
  }
  return '';
}

function ProjectWorkbench(props: {
  project: ProjectDetailResponse;
  initialSubmissions: ProjectSubmissionItem[];
}) {
  const { splitX, splitY } = getStoredSplitPercentages();

  const [activeSqlDialect, setActiveSqlDialect] = createSignal<SqlDialect>(
    localStorage.getItem(SQL_DIALECT_STORAGE_KEY) === 'mssql' ? 'mssql' : 'postgresql'
  );
  const [activeStepIdx, setActiveStepIdx] = createSignal<number>(0);
  const [leftTab, setLeftTab] = createSignal<ProjectLeftTab>('spec');
  const [consoleTab, setConsoleTab] = createSignal<ProjectConsoleTab>('sources');
  const [submissions, setSubmissions] = createSignal<ProjectSubmissionItem[]>(
    () => props.initialSubmissions
  );
  const [selectedSubmission, setSelectedSubmission] = createSignal<ProjectSubmissionItem | null>(
    null
  );
  const [deletingSub, setDeletingSub] = createSignal<boolean>(false);
  const [execState, setExecState] = createSignal<'READY' | 'RUNNING' | 'ERROR'>('READY');
  const [lastRun, setLastRun] = createSignal<PipelineRunResponse | null>(null);
  const [runErrorMsg, setRunErrorMsg] = createSignal<string | null>(null);
  const [inspectedStepId, setInspectedStepId] = createSignal<string>('');
  const [cursorPos, setCursorPos] = createSignal<string>('Ln 1, Col 1');

  const steps = createMemo<ProjectStepItem[]>(() =>
    [...(props.project.steps || [])].sort((a, b) => a.step_order - b.step_order)
  );
  const activeStep = createMemo<ProjectStepItem | undefined>(() => steps()[activeStepIdx()]);

  const stepResultMap = createMemo<Record<string, PipelineStepRunResult>>(() => {
    const run = lastRun();
    if (!run) return {};
    const map: Record<string, PipelineStepRunResult> = {};
    for (const s of run.steps) {
      map[s.step_id] = s;
    }
    return map;
  });

  const passedCount = createMemo(() => {
    const run = lastRun();
    if (!run) return 0;
    return run.steps.filter((s) => s.passed).length;
  });

  function getStepDraftKey(stepId: string, dialect: SqlDialect): string {
    return `again_proj_${props.project.id}_${stepId}_${dialect}`;
  }

  function getDefaultStarterCode(step: ProjectStepItem): string {
    return step.starter_code || `-- Create ${step.model_name}\n`;
  }

  function isStaleOrShiftedStarterDraft(saved: string, step: ProjectStepItem): boolean {
    const trimmed = saved.trim();
    if (!trimmed) return true;

    const expectedStarter = getDefaultStarterCode(step).trim();
    if (trimmed === expectedStarter) return true;

    // Discard drafts that match another step's starter code (e.g., from legacy step-switch bug)
    for (const other of steps()) {
      if (other.id !== step.id && trimmed === getDefaultStarterCode(other).trim()) {
        return true;
      }
    }

    // Discard comment-only drafts whose leading "-- Step N:" belongs to a different step
    const lines = trimmed
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length > 0 && lines.every((l) => l.startsWith('--'))) {
      const m = /^--\s*Step\s+(\d+)\b/i.exec(lines[0]);
      if (m && Number(m[1]) !== step.step_order) {
        return true;
      }
    }

    // Discard legacy pre-cleanup DDL boilerplate templates with placeholder comments
    if (
      /^--\s*Step\s+\d+:/i.test(trimmed) &&
      /--\s*(?:Write|Insert|Populate|TODO)\b/i.test(trimmed)
    ) {
      return true;
    }

    return false;
  }

  function loadStepCode(step: ProjectStepItem, dialect: SqlDialect): string {
    const key = getStepDraftKey(step.id, dialect);
    try {
      const saved = localStorage.getItem(key);
      if (saved !== null) {
        if (isStaleOrShiftedStarterDraft(saved, step)) {
          localStorage.removeItem(key);
        } else {
          return saved;
        }
      }
    } catch {
      // ignore storage errors
    }
    return getDefaultStarterCode(step);
  }

  function saveStepCode(stepId: string, dialect: SqlDialect, code: string): void {
    const key = getStepDraftKey(stepId, dialect);
    const step = steps().find((s) => s.id === stepId);
    const isDefault =
      !code.trim() || (step !== undefined && code.trim() === getDefaultStarterCode(step).trim());
    try {
      if (isDefault) {
        localStorage.removeItem(key);
      } else {
        localStorage.setItem(key, code);
      }
    } catch {
      // ignore storage errors
    }
  }

  // Track in-memory code and active step/dialect synchronously so Solid 2.0 batched
  // signal updates never cause programmatic editor.setValue() to overwrite another step.
  const stepDrafts: Record<string, string> = {};
  let currentStepId = '';
  let currentDialect: SqlDialect =
    localStorage.getItem(SQL_DIALECT_STORAGE_KEY) === 'mssql' ? 'mssql' : 'postgresql';
  let isProgrammaticEditorUpdate = false;
  let workspaceRootEl: HTMLDivElement | undefined;
  let editorMountEl: HTMLDivElement | undefined;
  let textareaEl: HTMLTextAreaElement | undefined;
  let editorController: EditorController | null = null;

  function setEditorValueSilently(code: string): void {
    isProgrammaticEditorUpdate = true;
    try {
      if (editorController) {
        editorController.setValue(code);
      } else if (textareaEl) {
        textareaEl.value = code;
      }
    } finally {
      isProgrammaticEditorUpdate = false;
    }
  }

  function hydrateAllDrafts(dialect: SqlDialect): void {
    for (const step of steps()) {
      stepDrafts[step.id] = loadStepCode(step, dialect);
    }
  }

  function flushActiveEditorToDraft(): void {
    const stepId = currentStepId || activeStep()?.id;
    if (!stepId) return;
    const val = editorController
      ? editorController.getValue()
      : textareaEl?.value ?? stepDrafts[stepId] ?? '';
    stepDrafts[stepId] = val;
    saveStepCode(stepId, currentDialect, val);
  }

  function collectAllStepSqls(): Record<string, string> {
    flushActiveEditorToDraft();
    const payload: Record<string, string> = {};
    for (const step of steps()) {
      payload[step.id] = stepDrafts[step.id] ?? loadStepCode(step, currentDialect);
    }
    return payload;
  }

  function selectStep(idx: number): void {
    const list = steps();
    if (idx < 0 || idx >= list.length || idx === activeStepIdx()) return;
    flushActiveEditorToDraft();
    const nextStep = list[idx];
    currentStepId = nextStep.id;
    setActiveStepIdx(idx);
    const nextCode = stepDrafts[nextStep.id] ?? loadStepCode(nextStep, currentDialect);
    stepDrafts[nextStep.id] = nextCode;
    setEditorValueSilently(nextCode);
    setInspectedStepId(nextStep.id);
    if (leftTab() === 'overview') {
      setLeftTab('spec');
    }
  }

  function handleDialectChange(nextDialect: SqlDialect): void {
    if (nextDialect === currentDialect) return;
    flushActiveEditorToDraft();
    try {
      localStorage.setItem(SQL_DIALECT_STORAGE_KEY, nextDialect);
    } catch {
      // ignore
    }
    currentDialect = nextDialect;
    setActiveSqlDialect(nextDialect);
    hydrateAllDrafts(nextDialect);
    const cur = steps().find((s) => s.id === currentStepId) || activeStep();
    if (cur) {
      currentStepId = cur.id;
      const nextCode = stepDrafts[cur.id] ?? loadStepCode(cur, nextDialect);
      if (editorController) {
        editorController.setSqlDialect(nextDialect);
      }
      setEditorValueSilently(nextCode);
    }
    if (nextDialect === 'mssql') {
      void checkMssqlHealth();
    }
    showToast(
      nextDialect === 'mssql' ? 'Switched to SQL Server (T-SQL).' : 'Switched to PostgreSQL.'
    );
  }

  function handleResetStep(): void {
    const cur = steps().find((s) => s.id === currentStepId) || activeStep();
    if (!cur) return;
    if (!confirm(`Reset Step ${cur.step_order} (${cur.model_name}) to starter template?`)) return;
    const starter = getDefaultStarterCode(cur);
    stepDrafts[cur.id] = starter;
    saveStepCode(cur.id, currentDialect, starter);
    setEditorValueSilently(starter);
    showToast(`Reset ${cur.model_name}.`);
  }

  function handleFormat(): void {
    const cur = steps().find((s) => s.id === currentStepId) || activeStep();
    if (!cur) return;
    const raw = editorController ? editorController.getValue() : textareaEl?.value || '';
    const formatted = raw
      .split('\n')
      .map((l) => l.trimEnd())
      .join('\n');
    stepDrafts[cur.id] = formatted;
    saveStepCode(cur.id, currentDialect, formatted);
    setEditorValueSilently(formatted);
    showToast('Formatted whitespace.');
  }

  async function executePipeline(isSubmission: boolean): Promise<void> {
    const cur = steps().find((s) => s.id === currentStepId) || activeStep();
    if (!cur) return;
    const allSqls = collectAllStepSqls();
    const dialect = currentDialect;
    const connStr = dialect === 'mssql' ? getStoredMssqlConnectionString() : '';

    setExecState('RUNNING');
    setRunErrorMsg(null);
    setConsoleTab('result');

    try {
      const res = await runPipeline({
        project_id: props.project.id,
        steps: allSqls,
        up_to_step_order: isSubmission ? null : cur.step_order,
        is_submission: isSubmission,
        dialect,
        connection_string: dialect === 'mssql' && connStr ? connStr : undefined,
      });

      setExecState('READY');
      setLastRun(res);

      const firstFailed = res.steps.find(
        (s) => s.status !== 'Accepted' && s.status !== 'Skipped'
      );
      setInspectedStepId(firstFailed ? firstFailed.step_id : cur.id);

      if (isSubmission) {
        if (res.passed && res.status === 'Accepted') {
          setProjectsList([]);
          showToast(`Pipeline accepted (${res.passed_steps}/${res.total_steps}).`);
        } else {
          showToast(`${res.status} (${res.passed_steps}/${res.total_steps} passed).`);
        }
        getProjectSubmissions(props.project.id)
          .then((updated) => {
            setSubmissions(updated);
          })
          .catch(() => {});
      } else if (res.passed) {
        showToast(`Steps 1..${cur.step_order} passed (${res.runtime_ms} ms).`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Pipeline execution failed';
      setExecState('ERROR');
      setRunErrorMsg(msg);
      showToast(`Execution error: ${msg}`);
    }
  }

  async function handleDeleteSubmission(subId: string): Promise<void> {
    setDeletingSub(true);
    try {
      await deleteProjectSubmission(subId);
      const wasAccepted = selectedSubmission()?.status === 'Accepted';
      setSubmissions((prev) => prev.filter((s) => s.id !== subId));
      if (wasAccepted) {
        setProjectsList([]);
      }
      setSelectedSubmission(null);
      setLeftTab('subs');
      showToast('Submission deleted.');
    } catch {
      showToast('Failed to delete submission.');
    } finally {
      setDeletingSub(false);
    }
  }

  function restoreSubmissionIntoEditor(sub: ProjectSubmissionItem): void {
    for (const step of steps()) {
      const code = sub.submitted_steps[step.id];
      if (typeof code === 'string') {
        stepDrafts[step.id] = code;
        saveStepCode(step.id, currentDialect, code);
      }
    }
    const cur = steps().find((s) => s.id === currentStepId) || activeStep();
    if (cur && typeof stepDrafts[cur.id] === 'string') {
      setEditorValueSilently(stepDrafts[cur.id]);
    }
    showToast('Loaded submitted SQL into all steps.');
  }

  onSettled(() => {
    currentDialect = activeSqlDialect();
    if (currentDialect === 'mssql') {
      void checkMssqlHealth();
    }
    hydrateAllDrafts(currentDialect);
    const first = steps()[0];
    const initialCode = first ? stepDrafts[first.id] : '';
    if (first) {
      currentStepId = first.id;
      setInspectedStepId(first.id);
    }

    if (workspaceRootEl) {
      setupBentoResizers(workspaceRootEl);
    }

    if (editorMountEl && textareaEl) {
      textareaEl.value = initialCode;
      editorController = bindCodeEditor(
        editorMountEl,
        textareaEl,
        'sql',
        (updated) => {
          if (isProgrammaticEditorUpdate) return;
          if (currentStepId) {
            stepDrafts[currentStepId] = updated;
            saveStepCode(currentStepId, currentDialect, updated);
          }
        },
        (line, col) => {
          setCursorPos(`Ln ${line}, Col ${col}`);
        },
        currentDialect
      );
    }

    const keydownHandler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "'") {
        e.preventDefault();
        void executePipeline(false);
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

  const inspectedResult = createMemo<PipelineStepRunResult | undefined>(() => {
    const run = lastRun();
    if (!run) return undefined;
    const id = inspectedStepId() || activeStep()?.id || '';
    return run.steps.find((s) => s.step_id === id) || run.steps[0];
  });

  const inspectedStepMeta = createMemo<ProjectStepItem | undefined>(() => {
    const res = inspectedResult();
    if (!res) return activeStep();
    return steps().find((s) => s.id === res.step_id) || activeStep();
  });

  const consoleStatusText = createMemo(() => {
    if (execState() === 'RUNNING') return 'Running...';
    if (runErrorMsg()) return 'Error';
    const run = lastRun();
    if (!run) return '';
    return `${run.status} \u00b7 ${run.passed_steps}/${run.executed_steps} \u00b7 ${run.runtime_ms}ms`;
  });

  const consoleStatusClass = createMemo(() => {
    if (execState() === 'RUNNING') return 'text-amber-600 dark:text-amber-400';
    if (runErrorMsg()) return 'text-rose-600 dark:text-rose-400';
    const run = lastRun();
    if (!run) return 'text-brand-muted';
    return run.passed
      ? 'text-emerald-600 dark:text-emerald-400 font-medium'
      : 'text-rose-600 dark:text-rose-400 font-medium';
  });

  return (
    <WorkbenchShell
      title={props.project.title}
      execState={execState()}
      runButtonId="run-step-btn"
      runTitle={`Run Step ${activeStep()?.step_order ?? 1} (Ctrl + ')`}
      onRun={() => void executePipeline(false)}
      submitButtonId="submit-pipeline-btn"
      submitTitle="Submit full pipeline"
      onSubmit={() => void executePipeline(true)}
      centerExtra={
        <div
          id="project-stepper"
          role="tablist"
          aria-label="Pipeline steps"
          class="flex items-center"
        >
          <For each={steps()}>
            {(step, idx) => {
              const isActive = () => activeStepIdx() === idx();
              const res = () => stepResultMap()[step.id];
              const isPassed = () => Boolean(res()?.passed);
              const isBlocked = () => res()?.status === 'Blocked (Upstream Error)';
              const isFailed = () =>
                Boolean(res()) &&
                !res()!.passed &&
                res()!.status !== 'Skipped' &&
                res()!.status !== 'Blocked (Upstream Error)';
              const prevPassed = () => {
                const prev = steps()[idx() - 1];
                return Boolean(prev && stepResultMap()[prev.id]?.passed);
              };

              return (
                <>
                  <Show when={idx() > 0}>
                    <span
                      aria-hidden="true"
                      class={[
                        'w-5 h-[1.5px] transition-colors',
                        {
                          'bg-emerald-500': prevPassed(),
                          'bg-brand-line': !prevPassed(),
                        },
                      ]}
                    />
                  </Show>
                  <button
                    type="button"
                    role="tab"
                    data-editor-step={step.step_order}
                    aria-selected={isActive() ? 'true' : 'false'}
                    aria-label={`Step ${step.step_order}: ${step.model_name}`}
                    title={`Step ${step.step_order}: ${step.model_name}`}
                    onClick={() => selectStep(idx())}
                    class={[
                      'w-7 h-7 rounded-full inline-flex items-center justify-center text-[11px] font-semibold transition-all cursor-pointer shrink-0',
                      {
                        'bg-emerald-600 text-white border border-emerald-600': isPassed(),
                        'ring-2 ring-emerald-500/35 ring-offset-1 ring-offset-brand-surface':
                          isPassed() && isActive(),
                        'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-2 border-rose-500':
                          !isPassed() && isFailed() && isActive(),
                        'bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/50':
                          !isPassed() && isFailed() && !isActive(),
                        'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/50':
                          !isPassed() && isBlocked(),
                        'bg-brand-text text-brand-surface border border-brand-text':
                          !isPassed() && !isFailed() && !isBlocked() && isActive(),
                        'bg-brand-surface2 text-brand-muted border border-brand-line hover:border-brand-muted hover:text-brand-text':
                          !isPassed() && !isFailed() && !isBlocked() && !isActive(),
                      },
                    ]}
                  >
                    <Show when={isPassed()} fallback={<span>{step.step_order}</span>}>
                      <Icon name="check" size={13} />
                    </Show>
                  </button>
                </>
              );
            }}
          </For>
        </div>
      }
      rightExtra={
        <span id="project-steps-badge" class="text-xs text-brand-muted font-medium tabular-nums">
          {`${passedCount()}/${steps().length}`}
        </span>
      }
    >
      <div
        ref={(el) => {
          workspaceRootEl = el;
        }}
        class="prob flex-1 flex flex-col h-full max-h-full min-h-0 overflow-hidden w-full"
      >
        {/* Two-Pane Flat Split Workspace */}
        <div
          class="bento-workspace flex-1 flex flex-col md:flex-row p-2 gap-1.5 min-h-0 h-full max-h-full overflow-y-auto md:overflow-hidden bg-brand-bg select-none-during-drag"
          id="bento-workspace"
        >
        {/* Left Reading Pane */}
        <section
          id="bento-left"
          class="flex flex-col max-md:!w-full max-md:h-[380px] min-w-0 md:min-w-[280px] md:max-w-[75%] h-full max-h-full min-h-0 rounded-lg border border-brand-line bg-brand-surface overflow-hidden shrink-0"
          style={{ width: `${splitX}%` }}
        >
          <div
            class="h-10 flex items-center border-b border-brand-line px-4 shrink-0 gap-5"
            id="project-left-tabs"
            role="tablist"
          >
            <button
              type="button"
              role="tab"
              data-pltab="spec"
              aria-selected={leftTab() === 'spec' ? 'true' : 'false'}
              onClick={() => setLeftTab('spec')}
              class={[
                'h-full inline-flex items-center text-xs border-b-2 -mb-px transition-colors cursor-pointer',
                {
                  'border-brand-text text-brand-text font-semibold': leftTab() === 'spec',
                  'border-transparent text-brand-muted hover:text-brand-text':
                    leftTab() !== 'spec',
                },
              ]}
            >
              Spec
            </button>
            <button
              type="button"
              role="tab"
              data-pltab="overview"
              aria-selected={leftTab() === 'overview' ? 'true' : 'false'}
              onClick={() => setLeftTab('overview')}
              class={[
                'h-full inline-flex items-center text-xs border-b-2 -mb-px transition-colors cursor-pointer',
                {
                  'border-brand-text text-brand-text font-semibold': leftTab() === 'overview',
                  'border-transparent text-brand-muted hover:text-brand-text':
                    leftTab() !== 'overview',
                },
              ]}
            >
              Overview
            </button>
            <button
              type="button"
              role="tab"
              data-pltab="subs"
              aria-selected={
                leftTab() === 'subs' || leftTab() === 'sub-detail' ? 'true' : 'false'
              }
              onClick={() => setLeftTab('subs')}
              class={[
                'h-full inline-flex items-center gap-1.5 text-xs border-b-2 -mb-px transition-colors cursor-pointer',
                {
                  'border-brand-text text-brand-text font-semibold':
                    leftTab() === 'subs' || leftTab() === 'sub-detail',
                  'border-transparent text-brand-muted hover:text-brand-text':
                    leftTab() !== 'subs' && leftTab() !== 'sub-detail',
                },
              ]}
            >
              <span>Submissions</span>
              <Show when={submissions().length > 0}>
                <span class="text-[11px] text-brand-muted font-normal tabular-nums">
                  {submissions().length}
                </span>
              </Show>
            </button>
          </div>

          <div class="flex-1 min-h-0 px-6 py-5 overflow-y-auto scrollbar-thin" id="left-card-body">
            <Show when={leftTab() === 'spec' && activeStep()}>
              {(step) => {
                const deps = () =>
                  step().depends_on && step().depends_on.length > 0
                    ? ` \u00b7 from ${step().depends_on.join(', ')}`
                    : '';
                return (
                  <div class="max-w-[64ch]">
                    <div class="text-xs text-brand-muted mb-1.5">
                      {`Step ${step().step_order} of ${steps().length} \u00b7 ${step().layer}${deps()}`}
                    </div>
                    <h2 class="text-lg font-bold tracking-tight text-brand-text mb-4">
                      {`${step().title} (${step().model_name})`}
                    </h2>
                    <div
                      class="text-sm leading-relaxed space-y-2.5"
                      innerHTML={renderMarkdown(step().description_md || '')}
                    />
                  </div>
                );
              }}
            </Show>

            <Show when={leftTab() === 'overview'}>
              <div class="max-w-[64ch]">
                <div class="text-xs text-brand-muted mb-1.5">
                  {`${props.project.domain} \u00b7 ${props.project.difficulty}`}
                </div>
                <h2 class="text-lg font-bold tracking-tight text-brand-text mb-4">
                  {props.project.title}
                </h2>
                <div
                  class="text-sm leading-relaxed space-y-2.5"
                  innerHTML={renderMarkdown(props.project.overview_md || '')}
                />
              </div>
            </Show>

            <Show when={leftTab() === 'subs'}>
              <Show
                when={submissions().length > 0}
                fallback={
                  <p class="py-10 text-center text-xs text-brand-muted">
                    No submissions yet. Submit the pipeline to save a graded snapshot.
                  </p>
                }
              >
                <div class="divide-y divide-brand-line border border-brand-line rounded-md overflow-hidden">
                  <For each={submissions()}>
                    {(sub) => {
                      const isAccepted = sub.status === 'Accepted';
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedSubmission(sub);
                            setLeftTab('sub-detail');
                          }}
                          class="w-full text-left px-3.5 py-2.5 hover:bg-brand-surface2/60 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                        >
                          <div class="min-w-0 flex items-center gap-3 text-xs">
                            <span
                              class={[
                                'font-semibold',
                                {
                                  'text-emerald-600 dark:text-emerald-400': isAccepted,
                                  'text-rose-600 dark:text-rose-400': !isAccepted,
                                },
                              ]}
                            >
                              {sub.status}
                            </span>
                            <span class="text-brand-muted tabular-nums">
                              {`${sub.passed_steps}/${sub.total_steps}`}
                            </span>
                            <span class="text-brand-muted">{sub.language}</span>
                          </div>
                          <span class="text-xs text-brand-muted font-mono shrink-0">
                            {`${sub.runtime_ms} ms`}
                          </span>
                        </button>
                      );
                    }}
                  </For>
                </div>
              </Show>
            </Show>

            <Show when={leftTab() === 'sub-detail' && selectedSubmission()}>
              {(sub) => (
                <div class="flex flex-col gap-4">
                  <div class="flex items-center justify-between gap-2 pb-3 border-b border-brand-line">
                    <button
                      type="button"
                      onClick={() => setLeftTab('subs')}
                      class="inline-flex items-center gap-1 text-xs font-medium text-brand-muted hover:text-brand-text cursor-pointer"
                    >
                      <Icon name="left" size={13} /> Submissions
                    </button>
                    <div class="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => restoreSubmissionIntoEditor(sub())}
                        class="text-xs font-medium text-brand-text hover:underline cursor-pointer"
                      >
                        Load into editor
                      </button>
                      <button
                        type="button"
                        disabled={deletingSub()}
                        onClick={() => void handleDeleteSubmission(sub().id)}
                        class="inline-flex items-center gap-1 text-xs text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                      >
                        <Icon name="trash" size={12} /> Delete
                      </button>
                    </div>
                  </div>

                  <div class="text-xs text-brand-muted flex items-center gap-2">
                    <span
                      class={[
                        'font-semibold',
                        {
                          'text-emerald-600 dark:text-emerald-400': sub().status === 'Accepted',
                          'text-rose-600 dark:text-rose-400': sub().status !== 'Accepted',
                        },
                      ]}
                    >
                      {sub().status}
                    </span>
                    <span>&middot;</span>
                    <span>{`${sub().passed_steps}/${sub().total_steps} steps`}</span>
                    <span>&middot;</span>
                    <span>{`${sub().runtime_ms} ms`}</span>
                    <span>&middot;</span>
                    <span>{sub().language}</span>
                  </div>

                  <For each={steps()}>
                    {(step) => (
                      <div class="rounded-md border border-brand-line overflow-hidden">
                        <div class="px-3 py-1.5 bg-brand-surface2 border-b border-brand-line text-xs font-mono text-brand-muted">
                          {`${step.step_order}. ${step.model_name}`}
                        </div>
                        <pre class="p-3 bg-[#081120] text-[#d6e0f0] text-xs font-mono overflow-x-auto m-0 leading-relaxed">
                          {sub().submitted_steps[step.id] || '-- (empty)'}
                        </pre>
                      </div>
                    )}
                  </For>
                </div>
              )}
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

        {/* Right Panel: Unified Step Editor (Top) + Output Console (Bottom) */}
        <section
          id="bento-right"
          class="flex-1 flex flex-col w-full md:w-auto min-w-0 md:min-w-[320px] min-h-0 h-auto md:h-full md:max-h-full gap-1.5 overflow-visible md:overflow-hidden"
        >
          {/* Editor Pane */}
          <div
            id="bento-editor-card"
            class="flex flex-col max-md:!h-[360px] min-h-[160px] md:max-h-[85%] rounded-lg border border-brand-line bg-[#081120] overflow-hidden shrink-0"
            style={{ height: `${splitY}%` }}
          >
            {/* Minimal Editor Action Bar (Dialect + Format/Reset only) */}
            <div class="h-10 flex-none flex items-center justify-between px-3 text-xs bg-[#0c1626] border-b border-[#1b2740] gap-2">
              <div class="flex items-center gap-2.5 min-w-0">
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
              </div>

              <div class="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  id="editor-format-btn"
                  title="Format whitespace"
                  onClick={handleFormat}
                  class="p-1.5 rounded text-[#8d9bb3] hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
                >
                  <Icon name="brackets" size={14} />
                </button>
                <button
                  type="button"
                  id="editor-reset-btn"
                  title="Reset active step"
                  onClick={handleResetStep}
                  class="p-1.5 rounded text-[#8d9bb3] hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
                >
                  <Icon name="reset" size={14} />
                </button>
              </div>
            </div>

            {/* CodeMirror 6 Mount */}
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
                aria-label="Pipeline step SQL editor"
              />
            </div>

            {/* Quiet Editor Footer */}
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

          {/* Flat Console Pane */}
          <div
            id="bento-console-card"
            class="flex-1 flex flex-col min-h-[220px] md:min-h-0 rounded-lg border border-brand-line bg-brand-surface overflow-hidden shrink-0 md:shrink"
          >
            <div class="h-9 flex-none flex items-center justify-between px-4 border-b border-brand-line text-xs gap-2">
              <div
                class="flex items-center h-full gap-5"
                role="tablist"
                aria-label="Pipeline console tabs"
              >
                <button
                  type="button"
                  role="tab"
                  data-ptab="sources"
                  aria-selected={consoleTab() === 'sources' ? 'true' : 'false'}
                  onClick={() => setConsoleTab('sources')}
                  class={[
                    'h-full inline-flex items-center text-xs border-b-2 -mb-px transition-colors cursor-pointer',
                    {
                      'border-brand-text text-brand-text font-semibold': consoleTab() === 'sources',
                      'border-transparent text-brand-muted hover:text-brand-text':
                        consoleTab() !== 'sources',
                    },
                  ]}
                >
                  Sources
                </button>
                <button
                  type="button"
                  role="tab"
                  data-ptab="expected"
                  aria-selected={consoleTab() === 'expected' ? 'true' : 'false'}
                  onClick={() => setConsoleTab('expected')}
                  class={[
                    'h-full inline-flex items-center text-xs border-b-2 -mb-px transition-colors cursor-pointer',
                    {
                      'border-brand-text text-brand-text font-semibold':
                        consoleTab() === 'expected',
                      'border-transparent text-brand-muted hover:text-brand-text':
                        consoleTab() !== 'expected',
                    },
                  ]}
                >
                  Expected
                </button>
                <button
                  type="button"
                  role="tab"
                  data-ptab="result"
                  aria-selected={consoleTab() === 'result' ? 'true' : 'false'}
                  onClick={() => setConsoleTab('result')}
                  class={[
                    'h-full inline-flex items-center text-xs border-b-2 -mb-px transition-colors cursor-pointer',
                    {
                      'border-brand-text text-brand-text font-semibold': consoleTab() === 'result',
                      'border-transparent text-brand-muted hover:text-brand-text':
                        consoleTab() !== 'result',
                    },
                  ]}
                >
                  Output
                </button>
              </div>

              <span id="console-status-label" class={`text-xs font-mono ${consoleStatusClass()}`}>
                {consoleStatusText()}
              </span>
            </div>

            <div
              class="flex-1 min-h-0 overflow-y-auto p-4 font-mono text-xs scrollbar-thin"
              id="console-card-body"
            >
              {/* Raw Sources Tab */}
              <Show when={consoleTab() === 'sources'}>
                <div class="flex flex-col gap-4">
                  <For each={props.project.source_tables}>
                    {(tbl) => (
                      <div>
                        <div class="text-xs font-mono font-semibold text-brand-text mb-1.5">
                          {tbl.name}
                        </div>
                        <pre class="p-2.5 rounded-md bg-brand-surface2 border border-brand-line overflow-x-auto text-brand-text leading-snug whitespace-pre m-0">
                          {formatAsciiTable(tbl.columns, tbl.rows)}
                        </pre>
                      </div>
                    )}
                  </For>
                </div>
              </Show>

              {/* Expected Output Tab */}
              <Show when={consoleTab() === 'expected' && activeStep()}>
                {(step) => (
                  <div class="flex flex-col gap-2">
                    <div class="flex items-center justify-between text-xs">
                      <span class="font-mono font-semibold text-brand-text">
                        {step().model_name}
                      </span>
                      <Show when={step().validation_order_by}>
                        <span class="text-[11px] text-brand-muted">
                          {`ORDER BY ${step().validation_order_by}`}
                        </span>
                      </Show>
                    </div>
                    <pre class="p-2.5 rounded-md bg-brand-surface2 border border-brand-line overflow-x-auto text-brand-text leading-snug whitespace-pre m-0">
                      {formatAsciiTable(
                        step().expected_output.columns,
                        step().expected_output.rows || []
                      )}
                    </pre>
                  </div>
                )}
              </Show>

              {/* Output / Pipeline Result Tab */}
              <Show when={consoleTab() === 'result'}>
                <Show
                  when={execState() !== 'RUNNING'}
                  fallback={
                    <div class="text-brand-muted font-sans text-xs">
                      Running pipeline inside rollback transaction...
                    </div>
                  }
                >
                  <Show
                    when={!runErrorMsg()}
                    fallback={
                      <div class="p-3 rounded-md bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 whitespace-pre-wrap">
                        {runErrorMsg()}
                      </div>
                    }
                  >
                    <Show
                      when={lastRun()}
                      fallback={
                        <div class="h-full flex items-center justify-center p-6 text-brand-muted text-xs font-sans">
                          Run a step or submit the pipeline to inspect output.
                        </div>
                      }
                    >
                      {(run) => (
                        <div class="flex flex-col gap-3" id="pipeline-result-panel">
                          <div class="flex items-center justify-between border-b border-brand-line pb-2 font-sans text-xs">
                            <div class="flex items-center gap-2">
                              <span
                                class={[
                                  'font-semibold',
                                  {
                                    'text-emerald-600 dark:text-emerald-400': run().passed,
                                    'text-rose-600 dark:text-rose-400': !run().passed,
                                  },
                                ]}
                              >
                                {run().status}
                              </span>
                              <span class="text-brand-muted">
                                {`${run().passed_steps}/${run().executed_steps} steps passed`}
                              </span>
                            </div>
                            <span class="text-brand-muted font-mono">{`${run().runtime_ms} ms`}</span>
                          </div>

                          <Show when={run().error}>
                            <div class="p-2.5 rounded-md bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 whitespace-pre-wrap">
                              {run().error}
                            </div>
                          </Show>

                          {/* Quiet flat step selector row */}
                          <div class="flex items-center gap-4 border-b border-brand-line overflow-x-auto font-mono">
                            <For each={run().steps}>
                              {(sr) => {
                                const isInspected = () => inspectedResult()?.step_id === sr.step_id;
                                return (
                                  <button
                                    type="button"
                                    data-result-step={sr.step_order}
                                    onClick={() => setInspectedStepId(sr.step_id)}
                                    class={[
                                      'inline-flex items-center gap-1.5 pb-2 text-[11px] border-b-2 -mb-px transition-colors shrink-0 cursor-pointer',
                                      {
                                        'border-brand-text text-brand-text font-semibold':
                                          isInspected(),
                                        'border-transparent text-brand-muted hover:text-brand-text':
                                          !isInspected(),
                                      },
                                    ]}
                                  >
                                    <span
                                      class={`w-1.5 h-1.5 rounded-full ${stepDotClass(sr.status)}`}
                                    />
                                    <span>{`${sr.step_order}. ${sr.model_name}`}</span>
                                  </button>
                                );
                              }}
                            </For>
                          </div>

                          {/* Inspected step detail */}
                          <Show when={inspectedResult()}>
                            {(sr) => (
                              <div class="flex flex-col gap-2.5">
                                <div class="flex items-center gap-2 font-sans text-xs">
                                  <span
                                    class={[
                                      'font-semibold',
                                      {
                                        'text-emerald-600 dark:text-emerald-400': sr().passed,
                                        'text-amber-600 dark:text-amber-400':
                                          sr().status === 'Blocked (Upstream Error)',
                                        'text-brand-muted': sr().status === 'Skipped',
                                        'text-rose-600 dark:text-rose-400':
                                          !sr().passed &&
                                          sr().status !== 'Blocked (Upstream Error)' &&
                                          sr().status !== 'Skipped',
                                      },
                                    ]}
                                  >
                                    {sr().status}
                                  </span>
                                  <Show when={sr().runtime_ms > 0}>
                                    <span class="text-brand-muted font-mono">
                                      {`${sr().runtime_ms} ms`}
                                    </span>
                                  </Show>
                                </div>

                                <Show when={sr().error}>
                                  <div class="p-2.5 rounded-md bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 whitespace-pre-wrap">
                                    {sr().error}
                                  </div>
                                </Show>

                                <Show when={sr().diff}>
                                  <div class="p-2.5 rounded-md bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 whitespace-pre-wrap">
                                    {sr().diff}
                                  </div>
                                </Show>

                                <Show when={sr().columns && sr().columns!.length > 0}>
                                  <div>
                                    <div class="text-[11px] font-medium text-brand-muted mb-1 font-sans">
                                      Actual
                                    </div>
                                    <pre class="p-2 rounded-md bg-brand-surface2 border border-brand-line overflow-x-auto text-brand-text leading-snug whitespace-pre m-0">
                                      {formatStepOutputTable(sr())}
                                    </pre>
                                  </div>
                                </Show>

                                <Show when={sr().status !== 'Skipped'}>
                                  <div>
                                    <div class="text-[11px] font-medium text-brand-muted mb-1 font-sans">
                                      Expected
                                    </div>
                                    <pre class="p-2 rounded-md bg-brand-surface2 border border-brand-line overflow-x-auto text-brand-text leading-snug whitespace-pre m-0">
                                      {formatStepExpectedTable(inspectedStepMeta(), sr())}
                                    </pre>
                                  </div>
                                </Show>
                              </div>
                            )}
                          </Show>
                        </div>
                      )}
                    </Show>
                  </Show>
                </Show>
              </Show>
            </div>
          </div>
        </section>
        </div>
      </div>
    </WorkbenchShell>
  );
}

export function ProjectView(props: { projectId: string }) {
  const [loading, setLoading] = createSignal(true);
  const [notFound, setNotFound] = createSignal(false);
  const [loaded, setLoaded] = createSignal<{
    project: ProjectDetailResponse;
    submissions: ProjectSubmissionItem[];
  } | null>(null);

  createEffect(
    () => props.projectId,
    (id) => {
      let cancelled = false;
      setLoading(true);
      setNotFound(false);
      setLoaded(null);

      Promise.all([
        getProjectDetail(id),
        getProjectSubmissions(id).catch(() => [] as ProjectSubmissionItem[]),
      ])
        .then(([projectRes, subsRes]) => {
          if (cancelled) return;
          setLoaded({ project: projectRes, submissions: subsRes });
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
          title={notFound() ? 'Project not found' : 'Loading...'}
          execState="READY"
          runButtonId="run-step-btn"
          runTitle="Run"
          onRun={() => {}}
          submitButtonId="submit-pipeline-btn"
          submitTitle="Submit"
          onSubmit={() => {}}
          hideActions={true}
        >
          <Show
            when={!loading()}
            fallback={
              <div class="flex-1 flex items-center justify-center text-sm text-brand-muted">
                Loading project...
              </div>
            }
          >
            <div class="flex-1 flex flex-col items-center justify-center p-6 text-center">
              <h2 class="text-lg font-bold text-brand-text">Project not found</h2>
              <p class="text-xs text-brand-muted mt-1">
                {`Could not load project "${props.projectId}".`}
              </p>
              <a
                class="mt-4 inline-flex items-center px-4 py-2 rounded-md text-xs font-semibold bg-brand-text text-brand-surface"
                href="#/projects"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('#/projects');
                }}
              >
                Back to Projects
              </a>
            </div>
          </Show>
        </WorkbenchShell>
      }
    >
      {(data) => (
        <ProjectWorkbench
          project={data().project}
          initialSubmissions={data().submissions}
        />
      )}
    </Show>
  );
}
