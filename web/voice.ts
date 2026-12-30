// The browser half of a Codex voice session. It has no interface, so any view can use it.
import type { VoiceEvent } from '../src/types.js'

export type VoiceChange = { id: string; read?: string } | { read: string }
export type Turn = { role: string; text: string; done?: boolean }
/** Adds words to the speaker's open turn. Both speakers' words can arrive interleaved. */
export function heard(turns: Turn[], event: { role: string; delta: string } | { role: string; text: string }): Turn[] {
  const at = turns.findLastIndex((t) => t.role === event.role && !t.done)
  const next =
    'text' in event
      ? { role: event.role, text: event.text, done: true }
      : { role: event.role, text: (turns[at]?.text ?? '') + event.delta }
  return at < 0 ? [...turns, next] : turns.with(at, next)
}

const micErrors: Record<string, string> = {
  NotAllowedError: 't3nfold needs the microphone to talk. Allow it for this page and try again.',
  NotFoundError: 'No microphone was found.',
}
export const microphone = (audio: MediaTrackConstraints | true) =>
  navigator.mediaDevices.getUserMedia({ audio }).catch((e) => {
    throw Error(micErrors[e.name] ?? 'The microphone is not available.')
  })
/** The JSON lines of a response, as they arrive. */
export async function* lines<T>(res: Response): AsyncGenerator<T> {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
  for (let rest = ''; ; ) {
    const { done, value } = await reader.read()
    if (done) return
    const lines = (rest + value).split('\n')
    rest = lines.pop()!
    for (const line of lines) yield JSON.parse(line)
  }
}
/** Holds one spoken conversation until the signal aborts. Always rejects, with the reason it ended. */
export async function converse(
  id: string,
  signal: AbortSignal,
  end: (why: string) => void,
  speaker: HTMLAudioElement,
  on: {
    playback: boolean
    connected: (send: (change: VoiceChange) => Promise<void>) => void
    turns: (turns: Turn[]) => void
  },
) {
  const peer = new RTCPeerConnection()
  let mic: MediaStream | undefined
  let silence: AudioContext | undefined
  let turns: Turn[] = []
  try {
    if (on.playback) {
      // Realtime needs incoming audio frames to advance even when only reading aloud.
      silence = new AudioContext()
      const out = silence.createMediaStreamDestination()
      const source = silence.createConstantSource()
      source.offset.value = 0
      source.connect(out)
      source.start()
      peer.addTrack(out.stream.getAudioTracks()[0], out.stream)
    } else {
      mic = await microphone(true)
      signal.throwIfAborted()
      for (const track of mic.getTracks()) peer.addTrack(track, mic)
    }
    let session = ''
    peer.createDataChannel('oai-events')
    peer.ontrack = (e) => (speaker.srcObject = e.streams[0])
    // Keep rapid task changes in selection order, even when loading notes takes different amounts of time.
    let pending = Promise.resolve()
    const send = (change: VoiceChange) => {
      if ('id' in change) turns = []
      pending = pending.then(async () => {
        const result = await fetch('/api/voice', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ session, ...change }),
          signal,
        })
        if (!result.ok) throw Error('Could not update the voice session.')
      })
      return pending
    }
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === 'connected') on.connected(send)
      if (peer.connectionState === 'failed') end('The voice connection was lost.')
    }
    await peer.setLocalDescription()
    const res = await fetch('/api/voice', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, sdp: peer.localDescription!.sdp }),
      signal,
    })
    if (!res.ok) throw Error('t3nfold could not start the conversation. Try again.')
    for await (const event of lines<VoiceEvent | { session: string }>(res)) {
      if ('session' in event) {
        session = event.session
        continue
      }
      if ('error' in event) throw Error(event.error)
      if ('sdp' in event) await peer.setRemoteDescription({ type: 'answer', sdp: event.sdp })
      else on.turns((turns = heard(turns, event)))
    }
    throw Error('Conversation ended')
  } finally {
    mic?.getTracks().forEach((track) => track.stop())
    peer.close()
    void silence?.close()
  }
}
