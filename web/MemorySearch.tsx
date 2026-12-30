import { useEffect, useState } from 'react'
import type { MemoryHit, MemoryResults } from '../src/memory-types.js'

async function load(url: string, signal: AbortSignal): Promise<MemoryResults> {
  let res = await fetch(url, { signal })
  if (res.status === 401) {
    await fetch('/', { signal }) // renews the session after a server restart
    res = await fetch(url, { signal })
  }
  if (!res.ok) throw Error(`Memory could not be loaded (HTTP ${res.status}).`)
  return res.json()
}

// Keeps the previous data while a new URL loads. Aborted responses never reach state.
function useMemory(url: string, delay = 0) {
  const [state, setState] = useState<{ url?: string; data?: MemoryResults; error?: string }>({})
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const abort = new AbortController()
    const put = (next: { data?: MemoryResults; error?: string }) => {
      if (!abort.signal.aborted) setState({ url, ...next })
    }
    const timer = setTimeout(() => {
      load(url, abort.signal).then(
        (data) => put({ data }),
        (e: Error) => put({ error: e.message }),
      )
    }, delay)
    return () => {
      clearTimeout(timer)
      abort.abort()
    }
  }, [url, attempt])
  const retry = () => {
    setState({})
    setAttempt((n) => n + 1)
  }
  return { ...state, loading: state.url !== url, retry }
}

const Failed = ({ error, retry }: { error: string; retry: () => void }) => (
  <p className="memoryNotice" role="alert">
    {error}{' '}
    <button className="link" onClick={retry}>
      Try again
    </button>
  </p>
)

const Byline = ({ hit, matched }: { hit: MemoryHit; matched?: boolean }) => (
  <div className="memoryByline">
    <span className="memoryKind">{hit.kind}</span>
    {hit.project && <span>{hit.project}</span>}
    {hit.at && !Number.isNaN(Date.parse(hit.at)) && (
      <time dateTime={hit.at}>
        {new Date(hit.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
      </time>
    )}
    {matched && <span className="memoryMatched">Search match</span>}
  </div>
)

const Source = ({ url }: { url: string }) => (
  <a className="link" href={url} target="_blank" rel="noopener noreferrer">
    Open in T3 <span aria-hidden="true">↗</span>
  </a>
)

function Context({ hit }: { hit: MemoryHit }) {
  const params = new URLSearchParams({ thread: hit.thread! })
  if (hit.ref) params.set('ref', hit.ref)
  if (hit.at) params.set('at', hit.at)
  const { data, error, loading, retry } = useMemory('/api/memory/context?' + params)
  return (
    <section className="memoryContext" aria-label="Original context" aria-busy={loading}>
      {loading && <p role="status">Loading context…</p>}
      {error && <Failed error={error} retry={retry} />}
      {data?.notice && (
        <p className="memoryNotice" role="status">
          {data.notice}
        </p>
      )}
      {data && !data.items.length && <p role="status">No original context was found.</p>}
      {data?.items.map((x, i) => {
        const matched = !!hit.ref && x.thread === hit.thread && x.ref === hit.ref
        return (
          <div key={i} className={'memoryPassage' + (matched ? ' matched' : '')}>
            <Byline hit={{ ...x, project: undefined }} matched={matched} />
            {x.title !== hit.title && <h4>{x.title}</h4>}
            <p className="memoryText">{x.text}</p>
            {x.url && x.url !== hit.url && <Source url={x.url} />}
          </div>
        )
      })}
    </section>
  )
}

function Hit({ hit }: { hit: MemoryHit }) {
  const [full, setFull] = useState(false)
  const [context, setContext] = useState(false)
  const long = hit.text.length > 280 || hit.text.split('\n').length > 4
  return (
    <li className="memoryHit">
      <Byline hit={hit} />
      <h3>{hit.title}</h3>
      <p className={'memoryText' + (long && !full ? ' clamped' : '')}>{hit.text}</p>
      <div className="memoryActions">
        {long && (
          <button className="link" aria-expanded={full} onClick={() => setFull(!full)}>
            {full ? 'Show less' : 'Show full text'}
          </button>
        )}
        {hit.thread && (
          <button className="link" aria-expanded={context} onClick={() => setContext(!context)}>
            {context ? 'Hide context' : 'Show context'}
          </button>
        )}
        {hit.url && <Source url={hit.url} />}
      </div>
      {hit.destination && (
        <a
          className="link"
          target="_blank"
          rel="noopener noreferrer"
          href={
            'https://app.t3.codes/threads/' + hit.destination.split('/').map(encodeURIComponent).join('/')
          }
        >
          Open delegated chat ↗
        </a>
      )}
      {context && <Context hit={hit} />}
    </li>
  )
}

export function MemorySearch() {
  const [query, setQuery] = useState('')
  const q = query.trim()
  const { data, error, loading, retry } = useMemory('/api/memory?' + new URLSearchParams({ q }), q ? 200 : 0)
  const count = data?.items.length ?? 0
  return (
    <div className="memorySearch">
      <input
        className="memoryQuery"
        data-autofocus
        type="search"
        aria-label="Search memory"
        placeholder="Search instructions, decisions and actions"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <p className="memoryStatus" role="status">
        {loading
          ? q
            ? 'Searching…'
            : 'Loading recent records…'
          : error
            ? ''
            : !count
              ? q
                ? `Nothing found for “${q}”.`
                : 'No records yet.'
              : q
                ? `${count} ${count === 1 ? 'result' : 'results'}`
                : 'Recent'}
      </p>
      {error && <Failed error={error} retry={retry} />}
      {data?.notice && (
        <p className="memoryNotice" role="status">
          {data.notice}
        </p>
      )}
      <ul className="memoryResults" aria-label="Memory results" aria-busy={loading}>
        {data?.items.map((hit, i) => (
          <Hit key={[hit.kind, hit.thread, hit.ref, hit.at, hit.title, i].join('|')} hit={hit} />
        ))}
      </ul>
    </div>
  )
}
