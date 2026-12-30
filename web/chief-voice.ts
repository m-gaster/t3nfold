// The browser half of a spoken conversation with Astra: sends the microphone, plays one sentence at a time.
import type { ChiefVoiceEvent } from '../src/types.js'
import { lines, microphone } from './voice.js'

const api = '/api/chief/voice'
const post = (body: object, signal: AbortSignal) =>
  fetch(api, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** Holds one conversation until the signal aborts. Always rejects, with the reason it ended. */
export async function talkToAstra(signal: AbortSignal, on: (event: ChiefVoiceEvent) => void) {
  const ending = new AbortController()
  const over = AbortSignal.any([signal, ending.signal])
  const speaker = new AudioContext()
  const input = new AudioContext({ sampleRate: 16000 })
  let mic: MediaStream | undefined
  let playing: AudioBufferSourceNode | undefined
  let session = ''
  let turn = 0
  const waiting: Int16Array[] = []
  /** Repeats a lost request unchanged. The service ignores one that did arrive. */
  async function deliver(body: object) {
    for (let attempt = 1; !over.aborted; attempt++) {
      const res = await post(body, AbortSignal.any([over, AbortSignal.timeout(10000)])).catch(() => undefined)
      if (res?.ok || over.aborted) return
      if (res || attempt === 5) return ending.abort(Error('The connection to t3nfold was lost.'))
      await wait(300)
    }
  }
  const hush = () => {
    turn++
    if (playing) playing.onended = null
    playing?.stop()
    playing = undefined
  }
  async function play({ id, wav }: { id: number; wav: string }) {
    const mine = ++turn
    const buffer = await speaker.decodeAudioData(Uint8Array.from(atob(wav), (c) => c.charCodeAt(0)).buffer)
    if (mine !== turn) return // stopped while it was being decoded
    playing = speaker.createBufferSource()
    playing.buffer = buffer
    playing.connect(speaker.destination)
    playing.onended = () => void deliver({ session, played: id })
    playing.start()
  }
  /** A short tone, because someone away from the screen needs to know that the words were sent. */
  function tone(after = 0, seconds = 0.12, pitch = 440) {
    const note = speaker.createOscillator()
    const volume = speaker.createGain()
    volume.gain.value = 0.08
    note.frequency.value = pitch
    note.connect(volume).connect(speaker.destination)
    note.start(speaker.currentTime + after)
    note.stop(speaker.currentTime + after + seconds)
  }
  /** Three long falling tones made here, so a stopped service or recognizer is heard too. */
  async function alarm() {
    ;[660, 440, 294].forEach((pitch, i) => tone(i * 0.4, 0.35, pitch))
    await wait(1300)
  }
  async function upload() {
    for (let seq = 0; !over.aborted; seq++) {
      while (!waiting.length) {
        await wait(20)
        if (over.aborted) return
      }
      const blocks = waiting.splice(0, 10) // up to one second
      const bytes = new Uint8Array(blocks.length * blocks[0].byteLength)
      blocks.forEach((b, i) => bytes.set(new Uint8Array(b.buffer), i * b.byteLength))
      await deliver({ session, seq, pcm: btoa(String.fromCharCode(...bytes)) })
    }
  }
  try {
    mic = await microphone({ echoCancellation: true, noiseSuppression: true, autoGainControl: true })
    signal.throwIfAborted()
    for (const track of mic.getTracks()) track.onended = () => ending.abort(Error('The microphone stopped.'))
    await input.audioWorklet.addModule('/microphone.js')
    const tap = new AudioWorkletNode(input, 'microphone')
    tap.port.onmessage = (e) => waiting.push(e.data)
    const res = await post({}, over)
    if (!res.ok) throw Error('t3nfold could not start the conversation. Try again.')
    for await (const event of lines<ChiefVoiceEvent>(res)) {
      if ('error' in event) throw Error(event.error)
      if ('session' in event) session = event.session
      else if ('listening' in event) {
        input.createMediaStreamSource(mic).connect(tap)
        void upload()
      } else if ('hush' in event) hush()
      else if ('say' in event) void play(event.say).catch((e) => ending.abort(e))
      else if (event.heard.state === 'sent') tone()
      on(event)
    }
    throw Error('Conversation ended')
  } finally {
    ending.abort()
    hush()
    mic?.getTracks().forEach((track) => track.stop())
    void input.close()
    // The microphone is already off, and the page need not wait for the sound.
    void (signal.aborted ? Promise.resolve() : alarm()).finally(() => speaker.close())
  }
}
