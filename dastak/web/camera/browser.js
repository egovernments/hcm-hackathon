import { encodeWithinBudget } from './budget.js';
/** Video only: the microphone belongs to speech recognition. */
export const CONSTRAINTS = {
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
};
const READY_TIMEOUT_MS = 8000;
/** The first frames are dark while auto-exposure settles. */
const SETTLE_MS = 600;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function openCamera() {
    if (!navigator.mediaDevices) {
        throw new DOMException('getUserMedia needs a secure context', 'SecurityError');
    }
    const stream = await navigator.mediaDevices.getUserMedia(CONSTRAINTS);
    const close = () => stream.getTracks().forEach((track) => track.stop());
    try {
        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.srcObject = stream;
        await video.play();
        const deadline = Date.now() + READY_TIMEOUT_MS;
        while (video.videoWidth === 0) {
            if (Date.now() > deadline)
                throw new DOMException('no picture', 'NotReadableError');
            await sleep(50);
        }
        await sleep(SETTLE_MS);
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d');
        const track = stream.getVideoTracks()[0];
        const state = () => {
            if (track.readyState === 'ended')
                return 'ended';
            return track.muted || video.paused || video.videoWidth === 0 ? 'paused' : 'live';
        };
        return {
            state,
            grab() {
                if (state() !== 'live')
                    return null;
                return encodeWithinBudget((maxEdge, quality) => {
                    const scale = Math.min(1, maxEdge / Math.max(video.videoWidth, video.videoHeight));
                    canvas.width = Math.round(video.videoWidth * scale);
                    canvas.height = Math.round(video.videoHeight * scale);
                    context.drawImage(video, 0, 0, canvas.width, canvas.height);
                    const url = canvas.toDataURL('image/jpeg', quality);
                    return url.startsWith('data:image/jpeg') ? url.slice(url.indexOf(',') + 1) : '';
                });
            },
            resume() {
                video.play().catch(() => { });
            },
            close() {
                close();
                video.srcObject = null;
            },
        };
    }
    catch (error) {
        close();
        throw error;
    }
}
export function browserEnv() {
    return {
        openCamera,
        geolocation: navigator.geolocation,
        wakeLock: navigator.wakeLock,
        page: document,
        window,
    };
}
