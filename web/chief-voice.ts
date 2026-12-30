// The browser half of a spoken conversation with Astra. Audio goes directly to and from OpenAI over WebRTC.
import type { ChiefVoiceEvent } from '../src/types.js'
import { lines, microphone } from './voice.js'

const post = (body: object, signal: AbortSignal) =>
  fetch('/api/chief/voice', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** Holds one conversation until the signal aborts. Always rejects, with the reason it ended. */
export async function talkToAstra(signal: AbortSignal, on: (event: ChiefVoiceEvent) => void) {
  const ending = new AbortController()
  const over = AbortSignal.any([signal, ending.signal])
  const tones = new AudioContext()
  const peer = new RTCPeerConnection()
  const voice = new Audio()
  voice.muted = true // except while it reads what the service gave it
  let mic: MediaStream | undefined
  let session = ''
  /** Repeats a lost request unchanged. The service ignores one that did arrive. */
  async function ready() {
    for (let attempt = 1; !over.aborted; attempt++) {
      const res = await post({ session, ready: true }, AbortSignal.any([over, AbortSignal.timeout(10000)])).catch(() => undefined)
      if (res?.ok || over.aborted) return
      if (res || attempt === 5) return ending.abort(Error('The connection to t3nfold was lost.'))
      await wait(300)
    }
  }
  /** A short tone, because someone away from the screen needs to know that the words were sent. */
  function tone(after = 0, seconds = 0.12, pitch = 440) {
    const note = tones.createOscillator()
    const volume = tones.createGain()
    volume.gain.value = 0.08
    note.frequency.value = pitch
    note.connect(volume).connect(tones.destination)
    note.start(tones.currentTime + after)
    note.stop(tones.currentTime + after + seconds)
  }
  /** Three long falling tones made here, so a stopped service or voice session is heard too. */
  async function alarm() {
    ;[660, 440, 294].forEach((pitch, i) => tone(i * 0.4, 0.35, pitch))
    await wait(1300)
  }
  try {
    mic = await microphone({ echoCancellation: true, noiseSuppression: true, autoGainControl: true })
    signal.throwIfAborted()
    for (const track of mic.getTracks()) {
      track.onended = () => ending.abort(Error('The microphone stopped.'))
      peer.addTrack(track, mic)
    }
    peer.createDataChannel('oai-events')
    peer.ontrack = (e) => {
      voice.srcObject = e.streams[0]
      voice.play().catch(() => ending.abort(Error('The browser did not allow sound.')))
    }
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === 'connected') void ready()
      if (peer.connectionState === 'failed') ending.abort(Error('The voice connection was lost.'))
    }
    await peer.setLocalDescription()
    const res = await post({ sdp: peer.localDescription!.sdp }, over)
    if (!res.ok) throw Error('t3nfold could not start the conversation. Try again.')
    for await (const event of lines<ChiefVoiceEvent>(res)) {
      if ('error' in event) throw Error(event.error)
      if ('session' in event) session = event.session
      else if ('sdp' in event) await peer.setRemoteDescription({ type: 'answer', sdp: event.sdp })
      else if ('say' in event) voice.muted = false
      else if ('hush' in event) voice.muted = true
      else if ('heard' in event && event.heard.state === 'sent') tone()
      on(event)
    }
    throw Error('Conversation ended')
  } finally {
    ending.abort()
    voice.muted = true
    mic?.getTracks().forEach((track) => track.stop())
    peer.close()
    // The microphone is already off, and the page need not wait for the sound.
    void (signal.aborted ? Promise.resolve() : alarm()).finally(() => tones.close())
  }
}
