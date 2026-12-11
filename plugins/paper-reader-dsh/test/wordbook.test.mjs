import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
