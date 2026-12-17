import test from 'node:test';
import assert from 'node:assert/strict';
import { createLessonConsent } from '../dsh/lesson-consent.mjs';

function harness() {
  const makeAgent=id=>({session:{id,header:{cwd:'/work/'+id}}});
  const agent=makeAgent('lesson'), chat=makeAgent('chat');
  const events=new Map(),controller=new AbortController(),changes=[];
  const ctx={
    agents:{get:id=>[chat,agent].find(a=>a.session.id===id)},
    on(name,listener,options) {
      if (name.endsWith('/request')) assert.equal(options?.prepend,true);
      events.set(name,listener);
      return ()=>events.delete(name);
    }
  };
  const consent=createLessonConsent(ctx,a=>a===agent,controller.signal,rows=>changes.push(rows));
  function emit(name,req) {return events.get(name)(req,async()=>'next');}
  function record(who,cmd) {
    events.get('session/event')(who.session,{type:'tool/call',data:{
      name:'exec_command',callId:'call',arguments:JSON.stringify({cmd,apiKey:'test-secret'})
    }});
  }
  return {...consent,events,agent,chat,controller,changes,record,
    cards:()=>changes.at(-1), approval:req=>emit('approval/request',{agent,toolName:'exec_command',callId:'call',...req}),
    ask:req=>emit('user-questions/request',{agent,...req})};
}

test('only the exact live lesson agent can claim an approval or a question',async()=>{
  const h=harness();
  for (const other of [undefined,h.chat,{session:h.agent.session}]) {
    assert.equal(await h.approval({agent:other}),'next');
    assert.equal(await h.ask({agent:other}),'next');
  }
  assert.equal(h.changes.length,0);
  h.record(h.agent,'read local file');
  h.record(h.chat,'do not forward');
  const pending=h.approval({reason:'Need local context',displayReason:{zh:'查阅论文的实现'}});
  const [card]=h.cards();
  assert.match(card.detail,/查阅论文的实现/);
  assert.match(card.detail,/read local file/);
  assert.match(card.detail,/\/work\/lesson/);
  assert.doesNotMatch(card.detail,/do not forward|test-secret/);
  assert.equal(card.questions[0].allowCustom,false);
  // The reader snapshot cannot change which answers the host accepts.
  card.questions[0].options.push({label:'allow-always'});
  for (const selected of [[],[''],['allow-always'],['拒绝','仅允许这一次'],['仅允许这一次','仅允许这一次']])
    assert.throws(()=>h.answer(card.id,[{id:'decision',selected}]));
  assert.throws(()=>h.answer(card.id,[{id:'decision',selected:[],custom:'yes'}]));
  assert.throws(()=>h.answer('unknown',[]));
  assert.equal(h.cards().length,1);
  const answers=[{id:'decision',selected:['仅允许这一次']}];
  assert.deepEqual(h.answer(card.id,answers),{ok:true});
  assert.throws(()=>h.answer(card.id,answers),/过期/);
  assert.equal(await pending,'allowed-once');
  assert.deepEqual(h.cards(),[]);
  h.events.get('session/event')(h.agent.session,{type:'tool/result',data:{message:{toolCallId:'call'}}});
  const again=h.approval();
  assert.doesNotMatch(h.cards()[0].detail,/read local file/);
  h.answer(h.cards()[0].id,[{id:'decision',selected:['拒绝']}]);
  assert.equal(await again,'rejected');
  h.dispose();
  assert.equal(h.events.size,0);
});

test('DSH question batches require exactly one valid response per id and preserve offered labels',async()=>{
  const h=harness();
  const questions=[{id:'why',question:'What should I explain?'},
    {id:'choose',question:'Select files',options:[{label:'A'},{label:'B'}],multiSelect:true}];
  const pending=h.ask({questions});
  const [card]=h.cards();
  const why={id:'why',selected:[],custom:'Focus on the formula'};
  const choose={id:'choose',selected:['B','A'],custom:'Other suggestions'};
  for (const bad of [null,[],[why],[why,why],[why,{...choose,selected:['C']}],
      [why,{...choose,selected:['A','A']}],[why,{...choose,custom:1}],[{...why,custom:'   '},choose]])
    assert.throws(()=>h.answer(card.id,bad));
  h.answer(card.id,[choose,why]);
  assert.deepEqual(await pending,{answers:[why,choose]});
  await assert.rejects(h.ask({questions:[questions[0],questions[0]]}),/无效/);
  assert.deepEqual(h.cards(),[]);
  h.dispose();
});

test('permission intents do not expose remember choices or accept free-text grants',async()=>{
  const h=harness();
  const pending=h.ask({questions:[{
    id:'access',question:'Read?',detail:'example project',intent:{kind:'approval',approve:'Yes',reject:'No',
      remember:{approve:'Always',reject:'Never'}},options:['Yes','No','Always','Never'].map(label=>({label}))
  }]});
  const [card]=h.cards();
  assert.deepEqual(card.questions[0].options.map(o=>o.label),['No','Yes']);
  assert.equal(card.questions[0].allowCustom,false);
  assert.throws(()=>h.answer(card.id,[{id:'access',selected:['Always']}]));
  assert.throws(()=>h.answer(card.id,[{id:'access',selected:[],custom:'Yes'}]));
  h.answer(card.id,[{id:'access',selected:['No']}]);
  assert.deepEqual(await pending,{answers:[{id:'access',selected:['No']}]});
  h.dispose();
});

test('cancellation withdraws precisely the matching requests and disposes all listeners',async()=>{
  const h=harness(),first=new AbortController();
  const approval=h.approval({signal:first.signal});
  const second=h.approval();
  const question=h.ask({questions:[{id:'f',question:'Which file?'}]});
  const [a,b,c]=h.cards();
  assert.equal(new Set([a.id,b.id,c.id]).size,3);
  first.abort();
  assert.equal(await approval,'cancelled');
  assert.deepEqual(h.cards().map(x=>x.id),[b.id,c.id]);
  assert.throws(()=>h.answer(a.id,[]),/过期/);
  h.controller.abort();
  assert.equal(await second,'cancelled');
  await assert.rejects(question,{name:'AbortError'});
  h.dispose();
  assert.equal(h.events.size,0);
  assert.deepEqual(h.cards(),[]);
  assert.throws(()=>h.answer(b.id,[{id:'decision',selected:['仅允许这一次']}]),/过期/);
});
