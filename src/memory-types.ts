export type MemoryHit = {
  kind: string
  title: string
  text: string
  at?: string
  project?: string
  thread?: string
  url?: string
  ref?: string
}
export type MemoryResults = { items: MemoryHit[]; notice?: string }

export type History = {
  messages: import('./types.js').Message[]
  findings: MemoryHit[]
}
export type HistorySearch = {
  search?(query: string, projectIds: string[]): Promise<MemoryHit[]>
  history?(task: import('./types.js').Task): Promise<History>
}
