import { createSignal } from 'solid-js';
import { testMssqlConnection } from './api';
import type {
  HealthResponse,
  PracticeTopicCard,
  ProjectSummary,
  StudyPlanSummary,
} from './types';

export type Theme = 'light' | 'dark';
export type PlanFilter = 'all' | 'unsolved' | 'solved' | 'easy' | 'medium' | 'hard';
export type PlanSort =
  | 'default'
  | 'difficulty-asc'
  | 'difficulty-desc'
  | 'title-asc'
  | 'title-desc'
  | 'status';

export interface ToastPayload {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

const THEME_STORAGE_KEY = 'again_theme';
const SIDEBAR_STORAGE_KEY = 'again_sidebar_collapsed';
const PLAN_FILTER_KEY_PREFIX = 'again_plan_filter_';
const PLAN_SORT_KEY_PREFIX = 'again_plan_sort_';
const CODE_LANG_KEY = 'again_code_lang_chip';
const CODE_SEARCH_KEY = 'again_code_search';
const PRACTICE_TOPIC_KEY = 'again_practice_topic_chip';
const PRACTICE_SEARCH_KEY = 'again_practice_search';
const PROJECTS_DOMAIN_KEY = 'again_projects_domain_chip';
const PROJECTS_SEARCH_KEY = 'again_projects_search';
export const MSSQL_CONN_STORAGE_KEY = 'again_mssql_conn_str';

const VALID_PLAN_FILTERS: PlanFilter[] = ['all', 'unsolved', 'solved', 'easy', 'medium', 'hard'];
const VALID_PLAN_SORTS: PlanSort[] = [
  'default',
  'difficulty-asc',
  'difficulty-desc',
  'title-asc',
  'title-desc',
  'status',
];

function detectInitialTheme(): Theme {
  const stored = localStorage.getItem(THEME_STORAGE_KEY);
  if (stored === 'light' || stored === 'dark') {
    return stored;
  }
  if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

function detectInitialSidebarCollapsed(): boolean {
  return localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true';
}

function detectInitialMssqlConn(): string {
  try {
    return (localStorage.getItem(MSSQL_CONN_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

function applyThemeToDOM(nextTheme: Theme): void {
  document.documentElement.setAttribute('data-theme', nextTheme);
}

const initialTheme = detectInitialTheme();
applyThemeToDOM(initialTheme);

export const [theme, setThemeSignal] = createSignal<Theme>(initialTheme);
export const [sidebarCollapsed, setSidebarCollapsedSignal] = createSignal<boolean>(
  detectInitialSidebarCollapsed()
);
export const [activeRoute, setActiveRoute] = createSignal<string>('practice');
export const [routeParams, setRouteParams] = createSignal<Record<string, string>>({});
export const [backendConnected, setBackendConnected] = createSignal<boolean>(false);
export const [healthData, setHealthData] = createSignal<HealthResponse | null>(null);
export const [practiceTopics, setPracticeTopics] = createSignal<PracticeTopicCard[]>([]);
export const [studyPlans, setStudyPlans] = createSignal<StudyPlanSummary[]>([]);
export const [projectsList, setProjectsList] = createSignal<ProjectSummary[]>([]);
export const [settingsOpen, setSettingsOpen] = createSignal<boolean>(false);
export const [mssqlConnStr, setMssqlConnStrSignal] = createSignal<string>(detectInitialMssqlConn());
export const [mssqlConnected, setMssqlConnected] = createSignal<boolean | null>(null);
export const [toastState, setToastState] = createSignal<ToastPayload | null>(null);

export async function checkMssqlHealth(explicitConnStr?: string): Promise<boolean> {
  const conn = explicitConnStr !== undefined ? explicitConnStr.trim() : mssqlConnStr();
  setMssqlConnected(null);
  try {
    const res = await testMssqlConnection(conn || undefined);
    const connected = Boolean(res.connected);
    setMssqlConnected(connected);
    return connected;
  } catch {
    setMssqlConnected(false);
    return false;
  }
}

let toastTimeout: number | undefined;

export function showToast(message: string, actionLabel?: string, onAction?: () => void): void {
  setToastState({ message, actionLabel, onAction });
  if (toastTimeout !== undefined) {
    clearTimeout(toastTimeout);
  }
  toastTimeout = window.setTimeout(() => {
    setToastState(null);
  }, 4200);
}

export function dismissToast(): void {
  if (toastTimeout !== undefined) {
    clearTimeout(toastTimeout);
    toastTimeout = undefined;
  }
  setToastState(null);
}

export function openSettingsModal(): void {
  setSettingsOpen(true);
}

export function closeSettingsModal(): void {
  setSettingsOpen(false);
}

export function setTheme(nextTheme: Theme): void {
  localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
  applyThemeToDOM(nextTheme);
  setThemeSignal(nextTheme);
}

export function toggleTheme(): void {
  setTheme(theme() === 'dark' ? 'light' : 'dark');
}

export function setSidebarCollapsed(collapsed: boolean): void {
  localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? 'true' : 'false');
  setSidebarCollapsedSignal(collapsed);
}

export function toggleSidebar(): void {
  setSidebarCollapsed(!sidebarCollapsed());
}

export function setRoute(name: string, params: Record<string, string>): void {
  setActiveRoute(name);
  setRouteParams(params);
}

export function getStoredMssqlConnectionString(): string {
  return mssqlConnStr();
}

export function setStoredMssqlConnectionString(value: string): void {
  const trimmed = value.trim();
  try {
    if (trimmed) {
      localStorage.setItem(MSSQL_CONN_STORAGE_KEY, trimmed);
    } else {
      localStorage.removeItem(MSSQL_CONN_STORAGE_KEY);
    }
  } catch {
    // ignore storage quota errors
  }
  setMssqlConnStrSignal(trimmed);
}

export function getPlanFilter(planId: string): PlanFilter {
  const val = localStorage.getItem(`${PLAN_FILTER_KEY_PREFIX}${planId}`);
  return val && VALID_PLAN_FILTERS.includes(val as PlanFilter) ? (val as PlanFilter) : 'all';
}

export function setPlanFilter(planId: string, filter: PlanFilter): void {
  localStorage.setItem(`${PLAN_FILTER_KEY_PREFIX}${planId}`, filter);
}

export function getPlanSort(planId: string): PlanSort {
  const val = localStorage.getItem(`${PLAN_SORT_KEY_PREFIX}${planId}`);
  return val && VALID_PLAN_SORTS.includes(val as PlanSort) ? (val as PlanSort) : 'default';
}

export function setPlanSort(planId: string, sort: PlanSort): void {
  localStorage.setItem(`${PLAN_SORT_KEY_PREFIX}${planId}`, sort);
}

export function getCodeCatalogFilter(): { language: string; search: string } {
  return {
    language: localStorage.getItem(CODE_LANG_KEY) || 'All',
    search: localStorage.getItem(CODE_SEARCH_KEY) || '',
  };
}

export function setCodeCatalogFilter(language: string, search: string): void {
  localStorage.setItem(CODE_LANG_KEY, language);
  localStorage.setItem(CODE_SEARCH_KEY, search);
}

export function getPracticeCatalogFilter(): { topic: string; search: string } {
  return {
    topic: localStorage.getItem(PRACTICE_TOPIC_KEY) || 'All',
    search: localStorage.getItem(PRACTICE_SEARCH_KEY) || '',
  };
}

export function setPracticeCatalogFilter(topic: string, search: string): void {
  localStorage.setItem(PRACTICE_TOPIC_KEY, topic);
  localStorage.setItem(PRACTICE_SEARCH_KEY, search);
}

export function getProjectsCatalogFilter(): { domain: string; search: string } {
  return {
    domain: localStorage.getItem(PROJECTS_DOMAIN_KEY) || 'All',
    search: localStorage.getItem(PROJECTS_SEARCH_KEY) || '',
  };
}

export function setProjectsCatalogFilter(domain: string, search: string): void {
  localStorage.setItem(PROJECTS_DOMAIN_KEY, domain);
  localStorage.setItem(PROJECTS_SEARCH_KEY, search);
}
