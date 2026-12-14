import { For, Show } from 'solid-js';
import type {
  PythonRunResponse,
  SqlCellValue,
  SqlRow,
  TableData,
  TestCaseItem,
  TestCaseSqlInput,
  TestCaseSqlOutput,
} from '../../types';
import { formatAsciiTable, formatTestCaseData } from '../../utils/tableFormatter';

export type ConsoleTabType = 'testcase' | 'result';

export type ConsoleOutputState =
  | { kind: 'idle' }
  | { kind: 'running' }
  | { kind: 'error'; message: string }
  | {
      kind: 'sql';
      status: string;
      runtimeMs: number;
      isAccepted: boolean;
      inputTable: string;
      outputTable: string;
      expectedTable: string;
      diff?: string;
      error?: string;
    }
  | {
      kind: 'python';
      result: PythonRunResponse;
      isAccepted: boolean;
      runtimeMs: number;
    };

export function buildSqlConsoleTables(
  res: { columns?: string[]; rows?: (SqlRow | SqlCellValue[])[]; expected_rows?: SqlRow[] },
  tc?: TestCaseItem
): { inputTable: string; outputTable: string; expectedTable: string } {
  let inputTable = '';
  if (tc) {
    const tcInp = tc.input;
    if (tcInp && typeof tcInp === 'object') {
      const inpObj = tcInp as TestCaseSqlInput;
      if (inpObj.tables && typeof inpObj.tables === 'object' && !Array.isArray(inpObj.tables)) {
        const tableParts: string[] = [];
        for (const [tName, tData] of Object.entries(inpObj.tables as Record<string, TableData>)) {
          if (tData && Array.isArray(tData.columns)) {
            tableParts.push(`Table: ${tName}\n` + formatAsciiTable(tData.columns, tData.rows || []));
          }
        }
        if (tableParts.length > 0) {
          inputTable = tableParts.join('\n\n');
        } else if (Array.isArray(inpObj.columns)) {
          const tName = typeof inpObj.table_name === 'string' ? `Table: ${inpObj.table_name}\n` : '';
          inputTable = tName + formatAsciiTable(inpObj.columns, inpObj.rows || []);
        } else {
          inputTable = JSON.stringify(tcInp, null, 2);
        }
      } else if (Array.isArray(inpObj.columns)) {
        const tName = typeof inpObj.table_name === 'string' ? `Table: ${inpObj.table_name}\n` : '';
        inputTable = tName + formatAsciiTable(inpObj.columns, inpObj.rows || []);
      } else {
        inputTable = JSON.stringify(tcInp, null, 2);
      }
    } else if (typeof tcInp === 'string') {
      inputTable = tcInp;
    }
  }

  const userRows = res.rows || [];
  const outputTable =
    res.columns && res.columns.length > 0
      ? formatAsciiTable(res.columns, userRows)
      : '(No rows returned)';

  let expectedTable = '';
  if (res.expected_rows && Array.isArray(res.expected_rows) && res.expected_rows.length > 0) {
    const expCols = Object.keys(res.expected_rows[0]);
    expectedTable = formatAsciiTable(expCols, res.expected_rows);
  } else if (tc) {
    const tcOut = tc.expected_output;
    const tcObj = tcOut as TestCaseSqlOutput | null;
    if (tcObj && typeof tcObj === 'object' && Array.isArray(tcObj.columns)) {
      expectedTable = formatAsciiTable(tcObj.columns, tcObj.rows || []);
    } else if (typeof tcOut === 'string') {
      expectedTable = tcOut;
    } else if (tcOut) {
      expectedTable = JSON.stringify(tcOut, null, 2);
    }
  }

  return { inputTable, outputTable, expectedTable };
}

