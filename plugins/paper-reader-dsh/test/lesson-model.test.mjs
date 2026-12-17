import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createLessonModels } from '../dsh/lesson-model.mjs';

async function setup(t) {
  const root=await mkdtemp(path.join(tmpdir(),'reader-lesson-agent-'));
  const previous=process.env.DSH_HOME;
  process.env.DSH_HOME=root;
  t.after(async()=>{
    if (previous===undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME=previous;
    await rm(root,{recursive:true,force:true,maxRetries:3});
  });
  const events=new Map(),calls=[],created=[],traces=[];
  const emit=(type,...args)=>{for (const fn of events.get(type)||[]) fn(...args);};
  const active={provider:'A',model:'one',reasoningEffort:'low'};
  const options=['read-only','workspace-write'].map(value=>({value,name:value}));
  const ctx={
    get(key){return this[key];},
    on(name,fn){
      if (!events.has(name)) events.set(name,new Set());
      const set=events.get(name);
      set.add(fn);
      return ()=>set.delete(fn);
    },
    agentDefaultModel:{currentSelection:()=>active},
    llm:{
      listProviders:()=>[{id:'A'},{id:'offline'}],
      async listModels(id) {
        if (id==='offline') throw new Error('offline');
        return [{id:'two',name:'Two'}];
      },
      async resolveModelInfo() {return {reasoning:{efforts:[{id:'low'},{id:'high'}],defaultEffort:'high'}};},
      async resolveCallConfig(req) {
        if (req.reasoningEffort==='bad') throw new Error('private provider error');
        calls.push(req);
      }
    },
    workspaceRegistry:{list:()=>[{title:'Demo',path:root,sessionIds:['private']}]},
    permissionPresets:{
      catalog:()=>({options}),resolve:value=>({sandbox:value,approval:'ask'}),
      set:(session,name)=>{session.permission=name;traces.push(name);},
      current:session=>session.permission
    },
    agentPresets:{async resolve(){return {id:'default'};},async mount(_,preset){traces.push('mount '+preset);}},
    agents:{
      async create(request) {
        created.push(request);
        await request.setup({});
        const session={seq:0,id:request.sessionId};
        const agent={session,status:'idle',whenIdle:async()=>{},
          followup(msg){
            traces.push(msg);
            emit('session/event',session,{type:'tool/call',data:{name:'web_search',arguments:'private'}});
            const content=[{type:'thinking',text:'PRIVATE'},{type:'text',text:'<html>One</html>'}];
            emit('session/event',session,{type:'assistant/message',data:{message:{content}}});
            emit('session/event',session,{type:'turn/end',data:{reason:{kind:'completed'}}});
            emit('session/event',{}, {type:'assistant/message',data:{message:{content:[]}}});
          },
          cancel(){traces.push('cancel');}
        };
        this.get=id=>id===session.id?agent:null;
        return {agent,dispose:async()=>traces.push('dispose')};
      }
    }
  };
  return {models:createLessonModels(ctx),ctx,root,active,calls,created,traces,events};
}

test('model capabilities, original workspace presets and config checks do not start an agent',async t=>{
  const {models,created,root,calls}=await setup(t);
  const catalog=await models.catalog();
  assert.deepEqual(catalog.workspaces,[{name:'Demo',path:root}]);
  assert.deepEqual(catalog.models.map(m=>m.model),['one','two']);
  assert.equal(catalog.permissions[0].sandbox,'read-only');
  assert.equal((await models.efforts({})).current,'low');
  assert.equal((await models.efforts({provider:'A',model:'two'})).current,'high');
  assert.equal((await models.settings()).permissionMode,'read-only');
  await models.test();
  assert.equal(calls[0].reasoningEffort,'low');
  assert.equal(created.length,0);
  await assert.rejects(models.save({permissionMode:'not-registered'}),/权限/);
  await assert.rejects(models.save({workspaceDir:path.join(root,'absent')}),/工作区/);
  await assert.rejects(models.save({mode:'api'}),/DSH/);
  await assert.rejects(models.save({concurrency:8}),/并发/);
  await models.save({thinking:'bad'});
  await assert.rejects(models.test(),/思考等级/);
  assert.equal(created.length,0);
});

test('one side session owns research and correction, with isolated model, permissions, activity and cleanup',async t=>{
  const {models,root,active,created,traces,events}=await setup(t);
  const cfg=await models.save({workspaceDir:root,permissionMode:'workspace-write',thinking:'high',maxTokens:4000});
  const task=await models.prepare(null,cfg);
  active.model='changed';
  const controller=new AbortController(),updates=[];
  for (const content of ['Research this','Repair this']) {
    const reply=await task.complete([{content}],controller.signal,data=>updates.push(data));
    assert.equal(reply,'<html>One</html>');
  }
  assert.equal(created.length,1);
  assert.deepEqual(created[0].agentOptions,{provider:'A',model:'one',reasoningEffort:'high',maxTokens:4000});
  assert.equal(created[0].meta.origin,'side');
  assert.equal(created[0].meta.cwd,root);
  assert.deepEqual(traces.slice(0,2),['mount default','workspace-write']);
  assert.equal(traces[2].role,'user');
  assert.equal(traces[3].content[0].text,'Repair this');
  assert.match(JSON.stringify(updates),/web_search/);
  assert.doesNotMatch(JSON.stringify(updates),/private/i);
  controller.abort();
  await task.dispose();
  assert.deepEqual(traces.slice(-2),['cancel','dispose']);
  for (const listeners of events.values()) assert.equal(listeners.size,0);
});

test('never redirects legacy API lessons or falls back to raw LLM access',async t=>{
  const {models,root,ctx,created}=await setup(t);
  const dir=path.join(root,'paper-reader');
  const file=path.join(dir,'lessons.json'),key=path.join(dir,'lessons-api.key');
  await mkdir(dir);
  await writeFile(file,JSON.stringify({mode:'api',baseURL:'https://example.invalid',root}));
  await writeFile(key,'UNREADABLE AS JSON');
  const cfg=await models.settings();
  assert.ok(cfg.needsSetup && cfg.hasKey);
  assert.equal(cfg.root,root);
  assert.equal(cfg.baseURL,undefined);
  await assert.rejects(models.test(),/原独立 API/);
  await models.save({mode:'current'});
  assert.equal(await readFile(key,'utf8'),'UNREADABLE AS JSON');
  assert.doesNotMatch(await readFile(file,'utf8'),/example.invalid|UNREADABLE/);
  await models.save({clearKey:true});
  await assert.rejects(stat(key),{code:'ENOENT'});
  delete ctx.agents;
  await assert.rejects(models.test(),/未提供智能体/);
  assert.equal(created.length,0);
});
