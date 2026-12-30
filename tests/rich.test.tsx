import test from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { renderToStaticMarkup } from 'react-dom/server'

// Node cannot load a stylesheet, so each one is an empty module here.
register('data:text/javascript,' + encodeURIComponent(
  `export const resolve = (to, context, next) => to.endsWith('.css') ? { url: 'data:text/javascript,', shortCircuit: true } : next(to, context)`,
))
const { Rich } = await import('../web/Rich.js')

const html = (text: string) => renderToStaticMarkup(<Rich text={text} />)
const list = (...items: string[]) =>
  `<span role="list" class="richList">${items.map((i) => `<span role="listitem">${i}</span>`).join('')}</span>`
const n = (number: string) => `<span class="richNumber">${number} </span>`
const table = (head: string[], ...rows: string[][]) =>
  `<span role="group" aria-label="Table" tabindex="0" class="richTable"><span role="table">${[head, ...rows]
    .map((row, r) => `<span role="row">${row.map((c) => (r ? `<span role="cell">${c}</span>` : `<span role="columnheader">${c}</span>`)).join('')}</span>`)
    .join('')}</span></span>`

test('unordered lists keep the text around them', () => {
  assert.equal(html('Two:\n\n- a\n- b\n\nDone'), 'Two:\n\n' + list('a', 'b') + '\nDone')
  assert.equal(html('* a\n* b'), list('a', 'b'))
})

test('ordered lists keep their written numbers, also across blank lines', () => {
  assert.equal(html('3. a\n\n4. b'), list(n('3.') + 'a', n('4.') + 'b'))
})

test('indented lines belong to their item', () => {
  assert.equal(html('1. a\n   - b\n   - c\n2. d'), list(n('1.') + 'a\n' + list('b', 'c'), n('2.') + 'd'))
  assert.equal(html('- a\n    - b\n- c'), list('a\n' + list('b'), 'c'))
  assert.equal(html('1. Run\n   ```\n   npm test\n   ```\n2. d'),
    list(n('1.') + 'Run\n<code class="codeBlock">npm test</code>', n('2.') + 'd'))
})

test('a table has header cells and body cells', () => {
  assert.equal(html('See\n| a | b |\n|---|:-:|\n| 1 | x \\| y |\n\nDone'), 'See\n' + table(['a', 'b'], ['1', 'x | y']) + '\nDone')
  assert.equal(html('a | b\n--- | ---\n1 | 2'), table(['a', 'b'], ['1', '2']))
})

test('a reply that is still being written', () => {
  for (const text of ['-', '- ', '1.', '| a | b |', '| a | b |\n|--', '| a | b |\n|---|']) assert.equal(html(text), text)
  assert.equal(html('- a\n-'), list('a') + '-')
  assert.equal(html('| a | b |\n|---|--'), table(['a', 'b']))
  assert.equal(html('| a | b |\n|---|---|\n| 1'), table(['a', 'b'], ['1']))
})

test('inline formatting works inside items and cells', () => {
  assert.equal(html('- **a** and `b`'), list('<strong>a</strong> and <code>b</code>'))
  assert.equal(html('| *a* |\n|---|\n| [t](https://a.test/) |'),
    table(['<em>a</em>'], ['<a href="https://a.test/" title="https://a.test/" target="_blank" rel="noopener noreferrer">t</a>']))
})

test('text that only resembles a block stays as written', () => {
  for (const text of ['a - b * c 1. d', 'a\n-b\n1.5', '* * *', '---', 'In\n2026. Then', 'a | b\nc | d', 'a | b\n---'])
    assert.equal(html(text), text)
  assert.equal(html('```\n- a\n| b |\n|---|\n```'), '<code class="codeBlock">- a\n| b |\n|---|</code>')
})

test('HTML in the text is escaped', () => {
  const [raw, safe] = ['<script>x</script>', '&lt;script&gt;x&lt;/script&gt;']
  assert.equal(html(`${raw}\n- ${raw}\n\n| ${raw} |\n|---|\n| ${raw} |`), safe + '\n' + list(safe) + '\n' + table([safe], [safe]))
})
