export type Message = { id: string; role: 'user' | 'assistant' | 'system'; text: string; at: string }
export type Pending = { id: string; kind: 'approval' | 'question'; text: string }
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
  status: 'running' | 'idle' | 'error' | 'unknown'
  planReady?: boolean
  settled: boolean
  pending: Pending[]
  messages: Message[]
}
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
export type Task = Omit<Thread, 'messages'> & Insight & { since: string }
export type Preferences = {
  selected: string
  excludedProjects: string[]
  excludedThreads: string[]
  priority: string[]
  later: Record<string, string>
  rules: Rules
}
export type Snapshot = {
  tasks: Task[]
  projects: { id: string; name: string }[]
  threads: { id: string; title: string; projectId: string }[]
  prefs: Preferences
  online: boolean
  lastSync: string
  model: string
}
export type Chat = { draft: string; entries: { question: string; answer: string; at: string }[] }
