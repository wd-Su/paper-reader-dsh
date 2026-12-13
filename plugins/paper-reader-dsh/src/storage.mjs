import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { databaseFile, dataDir, location, snapshots, subdirectory } from './storage-paths.mjs';

export const storageSchema=`
CREATE TABLE IF NOT EXISTS reader_storage (
  id INTEGER PRIMARY KEY, backupHours INTEGER DEFAULT 0, keep INTEGER DEFAULT 5,
  autoExport INTEGER DEFAULT 0, revision INTEGER DEFAULT 0,
  backedUp INTEGER DEFAULT -1, backupTime INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS reader_export_queue (doc TEXT PRIMARY KEY, revision INTEGER NOT NULL);
`;
const changedNotes=new Set(['saveAsset','removeAsset','restoreAssetState','newThread','deleteThread','saveAnswer',
  'appendTurn','renameDoc','saveGroup','importFile','importBuffer','finishImport','restore']);

// The queue is committed with the edit. An interrupted export can restart on next launch.
export function recordChange(db,method,params,result) {
  if (['beginImport','abortImport','beginImage','indexPages'].includes(method)) return;
  const state=db.prepare('UPDATE reader_storage SET revision=revision+1 WHERE id=1 RETURNING *').get();
  if (!state) return;
  const changed=state.autoExport && changedNotes.has(method);
  if (changed) {
    const all=method==='saveGroup' || method==='restore' || (method==='finishImport' && params.backup);
    const id=['importFile','importBuffer','finishImport'].includes(method) ? result.id : params.id;
    db.prepare('INSERT OR REPLACE INTO reader_export_queue VALUES(?,?)').run(all?'*':id,state.revision);
  }
  if (changed || due(state)) schedule();
}
export function saveStorageSettings(db,{backupHours,keep,autoExport}) {
  if (![0,24,168].includes(backupHours) || !Number.isInteger(keep) || keep<1 || keep>30 || typeof autoExport!=='boolean')
    throw new Error('请选择每天、每周或关闭，保留份数应为 1 至 30。');
  db.exec('INSERT OR IGNORE INTO reader_storage(id) VALUES(1)');
  const previous=db.prepare('SELECT autoExport FROM reader_storage WHERE id=1').get();
  db.prepare('UPDATE reader_storage SET backupHours=?,keep=?,autoExport=? WHERE id=1').run(backupHours,keep,+autoExport);
  if (!autoExport) db.exec('DELETE FROM reader_export_queue');
  else if (!previous.autoExport) db.exec("INSERT OR REPLACE INTO reader_export_queue SELECT '*',revision+1 FROM reader_storage WHERE id=1");
  return true;
}

export function due(row,now=Date.now()) {
  return row?.backupHours>0 && row.revision!==row.backedUp && now-row.backupTime>=row.backupHours*3600000;
}

function inspect(directory,read) {
  const db=new DatabaseSync(databaseFile(directory),{readOnly:true});
  try {
    db.exec('PRAGMA busy_timeout=250');
    // At DSH startup a pre-upgrade library may not have been opened yet.
    const ready=db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='reader_storage'").get();
    const row=ready && db.prepare('SELECT * FROM reader_storage WHERE id=1').get();
    return read(db,row);
  } finally {db.close();}
}
let lastError='';
function info() {
  const loc=location(),{directory}=loc;
  const file=databaseFile(directory);
  const records=inspect(directory,(db,row)=>({
    ...db.prepare(`SELECT (SELECT count(*) FROM docs) documents,(SELECT count(*) FROM assets) assets,
      (SELECT count(*) FROM turns) turns`).get(),
    settings:{backupHours:row?.backupHours ?? 0,keep:row?.keep ?? 5,autoExport:Boolean(row?.autoExport)},
    bytes:statSync(file).size+(statSync(file+'-wal',{throwIfNoEntry:false})?.size || 0)
  }));
  let copies=[],warning='';
  try { copies=snapshots(directory); } catch(error) { warning=error.message; }
  return {...loc,...records,backupDir:path.join(directory,'backups'),exportDir:path.join(directory,'exports'),
    backupCount:copies.length,backupBytes:copies.reduce((total,item)=>total+item.bytes,0),
    lastBackup:copies.length?new Date(copies[0].time).toISOString():null,lastError:warning || lastError};
}

// Keep VACUUM, integrity checks and Markdown rendering off the DSH event loop.
function background(action,directory,target) {
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./storage-worker.mjs',import.meta.url),{
      execArgv:[],workerData:{action,directory,target}
    });
    worker.once('message',({error,value})=>error?reject(new Error(error)):resolve(value));
    worker.once('error',reject);
    worker.once('exit',()=>reject(new Error('书库任务中断，请重试。')));
  });
}

let timer,tail=Promise.resolve();
function serialize(task) {
  const result=tail.then(task);
  tail=result.catch(()=>{});
  return result;
}
export function maintainStorage() {
  return serialize(async()=>{
    const directory=dataDir();
    if (!statSync(databaseFile(directory),{throwIfNoEntry:false})) return;
    const needed=inspect(directory,(db,row)=>due(row) ||
      (row?.autoExport && db.prepare('SELECT 1 FROM reader_export_queue LIMIT 1').get()));
    if (needed) {
      await background('auto',directory);
      lastError='';
    }
  });
}
function schedule() {
  if (timer) return;
  timer=setTimeout(()=>{
    timer=null;
    maintainStorage().catch(error=>{lastError='自动任务未完成。'+error.message;});
  },450);
  timer.unref();
}
export function startStorageTasks(ctx) {
  schedule();
  const interval=setInterval(schedule,5*60*1000);
  interval.unref();
  ctx.on?.('dispose',()=>{clearInterval(interval);clearTimeout(timer);timer=null;});
}

// The renderer may select a known folder, never a command or a path to launch.
async function openDirectory(kind) {
  const folder=subdirectory(dataDir(),kind,true);
  const command=process.platform==='win32'?path.join(process.env.SystemRoot || 'C:\\Windows','explorer.exe'):
    process.platform==='darwin'?'/usr/bin/open':'xdg-open';
  await new Promise((resolve,reject)=>{
    // This process opens the user's folder. Hiding it also hides Explorer's window.
    const child=spawn(command,[folder],{shell:false,stdio:'ignore',windowsHide:false});
    child.once('error',()=>reject(new Error('无法打开系统文件管理器，请复制目录路径。')));
    child.once('spawn',()=>{child.unref();resolve();});
  });
  return {ok:true};
}
export const storageMethods=new Set(['storageInfo','storageSettings','storageBackup','storageExport','storageMigrate','storageOpen']);
export async function storageCall(method,params,storeCall) {
  if (!storageMethods.has(method)) throw new Error('未知的书库操作。');
  if (method==='storageOpen') return openDirectory(params.kind);
  return serialize(async()=>{
    await storeCall('getPrefs'); // Initialize a new or pre-upgrade library first.
    const {directory,locked}=location();
    if (method==='storageInfo') return info();
    let extra;
    if (method==='storageSettings') {
      await storeCall('saveStorageSettings',params);
      schedule();
    } else {
      if (method==='storageMigrate') {
        if (locked) throw new Error('PAPER_READER_HOME 已指定书库位置，不能在面板中迁移。');
        if (params.source!==directory) throw new Error('书库位置发生了变化，请重新打开设置。');
      }
      extra=await background(method,directory,method==='storageMigrate'?params.directory:undefined);
      if (method==='storageMigrate') schedule();
    }
    lastError='';
    return {...info(),...extra};
  });
}
