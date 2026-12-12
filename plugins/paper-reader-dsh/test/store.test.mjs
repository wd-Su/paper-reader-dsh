import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { storeCall } from '../src/store.mjs';

const run = promisify(execFile);
const encoded = s => Buffer.from(s).toString('base64');
const textDoc = {filename:'测试.md',base64:encoded('# 标题\nPage Evidence\n引文')};
async function temporary(t) {
  const original = process.env.PAPER_READER_HOME;
  const base = await mkdtemp(path.join(os.tmpdir(),'reader-store-test-'));
  process.env.PAPER_READER_HOME = path.join(base,'first');
  t.after(async () => {
    if (original === undefined) delete process.env.PAPER_READER_HOME;
    else process.env.PAPER_READER_HOME = original;
    await rm(base,{recursive:true,force:true});
  });
  return base;
}
test('Markdown companion images retain their paths and bytes across chunked backups and rollback',async t=>{
  const dir=await temporary(t);
  const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVQImWNgYGAAAAAEAAEnNCcKAAAAAElFTkSuQmCC','base64');
  async function stage(bytes) {
    const {token}=await storeCall('beginImage',{size:bytes.length});
    await storeCall('importChunk',{token,offset:0,base64:bytes.toString('base64')});
    return token;
  }
  const {id}=await storeCall('importFile',textDoc);
  const ref='实验/对比图.png';
  const item=await storeCall('saveImage',{id,ref,token:await stage(image)});
  assert.equal(item.mime,'image/png');
  assert.equal((await storeCall('readImage',{id,ref,offset:3,length:12})).base64,image.subarray(3,15).toString('base64'));
  const token=await stage(Buffer.from('<svg width="10" height="10"></svg>'));
  await assert.rejects(storeCall('saveImage',{id,ref,token}),/格式不支持/);
  assert.equal((await storeCall('get',{id})).images[0].digest,item.digest);
  const full=await storeCall('backup',{id});
  const backup=await storeCall('backup',{id,includeFile:false,includeImages:false});
  assert.equal(full.images[0].base64,image.toString('base64'));
  assert.equal(backup.images[0].base64,undefined);
  process.env.PAPER_READER_HOME=path.join(dir,'restored');
  const original=Buffer.from(textDoc.base64,'base64');
  const up=await storeCall('beginImport',{filename:textDoc.filename,size:original.length});
  await storeCall('importChunk',{token:up.token,offset:0,base64:textDoc.base64});
  backup.images[0].token=await stage(image);
  const bad=structuredClone(backup);bad.images[0].digest='0'.repeat(64);
  await assert.rejects(storeCall('finishImport',{...up,expectedId:id,backup:bad}),/配图.*校验/);
  assert.deepEqual(await storeCall('list'),[]);
  const restored=await storeCall('finishImport',{...up,expectedId:id,backup});
  assert.equal(restored.images[0].digest,item.digest);
  assert.equal((await storeCall('readImage',{id,ref})).base64,full.images[0].base64);
  await storeCall('deleteDoc',{id});
  await assert.rejects(storeCall('readImage',{id,ref}),/尚未关联/);
  await storeCall('restore',{backup:full});
  assert.equal((await storeCall('readImage',{id,ref})).base64,full.images[0].base64);
});
test('progress preserves page-local coordinates and clears stale positions on a page-only jump',async t=>{
  await temporary(t);
  const {id}=await storeCall('importFile',textDoc);
  const position={x:.25,y:.1,inset:.12,char:8,lineOffset:-4.5};
  await storeCall('progress',{id,page:2,pageCount:3,zoom:1.25,position});
  assert.deepEqual((await storeCall('get',{id})).progress.position,position);
  for (const invalid of [{x:2,y:0},{x:0,y:NaN},{...position,inset:-.5},{...position,lineOffset:150}])
    await assert.rejects(storeCall('progress',{id,position:invalid}),/位置无效/);
  const backup=await storeCall('backup',{id});
  await storeCall('deleteDoc',{id});await storeCall('restore',{backup});
  assert.deepEqual((await storeCall('get',{id})).progress.position,position);
  await storeCall('progress',{id,page:3});
  assert.deepEqual((await storeCall('get',{id})).progress,{page:3,pageCount:3,zoom:1.25});
});
test('reading progress, page text and notes can use six-digit PDF page numbers',async t => {
  await temporary(t);
  const {id}=await storeCall('importFile',{filename:'many-pages.pdf',base64:Buffer.from('%PDF-1.7\n%%EOF').toString('base64')});
  const page=100001;
  await storeCall('progress',{id,page,pageCount:page});
  await storeCall('indexPages',{id,pages:[{page,text:'Appendix'}]});
  await storeCall('saveAsset',{id,asset:{type:'note',page,text:'Last sheet'}});
  const restored=await storeCall('get',{id});
  assert.equal(restored.progress.page,page);
  assert.equal(restored.assets[0].page,page);
  assert.equal((await storeCall('readPages',{id,page}))[0].text,'Appendix');
});
test('local path, chunk retries and content fingerprint identify the same immutable original',async t => {
  const dir = await temporary(t);
  const raw = Buffer.from('%PDF-1.7\nTest stream\n%%EOF');
  const local = path.join(dir,'论文.pdf');
  await writeFile(local,raw);
  const doc = await storeCall('importPath',{path:local,title:'PDF 原件'});
  const {token} = await storeCall('beginImport',{filename:'另一个名字.pdf',size:raw.length});
  const chunk = {token,offset:0,base64:raw.subarray(0,10).toString('base64')};
  await assert.rejects(storeCall('importChunk',{...chunk,offset:1}),/顺序/);
  assert.equal((await storeCall('importChunk',chunk)).offset,10);
  assert.equal((await storeCall('importChunk',chunk)).offset,10);
  await assert.rejects(storeCall('finishImport',{token}),/未完成/);
  await storeCall('importChunk',{token,offset:10,base64:raw.subarray(10).toString('base64')});
  await assert.rejects(storeCall('finishImport',{token,expectedId:'0'.repeat(64)}),/校验/);
  const again = await storeCall('finishImport',{token});
  assert.equal(again.id,doc.id);
  assert.equal(again.title,'PDF 原件');
  assert.equal((await storeCall('list')).length,1);
  assert.equal((await storeCall('readFile',{id:doc.id,offset:4,length:5})).base64,raw.subarray(4,9).toString('base64'));
  await assert.rejects(storeCall('importFile',{filename:'x.pdf',base64:encoded('text')}),/PDF/);
});
test('PDF storage crosses the old size limit and reads exact ranges near the end', async t => {
  const dir=await temporary(t);
  const boundary=100*1024*1024, filename=path.join(dir,'large.pdf');
  const file=await open(filename,'w');
  try {
    await file.write(Buffer.from('%PDF-1.7\n'));
    await file.write(Buffer.from('cross-page\n%%EOF'),0,16,boundary-4);
  } finally {await file.close();}
  const {id,size}=await storeCall('importPath',{path:filename});
  assert.equal(size,boundary+12);
  assert.equal((await storeCall('readFile',{id,offset:boundary-4,length:15})).base64,encoded('cross-page\n%%EO'));
  assert.equal((await storeCall('readFile',{id,offset:size-3,length:99})).base64,encoded('EOF'));
  assert.equal((await storeCall('readFile',{id,offset:size})).base64,'');
  await assert.rejects(storeCall('beginImport',{filename:'too-large.md',size}),/文本文件大小/);
  const db=new DatabaseSync(path.join(process.env.PAPER_READER_HOME,'library.sqlite3'));
  try {
    const row=db.prepare('SELECT COUNT(*) AS n, MAX(length(data)) AS largest FROM pdf_chunks').get();
    assert.ok(row.n>1 && row.largest<=2*1024*1024);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM uploads').get().n,0);
    await storeCall('deleteDoc',{id});
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM pdf_chunks').get().n,0);
  } finally {db.close();}
});
test('staged PDFs survive a process change and discard abandoned or duplicate chunks',async t=>{
  await temporary(t);
  const bytes=Buffer.from('preamble %PDF-1.7\nproof\n%%EOF');
  const id=createHash('sha256').update(bytes).digest('hex');
  async function stage() {
    const {token}=await storeCall('beginImport',{filename:'staged.pdf',size:bytes.length});
    for (let offset=0;offset<bytes.length;offset+=3)
      await storeCall('importChunk',{token,offset,base64:bytes.subarray(offset,offset+3).toString('base64')});
    return token;
  }
  const token=await stage();
  const mod=new URL('../src/store.mjs',import.meta.url).href;
  const script="const {storeCall}=await import(process.argv[1]);await storeCall('finishImport',{token:process.argv[2],expectedId:process.argv[3]});";
  await run(process.execPath,['--input-type=module','-e',script,mod,token,id]);
  const dup=await stage();
  const saved=await storeCall('finishImport',{token:dup});
  assert.equal(saved.id,id);
  const abort=await stage();
  await storeCall('abortImport',{token:abort});
  await storeCall('abortImport',{token});
  assert.equal((await storeCall('backup',{id})).file.base64,bytes.toString('base64'));
  assert.equal((await storeCall('readFile',{id,offset:1,length:14})).base64,bytes.subarray(1,15).toString('base64'));
  const db=new DatabaseSync(path.join(process.env.PAPER_READER_HOME,'library.sqlite3'));
  try {
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM pdf_sources').get().n,1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM pdf_chunks').get().n,Math.ceil(bytes.length/3));
  } finally {db.close();}
});
test('shelf metadata migrates in place, preserves reading order, and round trips without changing preferences',async t=>{
  await temporary(t);
  const doc=await storeCall('importFile',textDoc),id=doc.id;
  const old=await storeCall('backup',{id});
  const db=new DatabaseSync(path.join(process.env.PAPER_READER_HOME,'library.sqlite3'));
  try {db.exec('DROP TABLE shelf_info');} finally {db.close();}
  const recent=await storeCall('importFile',{...textDoc,base64:encoded('More recent')});
  assert.equal((await storeCall('get',{id})).shelfInfo,undefined);
  await storeCall('setShelfInfo',{id,info:{folder:'  新论文  ',tags:['#NLP','ｎｌｐ','中文'],status:'reading'}});
  const value=await storeCall('setShelfInfo',{id,info:{favorite:true}});
  assert.equal(value.folder,'新论文');
  assert.deepEqual(value.tags,['NLP','中文']);
  assert.equal(value.favorite,true);
  assert.equal(value.status,'reading');
  const rows=await storeCall('list');
  assert.equal(rows[0].id,recent.id);
  assert.equal(rows[1].updatedAt,doc.updatedAt);
  assert.deepEqual(rows[1].shelfInfo,value);
  assert.deepEqual(await storeCall('getPrefs'),{});
  for(const info of [{tags:['t'.repeat(33)]},{folder:'a\0b'},{favorite:'yes'},{status:'invalid'}])
    await assert.rejects(storeCall('setShelfInfo',{id,info}));
  assert.deepEqual((await storeCall('restore',{backup:old})).shelfInfo,value);
  const backup=await storeCall('backup',{id});
  await storeCall('deleteDoc',{id});
  assert.equal((await storeCall('importFile',textDoc)).shelfInfo,undefined);
  assert.deepEqual((await storeCall('restore',{backup})).shelfInfo,value);
  backup.document.shelfInfo.updatedAt='2020-01-01T00:00:00.000Z';
  backup.document.shelfInfo.folder='旧文件夹';
  assert.deepEqual((await storeCall('restore',{backup})).shelfInfo,value);
});
test('annotation exchanges restore exact metadata and indexes, reject competing edits and do not undo preferences',async t=>{
  await temporary(t);
  const {id}=await storeCall('importFile',textDoc);
  const save=(asset,more={})=>storeCall('saveAsset',{id,asset,history:true,...more});
  const apply=change=>storeCall('restoreAssetState',{id,...change});
  const create=await save({type:'annotation',id:'a',page:1,text:'初始想法',group:'idea',quote:'研究',
    anchor:{start:1,end:3},tags:['测试'],style:'wavy'});
  const original=create.asset;
  const edit=await save({id:'a',text:'补充判断',color:'#bb2211',group:'question',tags:['新'],style:'underline'},
    {ifUpdatedAt:original.updatedAt,defaultPrefs:{defaultMarkStyle:'underline'}});
  assert.equal((await storeCall('searchAssets',{query:'#新'})).length,1);
  const duplicate=await save({id:'a',text:'do not overwrite'},{createOnly:true});
  assert.equal(duplicate.change,null);
  const del=await storeCall('removeAsset',{id,assetId:'a',history:true});
  assert.equal((await storeCall('searchAssets',{query:'#新'})).length,0);
  const redoDelete=await apply(del.change);
  assert.equal(redoDelete.asset.color,'#BB2211');
  assert.equal((await storeCall('searchAssets',{query:'#新'})).length,1);
  const redoEdit=await apply(edit.change);
  assert.deepEqual({...redoEdit.asset,updatedAt:original.updatedAt},original);
  assert.equal((await storeCall('searchAssets',{query:'#新'})).length,0);
  assert.equal((await storeCall('searchAssets',{query:'#测试'})).length,1);
  assert.equal((await storeCall('getPrefs')).defaultMarkStyle,'underline');
  const redoCreate=await apply(create.change);
  assert.equal((await storeCall('get',{id})).assets.length,0);
  const other=await storeCall('importFile',{...textDoc,base64:encoded('Other paper')});
  await assert.rejects(storeCall('restoreAssetState',{id:other.id,...redoCreate.change}),/已在别处更改/);
  await apply(redoCreate.change);
  await apply(redoEdit.change);
  const deletedAgain=await apply(redoDelete.change);
  await assert.rejects(apply(create.change),/已在别处更改/);
  await storeCall('saveAsset',{id,asset:{id:'a',type:'note',text:'同一条记录在另一窗口已改'}});
  await assert.rejects(apply(deletedAgain.change),/已在别处更改/);
  await assert.rejects(save({id:'a',text:'stale'},{ifUpdatedAt:'old'}),/已在别处更改/);
  assert.equal((await storeCall('get',{id})).assets[0].text,'同一条记录在另一窗口已改');
});
test('library rename survives backup and deletion removes only the managed copy and all child rows', async t => {
  const dir=await temporary(t);
  const original=path.join(dir,'outside.txt');
  await writeFile(original,'Original stays available');
  const {id}=await storeCall('importPath',{path:original});
  await storeCall('saveAsset',{id,asset:{type:'note',page:1,text:'a note'}});
  const th=await storeCall('newThread',{id});
  await storeCall('appendTurn',{id,threadId:th.id,turn:{question:'why',answer:'because'}});
  await storeCall('indexPages',{id,pages:[{page:1,text:'Original stays available'}]});
  const renamed=await storeCall('renameDoc',{id,title:'My paper'});
  assert.equal(renamed.title,'My paper');
  const backup=await storeCall('backup',{id});
  await storeCall('deleteDoc',{id});
  assert.deepEqual(await storeCall('list'),[]);
  assert.deepEqual(await storeCall('searchAssets',{query:'a note'}),[]);
  const reimported=await storeCall('importPath',{path:original});
  assert.equal(reimported.turnCount,0);
  assert.equal(reimported.indexedPageCount,0);
  assert.equal(reimported.assets.length,0);
  assert.equal(reimported.title,'outside');
  const restored=await storeCall('restore',{backup});
  assert.equal(restored.title,'My paper');
  assert.equal(restored.turnCount,1);
});
test('marks, questions, bookmarks, saved QA and page text are searchable and export to Markdown', async t => {
  await temporary(t);
  const {id} = await storeCall('importFile',textDoc);
  const anchor = {start:10,end:15,rects:[{x:0.2,y:0.3,width:0.25,height:0.03}]};
  const a = await storeCall('saveAsset',{id,asset:{type:'annotation',group:'question',page:2,quote:'引文',text:'待复核',anchor}});
  await storeCall('saveAsset',{id,asset:{id:a.id,text:'样本量待复核'}});
  const b = await storeCall('saveAsset',{id,asset:{type:'bookmark',page:2}});
  await storeCall('saveAsset',{id,asset:{type:'qa',group:'evidence',page:2,question:'证据？',answer:'表一'}});
  const th = await storeCall('newThread',{id,title:'方法'});
  const turn = {id:'first',page:2,quote:'资料',question:'研究对象？',answer:'见方法 [p.2]'};
  await storeCall('appendTurn',{id,threadId:th.id,turn});
  await storeCall('appendTurn',{id,threadId:th.id,turn});
  await assert.rejects(storeCall('appendTurn',{id,threadId:th.id,turn:{...turn,answer:'不同'}}),/已用于/);
  await storeCall('progress',{id,page:2,pageCount:3,zoom:1.4});
  await storeCall('indexPages',{id,pages:[{page:1,text:'Introduction'},{page:2,text:'Evidence'},{page:3,text:''}]});
  assert.deepEqual((await storeCall('readPages',{id,query:'eVIDence',limit:5})).map(x=>x.page),[2]);
  assert.equal((await storeCall('searchAssets',{query:'样本量'}))[0].asset.id,a.id);
  assert.equal((await storeCall('searchAssets',{query:'表一'}))[0].asset.type,'qa');
  const doc = await storeCall('get',{id});
  assert.equal(doc.assetCount,3);
  assert.equal(doc.turnCount,1);
  assert.equal(doc.indexedPageCount,3);
  assert.deepEqual(doc.assets[0].anchor,anchor);
  assert.deepEqual(doc.progress,{page:2,pageCount:3,zoom:1.4});
  const exp = await storeCall('exportMarkdown',{id});
  for (const fragment of ['第 2 页','> 引文','样本量','表一','研究对象？','[p.2]']) assert.ok(exp.text.includes(fragment));
  assert.ok(!(await storeCall('exportMarkdown',{id,threadId:th.id})).text.includes('样本量'));
  await storeCall('deleteThread',{id,threadId:th.id});
  await storeCall('removeAsset',{id,assetId:b.id});
  assert.equal((await storeCall('get',{id})).turnCount,0);
  assert.equal((await storeCall('get',{id})).assetCount,2);
});
test('placed notes keep their page coordinates, contents and tags through moves, edits and restore',async t=>{
  const dir=await temporary(t);
  const {id}=await storeCall('importFile',textDoc);
  const sticky=await storeCall('saveAsset',{id,asset:{type:'note',noteKind:'sticky',placement:{x:.7,y:.24},page:1,text:'长总结'.repeat(8000),tags:['发现']}});
  const box=await storeCall('saveAsset',{id,asset:{type:'note',noteKind:'textbox',placement:{x:.95,y:.98,width:.25,height:.18},page:1,text:'段旁注'}});
  assert.deepEqual(box.placement,{x:.75,y:1-.18,width:.25,height:.18});
  assert.equal(box.fontSize,10);
  const sized=await storeCall('saveAsset',{id,asset:{id:box.id,fontSize:18.5},requireExisting:true});
  assert.equal(sized.fontSize,18.5);
  const boxEdit=await storeCall('saveAsset',{id,asset:{id:box.id,text:'续写'},requireExisting:true});
  assert.equal(boxEdit.fontSize,18.5);
  for (const fontSize of [0,73,12.25,'18']) {
    await assert.rejects(storeCall('saveAsset',{id,asset:{id:box.id,fontSize}}),/文本框字号/);
  }
  const moved=await storeCall('saveAsset',{id,asset:{id:sticky.id,placement:{x:.2,y:.91}},requireExisting:true});
  assert.equal(moved.text,sticky.text);assert.deepEqual(moved.tags,sticky.tags);
  const edited=await storeCall('saveAsset',{id,asset:{id:sticky.id,text:'修改后的总结'},requireExisting:true});
  assert.deepEqual(edited.placement,moved.placement);
  await assert.rejects(storeCall('saveAsset',{id,asset:{id:sticky.id,placement:{x:2,y:.6}}}),/超出页面/);
  await assert.rejects(storeCall('saveAsset',{id,asset:{id:box.id,placement:{x:.2,y:.2,width:0}}}),/尺寸/);
  const backup=await storeCall('backup',{id});
  const legacyBox={...backup.document.assets.find(a=>a.id===box.id),id:'legacy-textbox'};
  delete legacyBox.fontSize;
  backup.document.assets.push(legacyBox);
  process.env.PAPER_READER_HOME=path.join(dir,'restored-notes');
  const restored=await storeCall('restore',{backup});
  assert.deepEqual(restored.assets.find(a=>a.id===sticky.id),edited);
  assert.equal(restored.assets.find(a=>a.id===box.id).fontSize,18.5);
  assert.equal(restored.assets.find(a=>a.id===legacyBox.id).fontSize,10);
  const md=(await storeCall('exportMarkdown',{id})).text;
  assert.match(md,/便利贴/); assert.match(md,/文本框/); assert.match(md,/修改后的总结/);
});
test('custom tags and reading categories survive editing, exact searches and restoring a backup', async t=>{
  const dir=await temporary(t);
  const {id}=await storeCall('importFile',textDoc);
  const src={type:'annotation',quote:'样本',page:1};
  const legacy=await storeCall('saveAsset',{id,asset:src});
  const mark=await storeCall('saveAsset',{id,asset:{...src,group:'idea',tags:[' #基线 ', '＃ＡＩ', 'ai','Neural  Methods']}});
  const change=asset=>storeCall('saveAsset',{id,asset:{id:mark.id,...asset}});
  assert.deepEqual(mark.tags,['基线','AI','Neural Methods']);
  await change({text:'统一样本'});
  for (const bad of [Array.from({length:13},(_,i)=>String(i)),['字'.repeat(33)]]) {
    await assert.rejects(change({tags:bad}),/标签/);
  }
  for (const group of ['method','limitation','idea']) assert.equal((await change({group})).group,group);
  assert.equal((await storeCall('searchAssets',{query:'＃ａｉ',group:'idea'}))[0].asset.id,mark.id);
  assert.deepEqual(await storeCall('searchAssets',{query:'#Neural'}),[]);
  const backup=await storeCall('backup',{id});
  process.env.PAPER_READER_HOME=path.join(dir,'restored-tags');
  const doc=await storeCall('restore',{backup});
  assert.deepEqual(doc.assets.find(a=>a.id===mark.id).tags,mark.tags);
  assert.equal(doc.assets.find(a=>a.id===legacy.id).tags,undefined);
  const exported=await storeCall('exportMarkdown',{id});
  assert.match(exported.text,/想法/); assert.match(exported.text,/#Neural Methods/);
  await change({tags:[]});
  assert.deepEqual(await storeCall('searchAssets',{tag:'AI'}),[]);
  assert.equal((await storeCall('get',{id})).assets.length,2);
  await storeCall('removeAsset',{id,assetId:mark.id});
  await assert.rejects(storeCall('saveAsset',{id,asset:mark,requireExisting:true}),/已经被删除/);
  assert.equal((await storeCall('get',{id})).assets.length,1);
});
test('a repeated automatic translation cannot overwrite a user-edited note', async t => {
  await temporary(t);
  const {id}=await storeCall('importFile',textDoc);
  const asset={id:'translation-1-0-2',type:'annotation',quote:'引文',style:'wavy',tags:['翻译'],text:'初次翻译'};
  await storeCall('saveAsset',{id,asset,createOnly:true});
  const edited=await storeCall('saveAsset',{id,asset:{id:asset.id,text:'我校订的译文'},requireExisting:true});
  const repeated=await storeCall('saveAsset',{id,asset,createOnly:true});
  assert.deepEqual(repeated,edited);
  assert.deepEqual((await storeCall('get',{id})).assets,[edited]);
});
test('annotation styles survive edits, Markdown export and backup alongside marks from older readers', async t => {
  const dir=await temporary(t);
  const {id}=await storeCall('importFile',textDoc);
  const original={type:'annotation',group:'question',page:1,quote:'引文',text:'需要核对'};
  const legacy=await storeCall('saveAsset',{id,asset:original});
  const marked=await storeCall('saveAsset',{id,asset:{...original,style:'wavy'}});
  await storeCall('saveAsset',{id,asset:{id:marked.id,text:'比较基线'}});
  await assert.rejects(storeCall('saveAsset',{id,asset:{id:marked.id,style:'other'}}),/样式/);
  const markdown=await storeCall('exportMarkdown',{id});
  assert.match(markdown.text,/疑问 · 波浪线/);
  const backup=await storeCall('backup',{id});
  process.env.PAPER_READER_HOME=path.join(dir,'restored');
  const restored=await storeCall('restore',{backup});
  assert.equal(restored.assets.find(a=>a.id===legacy.id).style,undefined);
  const saved=restored.assets.find(a=>a.id===marked.id);
  assert.equal(saved.style,'wavy');
  assert.equal(saved.text,'比较基线');
  for (const style of ['highlight','underline','strikeout']) {
    assert.equal((await storeCall('saveAsset',{id,asset:{id:saved.id,style}})).style,style);
  }
});
test('annotation defaults update independently and commit atomically with the edited asset', async t => {
  const dir=await temporary(t);
  const {id}=await storeCall('importFile',textDoc);
  const prefs=changes=>storeCall('setPrefs',{prefs:changes});
  await prefs({includeTitle:false});
  const original={type:'annotation',group:'idea',style:'highlight',page:1,quote:'引文'};
  const legacy=await storeCall('saveAsset',{id,asset:original});
  const mark=await storeCall('saveAsset',{id,asset:{...original,color:'#02aBcf'},defaultPrefs:{
    annotationDefaults:{highlight:{group:'idea',color:'#02aBcf',tags:['#一','一']}},
    defaultMarkStyle:'highlight',
  }});
  assert.equal(mark.color,'#02ABCF');
  await prefs({annotationDefaults:{textbox:{group:'method',tags:['二'],fontSize:12.5}}});
  await prefs({persona:'数学助教'});
  const saved=await storeCall('getPrefs');
  assert.deepEqual(saved,{includeTitle:false,persona:'数学助教',defaultMarkStyle:'highlight',annotationDefaults:{
    highlight:{group:'idea',tags:['一'],color:'#02ABCF'},textbox:{group:'method',tags:['二'],fontSize:12.5},
  }});
  const edit=(changes,defaultPrefs)=>storeCall('saveAsset',{id,asset:{id:mark.id,...changes},defaultPrefs});
  await assert.rejects(edit({color:'#fff'}),/颜色/);
  await assert.rejects(edit({text:'不应写入'},{annotationDefaults:{textbox:{fontSize:12.25}}}),/字号/);
  await assert.rejects(prefs({annotationDefaults:{note:{fontSize:14}}}),/只有文本框/);
  await assert.rejects(prefs({defaultMarkStyle:'other'}),/批注样式/);
  assert.deepEqual(await storeCall('getPrefs'),saved);
  assert.deepEqual((await storeCall('get',{id})).assets.find(item=>item.id===mark.id),mark);
  assert.equal((await edit({text:'已编辑'})).color,'#02ABCF');
  assert.equal((await storeCall('saveAsset',{id,asset:original})).color,undefined);
  const backup=await storeCall('backup',{id});
  assert.equal((await edit({color:null})).color,undefined);
  const reset=await prefs({annotationDefaults:{highlight:{group:'question',tags:[],color:null},textbox:null},defaultMarkStyle:null});
  assert.deepEqual(reset,{includeTitle:false,persona:'数学助教',annotationDefaults:{highlight:{group:'question',tags:[]}}});
  process.env.PAPER_READER_HOME=path.join(dir,'restored-colors');
  await prefs({annotationDefaults:{highlight:{group:'question',color:'#FF8800'}}});
  const restored=await storeCall('restore',{backup});
  assert.equal(restored.assets.find(item=>item.id===mark.id).color,'#02ABCF');
  assert.equal(restored.assets.find(item=>item.id===legacy.id).color,undefined);
});

test('freehand notes store normalized pages, multiple strokes and single dots without requiring text',async t=>{
  const dir=await temporary(t);
  const {id}=await storeCall('importFile',textDoc);
  const strokes=[[[0,0],[.12345,.5],[1,1]],[[.8,.9]]];
  const drawing=await storeCall('saveAsset',{id,asset:{type:'note',noteKind:'ink',page:2,strokes,inkPageSize:{width:450,height:300}},defaultPrefs:{
    annotationDefaults:{ink:{group:'idea',tags:['绘图'],color:'#ff0000',lineWidth:1.75}},
  }});
  assert.equal(drawing.lineWidth,2);
  assert.equal(drawing.text,'');
  assert.equal(drawing.color,undefined);
  assert.deepEqual((await storeCall('getPrefs')).annotationDefaults.ink,{group:'idea',tags:['绘图'],color:'#FF0000',lineWidth:1.75});
  const edit=patch=>storeCall('saveAsset',{id,asset:{id:drawing.id,...patch},requireExisting:true});
  const edited=await edit({color:'#0099ff',lineWidth:.5,text:'检查边界'});
  assert.deepEqual(edited.strokes,strokes);
  for (const invalid of [[],[[]],[[[.25]]],[[[.25,.25,1]]],[[[1.01,0]]],[[[Infinity,0]]]]) {
    await assert.rejects(edit({strokes:invalid}),/墨迹|至少画一笔/);
  }
  for (const lineWidth of [0,.49,12.01,'1.5']) await assert.rejects(edit({lineWidth}),/线宽/);
  await assert.rejects(edit({inkPageSize:{width:0,height:300}}),/画布尺寸/);
  const markdown=(await storeCall('exportMarkdown',{id})).text;
  assert.match(markdown,/第 2 页 · 自由画线/);
  const png=Buffer.from(markdown.match(/!\[第 2 页自由画线\]\(data:image\/png;base64,([a-z0-9+/=]+)\)/i)[1],'base64');
  assert.equal(png.toString('ascii',1,4),'PNG');
  assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[909,609]);
  const backup=await storeCall('backup',{id});
  process.env.PAPER_READER_HOME=path.join(dir,'restored-ink');
  assert.deepEqual((await storeCall('restore',{backup})).assets,[edited]);
  await storeCall('removeAsset',{id,assetId:edited.id});
  assert.deepEqual((await storeCall('get',{id})).assets,[]);
});

