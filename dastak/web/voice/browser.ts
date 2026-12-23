import type { Access, Mic, Socket, SocketHandlers, VoiceEnv } from './elevenlabs.js';
import type { ToneKind } from './engine.js';
import { SAMPLE_RATE } from './scribe.js';

export interface AudioSettings {
  noiseSuppression: boolean;
  echoCancellation: boolean;
  autoGainControl: boolean;
}

export const DEFAULT_AUDIO: AudioSettings = {
  noiseSuppression: true,
  echoCancellation: true,
  autoGainControl: true,
};

/** Audio only: the camera opens its own video-only stream. */
export function micConstraints(audio: AudioSettings, deviceId?: string): MediaStreamConstraints {
  return {
    video: false,
    audio: { ...audio, channelCount: 1, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) },
  };
}

/**
 * The wired earphone's mic, if one is plugged in. Android Chrome labels the
 * phone's own earpiece "Headset earpiece", so that is excluded by name.
 */
export function preferredMic(
  devices: readonly Pick<MediaDeviceInfo, 'kind' | 'deviceId' | 'label'>[],
): string | undefined {
  const inputs = devices.filter(
    (device) =>
      device.kind === 'audioinput' &&
      !['default', 'communications'].includes(device.deviceId) &&
      !/bluetooth|earpiece|speaker/i.test(device.label),
  );
  const found =
    inputs.find((device) => /wired|usb/i.test(device.label)) ??
    inputs.find((device) => /headset|headphone|earphone|external/i.test(device.label));
  return found?.deviceId;
}

/** Sentence by sentence: Chrome cuts off long utterances. */
export const sentences = (text: string): string[] =>
  (text.match(/[^.!?]+(?:[.!?]+(?!\s|$)[^.!?]*)*[.!?]*/g) ?? []).map((s) => s.trim()).filter(Boolean);

export function pickVoice<V extends { lang: string; localService: boolean }>(
  voices: readonly V[],
): V | undefined {
  const indian = voices.filter((voice) => voice.lang.replace('_', '-').toLowerCase() === 'en-in');
  return indian.find((voice) => voice.localService) ?? indian[0];
}

const TONES: Record<ToneKind, readonly (readonly [hz: number, seconds: number])[]> = {
  start: [[660, 0.12], [990, 0.12]],
  briefing_done: [[520, 0.3]],
  saved: [[660, 0.09], [880, 0.09], [1320, 0.2]],
};

