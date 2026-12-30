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
