/** The phone's page: the real mic and camera, one Start tap, and a screen for onlookers. */

import { createCamera } from '../camera/index.js';
import { createVoice } from '../voice/index.js';
import { VisitFlow, type FlowState, type Screen } from './flow.js';

const LABELS: Record<FlowState, string> = {
  off: 'Not started',
  starting: 'Starting',
  idle: 'Waiting for the next door',
  checking: 'Checking the door',
  duplicate: 'Visited before?',
  visit: 'Listening',
  analysing: 'Checking the visit',
  reading: 'Reading back',
  skipping: 'Skipping',
  ask_reason: 'Asking why',
  ask_head: "Asking the head's name",
  saving: 'Saving',
};

const byId = (id: string) => document.getElementById(id)!;

function render(screen: Screen): void {
  byId('state').textContent =
    screen.state === 'visit' && screen.allClear ? 'Ready to confirm' : LABELS[screen.state];
  byId('heard').textContent = screen.heard || '—';
  byId('said').textContent = screen.said || '—';
  byId('round').textContent = screen.round ? String(screen.round) : '—';
  byId('saved').textContent = screen.lastSave || '—';
}

const flow = new VisitFlow({
  voice: createVoice(),
  camera: createCamera(),
  fetch: window.fetch,
  onChange: render,
});

// The camera holds the screen on during a visit; the mic needs it between doors too.
async function keepScreenOn(): Promise<void> {
  if (document.visibilityState !== 'visible' || flow.screen.state === 'off') return;
  await navigator.wakeLock?.request('screen').catch(() => {});
}
document.addEventListener('visibilitychange', () => void keepScreenOn());

const button = byId('start') as HTMLButtonElement;
button.onclick = async () => {
  button.hidden = true;
  // First, so the engine can unlock audio while this still counts as a tap.
  const started = flow.startShift();
  void keepScreenOn();
  if (!(await started)) button.hidden = false;
};
button.disabled = false;
render(flow.screen);
