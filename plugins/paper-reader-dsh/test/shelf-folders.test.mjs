import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {storeCall as call} from '../src/store.mjs';

async function library(t) {
  const previous=process.env.PAPER_READER_HOME;
  const dir=await mkdtemp(path.join(os.tmpdir(),'reader-folders-'));
  process.env.PAPER_READER_HOME=dir;
  t.after(async()=>{
    if(previous===undefined) delete process.env.PAPER_READER_HOME;
    else process.env.PAPER_READER_HOME=previous;
    await rm(dir,{recursive:true,force:true});
  });
  return dir;
}
const encoded=text=>Buffer.from(text).toString('base64');
const add=(title,folder)=>call('importFile',{filename:title+'.md',base64:encoded(title),folder});
const create=path=>call('createFolder',{path});
const move=(path,to)=>call('moveFolder',{path,to});
const remove=path=>call('removeFolder',{path});
const assign=(folder,...ids)=>call('moveDocuments',{ids,folder});
const folders=()=>call('listFolders');
const get=doc=>call('get',{id:doc.id});
const folder=async doc=>(await get(doc)).shelfInfo?.folder;

test('empty folders persist, removed defaults do not reappear, paths have normalized bounded levels',async t=>{
  await library(t);
  assert.deepEqual(await folders(),['Book','Paper']);
  await remove('Book');
  await remove('Paper');
  assert.deepEqual(await folders(),[]);
  await create(' Ｐaper / 领域 / 项目 ');
  assert.deepEqual(await folders(),['Paper','Paper/领域','Paper/领域/项目']);
  await assert.rejects(create('Paper/领域/项目'),/同名/);
  for(const value of ['','  ','a//b','/a','a/','a/../b','a/.','a\0b',123,'a'.repeat(65),'a/'.repeat(32)+'x'])
    await assert.rejects(create(value),/文件夹/);
  await assert.rejects(remove(''),/根目录/);
  await assert.rejects(move('','New'),/根目录/);
  await create('x/'.repeat(31)+'y'.repeat(64));
  assert.equal((await folders()).length,35);
  await assert.rejects(move('x','Paper/x'),/32 级/);
  assert.equal((await folders()).length,35);
});

test('migrate labels in place, keeping old irregular names distinct, editable and restorable',async t=>{
  const dir=await library(t);
  const names=['Book','Paper/物理','Paper / 物理','A//B','A∕∕B (旧)','..','课题\\A'];
  const docs=[];
  for(const name of names) docs.push(await add('legacy-doc-'+docs.length));
  const stamp='2026-01-02T00:00:00.000Z';
  const db=new DatabaseSync(path.join(dir,'library.sqlite3'));
  try {
    db.exec('DROP TABLE shelf_folders');
    const put=db.prepare('INSERT INTO shelf_info(doc,data) VALUES (?,?)');
    names.forEach((name,i)=>put.run(docs[i].id,JSON.stringify({favorite:true,folder:name,tags:['阅读'],status:'read',updatedAt:stamp})));
  } finally {db.close();}
  const migrated=await folders();
  assert.ok(migrated.includes('Paper'));
  assert.equal(migrated.length,names.length+1);
  const targets=await Promise.all(docs.map(folder));
  assert.equal(new Set(targets).size,names.length);
  for(const i of [0,1,4,6]) assert.equal(targets[i],names[i]);
  for(const [i,doc] of docs.entries()) {
    const row=await get(doc);
    assert.equal(row.updatedAt,doc.updatedAt);
    assert.deepEqual(row.shelfInfo,{favorite:true,folder:targets[i],tags:['阅读'],status:'read',updatedAt:stamp});
    assert.ok(migrated.includes(targets[i]));
  }
  const {id}=docs[3], old=await call('backup',{id});
  old.document.shelfInfo.folder=names[3];
  await call('deleteDoc',{id});
  assert.equal((await call('restore',{backup:old})).shelfInfo.folder,targets[3]);
  await move(targets[3],'Paper/资料');
  assert.equal(await folder(docs[3]),'Paper/资料');
});

