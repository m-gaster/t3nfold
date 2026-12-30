// The browser half of a Codex voice session. It has no interface, so any view can use it.
import type { VoiceEvent } from '../src/types.js'

const micErrors: Record<string, string> = {
  NotAllowedError: 't3nfold needs the microphone to talk. Allow it for this page and try again.',
  NotFoundError: 'No microphone was found.',
}
/** Holds one spoken conversation until the signal aborts. Always rejects, with the reason it ended. */
export async function converse(
  id: string,
  signal: AbortSignal,
  end: (why: string) => void,
  speaker: HTMLAudioElement,
  on: { connected: () => void; words: (role: string, delta: string) => void },
) {
  const peer = new RTCPeerConnection()
  let mic: MediaStream | undefined
  try {
    mic = await navigator.mediaDevices.getUserMedia({ audio: true }).catch((e) => {
      throw Error(micErrors[e.name] ?? 'The microphone is not available.')
    })
    signal.throwIfAborted()
    for (const track of mic.getTracks()) peer.addTrack(track, mic)
    peer.createDataChannel('oai-events')
    peer.ontrack = (e) => (speaker.srcObject = e.streams[0])
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === 'connected') on.connected()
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
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
    for (let rest = ''; ; ) {
      const { done, value } = await reader.read()
      if (done) throw Error('Conversation ended')
      const lines = (rest + value).split('\n')
      rest = lines.pop()!
      for (const line of lines) {
        const event: VoiceEvent = JSON.parse(line)
        if ('error' in event) throw Error(event.error)
        if ('sdp' in event) await peer.setRemoteDescription({ type: 'answer', sdp: event.sdp })
        else on.words(event.role, event.delta)
      }
    }
  } finally {
    mic?.getTracks().forEach((track) => track.stop())
    peer.close()
  }
}
