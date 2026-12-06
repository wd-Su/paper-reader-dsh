import { Worker } from 'node:worker_threads';

let worker, sequence=0;
const pending=new Map();

export function searchLibraryInBackground(directory,params) {
  if (!worker) {
    const current=new Worker(new URL('./library-search-worker.mjs',import.meta.url),{execArgv:[],name:'paper-reader-search'});
    worker=current;
    const failed=error=>{
      if (worker!==current) return;
      worker=null;
      for (const job of pending.values()) job.reject(error);
      pending.clear();
    };
    current.on('error',failed);
    current.on('exit',()=>failed(new Error('书库搜索进程已退出，请重试。')));
    current.on('message',({id,rows,error})=>{
      const job=pending.get(id);
      if (!job) return;
      pending.delete(id);
      if (!pending.size) current.unref();
      if (error) job.reject(new Error(error));
      else job.resolve(rows);
    });
  }
  const id=++sequence;
  return new Promise((resolve,reject)=>{
    pending.set(id,{resolve,reject});
    worker.ref();
    try { worker.postMessage({id,directory,params}); }
    catch(error) {
      pending.delete(id);
      if (!pending.size) worker.unref();
      reject(error);
    }
  });
}
