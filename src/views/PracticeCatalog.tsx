import { createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import { getPracticeTopics } from '../api';
import { Icon } from '../components/Icon';
import { Shell } from '../components/Shell';
import { navigate } from '../router';
import {
  getPracticeCatalogFilter,
  practiceTopics,
  setPracticeCatalogFilter,
  setPracticeTopics,
} from '../state';
import { CatalogSkeleton, getAvailableCategories } from './CatalogSkeleton';

export function PracticeCatalog() {
  const initialFilter = getPracticeCatalogFilter();
  const [activeChip, setActiveChip] = createSignal<string>(initialFilter.topic);
  const [searchQuery, setSearchQuery] = createSignal<string>(initialFilter.search);
  const [loading, setLoading] = createSignal<boolean>(false);

  onSettled(() => {
    let cancelled = false;
    const hadCached = practiceTopics().length > 0;
    if (!hadCached) {
      setLoading(true);
    }
    getPracticeTopics()
      .then((topics) => {
        if (!cancelled) {
          setPracticeTopics(topics);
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

  const availableTopics = createMemo(() =>
    getAvailableCategories(practiceTopics(), (t) => t.topic || t.tool || '')
  );

  const effectiveChip = createMemo(() => {
    const avail = availableTopics();
    const cur = activeChip();
    return avail.includes(cur) ? cur : 'All';
  });

  const filteredTopics = createMemo(() => {
    const q = searchQuery().trim().toLowerCase();
    const chip = effectiveChip();
    return practiceTopics().filter((t) => {
      const category = (t.topic || t.tool || 'Practice').trim();
      const matchesCategory = chip === 'All' || category.toLowerCase() === chip.toLowerCase();
      const matchesSearch =
        !q || t.title.toLowerCase().includes(q) || category.toLowerCase().includes(q);
      return matchesCategory && matchesSearch;
    });
  });

  function updateChip(next: string): void {
    setActiveChip(next);
    setPracticeCatalogFilter(next, searchQuery());
  }

  function updateSearch(next: string): void {
    setSearchQuery(next);
    setPracticeCatalogFilter(effectiveChip(), next);
  }

  return (
    <Shell activeNav="practice" crumbs={[{ label: 'Learn' }, { label: 'Practice' }]}>
      <Show
        when={!loading() || practiceTopics().length > 0}
        fallback={<CatalogSkeleton showProgressBars={false} />}
      >
        <div class="page p-6 w-full">
          <div class="chips flex flex-wrap gap-5 border-b border-brand-line" id="practice-chips">
            <For each={availableTopics()}>
              {(cat) => {
                const isActive = () => cat === effectiveChip();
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
                    onClick={() => updateChip(cat)}
                  >
                    {cat}
                  </button>
                );
              }}
            </For>
          </div>

          <div class="tools flex items-center justify-between gap-3 flex-wrap my-5">
            <div class="count text-xs font-semibold text-brand-text" id="practice-count">
              {`${filteredTopics().length} Practice session${filteredTopics().length === 1 ? '' : 's'}`}
            </div>
            <div class="tools-r flex items-center gap-2.5 flex-wrap">
              <label class="search flex items-center gap-2 bg-brand-surface border border-brand-line rounded-lg px-2.5 h-8 text-xs text-brand-muted focus-within:border-brand-text/50">
                <Icon name="search" size={14} />
                <input
                  id="practice-search"
                  class="bg-transparent border-0 outline-none w-44 text-xs text-brand-text placeholder:text-brand-muted"
                  type="search"
                  placeholder="Search practice..."
                  value={searchQuery()}
                  aria-label="Search practice"
                  onInput={(e) => updateSearch(e.currentTarget.value)}
                />
              </label>
              <label class="sel flex items-center gap-1.5 bg-brand-surface border border-brand-line rounded-lg px-2.5 h-8 text-xs text-brand-muted">
                <span>Topic:</span>
                <select
                  id="practice-sel"
                  class="bg-transparent border-0 outline-none text-xs font-semibold text-brand-text cursor-pointer pr-1"
                  aria-label="Filter topic"
                  value={effectiveChip()}
                  onChange={(e) => updateChip(e.currentTarget.value)}
                >
                  <For each={availableTopics()}>
                    {(cat) => <option value={cat}>{cat}</option>}
                  </For>
                </select>
              </label>
            </div>
          </div>

          <div
            class="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-3.5"
            id="practice-grid"
          >
            <For
              each={filteredTopics()}
              fallback={
                <div class="empty col-span-full w-full p-10 text-center text-sm text-brand-muted bg-brand-surface border border-dashed border-brand-line rounded-xl my-2">
                  Nothing matches that search. Clear the search or pick another filter.
                </div>
              }
            >
              {(card) => {
                const totalQ = card.total_questions ?? 4;
                const answeredQ = card.answered_count ?? 0;
                const isCompleted =
                  Boolean(card.done) ||
                  card.status === 'completed' ||
                  (totalQ > 0 && answeredQ >= totalQ);
                const isInProgress = !isCompleted && answeredQ > 0;
                const stateLabel = isCompleted
                  ? 'COMPLETED'
                  : isInProgress
                  ? 'IN PROGRESS'
                  : 'PRACTICE';
                const btnLabel = isCompleted ? 'Review' : isInProgress ? 'Continue' : 'Start';
                const ic = card.icon || 'book';
                const percent = totalQ > 0 ? Math.round((answeredQ / totalQ) * 100) : 0;
                const category = card.topic || card.tool || 'Practice';
                const href = `#/quiz/${encodeURIComponent(card.id)}`;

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
                      {card.title}
                    </h3>
                    <Show when={isInProgress || isCompleted}>
                      <div class="bar h-1 bg-brand-line rounded-full mt-3 overflow-hidden">
                        <i
                          class="block h-full bg-emerald-500 transition-all duration-300"
                          style={{ width: `${percent}%` }}
                        />
                      </div>
                    </Show>
                    <div class="c-foot mt-auto pt-3.5 flex items-center justify-between text-xs text-brand-muted">
                      <span class="tool flex items-center gap-1.5">
                        <Icon name={ic} size={13} /> {category}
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
