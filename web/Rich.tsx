import { Fragment, memo, useState, type ReactNode } from 'react'

// Inline Markdown as React text. Anything not recognized here stays exactly as written.
const token = new RegExp(
  [
    /```[^\n`]*\n(?<fence>[^]*?)\n?(?:```\n?|$)/, // an unclosed block is still being written
    /`(?<code>[^`\n]+)`/,
    /(?<![\w*/])\*\*(?=\S)(?<bold>.+?)(?<=\S)\*\*(?![\w*])/,
    /(?<![\w*/])(?:\*(?=\S)(?<star>[^*\n]+)(?<=\S)\*|_(?=\S)(?<under>[^_\n]+)(?<=\S)_)(?![\w*/]|\.\w)/,
    /\[(?<label>(?:[^[\]\n]|\[[^[\]\n]*\])+)\]\((?:<(?<quoted>[^<>\n]+)>|(?<bare>(?:[^\s()]|\([^\s()]*\))+))\)/,
    /(?<url>https:\/\/(?:[^\s()<>"`*]|\([^\s()]*\))*(?:[^\s()<>"`*.,;:!?'\]]|\([^\s()]*\)))/,
  ]
    .map((r) => r.source)
    .join('|'),
  'g',
)

/** A local file by its short name. It is not a link, because a browser cannot open it. */
function FileName({ name, path }: { name: string; path: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="fileName" title={path} aria-expanded={open} onClick={() => setOpen(!open)}>
        {name}
      </button>
      {open && <code className="filePath">{path}</code>}
    </>
  )
}

function link(raw: string, label: string, to: string) {
  const name = label.replace(/^[`*]+|[`*]+$/g, '') || label
  if (/^https:/i.test(to) && URL.canParse(to))
    return (
      <a href={to} title={to} target="_blank" rel="noopener noreferrer" className={label === to ? 'bareUrl' : undefined}>
        {name}
      </a>
    )
  // Other schemes stay as text. In "chief.ts:116" the colon starts a line number.
  if (/^[a-z][a-z\d+.-]*:(?!\d)/i.test(to)) return raw
  return <FileName name={name === to ? to.slice(to.lastIndexOf('/') + 1) || to : name} path={to} />
}

export const Rich = memo(function Rich({ text }: { text: string }) {
  const out: ReactNode[] = []
  let end = 0
  for (const m of text.matchAll(token)) {
    const { fence, code, bold, star, under, label, quoted, bare, url } = m.groups!
    const italic = star ?? under
    out.push(
      text.slice(end, m.index),
      <Fragment key={m.index}>
        {fence !== undefined ? <code className="codeBlock">{fence}</code>
          : code ? <code>{code}</code>
          : bold ? <strong><Rich text={bold} /></strong>
          : italic ? <em><Rich text={italic} /></em>
          : link(m[0], label ?? url, quoted ?? bare ?? url)}
      </Fragment>,
    )
    end = m.index + m[0].length
  }
  return <>{out}{text.slice(end)}</>
})
