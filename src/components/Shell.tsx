import { createMemo, For, Show, type ParentProps } from 'solid-js';
import { navigate } from '../router';
import { openSettingsModal, sidebarCollapsed, toggleSidebar } from '../state';
import type { BreadcrumbInput } from '../types';
import { Icon } from './Icon';

export interface ShellProps extends ParentProps {
  activeNav: string;
  crumbs: BreadcrumbInput[];
  isWorkbench?: boolean;
}

interface NavItemDef {
  href: string;
  key: string;
  iconName: string;
  label: string;
}

function SidebarNavLink(props: { item: NavItemDef; activeNav: string }) {
  const isCurrent = createMemo(() => props.activeNav === props.item.key);
  return (
    <a
      href={props.item.href}
      data-nav={props.item.key}
      title={props.item.label}
      aria-current={isCurrent() ? 'page' : undefined}
      onClick={(e) => {
        e.preventDefault();
        navigate(props.item.href);
      }}
      class={[
        'group flex items-center my-0.5 rounded-md text-sm font-medium transition-colors duration-150',
        {
          'justify-center p-2': sidebarCollapsed(),
          'gap-3 px-2.5 py-2': !sidebarCollapsed(),
          'on bg-white/10 text-white [&>svg]:text-emerald-400': isCurrent(),
          'text-[#a8b8ce] hover:bg-white/[0.06] hover:text-white [&>svg]:hover:text-emerald-400':
            !isCurrent(),
        },
      ]}
    >
      <Icon name={props.item.iconName} size={17} />
      <Show when={!sidebarCollapsed()}>
        <span class="max-[900px]:hidden truncate">{props.item.label}</span>
      </Show>
    </a>
  );
}

