import { homedir } from 'node:os';
import { lstatSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export const databaseFile=directory=>path.join(directory,'library.sqlite3');
export const defaultDir=()=>path.resolve(process.env.LOCALAPPDATA || path.join(homedir(),'.local','share'),'PaperReaderDSH');
export function location() {
  const defaultDirectory=defaultDir();
  const configFile=path.join(defaultDirectory,'reader-location.json');
  const defaults={defaultDirectory,configFile,locked:false,directory:defaultDirectory};
  if (process.env.PAPER_READER_HOME) return {...defaults,locked:true,directory:path.resolve(process.env.PAPER_READER_HOME)};
  let raw;
  try { raw=readFileSync(configFile,'utf8'); }
  catch(error) {
    if (error.code==='ENOENT') return defaults;
    throw new Error('无法读取书库位置，请检查 '+configFile+'。');
  }
  try {
    const directory=localPath(JSON.parse(raw.replace(/^\uFEFF/,'')).directory);
    const file=lstatSync(databaseFile(directory));
    if (file.isFile() && file.size>0) return {...defaults,directory};
  } catch { /* Never replace an unavailable library with a new, empty one. */ }
  throw new Error('自定义书库不可用。请检查磁盘连接、library.sqlite3 和配置文件 '+configFile+'，已停止读写。');
}
export const dataDir=()=>location().directory;

export function localPath(input) {
  const name=typeof input==='string' ? input.trim() : '';
  if (!path.isAbsolute(name) || /[\x00-\x1f]/.test(name) || /^[/\\]{2}/.test(name) ||
      (process.platform==='win32' && (!/^[a-z]:[/\\]/i.test(name) || /[<>:"|?*]/.test(name.slice(2)))))
    throw new Error('请填写本机磁盘上的绝对目录路径。');
  const resolved=path.resolve(name);
  if (resolved===path.parse(resolved).root) throw new Error('请指定一个独立的子文件夹。');
  return resolved;
}

export function subdirectory(directory,kind,create=false) {
  if (kind==='library') return directory;
  if (kind!=='backups' && kind!=='exports') throw new Error('未知的书库目录。');
  const sub=path.join(directory,kind);
  if (create) {
    try { mkdirSync(sub,{mode:0o700}); }
    catch(error) { if (error.code!=='EEXIST') throw error; }
  }
  const entry=lstatSync(sub,{throwIfNoEntry:false});
  if (entry && !entry.isDirectory()) throw new Error(kind+' 必须是书库下的普通文件夹。');
  return sub;
}

// Ignore other SQLite files, sidecars and incomplete copies when pruning.
export function snapshots(directory) {
  const folder=subdirectory(directory,'backups');
  const result=[];
  if (statSync(folder,{throwIfNoEntry:false})) {
    for (const file of readdirSync(folder,{withFileTypes:true})) {
      if (!file.isFile() || !/^reader-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_[a-f0-9]{8}\.sqlite3$/.test(file.name)) continue;
      const full=path.join(folder,file.name);
      const entry=lstatSync(full,{throwIfNoEntry:false});
      if (entry?.isFile()) result.push({full,bytes:entry.size,time:entry.mtimeMs});
    }
  }
  return result.sort((a,b)=>b.time-a.time);
}
