import { parentPort } from 'node:worker_threads';
import { searchLibraryOnDisk } from './store.mjs';

parentPort.on('message',({id,directory,params})=>{
  try { parentPort.postMessage({id,rows:searchLibraryOnDisk(directory,params)}); }
  catch (error) { parentPort.postMessage({id,error:error.message}); }
});
