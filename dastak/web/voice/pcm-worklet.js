const BLOCK = 1600;
class PcmCapture extends AudioWorkletProcessor {
    block = new Int16Array(BLOCK);
    filled = 0;
    process(inputs) {
        for (const sample of inputs[0]?.[0] ?? []) {
            const clipped = Math.max(-1, Math.min(1, sample));
            this.block[this.filled++] = clipped < 0 ? clipped * 0x8000 : clipped * 0x7fff;
            if (this.filled < BLOCK)
                continue;
            this.port.postMessage(this.block, [this.block.buffer]);
            this.block = new Int16Array(BLOCK);
            this.filled = 0;
        }
        return true;
    }
}
registerProcessor('dastak-pcm', PcmCapture);
export {};
