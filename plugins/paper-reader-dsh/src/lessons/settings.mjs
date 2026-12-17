import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { localPath } from '../storage-paths.mjs';

const defaults={root:'',mode:'current',provider:'',model:'',baseURL:'',apiModel:'',maxTokens:8192,concurrency:1};
const validKey=value=>typeof value==='string' && /^[\x21-\x7e]{1,4096}$/.test(value);
const execute=promisify(execFile);

function baseURL(value) {
  if (!value) return '';
  let url;
  try {url=new URL(value);} catch {throw new Error('请输入完整的 API Base URL。');}
  const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if ((url.protocol!=='https:' && !(local && url.protocol==='http:')) || url.username || url.password ||
      !/^https?:\/\//i.test(value) || /[\s\\?#]/.test(value))
    throw new Error('API 地址请用 HTTPS 或本机 HTTP，不能带登录信息、查询参数或片段。');
  return url.href.replace(/\/+$/,'').replace(/\/chat\/completions$/,'');
}

// Whitelist public fields. Secrets, backend responses and unknown JSON keys
// must never cross the reader bridge in a settings response.
function normalized(input) {
  if (!input || typeof input!=='object' || Array.isArray(input)) throw new Error('讲解设置无效。');
  const cfg={...defaults};
  for (const name of Object.keys(defaults)) {
    if (!Object.hasOwn(input,name)) continue;
    const value=input[name];
    if (typeof defaults[name]==='number') cfg[name]=value;
    else {
      const limit=name==='root'?32768:name==='baseURL'?2048:240;
      if (typeof value!=='string' || value.length>limit || /[\x00-\x1f]/.test(value))
        throw new Error('讲解设置中的文本过长或包含无效字符。');
      cfg[name]=value.trim();
    }
  }
  if (!['current','dsh','api'].includes(cfg.mode)) throw new Error('请选择有效的模型来源。');
  if (cfg.root) cfg.root=localPath(cfg.root);
  cfg.baseURL=baseURL(cfg.baseURL);
  if (cfg.mode==='api' && (!cfg.baseURL || !cfg.apiModel)) throw new Error('请填写独立 API 的地址和模型名称。');
  if (cfg.mode==='dsh' && (!cfg.provider || !cfg.model)) throw new Error('请选择 DSH 的提供商和模型。');
  if (!Number.isInteger(cfg.maxTokens) || cfg.maxTokens<1024 || cfg.maxTokens>65536)
    throw new Error('输出上限应为 1024 到 65536 之间的整数。');
  if (!Number.isInteger(cfg.concurrency) || cfg.concurrency<1 || cfg.concurrency>3)
    throw new Error('并发任务数应为 1 到 3 之间的整数。');
  return cfg;
}

async function jsonFile(file,secret=false) {
  try {
    const stat=await lstat(file);
    if (!stat.isFile() || stat.size>256*1024 || (secret && process.platform!=='win32' && (stat.mode & 0o077)))
      throw new Error();
    return JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''));
  } catch(error) {
    if (error.code==='ENOENT') return null;
    throw new Error('无法读取讲解配置，请检查文件内容和权限。'+file);
  }
}

async function restrictWindowsKey(file) {
  // NTFS ignores mode 0600. Set an owner-only DACL on the empty temporary
  // file before writing. Never pass the secret to a child process.
  const bin=path.join(process.env.SystemRoot || 'C:\\Windows','System32');
  const options={windowsHide:true,timeout:10000};
  const {stdout}=await execute(path.join(bin,'whoami.exe'),['/user','/fo','csv','/nh'],options);
  const sid=stdout.match(/\bS-1-(?:\d+-)+\d+\b/i)?.[0];
  if (!sid) throw new Error();
  await execute(path.join(bin,'icacls.exe'),[file,'/inheritance:r','/grant:r','*'+sid+':F'],options);
}

async function replace(file,data,secret=false) {
  const temp=path.join(path.dirname(file),'.paper-reader-'+randomUUID()+'.tmp');
  const handle=await open(temp,'wx',0o600);
  try {
    try {
      if (secret && process.platform==='win32') await restrictWindowsKey(temp);
      await handle.writeFile(JSON.stringify(data,null,2)+'\n');
      await handle.sync();
    } finally {await handle.close();}
    await rename(temp,file);
  } finally {await unlink(temp).catch(error=>{if(error.code!=='ENOENT') throw error;});}
}

export function lessonSettings(home=process.env.DSH_HOME || path.join(homedir(),'.dsh')) {
  const directory=path.resolve(home,'paper-reader');
  const configFile=path.join(directory,'lessons.json');
  const keyFile=path.join(directory,'lessons-api.key');
  let pending=Promise.resolve();
  async function load() {
    const cfg=normalized(await jsonFile(configFile) ?? {});
    const secret=await jsonFile(keyFile,true);
    // Binding to the whole normalized endpoint also protects against an
    // out-of-band config edit or an interrupted two-file save.
    const apiKey=secret?.baseURL===cfg.baseURL && validKey(secret.key) ? secret.key : '';
    return {settings:{...cfg,configFile,hasKey:Boolean(apiKey)},apiKey};
  }
  async function write(patch) {
    if (!patch || typeof patch!=='object' || Array.isArray(patch)) throw new Error('讲解设置无效。');
    const previous=normalized(await jsonFile(configFile) ?? {});
    const next=normalized({...previous,...patch});
    const key=patch.apiKey ?? '';
    if (key!=='' && (!validKey(key) || !next.baseURL || patch.clearKey))
      throw new Error('请检查 API 密钥及其对应的地址。');
    try {
      await mkdir(directory,{recursive:true,mode:0o700});
      if (key) await replace(keyFile,{baseURL:next.baseURL,key},true);
      else if (patch.clearKey===true || next.baseURL!==previous.baseURL) {
        await unlink(keyFile).catch(error=>{if(error.code!=='ENOENT') throw error;});
      }
      await replace(configFile,next);
    } catch {throw new Error('无法保存讲解设置，请检查本机配置目录和密钥文件权限。');}
    return (await load()).settings;
  }
  return {
    async read() {await pending;return load();},
    save(patch) {
      const task=pending.then(()=>write(patch));
      pending=task.catch(()=>{});
      return task;
    }
  };
}
