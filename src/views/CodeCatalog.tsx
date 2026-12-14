import { createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import { getStudyPlans } from '../api';
import { Icon } from '../components/Icon';
import { Shell } from '../components/Shell';
import { navigate } from '../router';
import {
  getCodeCatalogFilter,
  setCodeCatalogFilter,
  setStudyPlans,
  studyPlans,
} from '../state';
import { CatalogSkeleton, getAvailableCategories } from './CatalogSkeleton';

export function CodeCatalog() {
  const initialFilter = getCodeCatalogFilter();
  const [activeLangChip, setActiveLangChip] = createSignal<string>(initialFilter.language);
  const [searchQuery, setSearchQuery] = createSignal<string>(initialFilter.search);
  const [loading, setLoading] = createSignal<boolean>(false);

  onSettled(() => {
    let cancelled = false;
    const hadCached = studyPlans().length > 0;
    if (!hadCached) {
      setLoading(true);
    }
    getStudyPlans()
      .then((plans) => {
        if (!cancelled) {
          setStudyPlans(plans);
        }
      })
      .catch(() => {
        // Keep cached or empty list
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  });

  const availableLanguages = createMemo(() =>
    getAvailableCategories(studyPlans(), (p) => p.category || p.language || '')
  );

  const effectiveLang = createMemo(() => {
    const avail = availableLanguages();
    const cur = activeLangChip();
    return avail.includes(cur) ? cur : 'All';
  });

  const filteredPlans = createMemo(() => {
    const q = searchQuery().trim().toLowerCase();
    const lang = effectiveLang();
    return studyPlans().filter((p) => {
      const planCat = p.category || p.language || 'SQL';
      const matchesLang = lang === 'All' || planCat.toLowerCase() === lang.toLowerCase();
      const tags = p.tags || [];
      const matchesSearch =
        !q ||
        p.title.toLowerCase().includes(q) ||
        Boolean(p.description && p.description.toLowerCase().includes(q)) ||
        tags.some((t) => t.toLowerCase().includes(q));
      return matchesLang && matchesSearch;
    });
  });

  function updateLang(next: string): void {
    setActiveLangChip(next);
    setCodeCatalogFilter(next, searchQuery());
  }

  function updateSearch(next: string): void {
    setSearchQuery(next);
    setCodeCatalogFilter(effectiveLang(), next);
  }

  return (
    <Shell activeNav="code" crumbs={[{ label: 'Apply' }, { label: 'Code' }]}>
      <Show
        when={!loading() || studyPlans().length > 0}
        fallback={<CatalogSkeleton showProgressBars={true} />}
      >
        <div class="page p-6 w-full">
          <div class="chips flex flex-wrap gap-5 border-b border-brand-line" id="code-chips">
            <For each={availableLanguages()}>
              {(cat) => {
                const isActive = () => cat === effectiveLang();
                return (
                  <button
                    type="button"
                    data-chip={cat}
                    class={[
                      'chip pb-2.5 text-xs font-medium border-b-2 -mb-px transition-colors cursor-pointer',
                      {
                        'on border-brand-text text-brand-text font-semibold': isActive(),
                        'border-transparent text-brand-muted hover:text-brand-text': !isActive(),
                      },
                    ]}
                    onClick={() => updateLang(cat)}
                  >
                    {cat}
                  </button>
                );
              }}
            </For>
          </div>

          <div class="tools flex items-center justify-between gap-3 flex-wrap my-5">
            <div class="count text-xs font-semibold text-brand-text" id="code-count">
              {`${filteredPlans().length} Study plan${filteredPlans().length === 1 ? '' : 's'}`}
            </div>
            <div class="tools-r flex items-center gap-2.5 flex-wrap">
              <label class="search flex items-center gap-2 bg-brand-surface border border-brand-line rounded-lg px-2.5 h-8 text-xs text-brand-muted focus-within:border-brand-text/50">
                <Icon name="search" size={14} />
                <input
                  id="code-search"
                  class="bg-transparent border-0 outline-none w-44 text-xs text-brand-text placeholder:text-brand-muted"
                  type="search"
                  placeholder="Search study plans..."
                  value={searchQuery()}
                  aria-label="Search study plans"
                  onInput={(e) => updateSearch(e.currentTarget.value)}
                />
              </label>
              <label class="sel flex items-center gap-1.5 bg-brand-surface border border-brand-line rounded-lg px-2.5 h-8 text-xs text-brand-muted">
                <span>Language:</span>
                <select
                  id="code-sel"
                  class="bg-transparent border-0 outline-none text-xs font-semibold text-brand-text cursor-pointer pr-1"
                  aria-label="Filter language"
                  value={effectiveLang()}
                  onChange={(e) => updateLang(e.currentTarget.value)}
                >
                  <For each={availableLanguages()}>
                    {(cat) => <option value={cat}>{cat}</option>}
                  </For>
                </select>
              </label>
            </div>
          </div>

          <div
            class="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-3.5"
            id="code-grid"
          >
            <For
              each={filteredPlans()}
              fallback={
                <div class="empty col-span-full w-full p-10 text-center text-sm text-brand-muted bg-brand-surface border border-dashed border-brand-line rounded-xl my-2">
                  Nothing matches that search. Clear the search or pick another filter.
                </div>
              }
            >
              {(plan) => {
                const totalCount = plan.total_problems ?? 0;
                const solvedCount = plan.solved_count ?? 0;
                const category = plan.category || plan.language || 'SQL';
                const isCompleted = totalCount > 0 && solvedCount >= totalCount;
                const isInProgress = !isCompleted && solvedCount > 0;
                const stateLabel = isCompleted
                  ? 'COMPLETED'
                  : isInProgress
                  ? 'IN PROGRESS'
                  : plan.badge_text || 'STUDY PLAN';
                const btnLabel = isCompleted ? 'Review' : isInProgress ? 'Continue' : 'Start';
                const percent = totalCount > 0 ? Math.round((solvedCount / totalCount) * 100) : 0;
                const langIcon = category.toLowerCase().includes('sql') ? 'db' : 'brackets';
                const href = `#/plans/${encodeURIComponent(plan.id)}`;

                return (
                  <a
                    href={href}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(href);
                    }}
                    class={[
                      'card flex flex-col bg-brand-surface border rounded-lg p-5 min-h-[130px] transition-colors',
                      {
                        'ip border-brand-text': isInProgress,
                        'border-brand-line hover:border-brand-muted/70': !isInProgress,
                      },
                    ]}
                  >
                    <div
                      class={[
                        'c-label text-[10px] font-semibold tracking-wider',
                        {
                          'g text-emerald-700 dark:text-emerald-400 font-semibold':
                            isCompleted || isInProgress,
                          'text-brand-muted': !isCompleted && !isInProgress,
                        },
                      ]}
                    >
                      {stateLabel}
                    </div>
                    <h3 class="mt-2 font-bold text-[15px] leading-snug tracking-tight text-brand-text">
                      {plan.title}
                    </h3>
                    <div
                      class="bar h-1 bg-brand-line rounded-full mt-3 overflow-hidden"
                      title={`${solvedCount} of ${totalCount} solved`}
                    >
                      <i
                        class="block h-full bg-emerald-500 transition-all duration-300"
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                    <div class="c-foot mt-auto pt-3.5 flex items-center justify-between text-xs text-brand-muted">
                      <span class="tool flex items-center gap-1.5">
                        <Icon name={langIcon} size={13} />
                        {`${category} \u00b7 ${solvedCount}/${totalCount}`}
                      </span>
                      <span
                        class={[
                          'btn inline-flex items-center justify-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-md border transition-colors',
                          {
                            'dark bg-brand-text text-brand-surface border-brand-text': isInProgress,
                            'bg-brand-surface border-brand-line text-brand-text hover:bg-brand-surface2':
                              !isInProgress,
                          },
                        ]}
                      >
                        {btnLabel}
                      </span>
                    </div>
                  </a>
                );
              }}
            </For>
          </div>
        </div>
      </Show>
    </Shell>
  );
}
