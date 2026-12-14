import { Show, type ParentProps } from 'solid-js';
import type { JSX } from '@solidjs/web';
import { navigate } from '../router';
import { openSettingsModal } from '../state';
import { Icon } from './Icon';

export interface WorkbenchShellProps extends ParentProps {
  title: string;
  leftExtra?: JSX.Element;
  centerExtra?: JSX.Element;
  rightExtra?: JSX.Element;
  execState: 'READY' | 'RUNNING' | 'ERROR';
  runButtonId: string;
  runTitle: string;
  onRun: () => void;
  submitButtonId: string;
  submitTitle: string;
  onSubmit: () => void;
  hideActions?: boolean;
}

export function WorkbenchShell(props: WorkbenchShellProps) {
  const isRunning = () => props.execState === 'RUNNING';

  return (
    <div class="app pm w-full min-w-0 h-screen max-h-screen overflow-hidden flex flex-col bg-brand-bg text-brand-text">
      <header class="wb-header h-12 flex-none grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center px-3.5 bg-brand-surface border-b border-brand-line gap-3">
        {/* Left: Logo (Home) + optional chevrons + Title */}
        <div class="flex items-center gap-2.5 min-w-0">
          <a
            id="workbench-home-btn"
            href="#/dashboard"
            title="Home"
            aria-label="Go to Home"
            onClick={(e) => {
              e.preventDefault();
              navigate('#/dashboard');
            }}
            class="inline-flex items-center justify-center w-8 h-8 rounded-md hover:bg-brand-surface2 transition-colors shrink-0"
          >
            <img
              src="/again-icon.png"
              alt="again!"
              class="w-5 h-5 object-contain select-none"
            />
          </a>

          <div class="h-4 w-px bg-brand-line shrink-0" />

          <Show when={props.leftExtra}>{props.leftExtra}</Show>

          <span
            id="workbench-title"
            class="text-sm font-semibold text-brand-text truncate"
            title={props.title}
          >
            {props.title}
          </span>
        </div>

        {/* Center: Optional Stepper + Play Run + Cloud-Upload Submit */}
        <div class="flex items-center justify-center gap-2 shrink-0">
          <Show when={props.centerExtra}>
            <div class="flex items-center gap-2">
              {props.centerExtra}
              <div class="h-4 w-px bg-brand-line mx-1 shrink-0" />
            </div>
          </Show>

          <Show when={!props.hideActions}>
            <div class="flex items-center gap-1.5">
              <button
                type="button"
                id={props.runButtonId}
                title={props.runTitle}
                aria-label={props.runTitle}
                disabled={isRunning()}
                onClick={() => props.onRun()}
                class="inline-flex items-center justify-center h-8 w-9 rounded-md border border-brand-line bg-brand-surface2 hover:bg-brand-line/70 text-brand-text transition-colors cursor-pointer disabled:opacity-50"
              >
                <Icon name="play" size={13} />
              </button>

              <button
                type="button"
                id={props.submitButtonId}
                title={props.submitTitle}
                disabled={isRunning()}
                onClick={() => props.onSubmit()}
                class="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                <Icon name="cloudUpload" size={14} />
                <span>Submit</span>
              </button>
            </div>
          </Show>
        </div>

        {/* Right: Quiet status + Settings gear */}
        <div class="flex items-center justify-end gap-2.5 shrink-0">
          <Show when={props.rightExtra}>{props.rightExtra}</Show>

          <span
            id="execution-status-pill"
            class={[
              'ready text-[11px] font-medium',
              {
                'text-brand-muted/60': props.execState === 'READY',
                'text-amber-600 dark:text-amber-400': props.execState === 'RUNNING',
                'text-rose-600 dark:text-rose-400': props.execState === 'ERROR',
              },
            ]}
          >
            {props.execState}
          </span>

          <button
            type="button"
            id="gear-btn"
            class="gear-btn w-8 h-8 flex items-center justify-center rounded-md text-brand-muted hover:text-brand-text hover:bg-brand-surface2 transition-colors cursor-pointer"
            title="Settings"
            aria-label="Settings"
            onClick={() => openSettingsModal()}
          >
            <Icon name="gear" size={16} />
          </button>
        </div>
      </header>

      <main class="main w-full min-w-0 flex-1 flex flex-col min-h-0 h-full max-h-full overflow-hidden bg-brand-bg text-brand-text">
        {props.children}
      </main>
    </div>
  );
}
