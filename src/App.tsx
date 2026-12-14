import { Match, Switch } from 'solid-js';
import { SettingsModal } from './components/SettingsModal';
import { Toast } from './components/Toast';
import { activeRoute, routeParams } from './state';
import { ActivityView, DashboardView, NotFoundView, ResourcesView } from './views/AuxViews';
import { CodeCatalog } from './views/CodeCatalog';
import { PlanView } from './views/PlanView';
import { PracticeCatalog } from './views/PracticeCatalog';
import { ProblemView } from './views/ProblemView';
import { ProjectsCatalog } from './views/ProjectsCatalog';
import { ProjectView } from './views/ProjectView';
import { QuizView } from './views/QuizView';

export function App() {
  return (
    <>
      <Switch fallback={<NotFoundView />}>
        <Match when={activeRoute() === 'practice'}>
          <PracticeCatalog />
        </Match>
        <Match when={activeRoute() === 'quiz' && routeParams().id}>
          {(id) => <QuizView topicId={id()} />}
        </Match>
        <Match when={activeRoute() === 'quiz'}>
          <PracticeCatalog />
        </Match>
        <Match when={activeRoute() === 'code'}>
          <CodeCatalog />
        </Match>
        <Match when={activeRoute() === 'plan' && routeParams().id}>
          {(id) => <PlanView planId={id()} />}
        </Match>
        <Match when={activeRoute() === 'plan'}>
          <CodeCatalog />
        </Match>
        <Match when={activeRoute() === 'problem' && routeParams().id}>
          {(id) => <ProblemView problemId={id()} />}
        </Match>
        <Match when={activeRoute() === 'problem'}>
          <CodeCatalog />
        </Match>
        <Match when={activeRoute() === 'projects'}>
          <ProjectsCatalog />
        </Match>
        <Match when={activeRoute() === 'project' && routeParams().id}>
          {(id) => <ProjectView projectId={id()} />}
        </Match>
        <Match when={activeRoute() === 'project'}>
          <ProjectsCatalog />
        </Match>
        <Match when={activeRoute() === 'dashboard'}>
          <DashboardView />
        </Match>
        <Match when={activeRoute() === 'activity'}>
          <ActivityView />
        </Match>
        <Match when={activeRoute() === 'resources'}>
          <ResourcesView />
        </Match>
      </Switch>

      <SettingsModal />
      <Toast />
    </>
  );
}
