import { For, Show } from 'solid-js';
import { Icon } from '../../components/Icon';
import type { SubmissionItem } from '../../types';

export type LeftTabType = 'desc' | 'subs' | 'pending' | 'detail';

export function LeftPanelTabs(props: {
  currentTab: LeftTabType;
  selectedSubmission: SubmissionItem | null;
  onSelectTab: (tab: LeftTabType) => void;
}) {
  return (
    <>
      <button
        type="button"
        id="tab-btn-desc"
        data-ltab="desc"
        onClick={() => props.onSelectTab('desc')}
        class={[
          'h-full inline-flex items-center text-xs border-b-2 -mb-px transition-colors cursor-pointer',
          {
            'active border-brand-text text-brand-text font-semibold': props.currentTab === 'desc',
            'border-transparent text-brand-muted hover:text-brand-text':
              props.currentTab !== 'desc',
          },
        ]}
      >
        Description
      </button>
      <button
        type="button"
        id="tab-btn-subs"
        data-ltab="subs"
        onClick={() => props.onSelectTab('subs')}
        class={[
          'h-full inline-flex items-center text-xs border-b-2 -mb-px transition-colors cursor-pointer',
          {
            'active border-brand-text text-brand-text font-semibold': props.currentTab === 'subs',
            'border-transparent text-brand-muted hover:text-brand-text':
              props.currentTab !== 'subs',
          },
        ]}
      >
        Submissions
      </button>

      <Show when={props.currentTab === 'pending'}>
        <button
          type="button"
          id="tab-btn-pending"
          data-ltab="pending"
          onClick={() => props.onSelectTab('pending')}
          class="active h-full inline-flex items-center gap-1.5 text-xs font-semibold border-b-2 -mb-px border-brand-text text-brand-text cursor-pointer"
        >
          <span class="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
          Pending...
        </button>
      </Show>

      <Show when={props.currentTab === 'detail'}>
        <button
          type="button"
          id="tab-btn-detail"
          data-ltab="detail"
          onClick={() => props.onSelectTab('detail')}
          class="active h-full inline-flex items-center gap-1.5 text-xs font-semibold border-b-2 -mb-px border-brand-text text-brand-text cursor-pointer"
        >
          <span
            class={[
              'w-1.5 h-1.5 rounded-full',
              {
                'bg-emerald-500': props.selectedSubmission?.status === 'Accepted',
                'bg-rose-500': props.selectedSubmission?.status !== 'Accepted',
              },
            ]}
          />
          {props.selectedSubmission?.status || 'Detail'}
          <span
            id="close-sub-detail-btn"
            class="text-brand-muted hover:text-brand-text ml-1"
            title="Close details"
            onClick={(e) => {
              e.stopPropagation();
              props.onSelectTab('subs');
            }}
          >
            &times;
          </span>
        </button>
      </Show>
    </>
  );
}

export function PendingSubmissionView(props: { problemLang: string; code: string }) {
  return (
    <div class="flex flex-col gap-4 font-sans" id="submission-pending-view">
      <div class="flex items-center justify-between pb-3 border-b border-brand-line">
        <div>
          <div class="flex items-center gap-2">
            <span class="w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse" />
            <h3 class="text-base font-bold text-brand-text">Pending...</h3>
          </div>
          <small class="text-brand-muted text-xs">Submitted just now</small>
        </div>
      </div>
      <div class="p-4 rounded-xl bg-brand-surface2 border border-brand-line text-xs font-mono text-brand-text flex items-center gap-3">
        <span class="w-2 h-2 rounded-full bg-blue-400 animate-ping" />
        <span>Preparing runtime environment &amp; executing in sandbox...</span>
      </div>
      <div class="mt-2">
        <div class="text-[11px] font-bold text-brand-muted uppercase tracking-wider mb-1.5 font-sans">
          {`Code | ${props.problemLang}`}
        </div>
        <pre class="p-3.5 rounded-xl bg-[#081120] text-[#e6ecf5] font-mono text-xs overflow-x-auto leading-relaxed border border-[#1b2740]">
          {props.code}
        </pre>
      </div>
    </div>
  );
}

