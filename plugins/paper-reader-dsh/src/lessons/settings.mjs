import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { localPath } from '../storage-paths.mjs';

const defaults={root:'',mode:'current',provider:'',model:'',workspaceDir:'',permissionMode:'read-only',
  thinking:'',maxTokens:8192,concurrency:1};

// Only these settings may cross the reader bridge. RC4 API credentials are
// never opened by the agent. Changing providers requires an explicit save.
function normalized(input) {
  if (!input || typeof input!=='object' || Array.isArray(input)) throw new Error('讲解设置无效。');
  const cfg={...defaults};
  for (const name of Object.keys(defaults)) {
    if (!Object.hasOwn(input,name)) continue;
    const value=input[name];
    if (typeof defaults[name]==='number') cfg[name]=value;
    else {
      const limit=['workspaceDir','root'].includes(name)?32768:240;
      if (typeof value!=='string' || value.length>limit || /[\x00-\x1f]/.test(value))
        throw new Error('讲解设置中的文本过长或包含无效字符。');
      cfg[name]=value.trim();
    }
  }
  if (!['current','dsh'].includes(cfg.mode)) throw new Error('请选择 DSH 智能体使用的模型。');
  if (cfg.root) cfg.root=localPath(cfg.root);
  if (cfg.workspaceDir) cfg.workspaceDir=localPath(cfg.workspaceDir);
  if (!cfg.permissionMode) throw new Error('请选择智能体权限。');
  if (cfg.mode==='dsh' && (!cfg.provider || !cfg.model)) throw new Error('请选择 DSH 的提供商和模型。');
  if (!Number.isInteger(cfg.maxTokens) || cfg.maxTokens<1024 || cfg.maxTokens>65536)
    throw new Error('输出上限应为 1024 到 65536 之间的整数。');
  if (!Number.isInteger(cfg.concurrency) || cfg.concurrency<1 || cfg.concurrency>3)
    throw new Error('并发任务数应为 1 到 3 之间的整数。');
  return cfg;
}

async function entry(file) {
  try {return await lstat(file);}
  catch(error) {if (error.code!=='ENOENT') throw error;}
}

export function lessonSettings(home=process.env.DSH_HOME || path.join(homedir(),'.dsh')) {
  const directory=path.resolve(home,'paper-reader');
  const configFile=path.join(directory,'lessons.json');
  const keyFile=path.join(directory,'lessons-api.key');
  let pending=Promise.resolve();
  async function load() {
    const stat=await entry(configFile);
    let raw={};
    if (stat) {
      if (!stat.isFile() || stat.size>256*1024) throw new Error('讲解设置文件无效。');
      try {raw=JSON.parse((await readFile(configFile,'utf8')).replace(/^\uFEFF/,''));}
      catch {throw new Error('无法读取讲解设置，请检查 '+configFile);}
    }
    const needsSetup=raw?.mode==='api';
    if (needsSetup) raw.mode='current';
    return {...normalized(raw),configFile,needsSetup,hasKey:!!(await entry(keyFile))?.isFile()};
  }
  async function save(patch,validate) {
    if (!patch || typeof patch!=='object' || Array.isArray(patch)) throw new Error('讲解设置无效。');
    const previous=await load();
    if (previous.needsSetup && !patch.mode) throw new Error('请先在讲解设置中选择 DSH 模型。');
    const next=normalized({...previous,...patch});
    await validate?.(next);
    const temp=path.join(directory,'.paper-reader-'+randomUUID()+'.tmp');
    await mkdir(directory,{recursive:true,mode:0o700});
    try {
      await writeFile(temp,JSON.stringify(next,null,2)+'\n',{flag:'wx',mode:0o600,flush:true});
      await rename(temp,configFile);
    } finally {await unlink(temp).catch(()=>{});}
    if (patch.clearKey===true && previous.hasKey) await unlink(keyFile);
    return load();
  }
  return {
    async read() {await pending;return load();},
    save(patch,validate) {
      const task=pending.then(()=>save(patch,validate));
      pending=task.catch(()=>{});
      return task;
    }
  };
}
