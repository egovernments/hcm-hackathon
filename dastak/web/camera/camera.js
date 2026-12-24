import { MAX_FRAMES } from './budget.js';
import { FrameBuffer, pickEvenly } from './sampler.js';
import { CameraModule } from './types.js';
export const GRAB_EVERY_MS = 1500;
const SLOW_START_MS = 8000;
const GOOD_ACCURACY_M = 20;
const GOOD_FIX_WAIT_MS = 4000;
const ANY_FIX_WAIT_MS = 15_000;
export class VisitCamera extends CameraModule {
    env;
    visit = null;
    /**
     * One location watch for the shift: it stays on between doors so the fix is
     * warm at "Dastak" (#461). Cleared only when location is denied.
     */
    watchId;
    /**
     * The latest position, in memory only. Between doors it is never emitted,
     * logged or returned: `heldGps()` gives it only while a visit is open.
     */
    held = null;
    constructor(env) {
        super();
        this.env = env;
    }
    /** Frames captured so far in this visit, before sampling. */
    get capturedCount() {
        return this.visit?.buffer.size ?? 0;
    }
    get screenLockHeld() {
        const lock = this.visit?.lock;
        return !!lock && !lock.released;
    }
    /**
     * Calling again during a visit does nothing, except to retry a camera that
     * never gave a picture. stop() first to discard a visit.
     */
    start() {
        const current = this.visit;
        if (current && !current.ended) {
            if (!current.cameraFailed || current.buffer.size > 0)
                return current.ready;
            this.end(current);
        }
        const visit = {
            buffer: new FrameBuffer(),
            feed: null,
            ready: Promise.resolve(false),
            opening: false,
            cameraFailed: false,
            ended: false,
            fix: null,
            locationBlocked: false,
            fixListeners: new Set(),
            locking: false,
            warned: new Set(),
            onRegain: () => this.regain(visit),
        };
        this.visit = visit;
        this.env.page.addEventListener('visibilitychange', visit.onRegain);
        this.env.window.addEventListener('focus', visit.onRegain);
        this.watchLocation();
        void this.holdScreen(visit);
        visit.ready = this.open(visit);
        return visit.ready;
    }
    async grabDoorwayFrame() {
        const visit = this.visit;
        if (!visit || visit.ended) {
            this.emit('not_started', 'Camera not started. Carry on without photos.');
            return null;
        }
        await visit.ready;
        // A failed or discarded camera has already been reported.
        if (visit.ended || !visit.feed)
            return null;
        const frame = visit.feed.grab();
        if (!frame)
            this.emit('camera_failed', 'No picture from the camera. Carry on without photos.');
        return frame;
    }
    async getGps() {
        const visit = this.visit;
        if (!visit) {
            this.emit('not_started', 'Camera not started. Carry on without photos.');
            return null;
        }
        const settled = () => visit.ended ||
            visit.locationBlocked ||
            (visit.fix !== null && visit.fix.accuracyM <= GOOD_ACCURACY_M);
        await this.until(visit, settled, GOOD_FIX_WAIT_MS);
        if (!visit.fix) {
            await this.until(visit, () => settled() || visit.fix !== null, ANY_FIX_WAIT_MS - GOOD_FIX_WAIT_MS);
        }
        if (visit.fix)
            return { ...visit.fix };
        if (!visit.locationBlocked) {
            this.emit('location_unavailable', 'No GPS fix. Step into the open.');
        }
        return null;
    }
    heldGps(maxAgeMs, maxAccuracyM) {
        const visit = this.visit;
        const held = this.held;
        if (!visit || visit.ended || visit.locationBlocked || !held)
            return null;
        if (this.now() - held.at >= maxAgeMs || held.gps.accuracyM > maxAccuracyM)
            return null;
        return { ...held.gps };
    }
    now() {
        return (this.env.now ?? Date.now)();
    }
    async stop() {
        const visit = this.visit;
        if (!visit || visit.ended)
            return [];
        const hadCamera = visit.feed !== null;
        this.capture(visit);
        const frames = pickEvenly(visit.buffer.all(), MAX_FRAMES);
        this.end(visit);
        if (hadCamera && frames.length === 0) {
            this.emit('camera_failed', 'No pictures from this visit.');
        }
        return frames;
    }
    end(visit) {
        visit.ended = true;
        clearInterval(visit.timer);
        // The location watch stays on between doors (#461); only this visit's fix is final.
        this.env.page.removeEventListener('visibilitychange', visit.onRegain);
        this.env.window.removeEventListener('focus', visit.onRegain);
        visit.lock?.release().catch(() => { });
        visit.feed?.close();
        visit.feed = null;
        // Pictures of people are not kept once the visit is over.
        visit.buffer = new FrameBuffer();
        visit.fixListeners.forEach((listener) => listener());
    }
    /** One spoken warning per problem per visit, and none after it has ended. */
    warn(visit, code, spoken) {
        if (visit.ended || visit.warned.has(code))
            return;
        visit.warned.add(code);
        this.emit(code, spoken);
    }
    async open(visit) {
        visit.opening = true;
        const slow = setTimeout(() => this.warn(visit, 'camera_failed', 'Camera not ready. Check the phone screen.'), SLOW_START_MS);
        try {
            const feed = await this.env.openCamera();
            if (visit.ended) {
                feed.close();
                return false;
            }
            visit.feed = feed;
            visit.cameraFailed = false;
            this.capture(visit);
            visit.timer ??= setInterval(() => this.capture(visit), GRAB_EVERY_MS);
            return true;
        }
        catch (error) {
            visit.cameraFailed = true;
            const [code, spoken] = describeCameraError(error);
            this.warn(visit, code, spoken);
            return false;
        }
        finally {
            clearTimeout(slow);
            visit.opening = false;
        }
    }
    capture(visit) {
        const feed = visit.feed;
        // A hidden page only has a stale picture to offer.
        if (!feed || this.env.page.visibilityState !== 'visible')
            return;
        const state = feed.state();
        if (state === 'ended') {
            feed.close();
            visit.feed = null;
            this.warn(visit, 'camera_failed', 'Camera stopped. Trying again.');
            visit.ready = this.open(visit);
            return;
        }
        if (state !== 'live')
            return;
        const frame = feed.grab();
        if (frame)
            visit.buffer.add(frame);
    }
    regain(visit) {
        if (visit.ended || this.env.page.visibilityState !== 'visible')
            return;
        void this.holdScreen(visit);
        if (visit.feed)
            visit.feed.resume();
        else if (!visit.opening)
            visit.ready = this.open(visit);
    }
    async holdScreen(visit) {
        const cannotHold = () => this.warn(visit, 'screen_lock', 'Screen may lock. Keep the screen on.');
        if (!this.env.wakeLock)
            return cannotHold();
        if (visit.locking || (visit.lock && !visit.lock.released))
            return;
        if (this.env.page.visibilityState !== 'visible')
            return;
        visit.locking = true;
        try {
            const lock = await this.env.wakeLock.request('screen');
            if (visit.ended)
                await lock.release();
            else
                visit.lock = lock;
        }
        catch {
            cannotHold();
        }
        finally {
            visit.locking = false;
        }
    }
    /** The visit open now, warned that location is blocked. */
    blocked() {
        const visit = this.visit;
        if (!visit || visit.ended)
            return;
        visit.locationBlocked = true;
        this.warn(visit, 'location_blocked', 'Location blocked. Allow location for Dastak in Chrome settings.');
        visit.fixListeners.forEach((listener) => listener());
    }
    /**
     * Starts the shift's watch if it is not running. A denied permission clears
     * it, so each visit asks again and warns as it always has.
     */
    watchLocation() {
        const geolocation = this.env.geolocation;
        if (!geolocation)
            return this.blocked();
        if (this.watchId !== undefined)
            return;
        const id = geolocation.watchPosition(({ coords }) => {
            if (this.watchId !== id)
                return;
            const gps = { lat: coords.latitude, lng: coords.longitude, accuracyM: coords.accuracy };
            this.held = { gps, at: this.now() };
            const visit = this.visit;
            if (!visit || visit.ended || (visit.fix && gps.accuracyM > visit.fix.accuracyM))
                return;
            visit.fix = { ...gps };
            visit.fixListeners.forEach((listener) => listener());
        }, (error) => {
            // 1 is PERMISSION_DENIED; the others are transient and getGps() times them out.
            if (error.code !== 1 || this.watchId !== id)
                return;
            geolocation.clearWatch(id);
            this.watchId = undefined;
            this.held = null;
            this.blocked();
        }, 
        // No timeout: the watch runs all shift, and getGps() has its own waits.
        { enableHighAccuracy: true, maximumAge: 0 });
        this.watchId = id;
    }
    until(visit, done, ms) {
        if (done())
            return Promise.resolve();
        return new Promise((resolve) => {
            const finish = () => {
                clearTimeout(timer);
                visit.fixListeners.delete(check);
                resolve();
            };
            const check = () => {
                if (done())
                    finish();
            };
            const timer = setTimeout(finish, ms);
            visit.fixListeners.add(check);
        });
    }
}
function describeCameraError(error) {
    switch (error?.name) {
        case 'NotAllowedError':
            return ['camera_blocked', 'Camera blocked. Allow camera for Dastak in Chrome settings.'];
        case 'SecurityError':
            return ['camera_blocked', 'Camera needs a secure page. Open Dastak over H T T P S.'];
        case 'NotFoundError':
            return ['camera_failed', 'No camera found on this phone.'];
        case 'NotReadableError':
            return ['camera_failed', 'Camera busy. Close other camera apps.'];
        default:
            return ['camera_failed', 'Camera failed. Carry on without photos.'];
    }
}
