import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, realpath, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { workspacePaperTool } from '../src/workspace-paper.mjs';
import { agentPages } from '../src/agent-reader.mjs';
import { storeCall } from '../src/store.mjs';

test('imports stable papers from workspace or full disk paths, and honors native provider denials', async t => {
  const tmp=await mkdtemp(path.join(tmpdir(),'reader-workspace-path-'));
  const old=process.env.PAPER_READER_HOME;
  process.env.PAPER_READER_HOME=path.join(tmp,'library');
  t.after(async()=>{ if(old) process.env.PAPER_READER_HOME=old; else delete process.env.PAPER_READER_HOME; await rm(tmp,{recursive:true,force:true}); });
  const root=path.join(tmp,'project'), subdir=path.join(root,'papers'), sibling=path.join(tmp,'project-copy');
  await Promise.all([mkdir(subdir,{recursive:true}),mkdir(sibling)]);
  const file=path.join(subdir,'核对实验.txt');
  await writeFile(file,'The baseline was 16.');
  await writeFile(path.join(sibling,'private.txt'),'outside');
  await symlink(sibling,path.join(root,'linked-outside'),process.platform==='win32'?'junction':'dir');
  let cwd=subdir,reads=0;
  const provider={
    resolve:async (p,{cwd})=>({targetKey:await realpath(path.resolve(cwd||root,p))}),
    processPath:target=>target.targetKey,
    contains:(parent,child)=>child.targetKey.startsWith(parent.targetKey+path.sep),
    stat:async target=>{const s=await stat(target.targetKey);return {type:s.isFile()?'file':'directory',size:s.size,version:String(s.mtimeMs)};},
    readBytes:async target=>{ reads++;return readFile(target.targetKey); },
  };
  const tool=workspacePaperTool({fs:provider,workingDirectory:{ensure:()=>cwd}});
  const exec={agent:{session:{header:{cwd:root}}},signal:new AbortController().signal};
  const open=p=>tool.execute({path:p},exec);
  const doc=await open('核对实验.txt');
  assert.equal(doc.filename,'核对实验.txt');
  assert.equal(doc.uri,'paper-reader://document/'+doc.docId);
  assert.equal((await open(file)).docId,doc.docId);
  assert.match((await agentPages({docId:doc.docId,page:1})).pages[0].text,/baseline was 16/);
  await assert.rejects(open(path.join('..','linked-outside','private.txt')),/完整绝对路径/);
  cwd=sibling;await assert.rejects(open('private.txt'),/完整绝对路径/);
  const external=await open(path.join(sibling,'private.txt'));
  assert.equal((await agentPages({docId:external.docId,page:1})).pages[0].text,'outside');
  await assert.rejects(tool.execute({path:file},{}),/导入论文/);
  assert.equal(reads,3);
  provider.readBytes=async()=>{throw new Error('FS_ACCESS_DENIED');};
  await assert.rejects(open(file),/FS_ACCESS_DENIED/);
  const pdf=path.join(subdir,'本地论文.pdf');
  const bytes=Buffer.alloc(2*1024*1024+16);
  bytes.write('%PDF-1.7');
  await writeFile(pdf,bytes);
  let ranges=0,denySecond=true;
  provider.readByteRange=async (target,{offset,length},signal)=>{
    assert.equal(target.targetKey,await realpath(pdf));
    assert.equal(signal,exec.signal);
    assert.ok(length<=2*1024*1024);
    ranges++;
    if (offset && denySecond) throw new Error('FS_ACCESS_DENIED');
    return bytes.subarray(offset,offset+length);
  };
  await assert.rejects(open(pdf),/FS_ACCESS_DENIED/);
  assert.equal((await storeCall('list')).some(doc=>doc.kind==='pdf'),false);
  denySecond=false;
  const pdfDoc=await open(pdf);
  assert.equal(pdfDoc.filename,'本地论文.pdf');
  assert.equal(ranges,4);
});
