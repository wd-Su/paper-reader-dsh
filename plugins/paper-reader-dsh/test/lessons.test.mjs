import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, readdir, rm, symlink, mkdir } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import { storeCall } from '../src/store.mjs';
import { createLessons } from '../src/lessons/service.mjs';
import { lessonHTML } from '../src/lessons/html.mjs';

const one='<!doctype html><html><head><title>Dots</title></head><body><button data-paper-page="2">source</button><script>let n=0</script></body></html>';
const two='<html><title>Second</title><body><canvas></canvas><script>let z=9</script></body></html>';
const add=async text=>storeCall('importFile',{filename:'Example.txt',base64:Buffer.from(text).toString('base64')});
async function setup(t,complete=async()=>one) {
  const base=await mkdtemp(path.join(os.tmpdir(),'reader-lessons-'));
  const old=process.env.PAPER_READER_HOME;
  process.env.PAPER_READER_HOME=path.join(base,'books');
  let settings={root:'',concurrency:1};
  const calls=[];
  const models={
    settings:async()=>settings,save:async cfg=>settings={...settings,...cfg},
    prepare:async()=>({label:'test-model',complete:(messages,signal)=>{
      calls.push(messages);
      return complete(messages,signal,calls.length);
    }})
  };
  const service=createLessons(models);
  t.after(async()=>{
    service.dispose();
    if(old==null) delete process.env.PAPER_READER_HOME;else process.env.PAPER_READER_HOME=old;
    await rm(base,{recursive:true,force:true,maxRetries:4});
  });
  const {id:docId}=await add('Only sample A\fThis is page two\fThird/hidden');
  const call=(op,params={})=>service.call('lesson'+op,{docId,...params});
  const start=(args={})=>call('Start',{question:'repeat the experiment',page:1,template:'none',...args});
  async function until(task,status='done') {
    for(let n=0;n<500;n++) {
      const job=(await call('Jobs')).find(j=>j.id===task.id);
      if (job.state===status) return job;
      if (!['queued','running'].includes(job.state)) assert.fail(JSON.stringify(job));
      await wait(10);
    }
    assert.fail('job timed out');
  }
  return {base,docId,start,call,until,calls};
}

test('templates are optional context, not a layout contract; pages are scoped to the submitted document',async t=>{
  const {start,call,until,calls,docId}=await setup(t);
  const b=await add('Different paper');
  const ref=await call('SaveTemplate',{name:'A custom idea',prompt:'Use a plot if useful.',html:'<h1>DEMO123</h1>'});
  await until(await start({template:ref.id,pages:[2],selection:'excerpt'}));
  await until(await start({template:ref.id,includeHtml:true}));
  await until(await start({template:'none',docId:b.id}));
  assert.match(calls[0][1].content,/Use a plot if useful/);
  assert.match(calls[0][1].content,/page two/);
  assert.doesNotMatch(calls[0][1].content,/Only sample|DEMO123|Third\/hidden/);
  assert.match(calls[1][1].content,/DEMO123/);
  assert.doesNotMatch(calls[2][1].content,/DEMO123|Only sample|Use a plot/);
  assert.match(calls[2][1].content,/Different paper/);
  const a=await call('Info'),other=await call('Info',{docId:b.id});
  assert.notEqual(a.directory,other.directory);
  assert.equal(a.items.length,2);
  await storeCall('renameDoc',{id:docId,title:'A renamed paper'});
  assert.equal((await call('Info')).directory,a.directory);
  await assert.rejects(call('Read',{docId:b.id,id:a.items[0].id}),/移走/);
  await call('DeleteTemplate',{id:ref.id});
  await assert.rejects(call('DeleteTemplate',{id:'model'}),/不存在/);
  await assert.rejects(start({pages:[1,2,3,4,5,6,7,8,9]}),/参考页/);
});

test('queued and active cancellation release slots; retry never publishes an aborted response',async t=>{
  let started;
  const reached=new Promise(resolve=>{started=resolve;});
  const {start,call,until,calls}=await setup(t,async(messages,signal,n)=>{
    if (n===1) {
      started();
      await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
    }
    return one;
  });
  const first=await start();await reached;
  const next=await start(),last=await start();
  assert.equal(next.state,'queued');
  await call('Cancel',{id:next.id});
  await call('Cancel',{id:first.id});
  await until(first,'cancelled');
  await until(next,'cancelled');
  await until(last);
  assert.equal((await call('Info')).items.length,1);
  await until(await call('Retry',{id:first.id}));
  assert.equal(calls.length,3);
  assert.equal((await call('Info')).items.length,2);
});

