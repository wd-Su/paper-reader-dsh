import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, link, lstat, mkdir, open, readdir, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

function safeTitle(text) {
  const heading=text.split('\n',1)[0].replace(/^#\s*/,'').normalize('NFKC')
    .replace(/[<>:"/\\|?*#^[\]\x00-\x1f\x7f]/gu,' ').replace(/\s+/gu,' ').trim();
  // Leave room for the ID and conflict suffix even for four-byte characters.
  return [...heading].slice(0,48).join('').replace(/^[. ]+|[. ]+$/g,'')
    .replace(/^(con|prn|aux|nul|com\d|lpt\d)\./i,'_$&') || '阅读笔记';
}

// Bind the checksum to the full document ID and filename. A renamed copy,
// an edited note or another paper sharing a short ID is no longer ours.
const checksum=(id,name)=>createHash('sha256').update(id+'\0'+name+'\0');
const footer=hash=>'\n<!-- paper-reader-sha256: '+hash+' -->\n';
const footerSize=footer('0'.repeat(64)).length;
const unchanged=(a,b)=>a.dev===b.dev && a.ino===b.ino && a.size===b.size && a.ctimeNs===b.ctimeNs && a.mtimeNs===b.mtimeNs;

async function owned(file,id,name) {
  try {
    const stat=await lstat(file,{bigint:true});
    if (!stat.isFile() || stat.nlink!==1n || stat.size<=footerSize) return;
    const handle=await open(file,constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    try {
      if (!unchanged(stat,await handle.stat({bigint:true}))) return;
      const end=Number(stat.size)-footerSize;
      const tail=Buffer.alloc(footerSize);
      await handle.read(tail,0,footerSize,end);
      if (!tail.toString().startsWith('\n<!-- paper-reader-sha256: ')) return;
      const hash=checksum(id,name);
      for await (const chunk of handle.createReadStream({end:end-1,autoClose:false})) hash.update(chunk);
      const digest=hash.digest('hex');
      if (tail.toString()===footer(digest)) return {stat,digest};
    } finally {await handle.close();}
  } catch(error) {if(error.code!=='ENOENT') throw error;}
}

async function checkDirectory(dir) {
  if (!(await lstat(dir)).isDirectory()) throw new Error('Markdown 导出目录必须是普通文件夹，不能是符号链接。');
}

async function save(dir,name,id,text,previous) {
  const digest=checksum(id,name).update(text).digest('hex');
  if (previous?.digest===digest) return true;
  const file=path.join(dir,name), tmp=path.join(dir,'.paper-reader-'+randomUUID()+'.tmp');
  const handle=await open(tmp,'wx',0o600);
  try {
    try {
      await handle.writeFile(text);
      await handle.writeFile(footer(digest));
      await handle.sync();
    } finally {await handle.close();}
    await checkDirectory(dir);
    if (previous) {
      // An editor may have saved changes while a large note was being written.
      for (let attempt=0;;attempt++) {
        if (!unchanged(previous.stat,await lstat(file,{bigint:true}))) return false;
        try {await rename(tmp,file);break;}
        catch(error) {
          // Windows file indexers sometimes hold a short-lived sharing lock.
          if (attempt>=3 || !['EPERM','EACCES','EBUSY'].includes(error.code)) throw error;
          await wait(50*(attempt+1));
          await checkDirectory(dir);
        }
      }
    } else {
      // Publish without replacing a file created after the directory scan.
      try {await link(tmp,file);}
      catch(error) {
        if (!['ENOTSUP','EPERM','ENOSYS'].includes(error.code)) throw error;
        await copyFile(tmp,file,constants.COPYFILE_EXCL);
      }
    }
    return true;
  } catch(error) {
    if (error.code==='EEXIST') return false;
    throw error;
  } finally {
    await unlink(tmp).catch(error=>{if(error.code!=='ENOENT') throw error;});
  }
}

export async function exportLibraryNotes(directory,{list,read,ids}) {
  const dir=path.join(directory,'exports');
  await mkdir(dir,{recursive:true,mode:0o700});
  await checkDirectory(dir);
  const files=new Map();
  for (const name of await readdir(dir)) {
    const match=name.match(/ - ([a-f0-9]{12})(?: - \d+)?\.md$/);
    if (!match) continue;
    if (!files.has(match[1])) files.set(match[1],[]);
    files.get(match[1]).push(name);
  }
  let count=0;
  for (const id of new Set(ids ?? (await list()).map(doc=>doc.id))) {
    const text=await read(id);
    if (text==null) continue; // A queued paper may have been deleted.
    if (typeof text!=='string' || !text.length || !/^[a-f0-9]{64}$/.test(id)) throw new Error('导出的文档数据无效。');
    await checkDirectory(dir);
    const short=id.slice(0,12), names=files.get(short) || [];
    let saved=false;
    for (const name of names) {
      const previous=await owned(path.join(dir,name),id,name);
      if (previous && await save(dir,name,id,text,previous)) {saved=true;break;}
    }
    const base=safeTitle(text)+' - '+short;
    for (let n=1; !saved; n++) {
      const name=base+(n===1?'':' - '+n)+'.md';
      if (!names.includes(name)) saved=await save(dir,name,id,text);
    }
    count++;
  }
  return count;
}
