import {after,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {availableImageModels,modelContext} from '../dsh/model.mjs';
import {answerQuestion,previewQuestion} from '../src/ai.mjs';
import {storeCall} from '../src/store.mjs';

process.env.PAPER_READER_HOME=await mkdtemp(path.join(os.tmpdir(),'reader-capture-qa-'));
after(()=>rm(process.env.PAPER_READER_HOME,{recursive:true,force:true}));
const red='iVBORw0KGgoAAAANSUhEUgAAAIAAAABQCAIAAABeYuqzAAAAnUlEQVR42u3d0QkAIAhAQY32X9mWSIy4N0AfHfYTVFZVaK5lCwAAEAAAAgBAAAAIAAABACAAAAQAgAAAUF/75mKZv21P/4W5CXAEARAAAAIAQAAACAAAAQAgAAAEAIAAABAAAAIAQAAACAAAAQAgAAAEAIAAABAAAAIAQAAACAAAxdBbEb4iMAEABACAAAAQAAACAEAAAAgAAAF4sgMrrQefZaQt6QAAAABJRU5ErkJggg==';
const navy='iVBORw0KGgoAAAANSUhEUgAAAIAAAABQCAIAAABeYuqzAAAAhUlEQVR42u3RMQEAAAjDsIFypCODg1RCU8lEd7UFAAAIAAABACAAAAQAgAAAEAAAAgBAAAAIAAABACAAAAQAgAAAEAAAAgBAAAAIAAABACAAAAQAgAAAEAAAAgBAAAAIAAABACAAAAQAgAAAEAAAAgBAAAAIAAABACAAH1o9jgEgd7eJewAAAABJRU5ErkJggg==';
const bytes=Buffer.from(red,'base64');
const digest=createHash('sha256').update(bytes).digest('hex');
const shot={page:2,mimeType:'image/png',width:128,height:80,data:red};
const doc=await storeCall('importFile',{filename:'study.pdf',base64:Buffer.from('%PDF-1.7\nfake-structure').toString('base64')});
await storeCall('progress',{id:doc.id,page:1,pageCount:4});
const input={docId:doc.id,page:1,question:'图是什么颜色？',turnId:'image-turn',captures:[shot],options:{includeTitle:false,includePage:false}};
const route={provider:'fixture',model:'vision'};
const nativeRef={attachmentId:'qa-ref',mediaType:'image/png',bytes:bytes.length,width:128,height:80};
function service(modalities,seen) {
  return modelContext({llm:{prepareCall:async()=>({config:route,inputModalities:modalities,async *stream(options){
    seen.push(options.messages[0].content);
    yield {type:'block-end',index:0,block:{type:'text',text:'红色矩形 [p.2]'}};
    yield {type:'finish',reason:{kind:'stop'}};
  }})},reflect:{get:name=>name==='attachments' ? {async saveImages(inputs){
    assert.equal(inputs[0].mediaType,'image/png');assert.deepEqual(inputs[0].data,bytes);
    return [nativeRef];
  }}:null}},route);
}

test('screenshots reach native DSH image blocks and replay/backup by content address',async()=>{
  const seen=[], model=service(['text','image'],seen);
  const preview=await previewQuestion(input,model);
  assert.deepEqual(preview.pages,[2]);assert.equal(preview.captures[0].digest,digest);
  assert.doesNotMatch(JSON.stringify(preview),/iVBOR/);
  const changed={...input,captures:[{...shot,data:navy}]};
  await assert.rejects(answerQuestion({...changed,signature:preview.signature},model),/重新预览/);
  await assert.rejects(answerQuestion(input,service(['text'],seen)),/未声明支持图片/);
  assert.equal(seen.length,0);assert.deepEqual((await storeCall('get',{id:doc.id})).threads,[]);
  const answer=await answerQuestion({...input,signature:preview.signature},model);
  assert.equal(seen.length,1);assert.deepEqual(seen[0].at(-1),{type:'image',attachment:nativeRef});
  assert.deepEqual(await answerQuestion(input,model),answer);
  await assert.rejects(answerQuestion(changed,model),/编号已经使用/);
  const saved=await storeCall('get',{id:doc.id}), turn=saved.threads[0].turns[0];
  assert.equal(turn.captures[0].ref,'paper-capture:'+digest);
  assert.doesNotMatch(JSON.stringify(saved),/iVBOR/);
  const follow={...input,turnId:'followup',threadId:answer.threadId,captures:[],question:'解释一下'};
  assert.match((await previewQuestion(follow,model)).text,/历史仅含文字/);
  await answerQuestion(follow,model);
  assert.equal(seen[1].some(block=>block.type==='image'),false);
  const reused=await previewQuestion({...follow,captures:[turn.captures[0]]},model);
  assert.equal(reused.captures[0].digest,digest);
  const asset=await storeCall('saveAsset',{id:doc.id,asset:{type:'qa',answer:turn.answer,question:turn.question,captures:turn.captures}});
  await storeCall('deleteThread',{id:doc.id,threadId:answer.threadId});
  const markdown=await storeCall('exportMarkdown',{id:doc.id});
  assert.ok(markdown.text.includes(red));
  const backup=await storeCall('backup',{id:doc.id});
  assert.equal(backup.images[0].base64,red);
  await storeCall('deleteDoc',{id:doc.id});
  const corrupt=structuredClone(backup);corrupt.images[0].base64=navy;
  await assert.rejects(storeCall('restore',{backup:corrupt}),/校验/);
  const restored=await storeCall('restore',{backup});
  assert.equal(restored.assets[0].captures[0].page,2);
  const original=await storeCall('readImage',{id:doc.id,ref:turn.captures[0].ref});
  assert.equal(original.base64,red);
  const deleted=await storeCall('removeAsset',{id:doc.id,assetId:asset.id,history:true});
  await assert.rejects(storeCall('readImage',{id:doc.id,ref:turn.captures[0].ref}),/尚未关联/);
  await assert.rejects(storeCall('restoreAssetState',{id:doc.id,...deleted.change,images:[navy]}),/截图/);
  const undo=await storeCall('restoreAssetState',{id:doc.id,...deleted.change});
  assert.equal((await storeCall('readImage',{id:doc.id,ref:turn.captures[0].ref})).base64,red);
  await storeCall('restoreAssetState',{id:doc.id,...undo.change});
  await assert.rejects(storeCall('readImage',{id:doc.id,ref:turn.captures[0].ref}),/尚未关联/);
});

test('rejects bad screenshot metadata, non-image bodies and unrelated existing image refs',async()=>{
  const call=captures=>previewQuestion({...input,captures}, {});
  await assert.rejects(call([{...shot,width:9}]),/截图格式或尺寸/);
  await assert.rejects(call([{...shot,page:5}]),/超过论文页数/);
  await assert.rejects(call([{...shot,data:'VGhpcyBpcyB0ZXh0Lg=='}]),/截图格式或尺寸/);
  await assert.rejects(call(Array(4).fill(shot)),/最多可附/);
  await assert.rejects(call([{ref:'fake-ref'}]),/当前论文/);
  await assert.rejects(call([{ref:'paper-capture:'+digest,page:1,mimeType:'image/png'}]),/找不到/);
});

test('visual model picker uses DSH capabilities and survives an unavailable provider',async()=>{
  const llm={listProviders:()=>[{id:'a'},{id:'b'}],listModels:async id=>{
    if(id==='b') throw Error('unreachable');
    return [{id:'vision',name:'视觉',inputModalities:['text','image']},{id:'plain',name:'文本'}];
  },resolveModelInfo:async()=>({inputModalities:['text']})};
  const catalog=await availableImageModels({llm},{provider:'a',model:'plain'});
  assert.deepEqual(catalog.models,[{provider:'a',model:'vision',label:'视觉'}]);
  assert.equal(catalog.currentSupportsImages,false);assert.deepEqual(catalog.unavailable,['b']);
});
