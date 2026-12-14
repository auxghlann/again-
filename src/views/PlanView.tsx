import { createEffect, createMemo, createSignal, For, Show } from 'solid-js';
import { getStudyPlanDetail, toggleProblemSolved } from '../api';
import { Icon } from '../components/Icon';
import { Shell } from '../components/Shell';
import { navigate } from '../router';
import {
  getPlanFilter,
  getPlanSort,
  setPlanFilter,
  setPlanSort,
  setStudyPlans,
  showToast,
  type PlanFilter,
  type PlanSort,
} from '../state';
import type { PlanProblemChecklistItem, StudyPlanDetailResponse } from '../types';

const DIFFICULTY_WEIGHTS: Record<string, number> = {
  easy: 1,
  medium: 2,
  hard: 3,
};

const FILTER_PREDICATES: Record<string, (p: PlanProblemChecklistItem) => boolean> = {
  unsolved: (p) => !p.solved,
  solved: (p) => Boolean(p.solved),
  easy: (p) => p.difficulty?.toLowerCase() === 'easy',
  medium: (p) => p.difficulty?.toLowerCase() === 'medium',
  hard: (p) => p.difficulty?.toLowerCase() === 'hard',
};

const SORT_COMPARATORS: Record<
  string,
  (a: PlanProblemChecklistItem, b: PlanProblemChecklistItem) => number
> = {
  'difficulty-asc': (a, b) =>
    (DIFFICULTY_WEIGHTS[a.difficulty?.toLowerCase() || ''] || 2) -
    (DIFFICULTY_WEIGHTS[b.difficulty?.toLowerCase() || ''] || 2),
  'difficulty-desc': (a, b) =>
    (DIFFICULTY_WEIGHTS[b.difficulty?.toLowerCase() || ''] || 2) -
    (DIFFICULTY_WEIGHTS[a.difficulty?.toLowerCase() || ''] || 2),
  'title-asc': (a, b) => a.title.localeCompare(b.title),
  'title-desc': (a, b) => b.title.localeCompare(a.title),
  status: (a, b) => (a.solved ? 1 : 0) - (b.solved ? 1 : 0),
};

