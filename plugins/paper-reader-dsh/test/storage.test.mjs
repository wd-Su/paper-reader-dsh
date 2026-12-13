import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { call } from '../dsh/host.mjs';
import { storeCall, importRanges } from '../src/store.mjs';
import { due, maintainStorage } from '../src/storage.mjs';
import { databaseFile, snapshots } from '../src/storage-paths.mjs';

const root=await mkdtemp(path.join(os.tmpdir(),'reader-storage-test-'));
after(async()=>{
  await maintainStorage();
  await rm(root,{recursive:true,force:true,maxRetries:5});
});
async function setup(name) {
  delete process.env.PAPER_READER_HOME;
  process.env.LOCALAPPDATA=path.join(root,name);
  return call('storageInfo');
}
const add=filename=>call('importFile',{filename,base64:Buffer.from('材料 '+filename).toString('base64')});
const note=(id,text)=>call('saveAsset',{id,asset:{type:'note',page:1,text}});
function inDatabase(directory,fn) {
  const db=new DatabaseSync(databaseFile(directory));
  try {return fn(db);} finally {db.close();}
}
const preferences={backupHours:24,keep:2,autoExport:false};
const migrate=(source,directory)=>call('storageMigrate',{source,directory});

test('migration preserves WAL-backed data, nested folders, search, Q&A and chunked originals; SQLite backups reopen independently',async()=>{
  const initial=await setup('copy');
  assert.deepEqual(initial.settings,{backupHours:0,keep:5,autoExport:false});
  const folder='Paper/方向/课题';
  await call('createFolder',{path:folder});
  const bytes=Buffer.alloc(5*1024*1024+17,42);
  bytes.write('%PDF-1.7\n');
  const {id}=await storeCall('importBuffer',{filename:'论文.pdf',bytes,folder});
  await call('progress',{id,page:5,pageCount:9});
  await call('setPrefs',{prefs:{custom:'saved'}});
  const {id:threadId}=await call('newThread',{id,title:'问题'});
  await storeCall('appendTurn',{id,threadId,turn:{question:'为何',answer:'原因',page:2}});
  await call('searchAssets',{query:'笔记'});
  const open=new DatabaseSync(databaseFile(initial.directory));
  const target=path.join(root,'备份测试 library');
  try {
    open.exec('SELECT count(*) FROM docs');
    await note(id,'WAL 中的笔记');
    assert.ok(existsSync(databaseFile(initial.directory)+'-wal'));
    const snapshot=await call('storageBackup');
    assert.deepEqual([snapshot.documents,snapshot.assets,snapshot.turns,snapshot.backupCount],[1,1,1,1]);
    assert.ok(snapshot.bytes>bytes.length && snapshot.backupBytes>bytes.length);
    const moved=await migrate(initial.directory,target);
    assert.equal(moved.directory,target);
    assert.equal(moved.backupCount,0);
    assert.equal((await call('searchAssets',{query:'WAL'})).length,1);
    await note(id,'仅新库');
    assert.equal(open.prepare('SELECT count(*) n FROM assets').get().n,1);
    assert.equal((await call('get',{id})).assets.length,2);
  } finally {open.close();}
  const restored=path.join(root,'restored');
  await mkdir(restored);
  await copyFile(snapshots(initial.directory)[0].full,databaseFile(restored));
  process.env.PAPER_READER_HOME=restored;
  const doc=await call('get',{id});
  assert.equal(doc.assets.length,1);
  assert.equal(doc.assets[0].text,'WAL 中的笔记');
  assert.equal(doc.threads[0].turns[0].answer,'原因');
  assert.equal(doc.progress.page,5);
  assert.equal(doc.shelfInfo.folder,folder);
  assert.ok((await call('listFolders')).includes(folder));
  assert.equal((await call('getPrefs')).custom,'saved');
  assert.ok(bytes.equals((await storeCall('agentOriginal',{id})).bytes));
});

test('an interrupted upload follows an atomic location switch; concurrent moves cannot publish two active databases',async()=>{
  const {directory}=await setup('concurrent');
  const bytes=Buffer.alloc(3*1024*1024,37);
  bytes.write('%PDF-1.7');
  const target=path.join(root,'destination');
  const doc=await importRanges({filename:'paused.pdf',size:bytes.length},async(offset,n)=>{
    if (offset>0) {
      const moves=await Promise.allSettled([migrate(directory,target),migrate(directory,path.join(root,'second'))]);
      assert.deepEqual(moves.map(result=>result.status),['fulfilled','rejected']);
    }
    return bytes.subarray(offset,offset+n);
  },async()=>{});
  assert.ok(bytes.equals((await storeCall('agentOriginal',{id:doc.id})).bytes));
  assert.equal(inDatabase(directory,db=>db.prepare('SELECT count(*) n FROM docs').get().n),0);
  assert.equal((await call('storageInfo')).directory,target);
});