test('rename and move operate on complete subtrees without changing similar paths or reading data',async t=>{
  await library(t);
  await create('Paper/ML%_/项目一/资料');
  await create('Paper/ML%_/空目录');
  await create('Paper/ML%_2');
  await create('Paper/ml%_');
  await create('Paper/MLabc');
  const a=await add('A','Paper/ML%_'), b=await add('B','Paper/ML%_/项目一'), c=await add('C','Paper/ML%_2');
  await call('setShelfInfo',{id:b.id,info:{favorite:true,status:'read',tags:['证据']}});
  await call('saveAsset',{id:b.id,asset:{type:'note',text:'注意对照组',page:1}});
  const before=await get(b);
  await move('Paper/ML%_','Paper/机器学习');
  await move('Paper/机器学习','Book/机器学习');
  assert.equal(await folder(a),'Book/机器学习');
  assert.equal(await folder(b),'Book/机器学习/项目一');
  assert.equal(await folder(c),'Paper/ML%_2');
  const after=await get(b);
  assert.deepEqual(after,{...before,shelfInfo:{...before.shelfInfo,updatedAt:after.shelfInfo.updatedAt,folder:'Book/机器学习/项目一'}});
  const tree=await folders();
  for(const name of ['Paper/ml%_','Paper/MLabc','Book/机器学习/空目录','Book/机器学习/项目一/资料']) assert.ok(tree.includes(name));
  await assert.rejects(move('Book','Book/机器学习/循环'),/自身/);
  await assert.rejects(move('Book/机器学习','缺失/项目'),/移除/);
  await assert.rejects(move('Book/机器学习','Paper/MLabc'),/同名/);
  assert.deepEqual(await folders(),tree);
});

test('removing a folder promotes every child and direct document, atomically rejecting sibling collisions',async t=>{
  await library(t);
  await create('Paper/领域/项目/项目');
  await create('Paper/领域/空目录');
  await create('Paper/项目');
  const a=await add('a','Paper/领域'), b=await add('b','Paper/领域/项目'), c=await add('c','Paper/领域/项目/项目');
  const before=await folders();
  await assert.rejects(remove('Paper/领域'),/同名/);
  assert.deepEqual(await folders(),before);
  assert.equal(await folder(a),'Paper/领域');
  await remove('Paper/项目');
  await remove('Paper/领域');
  assert.equal(await folder(a),'Paper');
  assert.equal(await folder(b),'Paper/项目');
  assert.ok((await folders()).includes('Paper/空目录'));
  await remove('Paper/项目');
  assert.equal(await folder(b),'Paper');
  assert.equal(await folder(c),'Paper/项目');
  await remove('Paper');
  assert.equal(await folder(a),'');
  assert.equal(await folder(c),'项目');
  assert.deepEqual((await call('list')).map(doc=>doc.id),[c.id,b.id,a.id]);
});

test('batch filing is atomic and preserves tags, favorites, document identity and nested backup paths',async t=>{
  const dir=await library(t);
  const a=await add('a'), b=await add('b','Book');
  const target='Paper/'+('专业/'.repeat(12))+'项目'.repeat(24);
  const info=await call('setShelfInfo',{id:a.id,info:{folder:target,tags:['Z'],favorite:true,status:'reading'}});
  const backup=await call('backup',{id:a.id});
  assert.ok((await folders()).includes(target));
  await assert.rejects(assign('Paper',a.id,'unknown',b.id),/找不到/);
  await assert.rejects(assign('missing',a.id),/移除/);
  await assert.rejects(assign('Paper'),/选择/);
  assert.deepEqual((await get(a)).shelfInfo,info);
  await assign('Paper',a.id,a.id,b.id);
  const first=await get(a);
  assert.equal(first.updatedAt,a.updatedAt);
  assert.deepEqual(first.shelfInfo,{...info,folder:'Paper',updatedAt:first.shelfInfo.updatedAt});
  assert.equal(await folder(b),'Paper');
  await assign('',a.id,b.id);
  assert.equal(await folder(a),'');
  assert.equal(await folder(b),'');
  process.env.PAPER_READER_HOME=path.join(dir,'restored');
  assert.deepEqual((await call('restore',{backup})).shelfInfo,info);
  assert.ok((await folders()).includes(target));
});

test('direct and staged imports file only new documents, rollback a stale destination, and preserve duplicate originals',async t=>{
  await library(t);
  await create('Paper/AI');
  const first=await add('A','Paper/AI');
  assert.equal((await add('A','Book')).shelfInfo.folder,'Paper/AI');
  assert.equal(await folder(first),'Paper/AI');
  await assert.rejects(add('never','stale'),/移除/);
  assert.equal((await call('list')).length,1);
  for(const [filename,source] of [['text.txt','Test import'],['paper.pdf','%PDF-1.7\n%%EOF']]) {
    async function stage() {
      const {token}=await call('beginImport',{filename,size:Buffer.byteLength(source)});
      await call('importChunk',{token,offset:0,base64:encoded(source)});
      return token;
    }
    const token=await stage();
    await assert.rejects(call('finishImport',{token,folder:'stale'}),/移除/);
    const saved=await call('finishImport',{token,folder:'Paper/AI'});
    assert.equal(saved.shelfInfo.folder,'Paper/AI');
    const duplicate=await call('finishImport',{token:await stage(),folder:'Book'});
    assert.deepEqual(duplicate,saved);
  }
  assert.equal((await call('list')).length,3);
});
