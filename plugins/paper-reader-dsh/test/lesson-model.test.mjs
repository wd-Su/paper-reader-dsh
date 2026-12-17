import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createLessonModels } from '../dsh/lesson-model.mjs';

const messages=[{role:'system',content:'请生成教程。'},{role:'user',content:'解释原文'}];
const key='fake-test-key';
async function setup(t,ctx={}) {
  const root=await mkdtemp(path.join(tmpdir(),'reader-lesson-model-'));
  const previous=process.env.DSH_HOME;
  process.env.DSH_HOME=root;
  t.after(async()=>{
    if (previous===undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME=previous;
    await rm(root,{recursive:true,force:true,maxRetries:3});
  });
  return {models:createLessonModels(ctx),root};
}

test('DSH catalog, fixed lesson routes, final text only and independent retries',async t=>{
  const calls=[];
  const active={provider:'A',model:'one'};
  const ctx={agentDefaultModel:{currentSelection:()=>active},llm:{
    listProviders:()=>[{id:'A'},{id:'unavailable'}],
    async listModels(id) {
      if (id==='unavailable') throw new Error('provider offline');
      return [{id:'two',name:'Two'}];
    },
    async prepareCall(config) {
      calls.push(config);
      return {config,async *stream(options) {
        assert.equal(options.system,messages[0].content);
        assert.equal(options.messages[0].content[0].text,messages[1].content);
        assert.equal(options.tools,undefined);
        yield {type:'block-end',index:2,block:{type:'text',text:'内容'}};
        yield {type:'block-end',index:1,block:{type:'thinking',text:'secret'}};
        yield {type:'block-end',index:0,block:{type:'text',text:'<think>secret</think>讲解'}};
        yield {type:'finish',reason:{kind:'stop'}};
      }};
    }
  }};
  const {models}=await setup(t,ctx);
  assert.deepEqual((await models.catalog()).models,[{provider:'A',model:'one',label:'one'},
    {provider:'A',model:'two',label:'Two'}]);
  const first=await models.prepare();
  active.model='stale';
  await models.save({mode:'dsh',provider:'A',model:'two',maxTokens:16384});
  const second=await models.prepare(active);
  for (const model of [first,second,first]) assert.equal(await model.complete(messages),'讲解内容');
  assert.deepEqual(calls.map(c=>[c.model,c.maxTokens]),[['one',8192],['two',16384],['one',8192]]);
  await models.save({mode:'current'});
  assert.match((await models.prepare({provider:'B',model:'chosen'})).label,/chosen/);
});

test('invalid settings never persist, DSH cancellation does not wait for a stalled adapter',async t=>{
  const ctx={llm:{prepareCall:()=>new Promise(()=>{})}};
  const {models}=await setup(t,ctx);
  const defaults=await models.settings();
  for (const patch of [{mode:'dsh'},{mode:'api'},{mode:'unknown'},{maxTokens:42},{concurrency:4},
    {root:'../outside'},{baseURL:'http://example.org/'},{baseURL:'https://example.org?token=1'},
    {baseURL:'https://user:secret@example.org'},{apiKey:key}]) await assert.rejects(models.save(patch));
  assert.deepEqual(await models.settings(),defaults);
  await assert.rejects(models.prepare(),/DSH/);
  const session=await models.prepare({provider:'X',model:'Y'});
  const ctrl=new AbortController();
  const pending=session.complete(messages,ctrl.signal);
  ctrl.abort();
  await assert.rejects(pending,/取消/);
});

test('OpenAI-compatible local generation, endpoint-bound keys and safe failures',async t=>{
  const {models,root}=await setup(t);
  const requests=[];
  const server=createServer(async(req,res)=>{
    let body='';
    for await (const data of req) body+=data;
    const input=JSON.parse(body);
    requests.push({url:req.url,key:req.headers.authorization,body:input});
    if (input.model==='bad') {res.writeHead(401);res.end(key);return;}
    if (input.model==='redirect') {res.writeHead(307,{Location:'/redirected'});res.end();return;}
    res.end(JSON.stringify({choices:[{message:{content:input.model==='echo'?key:'<h1>答案</h1>'},
      finish_reason:input.model==='short'?'length':'stop'}]}));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.close();server.closeAllConnections();});
  const endpoint='http://127.0.0.1:'+server.address().port+'/v1';
  const cfg=await models.save({mode:'api',baseURL:endpoint+'/chat/completions/',apiModel:'example',
    apiKey:key,root:path.join(root,'讲解'),maxTokens:12000,concurrency:2});
  assert.equal(cfg.baseURL,endpoint);
  assert.equal(cfg.hasKey,true);
  assert.ok(!JSON.stringify(cfg).includes(key));
  const saved=await readFile(cfg.configFile,'utf8');
  assert.ok(!saved.includes(key));
  const folder=path.dirname(cfg.configFile);
  if (process.platform!=='win32') assert.equal((await stat(path.join(folder,'lessons-api.key'))).mode&0o077,0);
  const old=await models.prepare();
  const reloaded=createLessonModels({});
  assert.deepEqual(await reloaded.settings(),cfg);
  assert.deepEqual(await models.test(),{ok:true});
  assert.equal(requests[0].key,'Bearer '+key);
  assert.equal(requests[0].url,'/v1/chat/completions');
  assert.ok(!JSON.stringify(requests[0].body).includes('解释原文'));
  for (const [apiModel,re] of [['bad',/HTTP 401/],['echo',/无效/],['short',/截断/],['redirect',/失败/]]) {
    await models.save({apiModel,apiKey:''});
    await assert.rejects((await models.prepare()).complete(messages),err=>re.test(err.message)&&!err.message.includes(key));
  }
  assert.ok(requests.every(r=>r.url==='/v1/chat/completions'));
  await writeFile(cfg.configFile,saved.replace('/v1','/other'));
  assert.equal((await reloaded.settings()).hasKey,false);
  const changed=await models.save({baseURL:endpoint+'/another'});
  assert.equal(changed.hasKey,false);
  await (await models.prepare()).complete(messages);
  assert.equal(requests.at(-1).key,undefined);
  assert.equal(await old.complete(messages),'<h1>答案</h1>');
  assert.deepEqual(requests.at(-1),{url:'/v1/chat/completions',key:'Bearer '+key,
    body:{model:'example',messages,max_tokens:12000,stream:false}});
  await models.save({apiKey:key});
  assert.equal((await models.save({clearKey:true})).hasKey,false);
  assert.deepEqual(await readdir(folder),['lessons.json']);
});
