import { parentPort, workerData } from 'node:worker_threads';
import { storeCall } from './store.mjs';
import { makeAnnotatedPdf } from './annotated-pdf.mjs';

// Take a single SQLite snapshot so concurrent edits cannot mix note and image versions.
const source=await storeCall('pdfExportSource',{id:workerData.id});
const generated=await makeAnnotatedPdf(source);
const bytes=generated.byteOffset === 0 && generated.byteLength === generated.buffer.byteLength
  ? generated : Uint8Array.from(generated);
const filename=source.doc.filename.replace(/\.pdf$/i,'')+'（含阅读笔记）.pdf';
parentPort.postMessage({bytes,filename},[bytes.buffer]);
