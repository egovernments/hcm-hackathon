/** Dispatched as `error`. `spoken` is for the earphone; this module never speaks. */
export class CameraErrorEvent extends Event {
    code;
    spoken;
    constructor(code, spoken) {
        super('error');
        this.code = code;
        this.spoken = spoken;
    }
}
export class CameraModule extends EventTarget {
    /** Returns a function that removes the listener. */
    onError(listener) {
        const handler = (event) => listener(event);
        this.addEventListener('error', handler);
        return () => this.removeEventListener('error', handler);
    }
    emit(code, spoken) {
        this.dispatchEvent(new CameraErrorEvent(code, spoken));
    }
}
