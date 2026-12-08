/**
 * Host half of the wordbook bundle.
 *
 * Owns one exact Fetch route on the Connection's `/api` channel:
 *
 *   POST /api/wordbook   { text, context?, pageTitle?, pagePath?, targetLanguage?, force? }
 *
 * It asks the composed LLM service (DeepSeek by default) for a structured
 * translation, then appends one normalized JSONL entry to the user's wordbook
 * directory. The Client half only renders the floating panel.
 *
 * No runtime package imports: Node built-ins only, so the bundle resolves the
 * same way from a linked directory and from a packed install.
 */
import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'

export const inject = ['connection', 'llm']

const PLUGIN_NAME = '@local/dsh-wordbook'
const PLUGIN_VERSION = '0.3.0'
const PAPER_PAGE = /^paper-reader:\/\/document\/[a-f0-9]{64}#page=[1-9]\d*$/
const ROUTE_PATH = '/api/wordbook'
const SCHEMA_NAME = 'dsh.wordbook.entry'
const SCHEMA_VERSION = 1

const DEFAULTS = {
  /** Root of the wordbook. Entries land in <storageDir>/entries/<YYYY-MM>/<YYYY-MM-DD>.jsonl */
  storageDir: '',
  /** Explicit route override; both empty means "follow the harness default model". */
  provider: '',
  model: '',
  /** Used only when the default model cannot be read. */
  fallbackProvider: 'deepseek-official',
  fallbackModel: 'deepseek-flash',
  /** 'auto' lets the model pick (Chinese source -> English, otherwise Chinese); or pin a tag. */
  targetLanguage: 'auto',
  maxChars: 4000,
  maxContextChars: 1200,
  maxBodyBytes: 128 * 1024,
  maxTokens: 1200,
  timeoutMs: 60000,
  /** Reuse a translation for the same text/target within this window instead of calling the model. */
  cacheMinutes: 10,
}

const SYSTEM_PROMPT = [
  'You are a precise translation assistant embedded in DeepSeek Harness.',
  'The user selected a fragment of the interface: a word, a phrase, a sentence, or a paragraph.',
  'Use the surrounding context to disambiguate, then translate and describe the background.',
  'Reply with exactly one JSON object and nothing else — no markdown fence, no commentary.',
].join(' ')

function resolveConfig(raw) {
  const input = raw && typeof raw === 'object' ? raw : {}
  const config = { ...DEFAULTS }
  for (const key of Object.keys(DEFAULTS)) {
    const value = input[key]
    if (value === undefined || value === null) continue
    if (typeof DEFAULTS[key] === 'number') {
      const number = Number(value)
      if (Number.isFinite(number) && number > 0) config[key] = number
      continue
    }
    if (typeof value === 'string' && value.trim() !== '') config[key] = value.trim()
  }
  config.targetLanguage = normalizeTargetLanguage(config.targetLanguage)
  return config
}

function normalizeTargetLanguage(value) {
  const text = String(value || '').trim()
  if (!text || text.toLowerCase() === 'auto') return 'auto'
  if (/^(zh|zh-cn|zh-hans|chinese|中文)$/i.test(text)) return 'zh-Hans'
  if (/^(en|en-us|english|英文)$/i.test(text)) return 'en'
  return text
}

function nowLocal() {
  const date = new Date()
  const pad = (value, width = 2) => String(value).padStart(width, '0')
  const offsetMinutes = -date.getTimezoneOffset()
  const sign = offsetMinutes >= 0 ? '+' : '-'
  const absolute = Math.abs(offsetMinutes)
  return {
    date,
    iso:
      `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
      `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}` +
      `${sign}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}`,
    stamp: `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
      `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`,
    year: String(date.getFullYear()),
    month: pad(date.getMonth() + 1),
    day: pad(date.getDate()),
  }
}

function makeId(stamp) {
  return `${stamp}-${crypto.randomBytes(3).toString('hex')}`
}