test('library-wide category definitions keep notes and preferences attached across edits, search and backup merges',async t=>{
  const dir=await temporary(t);
  const {id}=await storeCall('importFile',textDoc);
  const {id:second}=await storeCall('importFile',{filename:'other.txt',base64:encoded('Another paper')});
  const initial=await storeCall('getGroups');
  assert.equal(initial.length,5);
  const evidence=await storeCall('saveAsset',{id,asset:{type:'annotation',group:'evidence',quote:'Before rename'}});
  const legacy=await storeCall('backup',{id});
  delete legacy.document.groups;
  const set=changes=>storeCall('saveGroup',changes);
  await set({id:'evidence',label:'论据',color:'#1144bb'});
  const groups=await set({label:'  Ａ 型  实验  ',color:'#b03278'});
  const custom=groups.at(-1);
  assert.equal(custom.label,'A 型 实验');assert.equal(custom.color,'#B03278');
  await assert.rejects(set({label:'a 型 实验'}),/同名/);
  await assert.rejects(set({id:'unknown',label:'不存在'}),/找不到/);
  await assert.rejects(set({label:'bad\nname'}),/名称/);
  const note=await storeCall('saveAsset',{id,asset:{type:'note',group:custom.id,text:'观察记录'},
    defaultPrefs:{annotationDefaults:{note:{group:custom.id}}}});
  await storeCall('saveAsset',{id:second,asset:{type:'note',group:custom.id,text:'另一条记录'}});
  assert.equal((await storeCall('searchAssets',{group:custom.id})).length,2);
  const updated=await set({id:custom.id,label:'样品组'});
  assert.equal(updated.at(-1).color,custom.color);
  assert.equal((await storeCall('getPrefs')).annotationDefaults.note.group,custom.id);
  assert.deepEqual((await storeCall('get',{id:second})).groups,updated);
  assert.deepEqual((await storeCall('searchAssets',{id,group:custom.id}))[0].asset,note);
  assert.deepEqual((await storeCall('searchAssets',{group:'evidence'}))[0].asset,evidence);
  assert.match((await storeCall('exportMarkdown',{id})).text,/第 1 页 · 批注 · 论据/);
  assert.match((await storeCall('exportMarkdown',{id})).text,/第 1 页 · 笔记 · 样品组/);
  const backup=await storeCall('backup',{id});

  process.env.PAPER_READER_HOME=path.join(dir,'empty');
  assert.deepEqual((await storeCall('restore',{backup})).groups,updated);
  const localGroup=(await set({label:'本地使用'})).at(-1);
  await set({id:'evidence',label:'本地证据'});
  const collision=structuredClone(backup);
  const sourceId='group-00000000-0000-4000-8000-000000000001';
  collision.document.groups.push({id:sourceId,label:localGroup.label,color:'#009ABC'});
  collision.document.assets.push({...note,id:'other-note',group:sourceId});
  const restored=await storeCall('restore',{backup:collision});
  assert.equal(restored.groups.find(g=>g.id==='evidence').label,'本地证据');
  assert.equal(restored.groups.find(g=>g.id===sourceId).label,'本地使用 (导入)');
  assert.equal(restored.assets.find(a=>a.id==='other-note').group,sourceId);
  assert.deepEqual((await storeCall('restore',{backup:collision})).groups,restored.groups);
  const broken=structuredClone(collision);
  broken.document.groups.push({id:'group-00000000-0000-4000-8000-000000000002',label:'不应写入',color:'#123456'});
  broken.document.assets[0].group='missing';
  await assert.rejects(storeCall('restore',{backup:broken}),/有效的批注分类/);
  assert.deepEqual(await storeCall('getGroups'),restored.groups);
  process.env.PAPER_READER_HOME=path.join(dir,'legacy');
  assert.deepEqual((await storeCall('restore',{backup:legacy})).groups,initial);
});

