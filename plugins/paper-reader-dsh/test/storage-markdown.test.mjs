import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { exportLibraryNotes } from '../src/storage-markdown.mjs';

const a='a'.repeat(64), b='b'.repeat(64);
async function library(t) {
  const root=await mkdtemp(path.join(os.tmpdir(),'reader-export-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=path.join(root,'exports');
  const files=async()=> (await readdir(dir)).sort();
  const contents=name=>readFile(path.join(dir,name),'utf8');
  const docs=new Map([[a,'# 笔记\n\n测试 🐈\n'],[b,'# 笔记\n\n其他\n']]);
  const exportNotes=(ids,read=id=>docs.get(id))=>exportLibraryNotes(root,{
    ids,read,list:async()=>{
      assert.equal(ids,undefined);
      return [...docs.keys()].map(id=>({id}));
    }
  });
  return {root,dir,files,contents,docs,exportNotes};
}

test('full and incremental export keep stable names and skip unchanged files, deleted and duplicate ids',async t=>{
  const {dir,files,contents,docs,exportNotes}=await library(t);
  assert.equal(await exportNotes(),2);
  const [one,two]=await files();
  assert.match(one,/^笔记 - a{12}\.md$/);
  assert.match(two,/^笔记 - b{12}\.md$/);
  const stat=()=>lstat(path.join(dir,one),{bigint:true});
  const before=await stat();
  assert.equal(await exportNotes([a,a]),1);
  assert.equal((await stat()).mtimeNs,before.mtimeNs);
  const other=await contents(two);
  docs.set(a,'# 新题名\n\n'+('文档内容\n'.repeat(30000)));
  docs.delete(b);
  assert.equal(await exportNotes([a,b]),1);
  assert.ok((await contents(one)).startsWith(docs.get(a)));
  docs.set(a,'# 新题名\n\n已更新\n');
  assert.equal(await exportNotes(),1);
  assert.ok((await contents(one)).startsWith(docs.get(a)));
  assert.equal(await contents(two),other);
  assert.deepEqual(await files(),[one,two]);
});

test('preserve user files including edits that leave the checksum intact',async t=>{
  const {dir,files,contents,docs,exportNotes}=await library(t);
  await mkdir(dir);
  const own='笔记 - aaaaaaaaaaaa.md';
  await writeFile(path.join(dir,own),'Obsidian notes');
  await exportNotes([a]);
  const copy=(await files()).find(file=>file!==own);
  const edited=(await contents(copy)).replace('测试','修改');
  await writeFile(path.join(dir,copy),edited);
  docs.set(a,'# 笔记\n\n已更新\n');
  await exportNotes([a]);
  const managed=(await files()).find(file=>file!==own && file!==copy);
  const renamed='副本 - aaaaaaaaaaaa.md';
  await copyFile(path.join(dir,managed),path.join(dir,renamed));
  await appendFile(path.join(dir,managed),'My work');
  docs.set(a,'# 笔记\n\n最后更新\n');
  await exportNotes([a]);
  await exportNotes([a]);
  assert.equal(await contents(own),'Obsidian notes');
  assert.equal(await contents(copy),edited);
  assert.ok((await contents(managed)).endsWith('My work'));
  assert.ok(!(await contents(renamed)).includes('最后更新'));
  const names=await files();
  assert.equal(names.length,5);
  assert.ok((await contents(names.find(file=>![own,copy,managed,renamed].includes(file)))).startsWith(docs.get(a)));
});

test('untrusted titles, shared ID prefixes and failed reads never clobber existing files',async t=>{
  const {files,contents,docs,exportNotes}=await library(t);
  const collision=a.slice(0,12)+b.slice(12);
  docs.clear();
  for (const id of [a,collision]) docs.set(id,'# ../../CON.txt:<>?*|[[]]^#'+('🚀'.repeat(200))+'\n\n'+id);
  assert.equal(await exportNotes(),2);
  const names=await files();
  assert.equal(names.length,2);
  for (const name of names) {
    assert.doesNotMatch(name,/^con\.|[\\/:<>?*|[\]^#]/i);
    assert.ok(Buffer.byteLength(name)<=255);
  }
  const before=await Promise.all(names.map(contents));
  await assert.rejects(exportNotes([a],()=>{throw new Error('read failed');}),/read failed/);
  assert.deepEqual(await Promise.all(names.map(contents)),before);
  await exportNotes();
  assert.deepEqual(await files(),names);
});

test('reject symlinked export directory and avoid symlinked destination files',async t=>{
  const {root,dir,files,exportNotes}=await library(t);
  const other=path.join(root,'elsewhere');
  await mkdir(other);
  await symlink(other,dir,'junction');
  await assert.rejects(exportNotes(),/符号链接/);
  assert.deepEqual(await readdir(other),[]);
  await rm(dir);
  await mkdir(dir);
  await symlink(other,path.join(dir,'笔记 - aaaaaaaaaaaa.md'),'junction');
  await exportNotes([a]);
  assert.equal((await files()).length,2);
  assert.deepEqual(await readdir(other),[]);
});