test('invalid, occupied and missing locations never overwrite existing files or silently switch libraries',async()=>{
  const {directory,configFile}=await setup('guard');
  const {id}=await add('keep.txt');
  const existing=path.join(root,'not-empty');
  await mkdir(existing);
  await writeFile(databaseFile(existing),'keep');
  for (const dir of ['relative',directory,path.join(directory,'backups'),existing,'//example/share',undefined]) {
    await assert.rejects(migrate(directory,dir),/绝对|独立|空的/);
  }
  assert.equal(await readFile(databaseFile(existing),'utf8'),'keep');
  assert.equal(existsSync(configFile),false);
  assert.equal((await call('get',{id})).title,'keep');
  process.env.PAPER_READER_HOME=directory;
  assert.equal((await call('storageInfo')).locked,true);
  await assert.rejects(migrate(directory,path.join(root,'blocked')),/PAPER_READER_HOME/);
  await assert.rejects(call('storageOpen',{kind:'../../'}),/未知/);
  await assert.rejects(call('saveStorageSettings',preferences),/未知/);
  for (const invalid of [{keep:0},{keep:31},{backupHours:-1},{autoExport:'yes'}])
    await assert.rejects(call('storageSettings',{...preferences,...invalid}),/保留份数/);
  delete process.env.PAPER_READER_HOME;
  const target=path.join(root,'removable');
  await migrate(directory,target);
  await rename(target,target+'-away');
  await assert.rejects(call('list'),/停止读写/);
  assert.equal(existsSync(target),false);
  await mkdir(target);
  await writeFile(databaseFile(target),'');
  await assert.rejects(call('list'),/停止读写/);
  inDatabase(target,db=>db.exec('CREATE TABLE unrelated(id INTEGER)'));
  await assert.rejects(call('list'),/停止读写/);
  await rename(target,target+'-wrong');
  await rename(target+'-away',target);
  assert.equal((await call('get',{id})).title,'keep');
});

test('scheduled backups require changes and a due interval, prune only complete snapshots after success',async()=>{
  const {directory,backupDir}=await setup('schedule');
  const {id}=await add('auto.md');
  await maintainStorage();
  assert.equal(existsSync(backupDir),false);
  await call('storageSettings',preferences);
  await maintainStorage();
  const first=snapshots(directory)[0];
  assert.ok(first.bytes>0);
  await note(id,'第二版');
  await maintainStorage();
  assert.equal(snapshots(directory).length,1);
  const expire=()=>inDatabase(directory,db=>db.exec('UPDATE reader_storage SET backupTime=0'));
  expire();
  await maintainStorage();
  assert.equal(snapshots(directory).length,2);
  expire();
  await maintainStorage();
  assert.equal(snapshots(directory).length,2);
  const unrelated=path.join(backupDir,'reader-user.sqlite3');
  await writeFile(unrelated,'manual');
  await call('storageBackup');
  assert.equal(snapshots(directory).length,2);
  assert.ok(!existsSync(first.full));
  assert.equal(await readFile(unrelated,'utf8'),'manual');
  assert.equal(due({backupHours:168,backupTime:1,revision:3,backedUp:2},24*3600000+1),false);
  assert.equal(due({backupHours:168,backupTime:1,revision:3,backedUp:2},168*3600000+1),true);
  await rename(backupDir,backupDir+'-saved');
  await symlink(backupDir+'-saved',backupDir,'junction');
  await assert.rejects(call('storageBackup'),/普通文件夹/);
  assert.equal((await readdir(backupDir+'-saved')).length,3);
});

test('export queue survives failure, follows new edits, and stops when disabled',async()=>{
  const {exportDir}=await setup('updates');
  const {id}=await add('review.txt');
  await call('storageSettings',{...preferences,backupHours:0,autoExport:true});
  await writeFile(exportDir,'do not overwrite');
  await assert.rejects(maintainStorage());
  assert.equal(await readFile(exportDir,'utf8'),'do not overwrite');
  await rename(exportDir,exportDir+'-saved');
  await maintainStorage();
  const [name]=await readdir(exportDir);
  const content=()=>readFile(path.join(exportDir,name),'utf8');
  await note(id,'自动更新');
  await maintainStorage();
  assert.match(await content(),/自动更新/);
  await call('storageSettings',{...preferences,backupHours:0});
  await note(id,'仅书库更新');
  await maintainStorage();
  assert.doesNotMatch(await content(),/仅书库更新/);
  assert.equal((await call('storageExport')).exported,1);
  assert.match(await content(),/仅书库更新/);
});