function countWords(text) {
  const latin = text.match(/[A-Za-z0-9\u00c0-\u024f]+(?:['’-][A-Za-z0-9\u00c0-\u024f]+)*/g)
  const cjk = text.match(/[\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g)
  return (latin ? latin.length : 0) + (cjk ? cjk.length : 0)
}

function detectLanguage(text) {
  const cjk = (text.match(/[\u3400-\u4dbf\u4e00-\u9fff]/g) || []).length
  const kana = (text.match(/[\u3040-\u30ff]/g) || []).length
  const hangul = (text.match(/[\uac00-\ud7af]/g) || []).length
  const latin = (text.match(/[A-Za-z]/g) || []).length
  if (kana > 2 && kana >= cjk / 3) return 'ja'
  if (hangul > 2) return 'ko'
  if (cjk > 0 && cjk >= latin / 2) return 'zh-Hans'
  if (/[А-Яа-яЁё]/.test(text)) return 'ru'
  if (latin > 0) return 'en'
  return 'und'
}

function guessKind(text) {
  const trimmed = text.trim()
  if (!trimmed) return 'word'
  const cjk = /[\u3400-\u9fff]/.test(trimmed)
  if (cjk) {
    if (trimmed.length <= 4) return 'word'
    if (trimmed.length <= 18 && !/[。！？；]/.test(trimmed)) return 'phrase'
    if (/[。！？；]/.test(trimmed) || trimmed.length > 60) return 'paragraph'
    return 'sentence'
  }
  const words = trimmed.split(/\s+/).filter(Boolean)
  if (words.length <= 1) return 'word'
  if (words.length <= 3 && !/[.!?。！？]/.test(trimmed)) return 'phrase'
  if (words.length > 60 && /\n/.test(trimmed)) return 'paragraph'
  return 'sentence'
}

const KINDS = new Set(['word', 'phrase', 'sentence', 'paragraph'])

function normalizeWhitespace(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim()
}

function trimContext(snippet, config) {
  const text = normalizeWhitespace(snippet)
  if (!text) return ''
  return text.length > config.maxContextChars ? text.slice(0, config.maxContextChars) : text
}

function buildPrompt({ text, context, pageTitle, pagePath, targetLanguage }) {
  const target = targetLanguage === 'auto'
    ? 'If the fragment is mainly Chinese, translate it into natural English; otherwise translate it into natural Simplified Chinese.'
    : `Translate it into "${targetLanguage}".`
  const lines = [
    'Translate the selected fragment and describe where it comes from.',
    '',
    'SELECTED TEXT:',
    '"""',
    text,
    '"""',
  ]
  if (context) {
    lines.push('', 'SURROUNDING CONTEXT (may be partial, for disambiguation only):', '"""', context, '"""')
  }
  if (pageTitle) lines.push('', `PAGE TITLE: ${pageTitle}`)
  if (pagePath) lines.push(`PAGE PATH: ${pagePath}`)
  lines.push(
    '',
    'Return one JSON object with exactly these keys:',
    '{"kind":"word|phrase|sentence|paragraph","language":"<BCP-47-ish source language, e.g. en, zh-Hans, ja>","targetLanguage":"<zh-Hans or en>","translation":"<the translation only>","phonetic":"<British IPA in slashes for English, pinyin with tone marks for Chinese, otherwise empty>","background":"<one short Chinese sentence, <= 60 chars, describing the simple background of this fragment>"}',
    '',
    `Rules: ${target}`,
    'Keep code identifiers, file paths, product names and variable names untranslated.',
    'For an English word or short phrase, include its British IPA in "phonetic". For a Chinese word or short phrase include pinyin with tone marks. Leave this field empty for sentences, paragraphs or an unknown pronunciation.',
    '"kind" classifies the selected fragment, not the page. Write "background" in Chinese.',
  )
  return lines.join('\n')
}

function parseModelOutput(raw) {
  let text = String(raw || '').trim()
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start >= 0 && end > start) {
    const candidate = text.slice(start, end + 1)
    try {
      const parsed = JSON.parse(candidate)
      if (parsed && typeof parsed === 'object') return parsed
    } catch {
      /* fall through to the plain-text fallback */
    }
  }
  return undefined
}

function pickString(value, fallback = '') {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback
}

function needsPronunciation(entry) {
  return !entry.phonetic && ['word', 'phrase'].includes(entry.kind) && /^(en|zh)(-|$)/i.test(entry.language)
}

function buildEntry({ input, output, route, config }) {
  const text = input.text
  const parsed = output.parsed
  const kindCandidate = pickString(parsed && parsed.kind, '').toLowerCase()
  const kind = KINDS.has(kindCandidate) ? kindCandidate : guessKind(text)
  const language = pickString(parsed && parsed.language, detectLanguage(text)).slice(0, 32)
  const translation = parsed ? pickString(parsed.translation) : output.rawText
  if (!translation || (!parsed && /^\s*(?:\x60\x60\x60json\b|\{)/iu.test(translation))) {
    throw new Error('模型未返回有效译文，请重新翻译。')
  }
  const phonetic = normalizeWhitespace(pickString(parsed && parsed.phonetic, ''))
  const targetCandidate = pickString(parsed && parsed.targetLanguage, '')
  const targetLanguage = normalizeTargetLanguage(
    targetCandidate || (config.targetLanguage === 'auto' ? (language.startsWith('zh') ? 'en' : 'zh-Hans') : config.targetLanguage),
  )
  const background = normalizeWhitespace(pickString(parsed && parsed.background, ''))
  const clock = nowLocal()

  const entry = {
    schema: SCHEMA_NAME,
    schemaVersion: SCHEMA_VERSION,
    id: makeId(clock.stamp),
    createdAt: clock.iso,
    kind,
    text,
    language,
    phonetic: phonetic || null,
    translation,
    targetLanguage,
    background: background || null,
  }
  if (input.textRaw && input.textRaw !== text) entry.textRaw = input.textRaw
  entry.context = {
    snippet: input.context || null,
    pageTitle: input.pageTitle || null,
    pagePath: input.pagePath || null,
  }
  entry.model = { provider: route.provider, model: route.model }
  entry.stats = { chars: text.length, words: countWords(text), lines: text.split('\n').length }
  entry.origin = { plugin: PLUGIN_NAME, version: PLUGIN_VERSION, surface: PAPER_PAGE.test(input.pagePath) ? 'paper-reader' : 'web-ui' }
  return entry
}

async function readJsonBody(request, limit) {
  const text = await request.text()
  if (!text) return {}
  if (Buffer.byteLength(text, 'utf8') > limit) {
    const error = new Error('request body too large')
    error.status = 413
    throw error
  }
  try {
    return JSON.parse(text)
  } catch {
    const error = new Error('request body must be JSON')
    error.status = 400
    throw error
  }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

function fail(status, code, message) {
  return json({ ok: false, error: { code, message } }, status)
}

export function apply(ctx, rawConfig) {
  const config = resolveConfig(rawConfig)
  const cache = new Map()
  let writeChain = Promise.resolve()

  const storageDir = path.resolve(config.storageDir || path.join(process.env.DSH_HOME || path.join(homedir(), '.dsh'), 'wordbook'))
  ctx.logger?.info?.(`wordbook: storing entries under ${path.join(storageDir, 'entries')}`)

  function routeFor() {
    if (config.provider && config.model) return { provider: config.provider, model: config.model }
    const defaultModel = ctx.get('agentDefaultModel')
    if (defaultModel && typeof defaultModel.currentSelection === 'function') {
      try {
        const selection = defaultModel.currentSelection()
        if (selection && typeof selection.provider === 'string' && typeof selection.model === 'string') {
          return { provider: selection.provider, model: selection.model }
        }
      } catch {
        /* fall back below */
      }
    }
    return { provider: config.fallbackProvider, model: config.fallbackModel }
  }

  async function callModel(prompt, signal) {
    const llm = ctx.get('llm') || ctx.llm
    if (!llm || typeof llm.stream !== 'function') throw new Error('LLM 服务不可用')
    const route = routeFor()
    const messages = [{ role: 'user', content: [{ type: 'text', text: prompt }] }]

    const run = async (controls) => {
      let stream
      let options
      if (typeof llm.prepareCall === 'function') {
        const prepared = await llm.prepareCall(
          { provider: route.provider, model: route.model, maxTokens: config.maxTokens, ...controls },
          signal,
        )
        options = { ...prepared.config, system: SYSTEM_PROMPT, messages, signal }
        stream = prepared.stream(options)
      } else {
        options = { provider: route.provider, model: route.model, maxTokens: config.maxTokens, ...controls, system: SYSTEM_PROMPT, messages, signal }
        stream = llm.stream(options)
      }
      let text = ''
      let terminal
      for await (const chunk of stream) {
        if (chunk.type === 'text-delta') {
          text += chunk.text
        } else if (chunk.type === 'finish') {
          terminal = chunk.reason
          if (terminal && (terminal.kind === 'error' || terminal.kind === 'aborted')) {
            const failure = terminal.failure || {}
            const error = new Error(failure.message || '模型调用失败')
            error.code = failure.code
            error.status = failure.status
            throw error
          }
        }
      }
      const trimmed = text.trim()
      if (!trimmed) throw new Error('模型没有返回内容')
      return trimmed
    }

    // Disabled thinking keeps the round trip short and is the proven configuration for
    // translation on DeepSeek; a route that does not offer that effort still gets a retry.
    let rawText
    try {
      rawText = await run({ reasoningEffort: 'off' })
    } catch (error) {
      if (signal && signal.aborted) throw error
      rawText = await run({})
    }
    return { rawText, route }
  }

  async function appendEntry(entry, signal) {
    const clockNow = nowLocal()
    const directory = path.join(storageDir, 'entries', `${clockNow.year}-${clockNow.month}`)
    const file = path.join(directory, `${clockNow.year}-${clockNow.month}-${clockNow.day}.jsonl`)
    const line = `${JSON.stringify(entry)}\n`
    const write = writeChain.then(async () => {
      await fs.mkdir(directory, { recursive: true })
      signal.throwIfAborted()
      await fs.appendFile(file, line, 'utf8')
    })
    // Let the caller see this error while keeping subsequent writes available for retries.
    writeChain = write.catch(() => {})
    await write
    return file
  }

  async function translate(body, signal) {
    const textRaw = typeof body.text === 'string' ? body.text : ''
    const text = normalizeWhitespace(textRaw)
    if (!text) return fail(400, 'EMPTY_TEXT', '没有可翻译的文字')
    if (text.length > config.maxChars) {
      return fail(413, 'TEXT_TOO_LONG', `选中文字超过 ${config.maxChars} 个字符`)
    }
    const targetLanguage = normalizeTargetLanguage(body.targetLanguage || config.targetLanguage)
    const context = trimContext(body.context, config)
    const pageTitle = normalizeWhitespace(body.pageTitle).slice(0, 200)
    const pagePath = normalizeWhitespace(body.pagePath).slice(0, 300)
    const identity = PAPER_PAGE.test(pagePath) ? [targetLanguage, text, pagePath, context] : [targetLanguage, text]
    const cacheKey = crypto.createHash('sha1').update(JSON.stringify(identity)).digest('hex')
    const cached = cache.get(cacheKey)
    const reuse = !body.force && cached && Date.now() - cached.at < config.cacheMinutes * 60_000
    const includePronunciation = body.includePronunciation === true
    if (reuse && (!includePronunciation || cached.checkedPronunciation || !needsPronunciation(cached.entry))) {
      return json({ ok: true, cached: true, entry: cached.entry, file: cached.file })
    }

    const timeout = AbortSignal.timeout(config.timeoutMs)
    const composed = signal ? AbortSignal.any([signal, timeout]) : timeout
    let entry
    if (reuse) {
      entry = { ...cached.entry }
    } else {
      const prompt = buildPrompt({ text, context, pageTitle, pagePath, targetLanguage })
      const output = await callModel(prompt, composed)
      const parsed = parseModelOutput(output.rawText)
      const input = { text, textRaw, context, pageTitle, pagePath }
      entry = buildEntry({ input, output: { parsed, rawText: output.rawText }, route: output.route, config })
    }
    if (includePronunciation && needsPronunciation(entry)) {
      const format = entry.language.toLowerCase().startsWith('zh') ? 'pinyin with tone marks' : 'British IPA in slashes'
      const followUp = 'Give the pronunciation of the selected text in this context. Return only {"phonetic":"…"} using ' + format +
        '. If the pronunciation is unknown, leave it empty. Input data: ' + JSON.stringify({ text, context, translation: entry.translation })
      try {
        const reading = await callModel(followUp, composed)
        entry.phonetic = normalizeWhitespace(pickString(parseModelOutput(reading.rawText)?.phonetic)) || null
      } catch (error) {
        if (signal?.aborted) throw error
        // A missing pronunciation should not discard a successful translation.
      }
    }
    if (reuse) {
      if (!entry.phonetic) {
        cached.checkedPronunciation = true
        return json({ ok: true, cached: true, entry: cached.entry, file: cached.file })
      }
      const clock = nowLocal()
      entry.id = makeId(clock.stamp)
      entry.createdAt = clock.iso
    }
    const file = await appendEntry(entry, signal || composed)
    cache.set(cacheKey, { at: Date.now(), entry, file, checkedPronunciation: includePronunciation })
    if (cache.size > 200) cache.delete(cache.keys().next().value)
    return json({ ok: true, cached: false, entry, file })
  }

  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: ROUTE_PATH,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async (request) => {
          try {
            const body = await readJsonBody(request, config.maxBodyBytes)
            return await translate(body, request.signal)
          } catch (error) {
            if (error && error.name === 'AbortError') return fail(499, 'ABORTED', '请求已取消')
            if (error && error.name === 'TimeoutError') return fail(504, 'TIMEOUT', '翻译超时，请重试')
            const status = typeof error?.status === 'number' ? error.status : 500
            const code = typeof error?.code === 'string' ? error.code : 'TRANSLATE_FAILED'
            ctx.logger?.error?.(`wordbook: translate failed: ${error?.message}`)
            return fail(status, code, error?.message || '翻译失败')
          }
        },
      }),
    'wordbook: /api/wordbook route',
  )
}
