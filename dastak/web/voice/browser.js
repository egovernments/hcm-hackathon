import { SAMPLE_RATE } from './scribe.js';
import { ATTEMPTS, sayWatched } from './speaker.js';
import { NOTE_GAP_S, SOUND_SHAPES, soundMs } from './sounds.js';
import { FALLBACK_LANG, VoiceChooser, describeChoice, fetchSpeechLang, loadedVoices, voiceName, } from './voices.js';
export const DEFAULT_AUDIO = {
    noiseSuppression: true,
    echoCancellation: true,
    autoGainControl: true,
};
/** Audio only: the camera opens its own video-only stream. */
export function micConstraints(audio, deviceId) {
    return {
        video: false,
        audio: { ...audio, channelCount: 1, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) },
    };
}
/**
 * The wired earphone's mic, if one is plugged in. Android Chrome labels the
 * phone's own earpiece "Headset earpiece", so that is excluded by name.
 */
export function preferredMic(devices) {
    const inputs = devices.filter((device) => device.kind === 'audioinput' &&
        !['default', 'communications'].includes(device.deviceId) &&
        !/bluetooth|earpiece|speaker/i.test(device.label));
    const found = inputs.find((device) => /wired|usb/i.test(device.label)) ??
        inputs.find((device) => /headset|headphone|earphone|external/i.test(device.label));
    return found?.deviceId;
}
/** Sentence by sentence: Chrome cuts off long utterances. */
export const sentences = (text) => (text.match(/[^.!?]+(?:[.!?]+(?!\s|$)[^.!?]*)*[.!?]*/g) ?? []).map((s) => s.trim()).filter(Boolean);
/** Plays notes one after another on `ctx`, with ramps to avoid clicks. */
function playNotes(ctx, notes, wave, peak) {
    let at = ctx.currentTime;
    for (const [hz, seconds] of notes) {
        const oscillator = ctx.createOscillator();
        const gain = ctx.createGain();
        oscillator.type = wave;
        oscillator.frequency.value = hz;
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(peak, at + 0.01);
        gain.gain.linearRampToValueAtTime(0, at + seconds);
        oscillator.connect(gain).connect(ctx.destination);
        oscillator.start(at);
        oscillator.stop(at + seconds);
        at += seconds + NOTE_GAP_S;
    }
}
const TONES = {
    start: [[660, 0.12], [990, 0.12]],
    briefing_done: [[520, 0.3]],
    saved: [[660, 0.09], [880, 0.09], [1320, 0.2]],
    // Falling and low: a line was not spoken; read it on the screen.
    unheard: [[440, 0.15], [330, 0.25]],
};
/** Ten seconds of silence. Chrome only gives media keys to a page playing audio. */
function silentWav() {
    const rate = 8000;
    const samples = rate * 10;
    const header = new DataView(new ArrayBuffer(44));
    const text = (at, value) => [...value].forEach((char, i) => header.setUint8(at + i, char.charCodeAt(0)));
    text(0, 'RIFF');
    header.setUint32(4, 36 + samples, true);
    text(8, 'WAVEfmt ');
    header.setUint32(16, 16, true);
    header.setUint16(20, 1, true); // PCM
    header.setUint16(22, 1, true); // mono
    header.setUint32(24, rate, true);
    header.setUint32(28, rate, true);
    header.setUint16(32, 1, true);
    header.setUint16(34, 8, true);
    text(36, 'data');
    header.setUint32(40, samples, true);
    return new Blob([header.buffer, new Uint8Array(samples).fill(128)], { type: 'audio/wav' });
}
async function fetchToken() {
    const response = await fetch('/api/voice/token', {
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
    });
    const body = (await response.json().catch(() => ({})));
    if (!response.ok || !body.token) {
        throw Object.assign(new Error(body.error ?? `HTTP ${response.status}`), {
            status: response.status,
        });
    }
    return { token: body.token, keyTerms: body.keyTerms ?? [] };
}
function openSocket(url, handlers) {
    const socket = new WebSocket(url);
    // A dead mobile link can take minutes to close by itself.
    const offline = () => handlers.closed();
    window.addEventListener('offline', offline);
    socket.onmessage = (event) => handlers.message(String(event.data));
    socket.onclose = (event) => handlers.closed(event.code);
    return {
        send(data) {
            if (socket.readyState === WebSocket.OPEN)
                socket.send(data);
        },
        close() {
            window.removeEventListener('offline', offline);
            socket.onmessage = socket.onclose = null;
            socket.close();
        },
    };
}
let speechLang = FALLBACK_LANG;
/** Keeps the last answer if the server cannot be asked. */
async function refreshSpeechLang() {
    const lang = await fetchSpeechLang((url, init) => fetch(url, init));
    if (lang !== undefined)
        speechLang = lang;
    return speechLang;
}
/** For the test page: the voice the lines will be spoken in. */
export async function chosenVoice() {
    const [lang, voices] = await Promise.all([refreshSpeechLang(), loadedVoices(speechSynthesis)]);
    return describeChoice(voices, lang);
}
export function browserEnv(audio = DEFAULT_AUDIO) {
    let context;
    let worklet;
    let keeper;
    // Holding the utterance keeps it alive until `end` fires.
    let speaking;
    let hushes = 0;
    const audioContext = () => (context ??= new AudioContext({ sampleRate: SAMPLE_RATE }));
    // Asked now so both are in before the first line: Android lists its voices only after being asked.
    void refreshSpeechLang();
    const chooser = globalThis.speechSynthesis
        ? new VoiceChooser(speechSynthesis, () => speechLang)
        : undefined;
    // The voice the current try was given, for the test log.
    let tryVoice;
    async function openStream() {
        if (!navigator.mediaDevices) {
            throw new DOMException('getUserMedia needs a secure context', 'SecurityError');
        }
        const first = await navigator.mediaDevices.getUserMedia(micConstraints(audio));
        // Device labels are only readable once permission has been given.
        const wanted = preferredMic(await navigator.mediaDevices.enumerateDevices());
        if (!wanted || first.getAudioTracks()[0]?.getSettings().deviceId === wanted)
            return first;
        first.getTracks().forEach((track) => track.stop());
        return navigator.mediaDevices
            .getUserMedia(micConstraints(audio, wanted))
            .catch(() => navigator.mediaDevices.getUserMedia(micConstraints(audio)));
    }
    async function openMic(onAudio, onLost) {
        const ctx = audioContext();
        void ctx.resume();
        worklet ??= ctx.audioWorklet.addModule(new URL('./pcm-worklet.js', import.meta.url));
        await worklet.catch((error) => {
            worklet = undefined;
            throw error;
        });
        const node = new AudioWorkletNode(ctx, 'dastak-pcm');
        node.port.onmessage = (event) => onAudio(event.data);
        node.connect(ctx.destination);
        let stream;
        let source;
        let closed = false;
        const release = () => {
            source?.disconnect();
            stream?.getTracks().forEach((track) => {
                track.onended = null;
                track.stop();
            });
        };
        const attach = async () => {
            const next = await openStream();
            if (closed)
                return next.getTracks().forEach((track) => track.stop());
            release();
            stream = next;
            source = ctx.createMediaStreamSource(next);
            source.connect(node);
            next.getAudioTracks()[0].onended = onLost;
        };
        // An earphone plugged in or pulled out mid-shift.
        const changed = () => void attach().catch(onLost);
        const close = () => {
            closed = true;
            navigator.mediaDevices?.removeEventListener('devicechange', changed);
            release();
            node.port.onmessage = null;
            node.disconnect();
        };
        try {
            await attach();
        }
        catch (error) {
            close();
            throw error;
        }
        navigator.mediaDevices.addEventListener('devicechange', changed);
        return {
            get description() {
                const track = stream?.getAudioTracks()[0];
                if (!track)
                    return 'no microphone';
                const settings = track.getSettings();
                const flags = Object.keys(DEFAULT_AUDIO)
                    .map((name) => `${name} ${settings[name] === false ? 'off' : 'on'}`)
                    .join(', ');
                return `${track.label || 'microphone'} (${flags})`;
            },
            close,
        };
    }
    /**
     * Chrome on Android can leave speech stuck (`speaking` for ever) or paused
     * after another app or stream takes audio focus; cancel() alone does not
     * undo a pause. See speaker.ts for the watchdog that uses this.
     */
    const synth = {
        reset() {
            speechSynthesis.cancel();
            speechSynthesis.resume();
        },
        utter(sentence, attempt, events) {
            const utterance = new SpeechSynthesisUtterance(sentence);
            if (speechLang)
                utterance.lang = speechLang;
            // The chosen voice for the first tries, picked afresh each time (a voice object can
            // go stale when Android restarts its speech engine); the default voice only after
            // the chosen one has failed twice (#455).
            tryVoice = chooser?.forAttempt(attempt);
            if (tryVoice)
                utterance.voice = tryVoice;
            utterance.onstart = () => events.start();
            utterance.onend = () => events.end();
            utterance.onerror = (event) => events.error(event.error);
            // Held so it is not garbage collected before `end` fires.
            speaking = utterance;
            speechSynthesis.speak(utterance);
        },
        detach() {
            if (speaking)
                speaking.onstart = speaking.onend = speaking.onerror = null;
            speaking = undefined;
        },
    };
    return {
        fetchToken,
        openSocket,
        openMic,
        async say(text) {
            const before = hushes;
            const hushed = () => hushes !== before;
            // The first line waits (once, up to VOICES_WAIT_MS) for Android to list its voices,
            // so it is not said in the default voice for want of the list (#455).
            await chooser?.ready();
            const voices = [];
            const said = (spoken) => voices.length ? { spoken, voice: voices.join(', ') } : { spoken };
            for (const sentence of sentences(text)) {
                const attempts = chooser?.attempts(ATTEMPTS) ?? ATTEMPTS;
                const { spoken, problems } = await sayWatched(synth, sentence, hushed, attempts);
                // Codes only: the sentence may carry a name.
                if (problems.length)
                    console.warn('speech:', spoken, problems.join(' '));
                if (spoken !== 'spoken')
                    return said(spoken);
                const name = voiceName(tryVoice);
                if (!voices.includes(name))
                    voices.push(name);
            }
            return said(hushed() ? 'hushed' : 'spoken');
        },
        hush() {
            hushes++;
            synth.detach();
            speechSynthesis.cancel();
        },
        tone(kind) {
            const ctx = audioContext();
            void ctx.resume();
            playNotes(ctx, TONES[kind], 'sine', 0.4);
        },
        // On the same AudioContext as the mic and the tones, which is already running:
        // a sound takes no new audio focus from speech.
        sound(kind) {
            const ctx = audioContext();
            void ctx.resume();
            const { notes, wave, gain } = SOUND_SHAPES[kind];
            playNotes(ctx, notes, wave, gain);
            return soundMs(kind);
        },
        onMediaKey(press) {
            const session = navigator.mediaSession;
            if (!session)
                return () => { };
            const pressed = () => {
                press();
                session.playbackState = 'playing';
            };
            session.setActionHandler('play', pressed);
            session.setActionHandler('pause', pressed);
            session.metadata = new MediaMetadata({ title: 'Dastak' });
            session.playbackState = 'playing';
            return () => {
                session.setActionHandler('play', null);
                session.setActionHandler('pause', null);
                session.playbackState = 'none';
                keeper?.pause();
            };
        },
        unlock() {
            void audioContext().resume();
            void refreshSpeechLang();
            chooser?.voices();
            speechSynthesis.speak(new SpeechSynthesisUtterance(''));
            if (!keeper) {
                keeper = new Audio(URL.createObjectURL(silentWav()));
                keeper.loop = true;
            }
            keeper.play().catch(() => { });
        },
    };
}
