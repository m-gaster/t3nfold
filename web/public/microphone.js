// Passes microphone samples to the page in blocks of 0.1 s at 16 kHz.
registerProcessor('microphone', class extends AudioWorkletProcessor {
  block = new Int16Array(1600)
  n = 0
  process([[input]]) {
    for (const x of input ?? []) {
      this.block[this.n++] = Math.max(-1, Math.min(1, x)) * 32767
      if (this.n === this.block.length) {
        this.port.postMessage(this.block)
        this.n = 0
      }
    }
    return true
  }
})