export function ConsoleHeader(props: {
  currentTab: ConsoleTabType;
  statusText: string;
  statusClass: string;
  onSelectTab: (tab: ConsoleTabType) => void;
}) {
  return (
    <>
      <div
        class="flex items-center h-full gap-5"
        id="console-tabs-bar"
        role="tablist"
        aria-label="Console tabs"
      >
        <button
          type="button"
          data-ctab="testcase"
          role="tab"
          aria-selected={props.currentTab === 'testcase' ? 'true' : 'false'}
          onClick={() => props.onSelectTab('testcase')}
          class={[
            'h-full inline-flex items-center text-xs border-b-2 -mb-px transition-colors cursor-pointer',
            {
              'border-brand-text text-brand-text font-semibold': props.currentTab === 'testcase',
              'border-transparent text-brand-muted hover:text-brand-text':
                props.currentTab !== 'testcase',
            },
          ]}
        >
          Testcase
        </button>
        <button
          type="button"
          data-ctab="result"
          role="tab"
          aria-selected={props.currentTab === 'result' ? 'true' : 'false'}
          onClick={() => props.onSelectTab('result')}
          class={[
            'h-full inline-flex items-center text-xs border-b-2 -mb-px transition-colors cursor-pointer',
            {
              'border-brand-text text-brand-text font-semibold': props.currentTab === 'result',
              'border-transparent text-brand-muted hover:text-brand-text':
                props.currentTab !== 'result',
            },
          ]}
        >
          Test Result
        </button>
      </div>

      <div class="flex items-center gap-2">
        <span id="console-status-label" class={['text-xs font-mono', props.statusClass]}>
          {props.statusText}
        </span>
      </div>
    </>
  );
}

export function TestCasePanel(props: {
  casesList: TestCaseItem[];
  activeCaseIdx: number;
  customInputActive: boolean;
  customInputValue: string;
  testResults: (boolean | null)[];
  onSelectCase: (idx: number) => void;
  onSelectCustom: () => void;
  onCustomInput: (val: string) => void;
}) {
  const activeCase = () => props.casesList[props.activeCaseIdx];

  return (
    <div class="flex flex-col gap-3 font-sans">
      <div class="tc-tabs flex items-center gap-2 flex-wrap" id="tc-tabs-bar">
        <For each={props.casesList}>
          {(_, idx) => {
            const res = () => props.testResults[idx()];
            const isSelected = () => !props.customInputActive && props.activeCaseIdx === idx();
            return (
              <button
                type="button"
                data-case={idx()}
                role="tab"
                aria-selected={isSelected() ? 'true' : 'false'}
                onClick={() => props.onSelectCase(idx())}
                class={[
                  'flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer',
                  {
                    'bg-brand-surface border-brand-text text-brand-text shadow-xs font-semibold':
                      isSelected(),
                    'bg-brand-surface2 border-brand-line text-brand-muted hover:text-brand-text':
                      !isSelected(),
                  },
                ]}
              >
                <span
                  class={[
                    'w-1.5 h-1.5 rounded-full',
                    {
                      'bg-emerald-500': res() === true,
                      'bg-rose-500': res() === false,
                      'bg-brand-muted/40': res() !== true && res() !== false,
                    },
                  ]}
                />
                {`Case ${idx() + 1}`}
              </button>
            );
          }}
        </For>
        <button
          type="button"
          data-case="custom"
          role="tab"
          aria-selected={props.customInputActive ? 'true' : 'false'}
          onClick={() => props.onSelectCustom()}
          class={[
            'flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer',
            {
              'bg-brand-surface border-brand-text text-brand-text shadow-xs font-semibold':
                props.customInputActive,
              'bg-brand-surface2 border-brand-line text-brand-muted hover:text-brand-text':
                !props.customInputActive,
            },
          ]}
        >
          <span class="w-1.5 h-1.5 rounded-full bg-brand-muted/40" />
          Custom
        </button>
      </div>

      <div class="tc-box bg-brand-surface2 border border-brand-line rounded-lg p-3 flex flex-col gap-2">
        <Show
          when={props.customInputActive}
          fallback={
            <Show
              when={activeCase()}
              fallback={<span class="text-xs text-brand-muted">No test cases available.</span>}
            >
              {(tc) => (
                <>
                  <label class="text-[10px] font-bold tracking-wider text-brand-muted uppercase">
                    INPUT
                  </label>
                  <div innerHTML={formatTestCaseData(tc().input)} />
                  <label class="text-[10px] font-bold tracking-wider text-brand-muted uppercase mt-2">
                    EXPECTED OUTPUT
                  </label>
                  <div innerHTML={formatTestCaseData(tc().expected_output)} />
                </>
              )}
            </Show>
          }
        >
          <label
            for="custom-input-field"
            class="text-[10px] font-bold tracking-wider text-brand-muted uppercase"
          >
            CUSTOM INPUT (JSON OR RAW STRING)
          </label>
          <input
            id="custom-input-field"
            class="w-full bg-brand-surface border border-brand-line rounded-lg px-3 py-2 text-xs font-mono text-brand-text outline-none focus:border-indigo-500"
            value={props.customInputValue}
            placeholder='e.g. { "nums": [2, 7, 11, 15], "target": 9 }'
            onInput={(e) => props.onCustomInput(e.currentTarget.value)}
          />
        </Show>
      </div>
    </div>
  );
}