test('portable full and chunked restore preserve progress, notes, page index and threads; bad restore is atomic', async t => {
  const dir = await temporary(t);
  const {id} = await storeCall('importFile',textDoc);
  await storeCall('progress',{id,page:3,pageCount:7,zoom:1.5});
  await storeCall('indexPages',{id,pages:[{page:3,text:'proof'}]});
  const note = await storeCall('saveAsset',{id,asset:{type:'note',page:3,text:'我的判断'}});
  const th = await storeCall('newThread',{id,title:'阅读问题'});
  await storeCall('appendTurn',{id,threadId:th.id,turn:{page:3,question:'结果？',answer:'见表格'}});
  const full = await storeCall('backup',{id});
  const small = await storeCall('backup',{id,includeFile:false});
  assert.equal(full.file.base64,textDoc.base64);
  assert.equal(small.file.base64,undefined);
  process.env.PAPER_READER_HOME = path.join(dir,'second');
  const bad = structuredClone(full);
  bad.document.threads[0].turns[0].page = 0;
  await assert.rejects(storeCall('restore',{backup:bad}),/页码/);
  assert.deepEqual(await storeCall('list'),[]);
  await assert.rejects(storeCall('restore',{backup:{...full,file:{base64:encoded('changed')}}}),/校验/);
  await assert.rejects(storeCall('restore',{backup:small}),/先导入/);
  await storeCall('importFile',textDoc);
  const restored = await storeCall('restore',{backup:small});
  assert.deepEqual(restored,full.document);
  assert.equal((await storeCall('readPages',{id,page:3}))[0].text,'proof');
  await storeCall('saveAsset',{id,asset:{id:note.id,text:'现在的判断'}});
  await storeCall('restore',{backup:full});
  assert.equal((await storeCall('get',{id})).assets[0].text,'现在的判断');
  process.env.PAPER_READER_HOME = path.join(dir,'third');
  assert.deepEqual(await storeCall('restore',{backup:full}),full.document);
  assert.equal((await storeCall('readFile',{id})).base64,textDoc.base64);
  process.env.PAPER_READER_HOME = path.join(dir,'fourth');
  const {token} = await storeCall('beginImport',{filename:textDoc.filename,size:full.document.size});
  await storeCall('importChunk',{token,offset:0,base64:textDoc.base64});
  delete bad.file.base64;
  await assert.rejects(storeCall('finishImport',{token,expectedId:id,backup:bad}),/页码/);
  assert.deepEqual(await storeCall('list'),[]);
  const recovered = await storeCall('finishImport',{token,expectedId:id,backup:small});
  assert.deepEqual(recovered,full.document);
});
test('separate plugin processes preserve both writers and preferences', async t => {
  await temporary(t);
  const {id} = await storeCall('importFile',textDoc);
  await storeCall('setPrefs',{prefs:{includeTitle:false,persona:'数学助教'}});
  const mod = new URL('../src/store.mjs',import.meta.url).href;
  const script = "const {storeCall}=await import(process.argv[1]);const id=process.argv[2];" +
    "for(let i=0;i<7;i++)await storeCall('saveAsset',{id,asset:{type:'note',text:'并行笔记 '+i}});";
  await Promise.all([1,2,3].map(() => run(process.execPath,['--input-type=module','-e',script,mod,id])));
  assert.equal((await storeCall('get',{id})).assetCount,21);
  assert.deepEqual(await storeCall('getPrefs'),{includeTitle:false,persona:'数学助教'});
});