test('syntax checks, bounded repair, version history and recovery without deleting external edits',async t=>{
  const {start,call,until,calls}=await setup(t,async(_messages,_signal,n)=>[
    '<html><body><script>let = ;</script></body></html>',one,two,'broken','still broken'
  ][n-1]);
  const id=(await until(await start())).itemId;
  assert.equal(calls.length,2);
  assert.match(calls[1][1].content,/语法/);
  await until(await start({fromId:id,question:'Replace visuals'}));
  assert.match(calls[2][1].content,/let n=0/);
  assert.doesNotMatch(calls[2][1].content,/data-lesson-bridge/);
  await until(await start({fromId:id}),'failed');
  assert.equal(calls.length,5);
  assert.match((await call('Read',{id,version:1})).html,/let n=0/);
  assert.match((await call('Read',{id})).html,/canvas/);
  const {directory}=await call('Info');
  const dir=path.join(directory,(await readdir(directory))[0]);
  const edit=action=>call('Edit',{id,action,title:'Updated'});
  await edit('rename');await edit('favorite');
  assert.equal((await call('Info')).items[0].title,'Updated');
  await assert.rejects(edit('purge'),/移走/);
  await edit('trash');await edit('restore');
  assert.equal((await call('Info')).items[0].favorite,true);
  const original=await readFile(path.join(dir,'index.html'));
  await writeFile(path.join(dir,'index.html'),'user edits');
  await assert.rejects(start({fromId:id}),/外部修改/);
  await edit('trash');
  await assert.rejects(edit('purge'),/外部修改/);
  await edit('restore');
  assert.equal(await readFile(path.join(dir,'index.html'),'utf8'),'user edits');
  await writeFile(path.join(dir,'index.html'),original);
  await edit('trash');await edit('purge');
  assert.equal((await call('Info')).items.length,0);
});

test('invalid folders are recoverable and links or unrecognized files cannot be used for file operations',async t=>{
  const {start,call,until,base,calls}=await setup(t);
  const file=path.join(base,'occupied');
  await writeFile(file,'unchanged');
  await call('Settings',{root:file});
  assert.match((await call('Info')).error,/目录/);
  await assert.rejects(start());
  assert.equal(calls.length,0);
  await call('Settings',{root:path.join(base,'new')});
  const id=(await until(await start())).itemId;
  const {directory}=await call('Info');
  const dir=path.join(directory,(await readdir(directory))[0]);
  await writeFile(path.join(dir,'private.txt'),'other file');
  await call('Edit',{id,action:'trash'});
  await assert.rejects(call('Edit',{id,action:'purge'}),/其他文件/);
  await call('Edit',{id,action:'restore'});
  assert.equal(await readFile(path.join(dir,'private.txt'),'utf8'),'other file');
  await assert.rejects(call('Open',{id:'../elsewhere'}),/无效/);
  const other=path.join(base,'other');
  await mkdir(other);
  await symlink(other,path.join(base,'new','templates'),'junction');
  await assert.rejects(call('SaveTemplate',{name:'test',prompt:'dont'}),/链接/);
  assert.deepEqual(await readdir(other),[]);
});

test('reader guard precedes generated scripts, removes refresh directives and rejects external dependencies',()=>{
  const html=lessonHTML('<html><head><meta http-equiv="refresh" content="0; url=https://example.org"><script>throw Error("must not run")</script></head><body>hello</body></html>').html;
  assert.ok(html.indexOf('Content-Security-Policy')<html.indexOf('throw Error'));
  assert.doesNotMatch(html,/http-equiv="refresh"/);
  assert.match(html,/connect-src 'none'/);
  assert.equal(lessonHTML(html).html,html);
  assert.throws(()=>lessonHTML('<html><body><script src="https://example.com/app.js"></script></body></html>'),/外部脚本/);
  assert.throws(()=>lessonHTML('<html><body><iframe src="https://example.com/"></iframe></body></html>'),/嵌入/);
  assert.match(lessonHTML('<h1>free</h1>',{reference:true}).html,/<h1>free/);
});
