/** The phone's page: the real mic and camera, one Start tap, and a screen for onlookers. */
import { createCamera } from '../camera/index.js';
import { createFields } from '../evidence/fields.js';
import { buildPayload } from '../evidence/payload.js';
import { MicRecorder } from '../evidence/recorder.js';
import { saveRun } from '../evidence/save.js';
import { DEFAULT_AUDIO, micConstraints, preferredMic } from '../voice/browser.js';
import { createVoice } from '../voice/index.js';
import { SOUNDS_OFF, applySoundsParam, effectiveSounds, fetchSounds, phoneStore, } from '../voice/sounds.js';
import { VisitFlow } from './flow.js';
const LABELS = {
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
const byId = (id) => document.getElementById(id);
function render(screen) {
    byId('state').textContent =
        screen.state === 'visit' && screen.allClear ? 'Ready to confirm' : LABELS[screen.state];
    byId('heard').textContent = screen.heard || '—';
    // The backup for the earphone: a line the phone could not say is marked, after its tone.
    const said = byId('said');
    said.textContent = screen.said || '—';
    said.classList.toggle('unheard', screen.saidHeard === false);
    byId('said-note').hidden = screen.saidHeard !== false;
    byId('round').textContent = screen.round ? String(screen.round) : '—';
    byId('saved').textContent = screen.lastSave || '—';
}
// Off unless opened as /?log or /?log=D1: it uploads photos, voices and words of real households.
function testLog() {
    const params = new URLSearchParams(location.search);
    const testId = params.get('log')?.trim().slice(0, 20);
    if (testId === undefined)
        return undefined;
    const fields = createFields(byId('who'), { testId });
    byId('testid').textContent = testId || 'none';
    byId('log').hidden = false;
    // A second mic stream; ?record=0 turns it off if it disturbs the voice engine.
    const record = params.get('record') !== '0';
    const recorder = new MicRecorder();
    const sameMic = async () => micConstraints(DEFAULT_AUDIO, preferredMic(await navigator.mediaDevices.enumerateDevices()));
    return {
        start: () => void (record && recorder.start(sameMic)),
        dropped: () => void (record && recorder.stop()),
        filed(log) {
            // Stopped before any await, so the next door gets its own recording.
            const stopped = record ? recorder.stop() : Promise.resolve(null);
            const who = fields.read();
            const { doorwayFrame, frames, transcript, outcome, ...details } = log;
            const summary = [
                outcome,
                `${log.rounds} rounds`,
                `${log.result?.individuals.length ?? 0} people`,
                `${frames.length} photos`,
            ].join(', ');
            void stopped.then((recording) => saveRun(buildPayload({
                kind: 'visit',
                who,
                summary,
                transcript,
                photos: [doorwayFrame, ...frames],
                audio: recording?.audio,
                details: { ...details, ...(recording?.problem ? { audio: recording.problem } : {}) },
            }), byId('runs')));
        },
    };
}
// Earphone sounds (#445): the campaign turns them on; ?sounds=off or ?sounds=on
// (kept on this phone, as is the switch on /voice/voice-test.html) can turn them
// off here. Spoken lines only until the server has answered, or if it cannot.
const phoneSounds = applySoundsParam(location.search, phoneStore());
let sounds = SOUNDS_OFF;
void fetchSounds((url, init) => window.fetch(url, init)).then((campaign) => {
    if (campaign)
        sounds = effectiveSounds(campaign, phoneSounds);
});
const flow = new VisitFlow({
    voice: createVoice(),
    camera: createCamera(),
    fetch: window.fetch,
    onChange: render,
    log: testLog(),
    sounds: () => sounds,
});
// The camera holds the screen on during a visit; the mic needs it between doors too.
// A locked screen stops speech on some phones, and Android can release the lock
// without hiding the page (battery saver), so it is asked for again when released.
let screenLock;
async function keepScreenOn() {
    if (document.visibilityState !== 'visible' || flow.screen.state === 'off')
        return;
    if (screenLock && !screenLock.released)
        return;
    screenLock = await navigator.wakeLock?.request('screen').catch(() => undefined);
    screenLock?.addEventListener('release', () => setTimeout(() => void keepScreenOn(), 1000));
}
document.addEventListener('visibilitychange', () => void keepScreenOn());
const button = byId('start');
button.onclick = async () => {
    button.hidden = true;
    // First, so the engine can unlock audio while this still counts as a tap.
    const started = flow.startShift();
    void keepScreenOn();
    if (!(await started))
        button.hidden = false;
};
button.disabled = false;
render(flow.screen);
