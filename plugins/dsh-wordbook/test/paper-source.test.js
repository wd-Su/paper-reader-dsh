import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'

function translationRoute(config, prompts = [], respond = () => ({ translation: '推理', kind: 'word' })) {
  let handler
  const llm = {
    async *stream({ messages }) {
      prompts.push(messages[0].content[0].text)
      yield { type: 'text-delta', text: JSON.stringify(respond(prompts.at(-1))) }
    },
  }
  apply({
    get: name => name === 'llm' ? llm : null,
    connection: { fetch: { register: route => { handler = route.fetch } } },
    effect: fn => fn(),
  }, config)
  return async body => {
    const response = await handler(new Request('https://local.test/api/wordbook', { method: 'POST', body: JSON.stringify(body) }))
    return response.json()
  }
}

test('an unconfigured installation records translations under the current DSH home', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'dsh-wordbook-home-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  t.after(async () => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(dir, { recursive: true, force: true })
  })
  const result = await translationRoute()({ text: 'inference' })
  assert.equal(result.ok, true)
  const relative = path.relative(path.join(dir, 'wordbook', 'entries'), result.file).split(path.sep).join('/')
  assert.match(relative, /^\d{4}-\d{2}\/\d{4}-\d{2}-\d{2}\.jsonl$/)
  assert.equal(JSON.parse(await readFile(result.file, 'utf8')).id, result.entry.id)
})

test('paper entries keep their context, cache within the source and retry storage failures', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'dsh-wordbook-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const storageDir = path.join(dir, 'words')
  const prompts = []
  const translate = translationRoute({ storageDir }, prompts)
  const page = 'paper-reader://document/' + 'a'.repeat(64) + '#page='
  const send = overrides => translate({ text: 'inference', context: 'graph inference methods', pageTitle: 'A paper', pagePath: page + 1, ...overrides })

  // A single failed write must not poison later requests on the plugin's write queue.
  await writeFile(storageDir, '')
  assert.equal((await send()).ok, false)
  await rm(storageDir)
  const legacyDir = path.join(storageDir, 'entries', '2019-04')
  const legacyFile = path.join(legacyDir, '2019-04-05.jsonl')
  const legacy = JSON.stringify({ schema: 'dsh.wordbook.entry', schemaVersion: 1, text: 'earlier word' }) + '\n'
  await mkdir(legacyDir, { recursive: true })
  await writeFile(legacyFile, legacy)
  const first = await send()
  assert.equal(first.ok, true)
  assert.equal(first.entry.origin.surface, 'paper-reader')
  assert.deepEqual(first.entry.context, { snippet: 'graph inference methods', pageTitle: 'A paper', pagePath: page + 1 })
  assert.ok(prompts.at(-1).includes(page + 1))
  assert.equal((await send()).cached, true)
  assert.equal((await send({ pagePath: page + 2 })).cached, false)
  assert.equal((await send({ context: 'logical inference theorem' })).cached, false)
  assert.equal((await send({ force: true })).cached, false)
  const chat = await send({ pageTitle: 'Chat', pagePath: '/' })
  assert.equal(chat.cached, false)
  assert.equal(chat.entry.origin.surface, 'web-ui')
  assert.equal((await send({ context: 'different chat', pagePath: '/chat' })).entry.id, chat.entry.id)
  const records = (await readFile(first.file, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(records.map(r => r.context.pagePath), [page + 1, page + 2, page + 1, page + 1, '/'])
  assert.equal(await readFile(legacyFile, 'utf8'), legacy)
})

test('annotation requests fill in a missing word pronunciation and leave sentences alone', async t => {
  const storageDir = await mkdtemp(path.join(tmpdir(), 'dsh-pronunciation-'))
  t.after(() => rm(storageDir, { recursive: true, force: true }))
  const prompts = []
  const translate = translationRoute({ storageDir }, prompts, prompt => {
    if (prompt.startsWith('Give the pronunciation')) return { phonetic: '/tʃɑːdʒ/' }
    if (prompt.includes('a full sentence.')) return { kind: 'sentence', language: 'en', translation: '一个完整的句子。' }
    return { kind: 'word', language: 'en', translation: '电荷' }
  })
  const first = await translate({ text: 'charge' })
  assert.equal(first.entry.phonetic, null)
  const note = await translate({ text: 'charge', includePronunciation: true })
  assert.equal(note.entry.translation, '电荷')
  assert.equal(note.entry.phonetic, '/tʃɑːdʒ/')
  assert.notEqual(note.entry.id, first.entry.id)
  assert.equal((await translate({ text: 'charge', includePronunciation: true })).entry.id, note.entry.id)
  assert.equal(prompts.length, 2)
  const sentence = await translate({ text: 'a full sentence.', includePronunciation: true })
  assert.equal(sentence.entry.phonetic, null)
  assert.equal(prompts.length, 3)
})
