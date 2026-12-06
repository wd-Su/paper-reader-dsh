import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { call, apply, readerTools } from '../dsh/host.mjs';
import { previewQuestion, answerQuestion } from '../src/ai.mjs';
import { modelContext } from '../dsh/model.mjs';
import { storeCall } from '../src/store.mjs';

const root=await mkdtemp(path.join(os.tmpdir(),'paper-reader-host-'));
process.env.PAPER_READER_HOME=path.join(root,'reader');
process.env.PAPER_DESK_HOME=path.join(root,'desk');
after(()=>rm(root,{recursive:true,force:true}));
const doc=await call('importFile',{filename:'试读.md',base64:Buffer.from('Current stanza.\fintervention technique\fAnother page').toString('base64')});
await call('indexPages',{id:doc.id,pages:[{page:1,text:'Current stanza.'},{page:2,text:'intervention technique'},{page:3,text:'Another page'}]});
const model={route:{provider:'test',model:'one'},complete:async()=> '依据 [p.1]，补充 [p.2]；错误引用 [p.3]'};

test('AI preview excludes disabled context and only includes matching local pages on request',async()=>{
  const thread=await call('newThread',{id:doc.id,title:'prior'});
  await storeCall('appendTurn',{id:doc.id,threadId:thread.id,turn:{page:1,question:'secretQ',answer:'secretA'}});
  await call('saveAsset',{id:doc.id,asset:{type:'note',text:'my memo',page:1}});
  const params={docId:doc.id,threadId:thread.id,page:1,question:'intervention?',selection:'selected sentence'};
  const preview=await previewQuestion(params,model);
  assert.deepEqual(preview.pages,[1]); assert.equal(preview.model,'test/one');
  assert.match(preview.text,/secretA/);assert.doesNotMatch(preview.text,/my memo|technique/);
  const filtered=await previewQuestion({...params,options:{includeTitle:false,includeHistory:false,includeSelection:false,includePage:false,includeRelated:true,includeNotes:true}},model);
  assert.deepEqual(filtered.pages,[2]);assert.match(filtered.text,/technique[\s\S]+my memo/);
  assert.doesNotMatch(filtered.text,/secretA|Current stanza|selected sentence|试读/);
});

test('answers use the exact preview, validate citations, persist once on retries and retain conversation',async()=>{
  const input={docId:doc.id,page:1,question:'intervention?',options:{includeRelated:true},turnId:'first-turn'};
  const preview=await call('preview',input,model);
  let calls=0;
  const fake={...model,complete:async messages=>{calls++;assert.equal(messages[1].content,preview.text);return model.complete();}};
  const [first,second]=await Promise.all([1,2].map(()=>call('ask',{...input,signature:preview.signature},fake)));
  assert.equal(calls,1);assert.deepEqual(first,second);
  assert.deepEqual(first.pages,[1,2]);assert.doesNotMatch(first.answer,/\[p\.3\]/);
  const next=await call('preview',{docId:doc.id,threadId:first.threadId,page:1,question:'再解释？'},model);
  assert.match(next.text,/依据 \[p\.1\]/);
  await assert.rejects(call('ask',{...input,turnId:'different',signature:'old'},model),/重新预览/);
  await assert.rejects(call('ask',{...input,turnId:'other'},{complete:async()=>'',route:null}),/选择可用模型/);
});

test('library tools read passages and create notes while administrative store calls remain private to the host',async()=>{
  const tools=readerTools();
  assert.deepEqual(tools.map(t=>t.name),['paper_reader_library','paper_reader_pages','paper_reader_find_notes','paper_reader_save_note']);
  assert.equal((await tools[0].execute({query:'试读'})).papers[0].id,doc.id);
  assert.equal((await tools[1].execute({docId:doc.id,query:'intervention'})).pages[0].page,2);
  await tools[3].execute({docId:doc.id,page:2,text:'compare this method',group:'idea',tags:['验证',' ＃ÉTUDE  ']});
  assert.equal((await tools[2].execute({query:'compare this'})).matches[0].asset.page,2);
  const tagged=await tools[2].execute({docId:doc.id,tag:'étude',group:'idea'});
  assert.deepEqual(tagged.matches[0].asset.tags,['验证','ÉTUDE']);
  assert.equal((await tools[2].execute({tag:'étude',group:'method'})).matches.length,0);
  const custom=(await call('saveGroup',{label:'实验观察',color:'#884466'})).at(-1);
  const catalog=await tools[0].execute({});
  assert.deepEqual(catalog.groups.at(-1),custom);
  await tools[3].execute({docId:doc.id,page:1,group:custom.id,text:'Agent custom category'});
  assert.equal((await tools[2].execute({group:custom.id})).matches[0].asset.text,'Agent custom category');
  for(const method of ['importPath','appendTurn','readRaw']) await assert.rejects(call(method,{path:'file.txt'}),/未知阅读操作/);
});

test('host only serves bundled PDF.js files, checks JSON, and resolves one-off handoffs',async()=>{
  assert.ok((await call('readerAsset',{name:'pdf.min.mjs'})).length>10000);
  await assert.rejects(call('readerAsset',{name:'../package.json'}),/不存在/);
  await assert.rejects(call('receiveDesk',{token:'../abc'}),/无效/);
  const token='4e631f63-c702-47cc-947c-67e0e2bc194d';
  const dir=path.join(process.env.PAPER_DESK_HOME,'reader-inbox',token);
  await mkdir(dir,{recursive:true});
  await writeFile(path.join(dir,'manifest.json'),JSON.stringify({kind:'abstract',title:'交接（摘要）',expires:Date.now()+60000}));
  await writeFile(path.join(dir,'paper.md'),'# Title\n\nAbstract only');
  const {docId}=await call('receiveDesk',{token});
  assert.equal((await call('get',{id:docId})).title,'交接（摘要）');
  await assert.rejects(call('receiveDesk',{token}),/已使用或过期/);
  let route;apply({tools:{register(){}},connection:{fetch:{register(row){route=row;}}}});
  const r=await route.fetch(new Request('http://localhost'+route.path,{method:'POST',body:'{}'}));
  assert.equal(r.status,415);
});

test('DSH adapter uses selected model, reads final text only, propagates model failures',async()=>{
  let requested;
  const ctx={agentDefaultModel:{currentSelection:()=>({provider:'default',model:'def'})},llm:{async prepareCall(config){requested=config;
    return {config:{},async *stream(){yield {type:'block-end',index:0,block:{type:'thinking',text:'private'}};yield {type:'block-end',index:1,block:{type:'text',text:'答案'}};yield {type:'finish',reason:{kind:'stop'}};}};}}};
  const m=modelContext(ctx,{provider:'current',model:'custom'});
  assert.equal(await m.complete([{role:'system',content:'sys'},{role:'user',content:'text'}]),'答案');
  assert.equal(requested.provider,'current');assert.equal(requested.model,'custom');
  const bad=modelContext({...ctx,llm:{prepareCall(){throw new Error('internal failure');}}});
  await assert.rejects(bad.complete([{role:'system',content:'sys'},{role:'user',content:'question'}]),/DSH 模型调用未完成/);
});
