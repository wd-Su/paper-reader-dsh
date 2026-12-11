import { constants } from 'node:fs';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

const template = new URL('./wordbook.example.json', import.meta.url);

export function wordbookSettings(dshHome = process.env.DSH_HOME || path.join(homedir(), '.dsh')) {
  const directory = path.resolve(dshHome, 'paper-reader');
  const configFile = path.join(directory, 'wordbook.json');
  let creating;

  async function createFile() {
    await mkdir(directory, { recursive: true });
    try { await copyFile(template, configFile, constants.COPYFILE_EXCL); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  async function load() {
    if (creating) await creating;
    try { return await readFile(configFile, 'utf8'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    creating ??= createFile().finally(() => { creating = undefined; });
    await creating;
    return readFile(configFile, 'utf8');
  }
  return async () => {
    try {
      const config = JSON.parse((await load()).replace(/^\uFEFF/, ''));
      if (!config || Array.isArray(config) || typeof config !== 'object') throw new Error('配置应为 JSON 对象。');
      for (const key of ['storageDir', 'provider', 'model', 'targetLanguage']) {
        if (key in config && typeof config[key] !== 'string') throw new Error(key + ' 应为字符串。');
      }
      const customDir = config.storageDir?.trim();
      const storageDir = customDir ? path.resolve(directory, customDir) : path.resolve(dshHome, 'wordbook');
      if (storageDir.includes('\0')) throw new Error('storageDir 含无效字符。');
      const provider = config.provider?.trim(), model = config.model?.trim();
      if (Boolean(provider) !== Boolean(model)) throw new Error('自定义翻译模型时请同时填写 provider 和 model。');
      return {configFile, storageDir, route:provider ? {provider,model} : undefined,
        targetLanguage:config.targetLanguage?.trim() || 'auto'};
    } catch (error) {
      throw new Error('请检查词库配置文件 ' + configFile + '。' + error.message, {cause:error});
    }
  };
}
