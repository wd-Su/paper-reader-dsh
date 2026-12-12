import { createHmac, randomBytes } from 'node:crypto';
import { lstat, open, readdir } from 'node:fs/promises';
import path from 'node:path';
import { isPaperPage } from './entry.mjs';
import { masteredTerms, saveMastery, termHash, termKey } from './review.mjs';

const chunkSize = 64 * 1024;
const maxEntrySize = 256 * 1024;
const pageSize = 20;
const sourceKey = randomBytes(32);
const plain=(v,n)=>typeof v==='string'?v.trim().slice(0,n):'';
// After a complete scan, remember which short paper terms a daily file
// contains. Negative lookups can skip parsing unchanged files on every
// selection. This bounded in-memory index holds neither snippets nor meanings.
const hintIndex=new Map();

// The UI supplies a document hash and a position, never a filesystem path. Each
// request is bounded even when decades of unrelated chat translations coexist.
async function* dates(root, before, signal) {
  try {
    if (!(await lstat(root)).isDirectory()) return;
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  const months = (await readdir(root, {withFileTypes:true}))
    .filter(d=>d.isDirectory() && /^\d{4}-\d{2}$/.test(d.name)).map(d=>d.name).sort().reverse();
  for (const month of months) {
    signal?.throwIfAborted();
    if (before && month > before.slice(0,7)) continue;
    const files = await readdir(path.join(root,month), {withFileTypes:true});
    const days = files.filter(f=>f.isFile() && f.name.startsWith(month) && /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f.name))
      .map(f=>f.name.slice(0,10)).sort().reverse();
    for (const day of days) if (!before || day<=before) yield day;
  }
}

// Read backwards in bytes, decoding only complete UTF-8 records. The offset is
// an exclusive upper bound: later appends cannot shift an existing page.
async function* lines(file, end, budget, signal) {
  const handle = await open(file,'r');
  try {
    let pos=Math.min((await handle.stat()).size,end ?? Infinity);
    let tail=Buffer.alloc(0), oversized=false;
    while (pos>0) {
      signal?.throwIfAborted();
      const n=Math.min(pos,chunkSize);
      const buf=Buffer.alloc(n);
      pos-=n;
      if ((await handle.read(buf,0,n,pos)).bytesRead!==n) throw new Error('词库有变动，请刷新后再试。');
      budget.bytes-=n;
      let stop=n;
      while (stop>0) {
        const start=buf.lastIndexOf(10,stop-1)+1;
        const size=stop-start+tail.length;
        oversized ||= size>maxEntrySize;
        if (!oversized) {
          const part=buf.subarray(start,stop);
          tail=tail.length ? Buffer.concat([part,tail]) : part;
        }
        if (!start && pos) break;
        if (size || oversized) yield {offset:pos+start,text:oversized?'':tail.toString('utf8')};
        tail=Buffer.alloc(0);
        oversized=false;
        stop=start-1;
        if (!stop && pos) break;
      }
      // No valid record can span more than maxEntrySize. Skip an exceptionally
      // long malformed line without retaining it or monopolising a request.
      if (budget.bytes<=-maxEntrySize && pos) {
        yield {offset:pos, text:'', skipHead:true};
      }
    }
  } finally { await handle.close(); }
}

function parseWord(line, day, {prefix,scope,needle}) {
  if (prefix && !line.includes(prefix)) return;
  let record;
  try { record=JSON.parse(line.trim()); } catch { return; }
  if (record?.schema!=='dsh.wordbook.entry' || record.schemaVersion!==1) return;
  const uri=record.context?.pagePath, origin=record.origin?.surface;
  const paper=typeof uri==='string' && isPaperPage(uri);
  const source=paper?'paper':'chat';
  if ((scope!=='all' && source!==scope) || (prefix && !uri?.startsWith(prefix))) return;
  let page, docId, title='';
  if (paper) {
    if (origin && origin!=='paper-reader') return;
    [docId,page]=uri.slice('paper-reader://document/'.length).split('#page=');
    page=Number(page);
    if (!Number.isSafeInteger(page)) return;
    title=plain(record.context.pageTitle,200);
  } else if ((origin && origin!=='web-ui') || (!origin && !uri) ||
      (uri!=null && (typeof uri!=='string' || uri.startsWith('paper-reader:')))) return;
  const text=plain(record.text,4000), translation=plain(record.translation,10000);
  const snippet=plain(record.context?.snippet,1200), phonetic=plain(record.phonetic,300);
  if (!text || !translation || (needle && ![text,translation,snippet,phonetic,title].some(v=>v.toLowerCase().includes(needle)))) return;
  // Never pass raw URLs, chat titles, provider details or the surrounding
  // JSON object to the iframe. A document-scoped read keeps its narrow shape.
  const values={text,translation,snippet,phonetic};
  if (prefix) return {page,...values};
  return {day,source,...(paper?{docId,page,title}:{}),...values};
}

