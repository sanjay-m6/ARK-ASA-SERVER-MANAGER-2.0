import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

interface StartupSnapshot {
  stage: string;
  message: string;
  completed: number;
  total: number;
  percent: number | null;
  state: 'initializing' | 'ready' | 'error';
  error: string | null;
  mainReady: boolean;
  complete: boolean;
  version: string;
}

const cardEl = document.getElementById('splash-root') as HTMLElement;
const contentEl = document.getElementById('splash-content') as HTMLElement;
const statusEl = document.getElementById('splash-status') as HTMLElement;
const progressEl = document.getElementById('splash-progress') as HTMLProgressElement;
const versionEl = document.getElementById('splash-version') as HTMLElement;
const percentEl = document.getElementById('splash-percent') as HTMLElement;
const errorSectionEl = document.getElementById('splash-error') as HTMLElement;
const errorDescEl = document.getElementById('splash-error-desc') as HTMLElement;
const retryBtn = document.getElementById('btn-retry') as HTMLButtonElement;
const logsBtn = document.getElementById('btn-logs') as HTMLButtonElement;
const exitBtn = document.getElementById('btn-exit') as HTMLButtonElement;

let unlistenState: UnlistenFn | null = null;
let exitTriggered = false;
let stallTimer: number | null = null;
let exitTimer: number | null = null;

function clearTimers(): void {
  if (stallTimer !== null) {
    window.clearTimeout(stallTimer);
    stallTimer = null;
  }
  if (exitTimer !== null) {
    window.clearTimeout(exitTimer);
    exitTimer = null;
  }
}

function cleanupListeners(): void {
  clearTimers();
  if (unlistenState) {
    unlistenState();
    unlistenState = null;
  }
}

function triggerExitTransition(): void {
  if (exitTriggered) return;
  exitTriggered = true;
  clearTimers();

  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finish = () => {
    cleanupListeners();
    void invoke('finish_splash_transition').catch(() => {});
  };

  if (prefersReduced) {
    finish();
    return;
  }

  // Brief moment for "Ready" + 100% fill before smooth 180ms fade-out.
  cardEl.classList.add('is-exiting');
  const activeAnims = cardEl.getAnimations ? cardEl.getAnimations() : [];
  if (activeAnims.length === 0) {
    exitTimer = window.setTimeout(finish, 180);
    return;
  }
  exitTimer = window.setTimeout(finish, 200);
}

function renderSnapshot(snap: StartupSnapshot): void {
  if (!snap) return;

  if (snap.version) {
    versionEl.textContent = `v${snap.version.replace(/^v/i, '')}`;
  }

  if (snap.state === 'error') {
    clearTimers();
    contentEl.hidden = true;
    errorSectionEl.hidden = false;
    errorDescEl.textContent =
      snap.error || 'A critical initialization error occurred. Check startup logs for details.';
    return;
  }

  contentEl.hidden = false;
  errorSectionEl.hidden = true;
  statusEl.textContent = snap.message || 'Initializing application...';

  if (typeof snap.percent === 'number' && Number.isFinite(snap.percent)) {
    const pct = Math.max(0, Math.min(100, Math.round(snap.percent)));
    progressEl.value = pct;
    percentEl.textContent = `${pct}%`;
    percentEl.hidden = false;
  } else {
    progressEl.removeAttribute('value');
    percentEl.hidden = true;
  }

  if (snap.state === 'ready' && snap.mainReady) {
    triggerExitTransition();
  }
}

retryBtn.addEventListener('click', () => {
  exitTriggered = false;
  cardEl.classList.remove('is-exiting');
  contentEl.hidden = false;
  errorSectionEl.hidden = true;
  statusEl.textContent = 'Retrying startup...';
  progressEl.removeAttribute('value');
  percentEl.hidden = true;
  void invoke('retry_startup').catch((err) => {
    contentEl.hidden = true;
    errorSectionEl.hidden = false;
    errorDescEl.textContent = String(err);
  });
});

logsBtn.addEventListener('click', () => {
  void invoke('open_startup_logs').catch(() => {});
});

exitBtn.addEventListener('click', () => {
  cleanupListeners();
  void invoke('exit_startup').catch(() => {});
});

window.addEventListener('beforeunload', cleanupListeners);

async function bootSplash(): Promise<void> {
  // Attach event listener before reading snapshot so no transition is missed.
  try {
    unlistenState = await listen<StartupSnapshot>('startup-state-changed', (event) => {
      renderSnapshot(event.payload);
    });
  } catch {
    // Non-fatal in preview environments outside Tauri.
  }

  try {
    const initial = await invoke<StartupSnapshot>('get_startup_state');
    renderSnapshot(initial);
  } catch {
    statusEl.textContent = 'Initializing application...';
  }

  stallTimer = window.setTimeout(() => {
    if (!exitTriggered && errorSectionEl.hidden) {
      statusEl.textContent = 'Still preparing services — this is taking longer than expected...';
    }
  }, 10000);
}

void bootSplash();
