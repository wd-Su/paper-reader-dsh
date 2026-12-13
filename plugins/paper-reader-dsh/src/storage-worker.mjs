import { randomUUID } from 'node:crypto';
import { constants, chmodSync, copyFileSync, linkSync, lstatSync, mkdirSync, readdirSync,
  realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parentPort, workerData } from 'node:worker_threads';
import { markdown } from './store.mjs';
import { exportLibraryNotes } from './storage-markdown.mjs';
import { databaseFile, localPath, location, snapshots, subdirectory } from './storage-paths.mjs';
import { due } from './storage.mjs';

const {action,directory,target}=workerData;
const temporary=folder=>path.join(folder,'.paper-reader-'+randomUUID()+'.tmp');
const clean=file=>{try {unlinkSync(file);} catch(error) {if (error.code!=='ENOENT') throw error;}};
function checkLocation() {
  const active=location();
  if (active.directory!==directory) throw new Error('书库位置已切换，请刷新后重试。');
  return active;
}

// VACUUM INTO reads a consistent snapshot including committed WAL pages. An
// independent connection can do this even while migration holds the write lock.
function snapshot(folder,destination,migrating=false) {
  const temp=temporary(folder);
  try {
    const source=new DatabaseSync(databaseFile(directory),{readOnly:true});
    try {
      source.exec('PRAGMA busy_timeout=30000');
      source.prepare('VACUUM INTO ?').run(temp);
    } finally {source.close();}
    chmodSync(temp,0o600);
    const copy=new DatabaseSync(temp);
    try {
      copy.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL');
      if (copy.prepare('PRAGMA quick_check').get().quick_check!=='ok' || copy.prepare('PRAGMA foreign_key_check').get())
        throw new Error('书库副本校验失败，未切换位置或清理历史备份。');
      if (migrating) {
        copy.exec(`UPDATE reader_storage SET backupTime=0,backedUp=-1;
          INSERT OR REPLACE INTO reader_export_queue SELECT '*',revision FROM reader_storage WHERE autoExport=1`);
      }
    } finally {copy.close();}
    // Publish exclusively. Never replace an existing library, even if another
    // process created it while copying a large document collection.
    try {linkSync(temp,destination);}
    catch(error) {
      if (!['ENOSYS','ENOTSUP','EPERM'].includes(error.code)) throw error;
      copyFileSync(temp,destination,constants.COPYFILE_EXCL);
    }
  } finally {clean(temp);}
}

function requireSeparateDirectory(folder) {
  const relative=path.relative(realpathSync.native(directory),folder);
  if (!relative || (!relative.startsWith('..'+path.sep) && relative!=='..' && !path.isAbsolute(relative)))
    throw new Error('请选择当前书库以外的独立目录。');
}

function migrate(db) {
  const destination=localPath(target);
  if (location().locked) throw new Error('请先解除 PAPER_READER_HOME 设置。');
  requireSeparateDirectory(destination);
  mkdirSync(destination,{recursive:true,mode:0o700});
  if (!lstatSync(destination).isDirectory() || readdirSync(destination).length)
    throw new Error('目标必须是空的普通文件夹，现有文件未被覆盖。');
  const folder=localPath(realpathSync.native(destination));
  requireSeparateDirectory(folder);
  db.exec('BEGIN IMMEDIATE');
  try {
    const {configFile,defaultDirectory}=checkLocation();
    snapshot(folder,databaseFile(folder),true);
    const temp=temporary(defaultDirectory);
    try {
      writeFileSync(temp,JSON.stringify({directory:folder},null,2)+'\n',{flag:'wx',mode:0o600,flush:true});
      renameSync(temp,configFile);
    } finally {clean(temp);}
  } finally {db.exec('ROLLBACK');} // Release the source lock without modifying it.
}

function backup(db,manual) {
  if (manual) db.exec('INSERT OR IGNORE INTO reader_storage(id) VALUES(1)');
  const row=db.prepare('SELECT * FROM reader_storage WHERE id=1').get();
  if (!manual && !due(row)) return;
  const folder=subdirectory(directory,'backups',true);
  const time=Date.now();
  const date=new Date(time);
  const local=new Date(time-date.getTimezoneOffset()*60000).toISOString().slice(0,19).replace('T','_').replaceAll(':','-');
  const file=path.join(folder,'reader-'+local+'_'+randomUUID().slice(0,8)+'.sqlite3');
  snapshot(folder,file);
  // An edit during the copy is deliberately left eligible for the next backup.
  const {keep}=db.prepare('UPDATE reader_storage SET backedUp=?,backupTime=? WHERE id=1 RETURNING keep').get(row.revision,time);
  const others=snapshots(directory).filter(entry=>entry.full!==file);
  for (const item of others.slice(keep-1)) clean(item.full);
}

async function exportNotes(db,manual) {
  const row=db.prepare('SELECT * FROM reader_storage WHERE id=1').get();
  if (!manual && !row?.autoExport) return;
  const queued=db.prepare('SELECT doc FROM reader_export_queue').all().map(item=>item.doc);
  if (!manual && !queued.length) return;
  const exported=await exportLibraryNotes(directory,{
    ids:manual || queued.includes('*') ? undefined : queued,
    list:()=>db.prepare('SELECT id FROM docs').all(),
    read(id) {
      db.exec('BEGIN');
      try {
        if (!manual && !db.prepare('SELECT autoExport FROM reader_storage WHERE id=1').get()?.autoExport) return null;
        if (!db.prepare('SELECT 1 FROM docs WHERE id=?').get(id)) return null;
        return markdown(db,{id}).text;
      } finally {db.exec('ROLLBACK');}
    }
  });
  if (row) db.prepare('DELETE FROM reader_export_queue WHERE revision<=?').run(row.revision);
  return {exported};
}

async function run() {
  // Serialize maintenance across desktop and web hosts. An auxiliary SQLite
  // lock is released by the OS on crash, and normal reading/writing stays free.
  const lock=new DatabaseSync(path.join(directory,'.reader-maintenance.sqlite3'));
  try {
    lock.exec('PRAGMA busy_timeout=120000; BEGIN EXCLUSIVE');
    checkLocation();
    const db=new DatabaseSync(databaseFile(directory));
    try {
      db.exec('PRAGMA busy_timeout=30000');
      if (action==='storageMigrate') return migrate(db);
      if (action==='storageBackup') return backup(db,true);
      if (action==='storageExport') return await exportNotes(db,true);
      const errors=[];
      try {backup(db,false);} catch(error) {errors.push('备份失败。'+error.message);}
      try {await exportNotes(db,false);} catch(error) {errors.push('导出失败。'+error.message);}
      if (errors.length) throw new Error(errors.join(' '));
    } finally {db.close();}
  } finally {lock.close();}
}
try {parentPort.postMessage({value:await run()});}
catch (error) {parentPort.postMessage({error:error.message});}
