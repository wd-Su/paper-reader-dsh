import { randomBytes, createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, writeFile, rename, unlink, rmdir, copyFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { dataDir } from '../storage-paths.mjs';
import { openLocalItem } from '../storage.mjs';
import { modelExample } from './render.mjs';

const newId=()=>randomBytes(8).toString('hex');
const validId=id=>typeof id==='string' && /^[a-f0-9]{16}$/.test(id);
const digest=text=>createHash('sha256').update(text).digest('hex');
const attribute=(value,limit)=>typeof value==='string' && value.trim().length && value.length<=limit;
function safeName(name) {
  return [...name.normalize('NFKC').replace(/[\x00-\x1f<>:"/\\|?*]/g,' ').replace(/\s+/g,' ').trim()]
    .slice(0,36).join('').replace(/^[. ]+|[. ]+$/g,'').replace(/^(con|prn|aux|nul|com\d|lpt\d)\./i,'_$&') || '讲解';
}
const builtin=[
  ['none','无模板',''],
  ['model','模型复现','从读者最难理解的一步入手。可用一份小样本跟踪输入、数据结构和张量形状，配合可运行的最小实现、参数调节或单步动画。可摘录关键原文并标注页码，对照解释设计动机，标清简化和缺失的训练细节。'],
  ['math','公式推导','联系论文中的实际问题解释符号、假设和每一次变形。可用具体数值、可调曲线或几何直觉检验结果和边界情况。'],
  ['algorithm','算法流程','挑一个小输入，按实际执行顺序直观展示状态变化，按需关联伪代码、循环条件和复杂度。'],
  ['data','数据处理','可用一条记录演示原始数据、预处理、批处理、模型输入输出。展示字段类型、维度和含义，区分真实数据与模拟示例。'],
  ['overview','论文精讲','从研究动机和作者的关键假设出发，以读者问题为主线组织图示。联系论文证据、实验结果、适用边界和反例。'],
  ['experiment','实验复现','关注数据划分、训练和评估流程、指标与对照组。明确缺失的参数，可设计交互式复现清单或实验对比。']
].map(([id,name,prompt])=>({id,name,prompt,builtin:true,hasHtml:id==='model'}));

async function stat(file) {
  try {return await lstat(file);}
  catch(error) {if(error.code!=='ENOENT')throw error;}
}
async function folder(dir,create=false) {
  const entry=await stat(dir);
  if (entry && !entry.isDirectory()) throw new Error('讲解位置必须是普通目录，不能使用链接。');
  if (!entry && create) {
    await mkdir(dir,{recursive:true,mode:0o700});
    if (!(await lstat(dir)).isDirectory()) throw new Error('讲解目录不可用。');
  }
  return Boolean(entry || create);
}
async function children(dir) {
  return await folder(dir) ? readdir(dir,{withFileTypes:true}) : [];
}
async function text(file,limit=1024*1024) {
  const entry=await lstat(file);
  if (!entry.isFile() || entry.nlink!==1 || entry.size>limit) throw new Error('讲解文件不是普通文件或过大。');
  return readFile(file,'utf8');
}
async function replace(file,value) {
  const temp=path.join(path.dirname(file),'.paper-reader-'+newId()+'.tmp');
  try {
    await writeFile(temp,value,{mode:0o600,flag:'wx',flush:true});
    await rename(temp,file);
  } finally {await unlink(temp).catch(()=>{});}
}
const json=value=>JSON.stringify(value,null,2)+'\n';
export function lessonRoot(settings) {
  return settings.root || path.join(dataDir(),'explanations');
}
async function paper(root,doc,create=false) {
  if (!/^[a-f0-9]{64}$/.test(doc.id)) throw new Error('文献标识无效。');
  await folder(root,create);
  const suffix=' - '+doc.id.slice(0,16);
  const prev=(await children(root)).find(d=>d.isDirectory() && d.name.endsWith(suffix));
  const dir=path.join(root,prev?.name || safeName(doc.title)+suffix);
  await folder(dir,create);
  return dir;
}
export async function prepareDirectory(root,doc) {
  const pathToPaper=await paper(root,doc,true);
  const probe=path.join(pathToPaper,'.paper-reader-'+newId()+'.tmp');
  await writeFile(probe,'',{flag:'wx',mode:0o600});
  await unlink(probe);
  return pathToPaper;
}

async function custom(root,id) {
  if (!validId(id)) throw new Error('模板不存在。');
  await folder(root);
  const dir=path.join(root,'templates');
  await folder(dir);
  const file=path.join(dir,'lesson-'+id+'.json');
  const row=JSON.parse(await text(file,4*1024*1024));
  if (row?.id!==id || row.format!=='reader-template' || !attribute(row.name,80) ||
      typeof row.prompt!=='string' || typeof row.html!=='string') throw new Error('无法读取该模板。');
  return {file,row:{id,name:row.name,prompt:row.prompt,html:row.html,hasHtml:Boolean(row.html),builtin:false}};
}
export async function template(root,id) {
  const item=builtin.find(t=>t.id===id);
  if (item) return {...item,html:item.hasHtml?modelExample():''};
  return (await custom(root,id)).row;
}
async function listTemplates(root) {
  const result=[...builtin];
  for (const file of await children(path.join(root,'templates'))) {
    const match=file.isFile() && /^lesson-([a-f0-9]{16})\.json$/.exec(file.name);
    if (match) {
      try {const {html,...row}=(await custom(root,match[1])).row;result.push(row);}
      catch { /* One damaged template must not hide the others. */ }
    }
  }
  return result;
}
export async function deleteTemplate(root,id) {
  const {file}=await custom(root,id);
  await unlink(file);
  return {ok:true};
}
export async function saveTemplate(root,{name,prompt='',html=''}) {
  if (!attribute(name,80) || typeof prompt!=='string' || prompt.length>6000 || typeof html!=='string' ||
      Buffer.byteLength(html)>512*1024 || !(prompt.trim() || html.trim())) throw new Error('请填写模板名，并提供参考提示词或 512 KiB 以内的 HTML。');
  const id=newId();
  await folder(root,true);
  const dir=path.join(root,'templates');
  await folder(dir,true);
  await writeFile(path.join(dir,'lesson-'+id+'.json'),json({format:'reader-template',id,name:name.trim(),prompt,html}),
    {flag:'wx',mode:0o600});
  return {id};
}

const pending=new Map();
function serial(dir,task) {
  const run=(pending.get(dir) || Promise.resolve()).then(task,task);
  pending.set(dir,run);
  const clear=()=>{if(pending.get(dir)===run)pending.delete(dir);};
  run.then(clear,clear);
  return run;
}
async function record(base,name,docId,trashed) {
  const dir=path.join(base,name);
  await folder(dir);
  const file=path.join(dir,'metadata.json');
  const meta=JSON.parse(await text(file));
  if (meta.format!=='reader-lesson' || meta.docId!==docId || !validId(meta.id) || !name.endsWith(' - '+meta.id)
      || !Array.isArray(meta.hashes) || !meta.hashes.length || !attribute(meta.title,160))
    throw new Error('讲解记录无效。');
  const {id,title,createdAt,question,page,pages,template,model,favorite}=meta;
  return {dir,file,meta,item:{id,title,createdAt,question,page,pages,template,model,favorite,trashed,versions:meta.hashes.length}};
}
async function resolve(root,doc,id,trashed=false) {
  if (!validId(id)) throw new Error('讲解标识无效。');
  const dir=await paper(root,doc),base=trashed?path.join(dir,'.trash'):dir;
  const entry=(await children(base)).find(d=>d.isDirectory() && d.name.endsWith(' - '+id));
  if (!entry) throw new Error('讲解已移走，请检查当前目录或回收站。');
  return record(base,entry.name,doc.id,trashed);
}
export async function info(settings,doc) {
  const root=lessonRoot(settings), directory=await paper(root,doc);
  const items=[];
  for (const trashed of [false,true]) {
    const base=trashed?path.join(directory,'.trash'):directory;
    for (const entry of await children(base)) {
      if (!entry.isDirectory() || !/ - [a-f0-9]{16}$/.test(entry.name)) continue;
      try {items.push((await record(base,entry.name,doc.id,trashed)).item);}
      catch { /* Ignore foreign or incomplete directories. */ }
    }
  }
  items.sort((a,b)=>Number(b.favorite)-Number(a.favorite) || String(b.createdAt).localeCompare(String(a.createdAt)));
  return {root,directory,settings,items,templates:await listTemplates(root)};
}
async function readVersion(row,version=row.item.versions) {
  if (!Number.isSafeInteger(version) || version<1 || version>row.item.versions) throw new Error('版本不存在。');
  const file=path.join(row.dir,version===row.item.versions?'index.html':'v'+version+'.html');
  const html=await text(file);
  if (digest(html)!==row.meta.hashes[version-1]) throw new Error('文件已在外部修改。请先保留修改，可将其导入为自定义参考模板。');
  return {file,html,version};
}
export async function readLesson(root,doc,id,version) {
  return readVersion(await resolve(root,doc,id),version);
}
export async function openLesson(root,doc,{id,version}) {
  const target=id===undefined?await paper(root,doc,true):(await readLesson(root,doc,id,version)).file;
  return openLocalItem(target);
}
export async function publish(root,doc,output,details,previous,signal) {
  const base=await paper(root,doc,true);
  return serial(base,async()=>{
    signal.throwIfAborted();
    const {html,title}=output;
    const id=previous?.id || newId();
    const hash=digest(html);
    if (previous) {
      const row=await resolve(root,doc,id);
      const current=await readVersion(row);
      if (current.version!==previous.version || previous.html!==current.html) throw new Error('这份讲解已有更新，请基于最新版本重试。');
      const archive=path.join(row.dir,'v'+current.version+'.html');
      await copyFile(current.file,archive,constants.COPYFILE_EXCL);
      try {
        await replace(current.file,html);
        try {
          await replace(row.file,json({...row.meta,...details,hashes:[...row.meta.hashes,hash]}));
        } catch(error) {await replace(current.file,current.html);throw error;}
      } catch(error) {await unlink(archive);throw error;}
    } else {
      const display=title || details.question.slice(0,72);
      const dir=path.join(base,safeName(display)+' - '+id);
      await mkdir(dir,{mode:0o700});
      await writeFile(path.join(dir,'index.html'),html,{flag:'wx',mode:0o600,flush:true});
      await replace(path.join(dir,'metadata.json'),json({format:'reader-lesson',id,docId:doc.id,title:display,
        ...details,favorite:false,createdAt:new Date().toISOString(),hashes:[hash]}));
    }
    return id;
  });
}
export async function editLesson(root,doc,{id,action,title}) {
  const base=await paper(root,doc);
  return serial(base,async()=>{
    const row=await resolve(root,doc,id,action==='restore'||action==='purge');
    if (action==='rename' || action==='favorite') {
      if (action==='rename') {
        if (!attribute(title,160)) throw new Error('请输入 1～160 个字符的标题。');
        row.meta.title=title.trim();
      } else row.meta.favorite=!row.meta.favorite;
      await replace(row.file,json(row.meta));
    } else if (action==='trash' || action==='restore') {
      const dest=action==='trash'?path.join(base,'.trash'):base;
      await folder(dest,true);
      const to=path.join(dest,path.basename(row.dir));
      if (await stat(to)) throw new Error('目标已有同名文件夹，未覆盖。');
      await rename(row.dir,to);
    } else if (action==='purge') {
      // Never recursively delete a user-configured directory. Verify exactly
      // the immutable files created by this plugin and preserve any additions.
      const files=await readdir(row.dir);
      if (files.length!==row.item.versions+1) throw new Error('讲解目录含其他文件或缺失版本，已保留，请手动检查。');
      const owned=[];
      for (let n=1;n<=row.item.versions;n++) owned.push((await readVersion(row,n)).file);
      for (const file of [...owned,row.file]) await unlink(file);
      await rmdir(row.dir);
    } else throw new Error('未知讲解操作。');
    return {ok:true};
  });
}
