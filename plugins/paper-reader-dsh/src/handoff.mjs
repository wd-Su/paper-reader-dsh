import path from 'node:path';
import { homedir } from 'node:os';
import { readFile, rm } from 'node:fs/promises';
import { storeCall } from './store.mjs';

const active = new Map();
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/;
export function receiveDesk(token) {
  if (typeof token !== 'string' || !uuid.test(token)) throw new Error('无效的阅读凭据。请从检索结果重新打开。');
  if (active.has(token)) return active.get(token);
  const job = consume(token).finally(()=>active.delete(token));
  active.set(token,job);
  return job;
}

async function consume(token) {
  const root=process.env.PAPER_DESK_HOME || path.join(process.env.LOCALAPPDATA || path.join(homedir(),'.local','share'),'PaperDesk');
  const dir=path.join(root,'reader-inbox',token);
  let entry;
  try { entry=JSON.parse(await readFile(path.join(dir,'manifest.json'),'utf8')); } catch { throw new Error('该阅读凭据已使用或过期，请重新打开检索结果。'); }
  if (!Number.isFinite(entry.expires) || entry.expires < Date.now() || typeof entry.title !== 'string' ||
      !['pdf','abstract'].includes(entry.kind)) throw new Error('该阅读凭据已失效，请重新打开检索结果。');
  const filename=entry.kind==='pdf' ? 'paper.pdf' : 'paper.md';
  const doc=await storeCall('importPath',{path:path.join(dir,filename),title:entry.title});
  await rm(dir,{recursive:true,force:true});
  return {docId:doc.id};
}
