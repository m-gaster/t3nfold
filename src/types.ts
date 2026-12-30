export type Message = { id: string; role: 'user' | 'assistant' | 'system'; text: string; at: string; run?: string; spoken?: boolean; interim?: boolean; ended?: boolean; from?: 'agent'
  /** The objective the owner chose with Redirect. `group` is its key in the briefing. */
  about?: { issue: string; briefing: string; group: string }
  /** Worker reports that Astra answered only with the fixed routine line. */
  reports?: { id: number; issue?: string; text: string; url?: string }[] }
export type Question = {
  id: string
  options: { label: string; description?: string; value?: string }[]
  multiSelect?: boolean
  allowCustomAnswer?: boolean
  required?: boolean
}
export type Pending = {
  id: string
  kind: 'approval' | 'question'
  text: string
  request?: string // absent when T3 only accepts the response in its own window
  permission?: string
  detail?: string // the exact thing being approved
  reason?: string
  warning?: string
  question?: Question
}
export type Action =
  | { type: 'reply'; text: string; when: 'now' | 'next' }
  | { type: 'answer'; request: string; answers: Record<string, string | string[]> }
  | { type: 'decide'; request: string; approve: boolean }
  | { type: 'delegate'; text: string; proposal?: string }
  | { type: 'stop' }
  | { type: 'settle' }
export type ModelSelection = { instanceId?: string; model: string }
export type ModelGroup = { id: string; name: string; models: { id: string; name: string }[] }
export type Thread = {
  id: string
  environmentId: string
  projectId: string
  project: string
  title: string
  url: string
  repo: string
  branch: string
  cwd: string
  agent: string
  model: string
  updated: string
  revision: string
  status: 'running' | 'idle' | 'error' | 'stopped' | 'unknown'
  runId?: string
  parentId?: string
  rootId?: string
  planReady?: boolean
  launch?: { modelSelection: ModelSelection; runtimeMode: string }
  /** Pinned or marked to stay open in T3. */
  keep?: boolean
  settled: boolean
  pending: Pending[]
  messages: Message[]
}
/** What an action needs to know about the thread it is sent to. */
export type Target = Pick<
  Thread,
  'id' | 'environmentId' | 'projectId' | 'cwd' | 'repo' | 'branch' | 'launch' | 'runId'
>
// `start` is where a new chat goes. It is absent until T3 has a model to start it with.
export type Project = { id: string; name: string; start?: Target }
export type State =
  'working' | 'decision' | 'approval' | 'review' | 'blocked' | 'error' | 'completed' | 'update' | 'uncertain'
export type Rules = { delegate: boolean; review: boolean; always: string[]; reviewer: string }
export type Memory = {
  original: string
  current: string
  progress: string
  decisions: string[]
  constraints: string[]
  risks: string[]
  evidence: Message[]
}
export type Insight = {
  state: State
  headline: string
  brief: string
  action: string
  tradeoff: string
  memory: Memory
  route:
    | 'Requires me'
    | 'Potentially delegatable'
    | 'Would request a second opinion'
    | 'Requires explicit approval'
  reason: string
}
/** What the model quoted from the thread's current exchange for the owner, already checked against that message. */
export type Focus = {
  source: string
  through?: string
  quote: string
  stakes: string
  /** Empty if the model's headline could not be used. */
  title: string
  measurements?: { label: string; value: number; unit: string }[]
  images?: { label: string; url: string }[]
}
export type Task = Omit<Thread, 'messages'> &
  Insight & {
    suggestion?: string
    since: string
    judgment?: { priority: number; related: string[]; agent: boolean; focus?: Focus | null }
    analysis?: 'pending' | 'failed'
  }
export type Mode = 'manual' | 'supervised' | 'autonomous'
export type Supervision = {
  mode: Mode
  projects: Record<string, Mode>
  sessions: Record<string, Mode>
  instructions: string
}
export type Decision = { ref?: string; at: string; id: string; title: string; mode: Mode; action: string; reason: string; suggestion?: string }
export type Development = 'fast' | 'cautious'
export type Preferences = {
  development?: Record<string, Development>
  supervision: Supervision
  reviewed?: Record<string, string>
  selected: string
  excludedProjects: string[]
  excludedThreads: string[]
  priority: string[]
  later: Record<string, string>
  rules: Rules
}
export type Snapshot = {
  history: Decision[]
  supervisor: string
  tasks: Task[]
  projects: Project[]
  threads: { id: string; title: string; projectId: string }[]
  prefs: Preferences
  online: boolean
  canAct?: boolean
  lastSync: string
  model: string
}
export type VoiceEvent = { sdp: string } | { role: string; delta: string } | { role: string; text: string } | { error: string }
export type Chat = { draft: string; entries: { question: string; answer: string; at: string }[] }
/** From the service to the page during a spoken conversation with Astra. */
export type ChiefVoiceEvent =
  | { session: string }
  | { sdp: string }
  | { listening: true }
  /** The voice is about to read this. Its sound is played only from here to the next `hush`. */
  | { say: { id: number; text: string } }
  | { hush: true }
  | { heard: { id: string; text: string; state: 'sending' | 'sent' | 'echo' | 'failed' | 'unclear' | 'playback' } }
  | { error: string }
