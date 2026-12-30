// Speech detection and recognition in a process of its own, so that a native failure cannot stop the service.
// Receives numbered chunks of 16 kHz mono 16-bit audio. Reports when speech starts and what was said.
import { createRequire } from 'node:module'
import { join } from 'node:path'

const asr = process.env.T3NFOLD_ASR_MODEL || join('models', 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8')
const RATE = 16000, WINDOW = 512
const { OfflineRecognizer, Vad } = createRequire(import.meta.url)('sherpa-onnx-node')
const recognizer = new OfflineRecognizer({
  featConfig: { sampleRate: RATE, featureDim: 80 },
  modelConfig: {
    transducer: {
      encoder: join(asr, 'encoder.int8.onnx'), decoder: join(asr, 'decoder.int8.onnx'), joiner: join(asr, 'joiner.int8.onnx'),
    },
    tokens: join(asr, 'tokens.txt'), modelType: 'nemo_transducer', numThreads: 4,
  },
})
const vad = new Vad({
  sileroVad: {
    model: process.env.T3NFOLD_VAD_MODEL || join('models', 'silero_vad.onnx'), windowSize: WINDOW,
    threshold: 0.5, minSpeechDuration: 0.1, // 0.25 s missed a lone "Stop."
    minSilenceDuration: 0.7, maxSpeechDuration: 30,
  },
  sampleRate: RATE, numThreads: 1,
}, 60)

let rest = new Float32Array(), recent = new Float32Array(), fed = 0, speaking = false
const concat = (a: Float32Array, b: Float32Array) => {
  const both = new Float32Array(a.length + b.length)
  both.set(a)
  both.set(b, a.length)
  return both
}
process.on('disconnect', () => process.exit())
process.on('message', (pcm: Uint8Array) => {
  const samples = Float32Array.from(new Int16Array(new Uint8Array(pcm).buffer), (x) => x / 32768)
  rest = concat(rest, samples)
  while (rest.length >= WINDOW) {
    vad.acceptWaveform(rest.subarray(0, WINDOW))
    recent = concat(recent, rest.subarray(0, WINDOW)).slice(-40 * RATE)
    rest = rest.slice(WINDOW)
    fed += WINDOW
    const now = vad.isDetected()
    if (now && !speaking) process.send!({ speech: true })
    let ended = speaking && !now
    speaking = now
    for (; !vad.isEmpty(); vad.pop()) {
      ended = false
      if (now) queueMicrotask(() => process.send!({ speech: true })) // still talking past the longest segment
      const { start, samples } = vad.front(false)
      // The detector starts late and clips the first sound, so begin 0.2 s earlier.
      const at = start - fed + recent.length
      const stream = recognizer.createStream()
      stream.acceptWaveform({ sampleRate: RATE, samples: recent.slice(Math.max(0, at - RATE / 5), at + samples.length + RATE / 5) })
      recognizer.decode(stream)
      process.send!({ at: start, text: recognizer.getResult(stream).text.trim() })
    }
    if (ended) process.send!({ at: fed, text: '' })
  }
})
process.send!({ ready: true })