export function TestResultPanel(props: { output: ConsoleOutputState }) {
  return (
    <Show
      when={props.output.kind !== 'idle'}
      fallback={
        <div class="h-full flex items-center justify-center p-6 text-brand-muted text-sm text-center font-sans">
          <span>You must run your code first</span>
        </div>
      }
    >
      <div
        id="console-output-pre"
        class="h-full overflow-y-auto text-brand-text text-xs font-mono"
      >
        <Show when={props.output.kind === 'running'}>
          <span class="text-brand-muted">Executing in sandbox environment...</span>
        </Show>

        <Show when={props.output.kind === 'error' ? props.output : null}>
          {(errState) => (
            <span class="text-rose-500 font-semibold">{errState().message}</span>
          )}
        </Show>

        <Show when={props.output.kind === 'sql' ? props.output : null}>
          {(sqlOut) => (
            <div class="flex flex-col gap-2.5 font-mono text-xs">
              <div class="flex items-center justify-between pb-1.5 border-b border-brand-line">
                <div class="flex items-center gap-2">
                  <span
                    class={[
                      'font-bold text-sm',
                      {
                        'text-emerald-500': sqlOut().isAccepted,
                        'text-rose-500': !sqlOut().isAccepted,
                      },
                    ]}
                  >
                    {sqlOut().status}
                  </span>
                  <span class="text-xs text-brand-muted">{`Runtime: ${sqlOut().runtimeMs} ms`}</span>
                </div>
              </div>

              <Show when={sqlOut().error}>
                <div class="p-2 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-500 text-xs font-mono whitespace-pre-wrap">
                  {sqlOut().error}
                </div>
              </Show>

              <Show when={sqlOut().diff}>
                <div class="p-2 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-500 text-xs whitespace-pre-wrap">
                  {sqlOut().diff}
                </div>
              </Show>

              <Show when={sqlOut().inputTable}>
                <div>
                  <div class="text-[10px] font-bold text-brand-muted uppercase tracking-wider mb-1 font-sans">
                    Input
                  </div>
                  <pre class="p-2 rounded-lg bg-brand-surface2 border border-brand-line overflow-x-auto text-brand-text leading-snug whitespace-pre m-0">
                    {sqlOut().inputTable}
                  </pre>
                </div>
              </Show>

              <div>
                <div class="text-[10px] font-bold text-brand-muted uppercase tracking-wider mb-1 font-sans">
                  Output
                </div>
                <pre class="p-2 rounded-lg bg-brand-surface2 border border-brand-line overflow-x-auto text-brand-text leading-snug whitespace-pre m-0">
                  {sqlOut().outputTable}
                </pre>
              </div>

              <Show when={sqlOut().expectedTable}>
                <div>
                  <div class="text-[10px] font-bold text-brand-muted uppercase tracking-wider mb-1 font-sans">
                    Expected
                  </div>
                  <pre class="p-2 rounded-lg bg-brand-surface2 border border-brand-line overflow-x-auto text-brand-text leading-snug whitespace-pre m-0">
                    {sqlOut().expectedTable}
                  </pre>
                </div>
              </Show>
            </div>
          )}
        </Show>

        <Show when={props.output.kind === 'python' ? props.output : null}>
          {(pyOut) => (
            <div class="flex flex-col gap-3 font-mono text-xs">
              <div class="flex items-center gap-2">
                <span
                  class={[
                    'font-bold text-sm',
                    {
                      'text-emerald-500': pyOut().isAccepted,
                      'text-rose-500': !pyOut().isAccepted,
                    },
                  ]}
                >
                  {pyOut().result.status}
                </span>
                <span class="text-xs text-brand-muted">
                  {`Runtime: ${pyOut().runtimeMs} ms (${pyOut().result.passed_count}/${pyOut().result.total_count} test cases passed)`}
                </span>
              </div>
              <div>
                <div class="text-[11px] font-bold text-brand-muted uppercase tracking-wider mb-1 font-sans">
                  Output
                </div>
                <pre class="p-3 rounded-xl bg-brand-surface2 border border-brand-line overflow-x-auto text-brand-text leading-relaxed whitespace-pre">
                  {`${pyOut().result.output || '(No stdout)'}${pyOut().result.error ? `\n\nError: ${pyOut().result.error}` : ''}`}
                </pre>
              </div>
            </div>
          )}
        </Show>
      </div>
    </Show>
  );
}