/** Ten seconds of silence. Chrome only gives media keys to a page playing audio. */
function silentWav(): Blob {
  const rate = 8000;
  const samples = rate * 10;
  const header = new DataView(new ArrayBuffer(44));
  const text = (at: number, value: string) =>
    [...value].forEach((char, i) => header.setUint8(at + i, char.charCodeAt(0)));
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

async function fetchToken(): Promise<Access> {
  const response = await fetch('/api/voice/token', {
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  });
  const body = (await response.json().catch(() => ({}))) as Partial<Access> & { error?: string };
  if (!response.ok || !body.token) {
    throw Object.assign(new Error(body.error ?? `HTTP ${response.status}`), {
      status: response.status,
    });
  }
  return { token: body.token, keyTerms: body.keyTerms ?? [] };
}

function openSocket(url: string, handlers: SocketHandlers): Socket {
  const socket = new WebSocket(url);
  // A dead mobile link can take minutes to close by itself.
  const offline = () => handlers.closed();
  window.addEventListener('offline', offline);
  socket.onmessage = (event) => handlers.message(String(event.data));
  socket.onclose = (event) => handlers.closed(event.code);
  return {
    send(data) {
      if (socket.readyState === WebSocket.OPEN) socket.send(data);
    },
    close() {
      window.removeEventListener('offline', offline);
      socket.onmessage = socket.onclose = null;
      socket.close();
    },
  };
}

export function browserEnv(audio: AudioSettings = DEFAULT_AUDIO): VoiceEnv {
  let context: AudioContext | undefined;
  let worklet: Promise<void> | undefined;
  let keeper: HTMLAudioElement | undefined;
  // Written, never read: holding the utterance keeps it alive until `end` fires.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  let speaking: SpeechSynthesisUtterance | undefined;
  let hushes = 0;

  const audioContext = () => (context ??= new AudioContext({ sampleRate: SAMPLE_RATE }));

  async function openStream(): Promise<MediaStream> {
    if (!navigator.mediaDevices) {
      throw new DOMException('getUserMedia needs a secure context', 'SecurityError');
    }
    const first = await navigator.mediaDevices.getUserMedia(micConstraints(audio));
    // Device labels are only readable once permission has been given.
    const wanted = preferredMic(await navigator.mediaDevices.enumerateDevices());
    if (!wanted || first.getAudioTracks()[0]?.getSettings().deviceId === wanted) return first;
    first.getTracks().forEach((track) => track.stop());
    return navigator.mediaDevices
      .getUserMedia(micConstraints(audio, wanted))
      .catch(() => navigator.mediaDevices.getUserMedia(micConstraints(audio)));
  }

  async function openMic(onAudio: (pcm: Int16Array) => void, onLost: () => void): Promise<Mic> {
    const ctx = audioContext();
    void ctx.resume();
    worklet ??= ctx.audioWorklet.addModule(new URL('./pcm-worklet.js', import.meta.url));
    await worklet.catch((error) => {
      worklet = undefined;
      throw error;
    });

    const node = new AudioWorkletNode(ctx, 'dastak-pcm');
    node.port.onmessage = (event) => onAudio(event.data as Int16Array);
    node.connect(ctx.destination);

    let stream: MediaStream | undefined;
    let source: MediaStreamAudioSourceNode | undefined;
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
      if (closed) return next.getTracks().forEach((track) => track.stop());
      release();
      stream = next;
      source = ctx.createMediaStreamSource(next);
      source.connect(node);
      next.getAudioTracks()[0]!.onended = onLost;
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
    } catch (error) {
      close();
      throw error;
    }
    navigator.mediaDevices.addEventListener('devicechange', changed);

    return {
      get description() {
        const track = stream?.getAudioTracks()[0];
        if (!track) return 'no microphone';
        const settings = track.getSettings() as Record<string, unknown>;
        const flags = Object.keys(DEFAULT_AUDIO)
          .map((name) => `${name} ${settings[name] === false ? 'off' : 'on'}`)
          .join(', ');
        return `${track.label || 'microphone'} (${flags})`;
      },
      close,
    };
  }

  function sayOne(sentence: string): Promise<void> {
    return new Promise((resolve) => {
      const utterance = new SpeechSynthesisUtterance(sentence);
      utterance.lang = 'en-IN';
      const voice = pickVoice(speechSynthesis.getVoices());
      if (voice) utterance.voice = voice;
      // Chrome sometimes never fires `end`; the mic must not stay muted for ever.
      const giveUp = setTimeout(() => {
        speechSynthesis.cancel();
        done();
      }, 4000 + sentence.length * 120);
      const done = () => {
        clearTimeout(giveUp);
        resolve();
      };
      utterance.onend = utterance.onerror = done;
      // Held so it is not garbage collected before `end` fires.
      speaking = utterance;
      speechSynthesis.speak(utterance);
    });
  }

  return {
    fetchToken,
    openSocket,
    openMic,
    async say(text) {
      const before = hushes;
      for (const sentence of sentences(text)) {
        if (hushes !== before) return;
        await sayOne(sentence);
      }
    },
    hush() {
      hushes++;
      speaking = undefined;
      speechSynthesis.cancel();
    },
    tone(kind) {
      const ctx = audioContext();
      void ctx.resume();
      let at = ctx.currentTime;
      for (const [hz, seconds] of TONES[kind]) {
        const oscillator = ctx.createOscillator();
        const gain = ctx.createGain();
        oscillator.frequency.value = hz;
        // Ramps avoid clicks.
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(0.4, at + 0.01);
        gain.gain.linearRampToValueAtTime(0, at + seconds);
        oscillator.connect(gain).connect(ctx.destination);
        oscillator.start(at);
        oscillator.stop(at + seconds);
        at += seconds + 0.02;
      }
    },
    onMediaKey(press) {
      const session = navigator.mediaSession;
      if (!session) return () => {};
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
      speechSynthesis.getVoices();
      speechSynthesis.speak(new SpeechSynthesisUtterance(''));
      if (!keeper) {
        keeper = new Audio(URL.createObjectURL(silentWav()));
        keeper.loop = true;
      }
      keeper.play().catch(() => {});
    },
  };
}