async function scan(storageDir, {query='',cursor}={}, scope, prefix, signal, {review,exact}={}) {
  if (typeof query!=='string' || query.length>120 ||
      (cursor!=null && (typeof cursor.day!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(cursor.day) ||
        (cursor.skipHead!=null && typeof cursor.skipHead!=='boolean') ||
        (cursor.end!=null && (!Number.isSafeInteger(cursor.end) || cursor.end<1)))))
    throw new Error('词库查询参数无效。');
  const root=path.join(storageDir,'entries');
  const filter={prefix,scope,needle:query.trim().toLowerCase()};
  const keys=review || exact ? await masteredTerms(storageDir,signal) : null;
  if(exact && keys.has(termHash(exact))) return {items:[],next:null};
  const budget={bytes:4*1024*1024,files:64};
  const items=[];
  for await (const day of dates(root,cursor?.day,signal)) {
    if (budget.bytes<=0 || budget.files--<=0 || items.length===pageSize) return {items,next:{day}};
    const file=path.join(root,day.slice(0,7),day+'.jsonl');
    const resume=day===cursor?.day;
    let index;
    if(exact && exact.length<=80 && !(resume && (cursor.end || cursor.skipHead))) {
      const stat=await lstat(file);
      if(!stat.isFile()) continue;
      const stamp=stat.mtimeMs+':'+stat.size;
      const cached=hintIndex.get(file);
      if (cached?.stamp===stamp && !cached.terms.has(exact)) continue;
      if (cached?.stamp!==stamp) index={stamp,terms:new Set()};
    }
    let skip=resume && cursor.skipHead;
    for await (const {offset,text,skipHead} of lines(file,resume?cursor.end:undefined,budget,signal)) {
      const word=skip?undefined:parseWord(text,day,filter);
      skip=false;
      if (word && exact) {
        // Only reveal previously translated paper terms; never expose a chat
        // excerpt, neighbouring sentence, or a substring matched by chance.
        const key=termKey(word.text);
        if (index && key.length<=80) {
          if(index.terms.size>=1024) index=null;
          else index.terms.add(key);
        }
        if (key===exact && !items.some(item=>item.translation===word.translation)) {
          const {translation,phonetic,title,page,docId}=word;
          items.push({translation,phonetic,title,page,docId});
          if(items.length===3) return {items,next:null};
        }
      } else if (word && review) {
        const mastered=keys.has(termHash(word.text));
        if (review==='all' || (review==='mastered')===mastered) items.push({...word,mastered});
      } else if (word) items.push(word);
      if (offset && (items.length===pageSize || budget.bytes<=0)) return {items,next:{day,end:offset,skipHead}};
    }
    if(index) {
      hintIndex.set(file,index);
      if(hintIndex.size>128) hintIndex.delete(hintIndex.keys().next().value);
    }
  }
  return {items,next:null};
}

export async function paperWords(storageDir, params, signal) {
  const id=params?.id;
  if (typeof id!=='string' || !/^[0-9a-f]{64}$/.test(id)) throw new Error('本篇词库查询参数无效。');
  return scan(storageDir,params,'paper','paper-reader://document/'+id+'#page=',signal);
}

function checkRevision(storageDir,revision) {
  // Do not silently mix two local wordbooks during pagination or export if
  // the user changes storageDir while the panel is open.
  const current=createHmac('sha256',sourceKey).update(storageDir).digest('hex');
  if (revision!=null && revision!==current) throw new Error('词库位置已变更，请刷新后重试。');
  return current;
}

export async function wordbookEntries(storageDir, params, signal) {
  const {scope='paper',revision,review}=params ?? {};
  if (!params || typeof params!=='object' || Array.isArray(params) || !['paper','chat','all'].includes(scope)
      || (review!=null && !['all','pending','mastered'].includes(review))) throw new Error('词库查询参数无效。');
  const current=checkRevision(storageDir,revision);
  return {...await scan(storageDir,params,scope,null,signal,{review}),revision:current};
}

export async function wordHint(storageDir, params, signal) {
  const {text,revision,cursor}=params ?? {};
  if (typeof text!=='string' || !text.trim() || text.length>80) throw new Error('请选中一个词或短语。');
  const current=checkRevision(storageDir,revision);
  const result=await scan(storageDir,{cursor},'paper',null,signal,{exact:termKey(text)});
  return {...result,revision:current};
}

export async function setMastered(storageDir, params, signal) {
  const {text,mastered,revision}=params ?? {};
  if(typeof text!=='string' || !text.trim() || text.length>4000 || typeof mastered!=='boolean' ||
      typeof revision!=='string') throw new Error('掌握记录参数无效。');
  checkRevision(storageDir,revision);
  await saveMastery(storageDir,text,mastered,signal);
  return {mastered};
}
