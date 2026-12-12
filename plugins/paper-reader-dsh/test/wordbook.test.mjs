import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { apply } from '../dsh/host.mjs';

async function harness(t) {
  const dir=await mkdtemp(path.join(tmpdir(),'paper-reader-wordbook-'));
  const previous=process.env.DSH_HOME;
  process.env.DSH_HOME=dir;
  t.after(async()=>{
    if (previous===undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME=previous;
    await rm(dir,{recursive:true,force:true});
  });
  let handler;
  const prompts=[];
  apply({tools:{register(){}},connection:{fetch:{register(route){handler=route.fetch;}}},
    agentDefaultModel:{currentSelection:()=>({provider:'local',model:'default'})},
    llm:{async prepareCall(config) {
      return {config,async *stream({messages}) {
        const prompt=messages[0].content[0].text;
        prompts.push(prompt);
        const result=prompt.startsWith('Give the pronunciation') ? {phonetic:'/tʃɑːdʒ/'} :
          {kind:'word',language:'en',translation:prompt.includes('invoice')?'服务费':'电荷'};
        yield {type:'block-end',index:0,block:{type:'text',text:JSON.stringify(result)}};
        yield {type:'finish',reason:{kind:'stop'}};
      }};
    }}});
  async function rpc(method,params) {
    const response=await handler(new Request('https://local.test/api/paper-reader',{method:'POST',
      headers:{'content-type':'application/json'},body:JSON.stringify({method,params})}));
    const result=await response.json();
    if (!response.ok) throw new Error(result.error);
    return result.value;
  }
  return {dir,rpc,prompts};
}

test('reader alone saves a schema-compatible dated entry, preserves its paper context and coalesces identical requests',async t=>{
  const {dir,rpc,prompts}=await harness(t);
  const uri='paper-reader://document/'+'a'.repeat(64)+'#page=';
  const passage={text:'charge',context:'electrical charge',pageTitle:'A paper',pagePath:uri+1};
  const [first,second]=await Promise.all([rpc('translate',passage),rpc('translate',passage)]);
  assert.equal(first.entry.id,second.entry.id);
  assert.deepEqual([first.cached,second.cached].sort(),[false,true]);
  assert.equal(first.entry.schema,'dsh.wordbook.entry');
  assert.equal(first.entry.schemaVersion,1);
  assert.equal(first.entry.origin.plugin,'paper-reader-dsh');
  assert.equal(first.entry.origin.surface,'paper-reader');
  assert.deepEqual(first.entry.context,{pagePath:uri+1,pageTitle:'A paper',snippet:'electrical charge'});
  assert.equal(first.entry.phonetic,'/tʃɑːdʒ/');
  assert.equal(first.entry.translation,'电荷');
  assert.equal(prompts.length,2);
  const day=first.entry.createdAt.slice(0,10);
  assert.equal(first.file,path.join(dir,'wordbook','entries',day.slice(0,7),day+'.jsonl'));
  assert.equal(JSON.parse(await readFile(first.file,'utf8')).id,first.entry.id);
  const other=await rpc('translate',{...passage,pagePath:uri+2,context:'invoice'});
  assert.notEqual(other.entry.id,first.entry.id);
  assert.equal(other.entry.translation,'服务费');
  assert.equal((await rpc('translate',{text:'charge',pagePath:'/chat'})).entry.origin.surface,'web-ui');
  const words=await rpc('paperWords',{id:'a'.repeat(64)});
  assert.deepEqual(words.items,[
    {page:2,text:'charge',translation:'服务费',snippet:'invoice',phonetic:'/tʃɑːdʒ/'},
    {page:1,text:'charge',translation:'电荷',snippet:'electrical charge',phonetic:'/tʃɑːdʒ/'}
  ]);
  assert.equal(words.next,null);
  assert.equal(prompts.length,6,'reading the wordbook must not call the model');
});

test('paperWords reads only this document with stable pages, even across appends and split UTF-8 records',async t=>{
  const {rpc,dir}=await harness(t), id='b'.repeat(64);
  assert.deepEqual(await rpc('paperWords',{id}),{items:[],next:null});
  const {configFile}=await rpc('wordbookSettings');
  await writeFile(configFile,JSON.stringify({storageDir:'../shared'}));
  const month=path.join(dir,'shared','entries','2026-01');
  await mkdir(month,{recursive:true});
  const file=path.join(month,'2026-01-02.jsonl');
  const line=(page,doc=id)=>JSON.stringify({
    schema:'dsh.wordbook.entry',schemaVersion:1,text:'Example '+page,translation:'释义 '+page,
    model:{provider:'private provider'},origin:{plugin:'dsh-wordbook',surface:'paper-reader'},
    context:{pagePath:'paper-reader://document/'+doc+'#page='+page,snippet:'包含汉字的原文'.repeat(150)}
  })+'\r\n';
  const recent=Array.from({length:25},(_,i)=>line(i+2)).join('');
  await writeFile(file,recent+'{ malformed }\n'+line(28,'c'.repeat(64))+line('2.5')+line('0'));
  await writeFile(path.join(month,'2026-01-01.jsonl'),'\uFEFF'+line(1).trimEnd());
  await writeFile(path.join(month,'private.jsonl'),line(51));
  const first=await rpc('paperWords',{id});
  assert.equal(first.items.length,20);
  assert.ok(first.items.every(item=>item.snippet==='包含汉字的原文'.repeat(150)));
  await appendFile(file,line(27));
  const rest=await rpc('paperWords',{id,cursor:first.next});
  assert.deepEqual([...first.items,...rest.items].map(w=>w.page),Array.from({length:26},(_,i)=>26-i));
  assert.equal(rest.next,null);
  assert.ok(!JSON.stringify(first).includes('private provider'));
  const found=await rpc('paperWords',{id,query:'exAMPLE 27'});
  assert.deepEqual(found.items.map(w=>w.page),[27]);
  for (const input of [{id:'x'}, {id,query:3}, {id,cursor:{day:'../../outside'}}, {id,cursor:{day:'2026-01-02',end:-1}}])
    await assert.rejects(rpc('paperWords',input),/参数无效/);

  await writeFile(file,line(2)+'X'.repeat(5*1024*1024)+'\n'+line(3));
  const part=await rpc('paperWords',{id});
  assert.deepEqual(part.items.map(w=>w.page),[3]);
  const older=await rpc('paperWords',{id,cursor:part.next});
  assert.deepEqual(older.items.map(w=>w.page),[2,1]);
});

test('wordbook settings apply on the next request, preserve custom data and surface configuration and write errors',async t=>{
  const {dir,rpc,prompts}=await harness(t);
  const input={text:'charge'};
  const {configFile,storageDir}=await rpc('wordbookSettings');
  assert.equal(configFile,path.join(dir,'paper-reader','wordbook.json'));
  assert.equal(storageDir,path.join(dir,'wordbook'));
  assert.deepEqual(JSON.parse(await readFile(configFile,'utf8')),{storageDir:''});
  const initial=await rpc('translate',input);
  const customDir=path.join(dir,'my wordbook');
  const json=JSON.stringify({storageDir:customDir,provider:'custom',model:'paper-model',targetLanguage:'en'});
  await writeFile(configFile,'\uFEFF'+json);
  await writeFile(customDir,'this is a file');
  await assert.rejects(rpc('translate',input),/词条未保存/);
  await rm(customDir);
  const custom=await rpc('translate',input);
  assert.notEqual(custom.entry.id,initial.entry.id);
  assert.deepEqual(custom.entry.model,{provider:'custom',model:'paper-model'});
  assert.ok(custom.file.startsWith(customDir+path.sep));
  assert.equal(custom.entry.targetLanguage,'en');
  assert.equal((await rpc('translate',input)).cached,true);
  assert.equal(JSON.parse(await readFile(initial.file,'utf8')).id,initial.entry.id);
  const calls=prompts.length;
  await writeFile(configFile,'{ invalid');
  await assert.rejects(rpc('translate',input),/wordbook\.json/);
  assert.equal(prompts.length,calls);
  assert.equal(await readFile(configFile,'utf8'),'{ invalid');
});

test('global wordbook defaults to paper records, strips private metadata and keeps one storage location per export',async t=>{
  const {rpc,prompts}=await harness(t);
  const docId='a'.repeat(64), uri='paper-reader://document/'+docId+'#page=4';
  const {file}=await rpc('translate',{text:'charge',pageTitle:'A paper',context:'a conductor',pagePath:uri});
  await rpc('translate',{text:'charge',pageTitle:'private chat title',context:'invoice',pagePath:'/chat/private-id'});
  const original=await readFile(file,'utf8');
  const count=prompts.length;
  const papers=await rpc('wordbookEntries',{});
  assert.equal(papers.items.length,1);
  assert.equal(papers.items[0].docId,docId);
  assert.equal(papers.items[0].title,'A paper');
  assert.equal(papers.items[0].page,4);
  const chat=await rpc('wordbookEntries',{scope:'chat',query:'invoice'});
  assert.deepEqual(Object.keys(chat.items[0]).sort(),['day','phonetic','snippet','source','text','translation']);
  assert.equal(chat.items[0].source,'chat');
  assert.equal(chat.items[0].translation,'服务费');
  const all=await rpc('wordbookEntries',{scope:'all'});
  assert.deepEqual(all.items.map(w=>w.source),['chat','paper']);
  assert.doesNotMatch(JSON.stringify(all),/private|provider|paper-reader:|pagePath|storageDir/);
  assert.deepEqual((await rpc('wordbookEntries',{scope:'all',query:'PAPER'})).items,papers.items);
  await assert.rejects(rpc('wordbookEntries',{scope:'unknown'}),/参数无效/);
  const {configFile}=await rpc('wordbookSettings');
  await writeFile(configFile,JSON.stringify({storageDir:'another-library'}));
  await assert.rejects(rpc('wordbookEntries',{revision:all.revision}),/词库位置已变更/);
  assert.deepEqual((await rpc('wordbookEntries',{})).items,[]);
  assert.equal(await readFile(file,'utf8'),original);
  assert.equal(prompts.length,count);
});

test('local review uses exact historical paper terms, honours mastery and never retranslates or appends to the shared log',async t=>{
  const {rpc,prompts}=await harness(t);
  const pagePath='paper-reader://document/'+'a'.repeat(64)+'#page=5';
  const {file}=await rpc('translate',{text:'Charge',pagePath,pageTitle:'Physics',context:'electrical charge'});
  await rpc('translate',{text:'charge',pagePath,pageTitle:'Invoices',context:'invoice'});
  await rpc('translate',{text:'charge',pagePath:'/chat',context:'private'});
  await rpc('translate',{text:'secret',pagePath:'/chat',context:'private'});
  const original=await readFile(file,'utf8'), count=prompts.length;
  assert.deepEqual((await rpc('wordHint',{text:'secret'})).items,[]);
  assert.deepEqual((await rpc('wordHint',{text:'char'})).items,[]);
  assert.deepEqual((await rpc('wordHint',{text:'uncharted'})).items,[]);
  const {items,revision}=await rpc('wordHint',{text:' ＣHARGE '});
  assert.deepEqual(items.map(w=>w.translation),['服务费','电荷']);
  assert.deepEqual(items.map(w=>w.title),['Invoices','Physics']);
  assert.equal(items[1].page,5);
  assert.doesNotMatch(JSON.stringify(items),/snippet|private|pagePath/);
  await assert.rejects(rpc('setMastered',{text:'charge',revision,mastered:'yes'}),/参数无效/);
  await rpc('setMastered',{text:'charge',revision,mastered:true});
  assert.deepEqual((await rpc('wordHint',{text:'Charge'})).items,[]);
  const mastered=await rpc('wordbookEntries',{review:'mastered'});
  assert.equal(mastered.items.length,2);
  assert.ok(mastered.items.every(w=>w.mastered));
  assert.deepEqual((await rpc('wordbookEntries',{review:'pending'})).items,[]);
  await rpc('setMastered',{text:'CHARGE',revision,mastered:false});
  assert.deepEqual((await rpc('wordHint',{text:'Charge'})).items,items);
  const {storageDir,configFile}=await rpc('wordbookSettings');
  assert.doesNotMatch(await readFile(path.join(storageDir,'paper-reader.mastery.jsonl'),'utf8'),/charge/i);
  assert.equal(await readFile(file,'utf8'),original);
  assert.equal(prompts.length,count);
  const appended=JSON.parse(original.split('\n')[0]);
  await appendFile(file,JSON.stringify({...appended,text:'uncharted'})+'\n');
  assert.equal((await rpc('wordHint',{text:'uncharted'})).items.length,1);
  await writeFile(configFile,JSON.stringify({storageDir:'other'}));
  await assert.rejects(rpc('setMastered',{text:'Charge',mastered:true,revision}),/词库位置已变更/);
});