export function SubmissionDetailView(props: {
  submission: SubmissionItem | null;
  problemLang: string;
  fallbackCode: string;
  deleting: boolean;
  onBack: () => void;
  onDelete: (subId: string) => void;
}) {
  const isAccepted = () => props.submission?.status === 'Accepted';
  const runtimeVal = () => props.submission?.runtime_ms ?? 0;
  const codeVal = () => props.submission?.submitted_code ?? props.fallbackCode;
  const dateVal = () => props.submission?.created_at ?? 'Just now';
  const langVal = () => props.submission?.language ?? props.problemLang ?? 'SQL';

  return (
    <div class="flex flex-col gap-4 font-sans" id="submission-detail-view">
      <div class="flex items-center justify-between pb-3 border-b border-brand-line">
        <button
          type="button"
          id="back-to-subs-btn"
          onClick={() => props.onBack()}
          class="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-muted hover:text-brand-text transition-colors cursor-pointer"
        >
          <Icon name="left" size={13} /> All Submissions
        </button>
        <div class="flex items-center gap-2">
          <Show when={props.submission?.id}>
            {(subId) => (
              <button
                type="button"
                id="delete-sub-btn"
                data-sub-id={subId()}
                disabled={props.deleting}
                onClick={() => props.onDelete(subId())}
                class="inline-flex items-center gap-1 text-xs text-rose-500 hover:text-rose-400 hover:bg-rose-500/10 px-2 py-1 rounded transition-colors cursor-pointer disabled:opacity-50"
                title="Delete this submission"
              >
                <Icon name="trash" size={12} /> Delete
              </button>
            )}
          </Show>
        </div>
      </div>

      <div>
        <div class="flex items-center gap-2 mb-1">
          <span
            id="submission-detail-title"
            class={[
              'text-xl font-bold',
              { 'text-emerald-500': isAccepted(), 'text-rose-500': !isAccepted() },
            ]}
          >
            {props.submission?.status || 'Submitted'}
          </span>
        </div>
        <span class="text-xs text-brand-muted" id="submission-detail-date">
          {dateVal()}
        </span>
      </div>

      <div class="p-4 rounded-xl bg-brand-surface2 border border-brand-line flex items-center gap-6">
        <div>
          <div class="text-[11px] font-semibold text-brand-muted uppercase tracking-wider">
            Runtime
          </div>
          <div class="text-lg font-mono font-bold text-brand-text mt-0.5" id="submission-detail-runtime">
            {`${runtimeVal()} ms`}
          </div>
        </div>
        <div class="h-8 w-px bg-brand-line" />
        <div>
          <div class="text-[11px] font-semibold text-brand-muted uppercase tracking-wider">
            Testcases
          </div>
          <div class="text-sm font-semibold text-brand-text mt-0.5" id="submission-detail-cases">
            {isAccepted() ? 'All testcases passed' : 'Wrong Answer'}
          </div>
        </div>
        <div class="h-8 w-px bg-brand-line" />
        <div>
          <div class="text-[11px] font-semibold text-brand-muted uppercase tracking-wider">
            Language
          </div>
          <div class="text-sm font-semibold text-brand-text mt-0.5">{langVal()}</div>
        </div>
      </div>

      <div class="mt-2">
        <div class="text-[11px] font-bold text-brand-muted uppercase tracking-wider mb-1.5 font-sans">
          {`Code | ${langVal()}`}
        </div>
        <pre
          id="submission-detail-code"
          class="p-3.5 rounded-xl bg-[#081120] text-[#e6ecf5] font-mono text-xs overflow-x-auto leading-relaxed border border-[#1b2740]"
        >
          {codeVal()}
        </pre>
      </div>
    </div>
  );
}

export function SubmissionsList(props: {
  submissions: SubmissionItem[];
  onSelect: (sub: SubmissionItem) => void;
}) {
  return (
    <Show
      when={props.submissions.length > 0}
      fallback={
        <p class="text-brand-muted py-8 text-center text-sm">
          No submissions recorded yet. Write your query and click Submit.
        </p>
      }
    >
      <div class="rounded-xl border border-brand-line overflow-hidden shadow-xs">
        <table class="w-full text-left text-xs">
          <thead class="bg-brand-surface2 border-b border-brand-line text-[11px] font-semibold text-brand-muted">
            <tr>
              <th class="p-3">Status</th>
              <th class="p-3">Language</th>
              <th class="p-3">Runtime</th>
              <th class="p-3">Date</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-brand-line">
            <For each={props.submissions}>
              {(s, idx) => {
                const isAcc = s.status === 'Accepted';
                return (
                  <tr
                    class="sub-row hover:bg-brand-surface2/50 transition-colors cursor-pointer group"
                    data-sub-idx={idx()}
                    title="Click to view submission details"
                    onClick={() => props.onSelect(s)}
                  >
                    <td
                      class={[
                        'p-3 font-semibold group-hover:underline',
                        { 'text-emerald-500': isAcc, 'text-rose-500': !isAcc },
                      ]}
                    >
                      {s.status}
                    </td>
                    <td class="p-3">{s.language}</td>
                    <td class="p-3 font-mono">{`${s.runtime_ms ?? 0} ms`}</td>
                    <td class="p-3 text-brand-muted">{s.created_at ?? 'Recent'}</td>
                  </tr>
                );
              }}
            </For>
          </tbody>
        </table>
      </div>
    </Show>
  );
}