export function PlanView(props: { planId: string }) {
  const [loading, setLoading] = createSignal(true);
  const [notFound, setNotFound] = createSignal(false);
  const [planData, setPlanData] = createSignal<StudyPlanDetailResponse | null>(null);
  const [problems, setProblems] = createSignal<PlanProblemChecklistItem[]>([]);
  const [activeFilter, setActiveFilter] = createSignal<PlanFilter>('all');
  const [activeSort, setActiveSort] = createSignal<PlanSort>('default');
  const [togglingId, setTogglingId] = createSignal<string | null>(null);

  createEffect(
    () => props.planId,
    (id) => {
      let cancelled = false;
      setLoading(true);
      setNotFound(false);
      setPlanData(null);
      setProblems([]);
      setActiveFilter(getPlanFilter(id));
      setActiveSort(getPlanSort(id));

      getStudyPlanDetail(id)
        .then((data) => {
          if (cancelled) return;
          setPlanData(data);
          setProblems(data.problems || []);
        })
        .catch(() => {
          if (cancelled) return;
          setNotFound(true);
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

  const planTitle = createMemo(() => {
    const d = planData();
    return d?.plan?.title || d?.title || (notFound() ? 'Not Found' : 'Loading...');
  });

  const planDesc = createMemo(() => {
    const d = planData();
    return d?.plan?.description || d?.subtitle || d?.title || '';
  });

  const solvedCount = createMemo(() => problems().filter((p) => Boolean(p.solved)).length);

  const percent = createMemo(() => {
    const total = problems().length;
    return total > 0 ? Math.round((solvedCount() / total) * 100) : 0;
  });

  const visibleProblems = createMemo(() => {
    let list = [...problems()];
    const filterFn = FILTER_PREDICATES[activeFilter()];
    if (filterFn) {
      list = list.filter(filterFn);
    }
    const sortFn = SORT_COMPARATORS[activeSort()];
    if (sortFn) {
      list.sort(sortFn);
    }
    return list;
  });

  const countLabel = createMemo(() => {
    const total = problems().length;
    return activeFilter() === 'all'
      ? `${total} Problems`
      : `${visibleProblems().length} of ${total} Problems`;
  });

  async function handleToggleSolved(pid: string, e: MouseEvent): Promise<void> {
    e.stopPropagation();
    if (togglingId() === pid) return;
    setTogglingId(pid);
    try {
      const res = await toggleProblemSolved(pid);
      setProblems((prev) =>
        prev.map((p) => (p.id === pid ? { ...p, solved: res.solved } : p))
      );
      setStudyPlans([]);
      showToast(res.solved ? 'Marked as completed' : 'Marked as incomplete');
    } catch {
      showToast('Failed to update problem status');
    } finally {
      setTogglingId(null);
    }
  }

  async function handleShare(): Promise<void> {
    try {
      await navigator.clipboard.writeText(window.location.href);
      showToast('Link copied to clipboard');
    } catch {
      showToast('Copy URL from your address bar');
    }
  }

  function openProblemInNewTab(problemId: string): void {
    window.open(`#/problem/${encodeURIComponent(problemId)}`, '_blank', 'noopener,noreferrer');
  }

  function handleStartPlan(): void {
    const list = problems();
    const nextUnsolved = list.find((p) => !p.solved) || list[0];
    if (nextUnsolved) {
      openProblemInNewTab(nextUnsolved.id);
    }
  }

  return (
    <Shell
      activeNav="code"
      crumbs={[{ label: 'Apply' }, { label: 'Code', href: '#/code' }, { label: planTitle() }]}
    >
      <Show
        when={!loading()}
        fallback={
          <div class="page">
            <div class="empty">Loading study plan details...</div>
          </div>
        }
      >
        <Show
          when={!notFound() && planData()}
          fallback={
            <div class="page">
              <div class="empty">
                <h2>Study plan not found</h2>
                <p class="sub">{`Could not locate plan "${props.planId}".`}</p>
                <div style={{ 'margin-top': '18px' }}>
                  <a
                    class="btn dark lg"
                    href="#/code"
                    onClick={(e) => {
                      e.preventDefault();
                      navigate('#/code');
                    }}
                  >
                    Back to Code Library
                  </a>
                </div>
              </div>
            </div>
          }
        >
          <div class="page p-6 max-w-5xl mx-auto w-full">
            <div class="ph flex justify-between items-end gap-4 flex-wrap mb-4">
              <div>
                <div class="c-label text-[10px] font-semibold tracking-wider text-brand-muted uppercase">
                  STUDY PLAN
                </div>
                <h1 class="pg text-2xl font-bold tracking-tight text-brand-text mt-0.5">
                  {planTitle()}
                </h1>
                <p class="sub text-sm text-brand-muted mt-1">{planDesc()}</p>
              </div>
              <div class="ph-r flex items-center gap-2">
                <button
                  class="btn lg inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-brand-surface text-brand-text border border-brand-line hover:bg-brand-surface2 transition-colors"
                  type="button"
                  id="share-plan-btn"
                  onClick={() => void handleShare()}
                >
                  <Icon name="share" size={14} /> Share
                </button>
                <button
                  class="btn dark lg inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-[#0e1a2c] dark:bg-white text-white dark:text-[#0e1a2c] hover:opacity-90 transition-opacity"
                  type="button"
                  id="start-plan-btn"
                  onClick={handleStartPlan}
                >
                  <Icon name="play" size={12} />{' '}
                  <span>{solvedCount() > 0 ? 'Continue' : 'Start'}</span>
                </button>
              </div>
            </div>

            <div class="ph-prog flex items-center gap-3 my-4 text-xs text-brand-muted">
              <div class="bar flex-1 max-w-xs h-1.5 bg-brand-line rounded-full overflow-hidden">
                <i
                  id="plan-barfill"
                  class="block h-full bg-emerald-500 transition-all duration-300"
                  style={{ width: `${percent()}%` }}
                />
              </div>
              <span id="plan-prog-label" class="font-medium">
                {`${solvedCount()} of ${problems().length} solved`}
              </span>
            </div>

            <div class="tools flex items-center justify-between gap-3 flex-wrap my-4">
              <div class="count text-xs font-semibold text-brand-text" id="plan-count">
                {countLabel()}
              </div>
              <div class="tools-r flex items-center gap-2.5 flex-wrap">
                <label class="sel flex items-center gap-1.5 bg-brand-surface border border-brand-line rounded-lg px-2.5 h-8 text-xs text-brand-muted">
                  <span>Filter:</span>
                  <select
                    id="plan-filter-sel"
                    class="bg-transparent border-0 outline-none text-xs font-semibold text-brand-text cursor-pointer pr-1"
                    aria-label="Filter problems"
                    value={activeFilter()}
                    onChange={(e) => {
                      const next = e.currentTarget.value as PlanFilter;
                      setActiveFilter(next);
                      setPlanFilter(props.planId, next);
                    }}
                  >
                    <option value="all">All</option>
                    <option value="unsolved">Unsolved</option>
                    <option value="solved">Solved</option>
                    <option value="easy">Easy</option>
                    <option value="medium">Medium</option>
                    <option value="hard">Hard</option>
                  </select>
                </label>

                <label class="sel flex items-center gap-1.5 bg-brand-surface border border-brand-line rounded-lg px-2.5 h-8 text-xs text-brand-muted">
                  <span>Sort:</span>
                  <select
                    id="plan-sort-sel"
                    class="bg-transparent border-0 outline-none text-xs font-semibold text-brand-text cursor-pointer pr-1"
                    aria-label="Sort problems"
                    value={activeSort()}
                    onChange={(e) => {
                      const next = e.currentTarget.value as PlanSort;
                      setActiveSort(next);
                      setPlanSort(props.planId, next);
                    }}
                  >
                    <option value="default">Default</option>
                    <option value="difficulty-asc">Difficulty (Easy &rarr; Hard)</option>
                    <option value="difficulty-desc">Difficulty (Hard &rarr; Easy)</option>
                    <option value="title-asc">Title (A &rarr; Z)</option>
                    <option value="title-desc">Title (Z &rarr; A)</option>
                    <option value="status">Status (Unsolved first)</option>
                  </select>
                </label>
              </div>
            </div>

            <div
              class="pl bg-brand-surface border border-brand-line rounded-lg overflow-hidden mt-4 divide-y divide-brand-line"
              id="problem-list-container"
            >
              <div id="plan-rows">
                <For
                  each={visibleProblems()}
                  fallback={
                    <div class="p-10 text-center text-sm text-brand-muted bg-brand-surface">
                      No problems match the selected filter.
                    </div>
                  }
                >
                  {(p) => {
                    const isDone = Boolean(p.solved);
                    const diff = p.difficulty;
                    return (
                      <div
                        class="row flex items-center gap-3.5 px-5 min-h-[58px] cursor-pointer hover:bg-brand-surface2/80 transition-colors"
                        data-pid={p.id}
                        tabindex={0}
                        role="link"
                        aria-label={`Open ${p.title}`}
                        onClick={() => openProblemInNewTab(p.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            openProblemInNewTab(p.id);
                          }
                        }}
                      >
                        <button
                          type="button"
                          disabled={togglingId() === p.id}
                          class={[
                            'tick shrink-0 w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors',
                            {
                              'done bg-emerald-500 border-emerald-500 text-white': isDone,
                              'border-brand-muted/40 hover:border-brand-muted bg-transparent text-transparent':
                                !isDone,
                            },
                          ]}
                          data-tick={p.id}
                          aria-label={`Mark ${p.title} as solved`}
                          onClick={(e) => void handleToggleSolved(p.id, e)}
                        >
                          <Show when={isDone}>
                            <Icon name="check" size={12} />
                          </Show>
                        </button>
                        <div class="rt flex-1 min-w-0">
                          <div class="t text-sm font-semibold text-brand-text truncate">
                            {p.title}
                          </div>
                        </div>
                        <span
                          class={[
                            'df text-xs font-medium capitalize',
                            diff,
                            {
                              'text-emerald-700 dark:text-emerald-400': diff === 'Easy',
                              'text-amber-700 dark:text-amber-400': diff === 'Medium',
                              'text-rose-700 dark:text-rose-400':
                                diff !== 'Easy' && diff !== 'Medium',
                            },
                          ]}
                        >
                          {diff}
                        </span>
                      </div>
                    );
                  }}
                </For>
              </div>
            </div>
          </div>
        </Show>
      </Show>
    </Shell>
  );
}
