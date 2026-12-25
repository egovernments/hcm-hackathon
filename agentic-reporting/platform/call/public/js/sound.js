// Runs beside the page (AudioWorklet): takes the microphone's sound at whatever rate the phone has and hands on 80 ms pieces of 16 kHz, 16 bit.
class Sound extends AudioWorkletProcessor {
  constructor() { super(); this.step = sampleRate / 16000; this.at = 0; this.sum = 0; this.n = 0; this.out = new Int16Array(1280); this.len = 0; this.due = null; this.lost = 0; }
  process([input]) {
    const x = input[0]; if (this.due !== null && currentFrame > this.due) this.lost += currentFrame - this.due; // the browser skipped sound: said in the log, never hidden
    this.due = currentFrame + (x?.length ?? 128); if (!x) return true;
    for (const v of x) { // the mean of everything between two output samples
      this.sum += v; this.n++; this.at++;
      if (this.at >= this.step) { this.at -= this.step; this.out[this.len++] = Math.max(-1, Math.min(1, this.sum / this.n)) * 32767; this.sum = 0; this.n = 0; if (this.len === 1280) { this.port.postMessage({ sound: this.out.buffer, lost_ms: Math.round(this.lost / sampleRate * 1000) }, [this.out.buffer]); this.out = new Int16Array(1280); this.len = 0; } }
    }
    return true;
  }
}
registerProcessor("sound", Sound);
