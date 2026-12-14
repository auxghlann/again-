import { createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import { getProjects } from '../api';
import { Icon } from '../components/Icon';
import { Shell } from '../components/Shell';
import {
  getProjectsCatalogFilter,
  projectsList,
  setProjectsCatalogFilter,
  setProjectsList,
} from '../state';
import { CatalogSkeleton, getAvailableCategories } from './CatalogSkeleton';

function difficultyTextClass(diff: string): string {
  const lower = diff.toLowerCase();
  if (lower === 'easy') return 'text-emerald-700 dark:text-emerald-400';
  if (lower === 'hard') return 'text-rose-700 dark:text-rose-400';
  return 'text-amber-700 dark:text-amber-400';
}

export function ProjectsCatalog() {
  const initialFilter = getProjectsCatalogFilter();
  const [activeDomain, setActiveDomain] = createSignal<string>(initialFilter.domain);
  const [searchQuery, setSearchQuery] = createSignal<string>(initialFilter.search);
  const [difficultyFilter, setDifficultyFilter] = createSignal<string>('All');
  const [loading, setLoading] = createSignal<boolean>(false);

  onSettled(() => {
    let cancelled = false;
    if (projectsList().length === 0) {
      setLoading(true);
    }
    getProjects()
      .then((items) => {
        if (!cancelled) {
          setProjectsList(items);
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

  const availableDomains = createMemo(() =>
    getAvailableCategories(projectsList(), (p) => p.domain || '')
  );

  const effectiveDomain = createMemo(() => {
    const avail = availableDomains();
    const cur = activeDomain();
    return avail.includes(cur) ? cur : 'All';
  });

  const filteredProjects = createMemo(() => {
    const q = searchQuery().trim().toLowerCase();
    const dom = effectiveDomain();
    const diff = difficultyFilter();
    return projectsList().filter((p) => {
      const matchesDomain = dom === 'All' || p.domain.toLowerCase() === dom.toLowerCase();
      const matchesDiff = diff === 'All' || p.difficulty.toLowerCase() === diff.toLowerCase();
      const matchesSearch =
        !q ||
        p.title.toLowerCase().includes(q) ||
        p.subtitle.toLowerCase().includes(q) ||
        p.domain.toLowerCase().includes(q) ||
        (p.tags || []).some((t) => t.toLowerCase().includes(q));
      return matchesDomain && matchesDiff && matchesSearch;
    });
  });

  function updateDomain(next: string): void {
    setActiveDomain(next);
    setProjectsCatalogFilter(next, searchQuery());
  }

  function updateSearch(next: string): void {
    setSearchQuery(next);
    setProjectsCatalogFilter(effectiveDomain(), next);
  }

  return (
    <Shell activeNav="projects" crumbs={[{ label: 'Apply' }, { label: 'Projects' }]}>
      <Show
        when={!loading() || projectsList().length > 0}
        fallback={<CatalogSkeleton showProgressBars={false} />}
      >
        <div class="page p-6 w-full">
          <div class="mb-5">
            <h1 class="text-xl font-bold tracking-tight text-brand-text">Real-World Projects</h1>
            <p class="text-xs text-brand-muted mt-1">
              Build end-to-end multi-step SQL pipelines with full DDL and DML control.
            </p>
          </div>

          <div
            class="chips flex flex-wrap gap-5 border-b border-brand-line"
            id="projects-chips"
          >
            <For each={availableDomains()}>
              {(dom) => {
                const isActive = () => dom === effectiveDomain();
                return (
                  <button
                    type="button"
                    data-chip={dom}
                    class={[
                      'chip pb-2.5 text-xs font-medium border-b-2 -mb-px transition-colors cursor-pointer',
                      {
                        'on border-brand-text text-brand-text font-semibold': isActive(),
                        'border-transparent text-brand-muted hover:text-brand-text': !isActive(),
                      },
                    ]}
                    onClick={() => updateDomain(dom)}
                  >
                    {dom}
                  </button>
                );
              }}
            </For>
          </div>

          <div class="tools flex items-center justify-between gap-3 flex-wrap my-5">
            <div class="count text-xs font-semibold text-brand-text" id="projects-count">
              {`${filteredProjects().length} Project${filteredProjects().length === 1 ? '' : 's'}`}
            </div>
            <div class="tools-r flex items-center gap-2.5 flex-wrap">
              <label class="search flex items-center gap-2 bg-brand-surface border border-brand-line rounded-md px-2.5 h-8 text-xs text-brand-muted focus-within:border-brand-text/50">
                <Icon name="search" size={14} />
                <input
                  id="projects-search"
                  class="bg-transparent border-0 outline-none w-48 text-xs text-brand-text placeholder:text-brand-muted"
                  type="search"
                  placeholder="Search projects..."
                  value={searchQuery()}
                  aria-label="Search projects"
                  onInput={(e) => updateSearch(e.currentTarget.value)}
                />
              </label>
              <label class="sel flex items-center gap-1.5 bg-brand-surface border border-brand-line rounded-md px-2.5 h-8 text-xs text-brand-muted">
                <span>Difficulty:</span>
                <select
                  id="projects-diff-sel"
                  class="bg-transparent border-0 outline-none text-xs font-semibold text-brand-text cursor-pointer pr-1"
                  aria-label="Filter difficulty"
                  value={difficultyFilter()}
                  onChange={(e) => setDifficultyFilter(e.currentTarget.value)}
                >
                  <option value="All">All</option>
                  <option value="Easy">Easy</option>
                  <option value="Medium">Medium</option>
                  <option value="Hard">Hard</option>
                </select>
              </label>
            </div>
          </div>

          <div
            class="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4"
            id="projects-grid"
          >
            <For
              each={filteredProjects()}
              fallback={
                <div class="empty col-span-full w-full p-10 text-center text-sm text-brand-muted bg-brand-surface border border-dashed border-brand-line rounded-lg my-2">
                  No projects match your current filters. Clear the search or pick another domain.
                </div>
              }
            >
              {(project) => {
                const href = `#/projects/${encodeURIComponent(project.id)}`;
                const isSolved = project.solved;
                const hasAttempts = !isSolved && project.submission_count > 0;
                const stateLabel = isSolved
                  ? 'COMPLETED'
                  : hasAttempts
                  ? 'IN PROGRESS'
                  : project.domain.toUpperCase();
                const btnLabel = isSolved ? 'Review' : hasAttempts ? 'Continue' : 'Start';

                return (
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-project-card={project.id}
                    class={[
                      'card flex flex-col bg-brand-surface border rounded-lg p-5 min-h-[160px] transition-colors',
                      {
                        'border-brand-text': hasAttempts,
                        'border-brand-line hover:border-brand-muted/70': !hasAttempts,
                      },
                    ]}
                  >
                    <div class="flex items-center justify-between gap-2 text-[11px]">
                      <span
                        class={[
                          'font-semibold tracking-wider uppercase',
                          {
                            'text-emerald-700 dark:text-emerald-400': isSolved || hasAttempts,
                            'text-brand-muted': !isSolved && !hasAttempts,
                          },
                        ]}
                      >
                        {stateLabel}
                      </span>
                      <span class={`font-medium ${difficultyTextClass(project.difficulty)}`}>
                        {project.difficulty}
                      </span>
                    </div>

                    <h3 class="mt-2 font-bold text-[15px] leading-snug tracking-tight text-brand-text">
                      {project.title}
                    </h3>
                    <p class="mt-1.5 text-xs text-brand-muted leading-relaxed line-clamp-2">
                      {project.subtitle}
                    </p>

                    <div class="c-foot mt-auto pt-4 flex items-center justify-between text-xs text-brand-muted">
                      <span class="tool flex items-center gap-1.5">
                        <Icon name="db" size={13} />
                        {`SQL \u00b7 ${project.total_steps} steps`}
                      </span>
                      <span
                        class={[
                          'btn inline-flex items-center justify-center text-xs font-semibold px-3 py-1 rounded-md border transition-colors',
                          {
                            'bg-brand-text text-brand-surface border-brand-text': hasAttempts,
                            'bg-brand-surface border-brand-line text-brand-text hover:bg-brand-surface2':
                              !hasAttempts,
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
