import test from 'node:test'
import assert from 'node:assert/strict'
import { generate, generateSort, metrics, sortingResult } from '../src/model.js'

test('sort accounting includes cache reads once and selects the final answer', () => {
  const usage: unknown[] = []
  const output = [
    { type: 'item.completed', item: { type: 'agent_message', text: 'thinking' } },
    { type: 'item.completed', item: { type: 'agent_message', text: 'answer' } },
    { type: 'turn.completed', usage: { input_tokens: 200, cached_input_tokens: 150, output_tokens: 10 } },
  ]
    .map((event) => JSON.stringify(event))
    .join('\n')
  assert.equal(
    sortingResult(output, false, (u) => usage.push(u)),
    'answer',
  )
  assert.equal(
    sortingResult(
      JSON.stringify({
        result: 'answer',
        usage: {
          input_tokens: 30,
          cache_creation_input_tokens: 20,
          cache_read_input_tokens: 150,
          output_tokens: 10,
        },
      }),
      true,
      (u) => usage.push(u),
    ),
    'answer',
  )
  assert.deepEqual(usage, [
    { input: 200, cached: 150, written: 0, output: 10 },
    { input: 200, cached: 150, written: 20, output: 10 },
  ])
  assert.throws(() => sortingResult('{"type":"turn.failed"}', false, () => {}))
})

test('only sorter calls use the sorting effort and accounting', async () => {
  const prompt = { system: '', user: '' }
  const provider = {
    name: 'fixture',
    async generate(p: import('../src/model.js').Prompt) {
      p.sorting?.record({ input: 100, cached: 40, written: 0, output: 5 })
      return p.sorting?.effort ?? 'private'
    },
  }
  assert.equal(await generate(provider, prompt), 'private')
  assert.equal(metrics.sorting.calls, 0)
  assert.equal(
    await generateSort(provider, prompt),
    ['low', 'high'].includes(process.env.T3NFOLD_SORT_EFFORT ?? '')
      ? process.env.T3NFOLD_SORT_EFFORT
      : 'medium',
  )
  assert.equal(metrics.sorting.measured, 1)
  assert.equal(metrics.sorting.input, 100)
})
