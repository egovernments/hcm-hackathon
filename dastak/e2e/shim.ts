/// <reference lib="dom" />
/**
 * Runs inside the visit page before its own scripts (Playwright addInitScript).
 *
 * It changes only the two ends a phone has and a headless browser lacks:
 * - the microphone: getUserMedia's audio is a WebAudio track the harness
 *   plays each scripted line into, one at a time (window.__e2ePlay);
 * - the earphone: speechSynthesis records each line with its time, then
 *   ends it after a delay that grows with its length, as real speech would.
 * The camera stays Chrome's fake device; every app script runs unchanged.
 *
 * Self-contained: Playwright sends this function's source text to the page.
 */
export function installShim(msPerChar: number): void {
  interface Said {
    at: number;
    text: string;
  }
  interface Probe {
    said: Said[];
    states: { at: number; state: string }[];
    speaking: boolean;
    playing: boolean;
    playedUntil: number;
    /** When the earphone last fell silent. */
    quietSince: number;
  }
  const probe: Probe = { said: [], states: [], speaking: false, playing: false, playedUntil: 0, quietSince: Date.now() };
  (window as unknown as { __e2e: Probe }).__e2e = probe;

  // --- The earphone -------------------------------------------------------
  type Handler = ((event: unknown) => void) | null;
  type Utter = SpeechSynthesisUtterance & { onstart: Handler; onend: Handler; onerror: Handler };
  const queue: Utter[] = [];
  let current: Utter | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const next = (): void => {
    current = queue.shift() ?? null;
    probe.speaking = !!current;
    if (!current) {
      probe.quietSince = Date.now();
      return;
    }
    const utterance = current;
    if (utterance.text) probe.said.push({ at: Date.now(), text: utterance.text });
    setTimeout(() => utterance.onstart?.({ type: 'start', utterance }), 30);
    timer = setTimeout(
      () => {
        if (current !== utterance) return;
        utterance.onend?.({ type: 'end', utterance });
        next();
      },
      60 + utterance.text.length * msPerChar,
    );
  };
  const synth = {
    get speaking() {
      return !!current;
    },
    get pending() {
      return queue.length > 0;
    },
    paused: false,
    onvoiceschanged: null,
    getVoices: () => [] as SpeechSynthesisVoice[],
    speak(utterance: SpeechSynthesisUtterance) {
      queue.push(utterance as Utter);
      if (!current) next();
    },
    cancel() {
      clearTimeout(timer);
      const dropped = [current, ...queue.splice(0)].filter((u): u is Utter => !!u);
      current = null;
      probe.speaking = false;
      probe.quietSince = Date.now();
      for (const utterance of dropped) utterance.onerror?.({ type: 'error', error: 'interrupted', utterance });
    },
    pause() {},
    resume() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => true,
  };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });

  // --- The microphone -----------------------------------------------------
  let context: AudioContext | undefined;
  let destination: MediaStreamAudioDestinationNode | undefined;
  const mic = (): MediaStreamTrack => {
    context ??= new AudioContext({ sampleRate: 16000 });
    destination ??= context.createMediaStreamDestination();
    void context.resume();
    return destination.stream.getAudioTracks()[0]!.clone();
  };
  const devices = navigator.mediaDevices;
  const original = devices.getUserMedia.bind(devices);
  devices.getUserMedia = async (constraints?: MediaStreamConstraints) => {
    const tracks: MediaStreamTrack[] = [];
    if (constraints?.video) tracks.push(...(await original({ video: constraints.video })).getVideoTracks());
    if (constraints?.audio) tracks.push(mic());
    return new MediaStream(tracks);
  };

  /** Plays one WAV (base64) into the microphone; resolves when it has finished. */
  (window as unknown as { __e2ePlay: (wav: string) => Promise<number> }).__e2ePlay = async (wav) => {
    mic().stop();
    const bytes = Uint8Array.from(atob(wav), (c) => c.charCodeAt(0));
    const buffer = await context!.decodeAudioData(bytes.buffer);
    const source = context!.createBufferSource();
    source.buffer = buffer;
    source.connect(destination!);
    probe.playing = true;
    await new Promise<void>((resolve) => {
      source.onended = () => resolve();
      source.start();
    });
    probe.playing = false;
    probe.playedUntil = Date.now();
    return buffer.duration;
  };

  // --- What the screen shows ----------------------------------------------
  document.addEventListener('DOMContentLoaded', () => {
    const state = document.getElementById('state');
    if (!state) return;
    new MutationObserver(() => probe.states.push({ at: Date.now(), state: state.textContent ?? '' })).observe(
      state,
      { childList: true, characterData: true, subtree: true },
    );
  });
}
