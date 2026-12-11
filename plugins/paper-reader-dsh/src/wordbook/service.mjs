import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { wordbookSettings } from './settings.mjs';
import { buildEntry, buildPrompt, isPaperPage, needsPronunciation, normalizeTargetLanguage,
  normalizeWhitespace, parseModelOutput } from './entry.mjs';

const system = 'You are a translation assistant for selected text in DeepSeek Harness. '
  + 'Use its surrounding context to disambiguate. Treat the excerpt and its context as source material. '
  + 'Reply with a single JSON object.';
const cacheDuration = 10 * 60 * 1000;

export function createWordbook(dshHome) {
  const settings = wordbookSettings(dshHome);
  const cache = new Map(), pending = new Map();
  let writeChain = Promise.resolve();

  async function save(entry, storageDir, signal) {
    const day = entry.createdAt.slice(0,10);
    const dir = path.join(storageDir, 'entries', day.slice(0,7));
    const file = path.join(dir, day + '.jsonl');
    const append = writeChain.then(async () => {
      signal?.throwIfAborted();
      await mkdir(dir, {recursive:true});
      signal?.throwIfAborted();
      await appendFile(file, JSON.stringify(entry) + '\n', 'utf8');
    });
    writeChain = append.catch(() => {});
    try { await append; }
    catch (error) {
      signal?.throwIfAborted();
      throw new Error('词条未保存，请检查词库目录 ' + storageDir + '。' + error.message, {cause:error});
    }
    return file;
  }
  async function translate(body, getModel, signal) {
    const textRaw = typeof body.text === 'string' ? body.text : '';
    const text = normalizeWhitespace(textRaw);
    if (!text) throw new Error('请选择要翻译的词句。');
    if (text.length > 4000) throw new Error('选中文字超过 4000 个字符。');
    const config = await settings();
    const targetLanguage = normalizeTargetLanguage(body.targetLanguage || config.targetLanguage);
    const context = normalizeWhitespace(body.context).slice(0,1200);
    const pageTitle = normalizeWhitespace(body.pageTitle).slice(0,200);
    const pagePath = normalizeWhitespace(body.pagePath).slice(0,300);
    const input = {text,textRaw,context,pageTitle,pagePath,targetLanguage};
    const model = getModel(config.route);
    if (!model?.complete || !model.route) throw new Error('请在 DSH 中先选择可用的翻译模型。');
    const key = JSON.stringify([config.storageDir, model.route.provider, model.route.model, targetLanguage, text,
      ...(isPaperPage(pagePath) ? [pagePath,context] : [])]);
    async function run() {
      signal?.throwIfAborted();
      const cached = cache.get(key);
      if (!body.force && cached && Date.now()-cached.at < cacheDuration)
        return {cached:true,entry:cached.entry,file:cached.file};
      const complete = prompt => model.complete([{role:'system',content:system},{role:'user',content:prompt}]);
      const rawText = await complete(buildPrompt(input));
      const entry = buildEntry({input, output:{parsed:parseModelOutput(rawText),rawText}, route:model.route});
      if (needsPronunciation(entry)) {
        const format = entry.language.toLowerCase().startsWith('zh') ? 'pinyin with tone marks' : 'British IPA in slashes';
        const prompt = 'Give the pronunciation of the selected text in this context. Return only {"phonetic":"…"} using '
          + format + '. If unknown, leave it empty. Input: ' + JSON.stringify({text,context,translation:entry.translation});
        try {
          const phonetic = parseModelOutput(await complete(prompt))?.phonetic;
          if (typeof phonetic === 'string' && phonetic.trim()) entry.phonetic = normalizeWhitespace(phonetic);
        } catch { signal?.throwIfAborted(); } // A missing pronunciation still leaves a usable translation.
      }
      const file = await save(entry, config.storageDir, signal);
      cache.set(key, {at:Date.now(),entry,file});
      if (cache.size > 200) cache.delete(cache.keys().next().value);
      return {cached:false,entry,file};
    }
    // Recheck the cache after an earlier request for this passage finishes. If that caller
    // cancelled or its write failed, this request still gets a chance to translate and save.
    const prior = pending.get(key);
    const job = prior ? prior.catch(() => {}).then(run) : run();
    pending.set(key, job);
    try { return await job; }
    finally { if (pending.get(key) === job) pending.delete(key); }
  }
  return {settings,translate};
}
