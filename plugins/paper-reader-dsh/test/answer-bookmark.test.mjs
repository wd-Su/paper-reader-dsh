import test from 'node:test';
import assert from 'node:assert/strict';
import { createAnswerBookmark } from '../dsh/answer-bookmark.js';

function fixture() {
  const requests=[];
  const React={createElement:(type,props,...children)=>({type,props,children}),useState:()=>['',()=>{}]};
  const component=createAnswerBookmark(React,async(method,payload)=>requests.push({method,payload}),text=>{
    const start=text.indexOf('paper-ref');
    return start<0?undefined:{start,end:start+9,data:{docId:'doc'}};
  });
  const blocks=[{kind:'thought',text:'private thoughts'},{kind:'text',text:'The result [p.2]'}];
  const turn={turn:0,data:new Map([['turn-tail',{closing:{blocks}}]])};
  async function click(parts) {
    const content=parts.map(text=>({type:'text',text}));
    const chat={nodes:new Map([['key',{kind:'user',data:{content}}]]),locations:{getTurn:()=>['key']}};
    await component({chat,turn,origin:{docId:'doc',page:1}}).children[0].props.onClick();
    return requests.at(-1).payload.asset;
  }
  return {click};
}

test('agent bookmarks keep the intended question and quote without other host context',async()=>{
  const {click}=fixture();
  const prompt='How was it measured?\n\npaper-ref\n读者选中的原文 [p.2]：\nmeasurement\n\n请用 paper_reader_pages ...';
  const result=await click(['unrelated system context',prompt,'extra text']);
  assert.equal(result.question,'How was it measured?');
  assert.equal(result.page,2);
  assert.equal(result.quote,'measurement');
  assert.equal(result.answer,'The result [p.2]');
  assert.equal(result.id,(await click([prompt])).id);
});

test('agent follow-ups without a reader prompt cannot copy unrelated user parts',async()=>{
  const {click}=fixture();
  const result=await click(['unrelated host context']);
  assert.equal(result.question,'论文追问');
  assert.equal(result.page,1);
  assert.equal(result.quote,undefined);
});
