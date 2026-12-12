import { createHash } from 'node:crypto';
import { appendFile, lstat, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';

// Mastery follows a term across documents. Keep it separate from the shared
// translation log; never rewrite a translation or save a user's selection.
const filename='paper-reader.mastery.jsonl';
export const termKey=text=>text.normalize('NFKC').trim().replace(/\s+/gu,' ').replace(/’/g,"'").toLowerCase();
export const termHash=text=>createHash('sha256').update(termKey(text)).digest('hex');
let recent;

async function fileStamp(file) {
  try {
    const stat=await lstat(file);
    if(!stat.isFile()) throw new Error('掌握记录应为普通文件。');
    return stat.mtimeMs+':'+stat.size;
  } catch(error) {
    if(error.code==='ENOENT') return null;
    throw error;
  }
}

export async function masteredTerms(dir, signal) {
  const file=path.join(dir,filename);
  const stamp=await fileStamp(file);
  if(!stamp) return new Set();
  if(recent?.file===file && recent.stamp===stamp) return recent.keys;
  const keys=new Set();
  for(const line of (await readFile(file,{encoding:'utf8',signal})).split('\n')) {
    if(!line) continue;
    try {
      const {key,mastered}=JSON.parse(line);
      if(typeof key==='string' && /^[a-f0-9]{64}$/.test(key) && typeof mastered==='boolean') {
        if(mastered) keys.add(key); else keys.delete(key);
      }
    } catch { /* A malformed line cannot invalidate previous decisions. */ }
  }
  recent={file,stamp,keys};
  return keys;
}

export async function saveMastery(dir,text,mastered,signal) {
  const file=path.join(dir,filename);
  await mkdir(dir,{recursive:true});
  await fileStamp(file);
  signal?.throwIfAborted();
  await appendFile(file,JSON.stringify({key:termHash(text),mastered})+'\n',{encoding:'utf8',mode:0o600});
  recent=null;
}
