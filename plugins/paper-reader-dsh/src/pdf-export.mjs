import { randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';

const exportsInProgress=new Map();
const idleTimeout=3*60*1000;

export async function beginPdfExport({id}) {
  if (typeof id!=='string' || !/^[a-f0-9]{64}$/.test(id)) throw new Error('请选择书库里的 PDF。');
  // Layout and font embedding can be expensive. Keep the DSH worker available for reading and chat.
  const result=await new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./pdf-export-worker.mjs',import.meta.url),{workerData:{id},execArgv:[]});
    worker.once('message',resolve);
    worker.once('error',reject);
    worker.once('exit',()=>reject(new Error('PDF 导出进程已结束，请重试。')));
  });
  const token=randomUUID();
  const timer=setTimeout(()=>exportsInProgress.delete(token),idleTimeout);
  timer.unref();
  exportsInProgress.set(token,{bytes:Buffer.from(result.bytes.buffer,result.bytes.byteOffset,result.bytes.byteLength),timer});
  return {token,filename:result.filename,size:result.bytes.byteLength};
}

export function readPdfExport({token,offset,length}) {
  const job=exportsInProgress.get(token);
  if (!job) throw new Error('这份导出已过期，请重新导出。');
  if (!Number.isSafeInteger(offset) || offset<0 || offset>=job.bytes.length ||
      !Number.isSafeInteger(length) || length<1 || length>512*1024) throw new Error('导出读取范围无效。');
  job.timer.refresh();
  return {base64:job.bytes.subarray(offset,offset+length).toString('base64')};
}

export function finishPdfExport({token}) {
  const job=exportsInProgress.get(token);
  if (job) { clearTimeout(job.timer); exportsInProgress.delete(token); }
  return {released:true};
}