export function Shell(props: ShellProps) {
  const isWorkbench = createMemo(() => Boolean(props.isWorkbench));

  return (
    <div
      class={[
        'app w-full min-w-0 grid transition-[grid-template-columns] duration-200 ease-in-out',
        {
          'pm h-screen max-h-screen overflow-hidden': isWorkbench(),
          'h-full min-h-screen': !isWorkbench(),
          'grid-cols-[64px_minmax(0,1fr)]': sidebarCollapsed(),
          'grid-cols-[224px_minmax(0,1fr)] max-[900px]:grid-cols-[64px_minmax(0,1fr)]':
            !sidebarCollapsed(),
        },
      ]}
    >
      <aside
        class={[
          'side bg-[#05192d] text-[#c9d3e4] flex flex-col min-h-0 select-none border-r border-white/10 shrink-0 transition-all duration-200',
          { 'p-2': sidebarCollapsed(), 'p-4': !sidebarCollapsed() },
        ]}
      >
        <div
          class={[
            'brand flex items-center pt-0.5 pb-4 tracking-tight border-b border-[#1b2740]/40 mb-2',
            {
              'justify-center flex-col gap-3': sidebarCollapsed(),
              'justify-between': !sidebarCollapsed(),
            },
          ]}
        >
          <div
            class={[
              'flex items-center gap-2 font-bold text-lg text-white',
              { 'px-0': sidebarCollapsed(), 'px-1': !sidebarCollapsed() },
            ]}
          >
            <img
              src="/again-icon.png"
              alt="again!"
              class="w-6 h-6 object-contain shrink-0 select-none"
            />
            <Show when={!sidebarCollapsed()}>
              <span class="max-[900px]:hidden font-mono tracking-tight">again!</span>
            </Show>
          </div>
          <button
            type="button"
            id="sidebar-collapse-btn"
            class="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-[#7e8ca6] hover:text-white hover:bg-white/10 transition-colors shrink-0 cursor-pointer"
            title={sidebarCollapsed() ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={sidebarCollapsed() ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={() => toggleSidebar()}
          >
            <Icon name={sidebarCollapsed() ? 'panelLeftOpen' : 'panelLeftClose'} size={16} />
          </button>
        </div>

        <nav class="nav flex flex-col gap-0.5" aria-label="Main Navigation">
          <SidebarNavLink
            item={{ href: '#/dashboard', key: 'dashboard', iconName: 'dashboard', label: 'Dashboard' }}
            activeNav={props.activeNav}
          />
          <SidebarNavLink
            item={{ href: '#/activity', key: 'activity', iconName: 'activity', label: 'My Activity' }}
            activeNav={props.activeNav}
          />

          <Show
            when={!sidebarCollapsed()}
            fallback={<div class="h-2" />}
          >
            <div class="grp text-[10px] font-semibold tracking-wider text-[#6c7b95] px-2.5 pt-4 pb-1 uppercase max-[900px]:hidden">
              LEARN
            </div>
          </Show>
          <SidebarNavLink
            item={{ href: '#/resources', key: 'resources', iconName: 'courses', label: 'Resources' }}
            activeNav={props.activeNav}
          />
          <SidebarNavLink
            item={{ href: '#/practice', key: 'practice', iconName: 'practice', label: 'Practice' }}
            activeNav={props.activeNav}
          />

          <Show
            when={!sidebarCollapsed()}
            fallback={<div class="h-2" />}
          >
            <div class="grp text-[10px] font-semibold tracking-wider text-[#6c7b95] px-2.5 pt-4 pb-1 uppercase max-[900px]:hidden">
              APPLY
            </div>
          </Show>
          <SidebarNavLink
            item={{ href: '#/code', key: 'code', iconName: 'code', label: 'Code' }}
            activeNav={props.activeNav}
          />
          <SidebarNavLink
            item={{ href: '#/projects', key: 'projects', iconName: 'box', label: 'Projects' }}
            activeNav={props.activeNav}
          />
        </nav>

        <div class="me mt-auto flex flex-col gap-2 pt-3 pb-0.5 border-t border-[#1b2740]/60">
          <div
            class={[
              'flex items-center',
              {
                'flex-col gap-2': sidebarCollapsed(),
                'gap-2.5 px-1': !sidebarCollapsed(),
              },
            ]}
          >
            <div
              class="av w-8 h-8 rounded-full bg-[#1b2a45] text-white font-semibold text-xs flex items-center justify-center shrink-0"
              title="Khester"
            >
              KM
            </div>
            <Show when={!sidebarCollapsed()}>
              <div class="max-[900px]:hidden min-w-0">
                <b class="block text-xs text-white leading-tight truncate">Khester</b>
                <small class="text-[11px] text-[#6c7b95] block truncate">Localhost Mode</small>
              </div>
            </Show>
            <button
              type="button"
              id="gear-btn"
              class={[
                'gear-btn p-2 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-[#7e8ca6] hover:text-white hover:bg-white/10 transition-colors cursor-pointer',
                { 'ml-auto': !sidebarCollapsed() },
              ]}
              title="Settings"
              aria-label="Settings"
              onClick={() => openSettingsModal()}
            >
              <Icon name="gear" size={16} />
            </button>
          </div>
        </div>
      </aside>

      <main
        class={[
          'main w-full min-w-0 flex-1 flex flex-col min-h-0 bg-brand-bg text-brand-text',
          {
            'h-screen max-h-screen overflow-hidden': isWorkbench(),
            'overflow-y-auto': !isWorkbench(),
          },
        ]}
      >
        <Show when={!isWorkbench()}>
          <header class="topbar w-full h-12 flex-none flex items-center px-6 bg-brand-surface border-b border-brand-line text-xs text-brand-muted shrink-0">
            <nav aria-label="Breadcrumbs" class="w-full flex items-center min-w-0">
              <ol class="flex items-center gap-2 list-none p-0 m-0 min-w-0 truncate">
                <For each={props.crumbs}>
                  {(crumb, idx) => {
                    const label = typeof crumb === 'string' ? crumb : crumb.label;
                    const resolvedHref = typeof crumb === 'object' ? crumb.href : undefined;
                    const isLast = () => idx() === props.crumbs.length - 1;

                    return (
                      <Show
                        when={!isLast()}
                        fallback={
                          <li class="flex items-center min-w-0">
                            <b class="text-brand-text font-semibold truncate" aria-current="page">
                              {label}
                            </b>
                          </li>
                        }
                      >
                        <li class="flex items-center gap-2 min-w-0">
                          <Show
                            when={resolvedHref}
                            fallback={
                              <span class="hover:text-brand-text transition-colors truncate">
                                {label}
                              </span>
                            }
                          >
                            {(href) => (
                              <a
                                href={href()}
                                class="crumb-link hover:text-brand-text hover:underline transition-colors focus:outline-hidden focus-visible:ring-1 focus-visible:ring-emerald-500 rounded px-0.5 truncate"
                                data-nav-crumb=""
                                onClick={(e) => {
                                  e.preventDefault();
                                  navigate(href());
                                }}
                              >
                                {label}
                              </a>
                            )}
                          </Show>
                          <span class="text-brand-muted/40 select-none shrink-0" aria-hidden="true">
                            /
                          </span>
                        </li>
                      </Show>
                    );
                  }}
                </For>
              </ol>
            </nav>
          </header>
        </Show>

        <div
          class={[
            'w-full flex-1',
            { 'min-h-0 h-full flex flex-col overflow-hidden': isWorkbench() },
          ]}
        >
          {props.children}
        </div>
      </main>
    </div>
  );
}
