// Keep schema version 1 so existing JSONL wordbooks can continue in place.
import crypto from 'node:crypto'
import manifest from '../../package.json' with {type:'json'}

export const isPaperPage = path => /^paper-reader:\/\/document\/[a-f0-9]{64}#page=[1-9]\d*$/.test(path)

export function normalizeTargetLanguage(value) {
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
    iso:
      `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
      `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}` +
      `${sign}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}`,
    stamp: `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
      `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`,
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

export function normalizeWhitespace(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim()
}

export function buildPrompt({ text, context, pageTitle, pagePath, targetLanguage }) {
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

export function parseModelOutput(raw) {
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

export function needsPronunciation(entry) {
  return !entry.phonetic && ['word', 'phrase'].includes(entry.kind) && /^(en|zh)(-|$)/i.test(entry.language)
}

export function buildEntry({ input, output, route }) {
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
    targetCandidate || (input.targetLanguage === 'auto' ? (language.startsWith('zh') ? 'en' : 'zh-Hans') : input.targetLanguage),
  )
  const background = normalizeWhitespace(pickString(parsed && parsed.background, ''))
  const clock = nowLocal()

  const entry = {
    schema: 'dsh.wordbook.entry',
    schemaVersion: 1,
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
  entry.origin = { plugin: manifest.name, version: manifest.version, surface: isPaperPage(input.pagePath) ? 'paper-reader' : 'web-ui' }
  return entry
}
