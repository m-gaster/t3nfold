import type { Message, Task } from './types.js'

export type MemoryHit = {
  kind: string
  title: string
  text: string
  at?: string
  project?: string
  thread?: string
  url?: string
  ref?: string
  destination?: string
  command?: string
}
export type MemoryResults = { items: MemoryHit[]; notice?: string }

export type History = {
  messages: Message[]
  findings: MemoryHit[]
}
export type HistorySearch = {
  search?(query: string, projectIds: string[]): Promise<MemoryHit[]>
  history?(task: Task): Promise<History>
}
