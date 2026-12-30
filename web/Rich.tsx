import { Fragment, memo, useState, type ReactNode } from 'react'
import './rich.css'

// Markdown as React text. Anything not recognized here stays exactly as written.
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

function Inline({ text }: { text: string }) {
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
          : bold ? <strong><Inline text={bold} /></strong>
          : italic ? <em><Inline text={italic} /></em>
          : link(m[0], label ?? url, quoted ?? bare ?? url)}
      </Fragment>,
    )
    end = m.index + m[0].length
  }
  return <>{out}{text.slice(end)}</>
}

const block = new RegExp(
  [
    /```[^\n`]*\n[^]*?(?:```|(?![^]))/, // matched only so that nothing inside it is taken for a list or table
    // An item runs on through its code blocks and through the lines indented under it.
    /^(?<pad> *)(?![-* \t]+$)(?<marker>(?:[-*]|(?<number>\d{1,3}\.))[ \t]+)(?=\S)(?<body>(?:```[^\n`]*\n[^]*?(?:```|(?![^]))|.|\n+\k<pad>[ \t])*)/,
    /^(?=.*\|)(?<head>.+)\n(?=.*\|)(?<rule>[ \t|:-]+)$(?<rows>(?:\n(?=.*\|).+)*)/,
  ]
    .map((r) => r.source)
    .join('|'),
  'gm',
)

const cells = (row: string) =>
  row.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll('\\|', '|'))

/** Lists and tables are spans with roles, because a reply is shown inside a paragraph. */
export const Rich = memo(function Rich({ text }: { text: string }) {
  const out: ReactNode[] = []
  let items: ReactNode[] | undefined // the list just before `end`, which the next item continues
  let end = 0
  for (const m of text.matchAll(block)) {
    const { pad, marker, number, body, head, rule, rows } = m.groups!
    const before = text.slice(end, m.index)
    if (body !== undefined) {
      if (!items || before.trim()) {
        items = []
        out.push(<Inline key={end} text={before} />, <span key={'b' + m.index} role="list" className="richList">{items}</span>)
      }
      const indent = new RegExp(`^[ \\t]{1,${pad.length + marker.length}}`, 'gm')
      items.push(
        <span key={m.index} role="listitem">
          {number && <span className="richNumber">{number} </span>}
          <Rich text={body.trimEnd().replace(indent, '')} />
        </span>,
      )
    } else if (head && cells(rule).length === cells(head).length && cells(rule).every((c) => /^:?-+:?$/.test(c))) {
      items = undefined
      out.push(
        <Inline key={end} text={before} />,
        <span key={'b' + m.index} role="group" aria-label="Table" tabIndex={0} className="richTable">
          <span role="table">
            {[head, ...rows.split('\n').slice(1)].map((row, r) => (
              <span key={r} role="row">
                {cells(row).map((cell, c) => <span key={c} role={r ? 'cell' : 'columnheader'}><Inline text={cell} /></span>)}
              </span>
            ))}
          </span>
        </span>,
      )
    } else continue
    end = m.index + m[0].length
    if (text[end] === '\n') end++ // the block already ends its line
  }
  return <>{out}<Inline text={text.slice(end)} /></>
})
