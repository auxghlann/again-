import './style.css';
import { render } from '@solidjs/web';
import { getHealth } from './api';
import { App } from './App';
import { initRouter } from './router';
import { setBackendConnected, setHealthData } from './state';

export async function checkBackendConnectivity(): Promise<void> {
  try {
    const res = await getHealth();
    const isHealthy = res.status === 'healthy' || res.status === 'ok';
    setBackendConnected(isHealthy);
    setHealthData(res);
  } catch {
    setBackendConnected(false);
    setHealthData(null);
  }
}

initRouter();
void checkBackendConnectivity();

const appRoot = document.getElementById('app');
if (appRoot) {
  render(() => <App />, appRoot);
}
