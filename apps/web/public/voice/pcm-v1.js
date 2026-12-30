// The audio graph stays muted. Carry the fractional sample across render
// quanta (including 44.1 kHz input); stop flushes even the shortest phrase.
class VoiceFrames extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Float32Array(1600);
    this.index = 0;
    this.phase = 0;
    this.total = 0;
    this.closed = false;
    this.port.onmessage = ({ data }) => {
      if (data !== "flush" || this.closed) return;
      this.closed = true;
      if (this.index) this.port.postMessage(this.samples.slice(0, this.index));
      this.port.postMessage("flushed");
    };
  }
  process(inputs) {
    if (this.closed) return false;
    const input = inputs[0]?.[0];
    if (!input) return true;
    const step = sampleRate / 16000;
    for (let i = 0; i < input.length; i++) {
      let left = 1;
      while (left > 0) {
        const weight = Math.min(left, step - this.phase);
        this.total += weight * input[i];
        this.phase += weight;
        left -= weight;
        if (this.phase >= step) {
          this.samples[this.index++] = this.total / step;
          this.phase = this.total = 0;
          if (this.index === this.samples.length) {
            this.port.postMessage(this.samples);
            this.index = 0;
          }
        }
      }
    }
    return true;
  }
}
registerProcessor("lm-pcm", VoiceFrames);
