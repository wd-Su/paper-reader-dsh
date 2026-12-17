import { createRequire } from 'node:module';
import path from 'node:path';
import pagination from '../ui/page-text.cjs';
import pdfRange from '../ui/pdf-range.cjs';
import { storeCall } from './store.mjs';

const pdfAssets = path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
const readLength = 5000;
const searchLength = 1500;
const scanBatch = 48;

function locator(doc) {
  return {docId:doc.id, uri:'paper-reader://document/' + doc.id, filename:doc.filename,
    title:doc.title, kind:doc.kind, pageCount:doc.progress.pageCount ?? null};
}
export async function agentLocator({id}) {
  return locator(await storeCall('documentInfo',{id}));
}

export async function openSource(doc, bytes) {
  if (doc.kind !== 'pdf') {
    const raw = new TextDecoder().decode(bytes);
    const pages = doc.kind === 'markdown'
      ? pagination.markdownSource(raw).paginate(pagination.textPages,doc.progress.pageCount)
      : pagination.textPages(raw);
    return {count:pages.length, text:page => pages[page-1]};
  }
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const options = {isEvalSupported:false, enableXfa:false, useWorkerFetch:false,
    cMapPacked:true, cMapUrl:pdfAssets+'/cmaps/',
    standardFontDataUrl:pdfAssets+'/standard_fonts/', wasmUrl:pdfAssets+'/wasm/'};
  const task = bytes ? pdfjs.getDocument({...options,data:bytes})
    : pdfRange.openRangePdf(pdfjs,doc.size,async (begin,end,signal) => {
      signal?.throwIfAborted();
      const part = await storeCall('readFile',{id:doc.id,offset:begin,length:end-begin});
      return Uint8Array.from(Buffer.from(part.base64,'base64'));
    },options);
  const guard = operation => task.guard ? task.guard(operation) : operation;
  try {
    const pdf = await task.promise;
    return {pdf, guard, count:pdf.numPages, close:() => task.destroy(), async text(page) {
      const p = await guard(pdf.getPage(page));
      try { return pagination.plainContent(await guard(p.getTextContent())); }
      finally { p.cleanup(); }
    }};
  } catch (error) {
    await task.destroy();
    if (error.name === 'PasswordException') throw new Error('PDF 需要密码，请向读者索取已解锁的副本。');
    throw new Error('无法读取 PDF 原件：' + error.message);
  }
}

export async function openLibrarySource(doc) {
  if (doc.kind === 'pdf') return openSource(doc);
  const {bytes} = await storeCall('agentOriginal',{id:doc.id});
  return openSource(doc,bytes);
}

function bounded(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(label + '无效。');
  return value;
}
export async function agentPages({docId, page=1, limit=4, query='', offset=0}, context={}) {
  bounded(page,1,Number.MAX_SAFE_INTEGER,'页码');
  bounded(limit,1,4,'返回页数（1～4）');
  bounded(offset,0,Number.MAX_SAFE_INTEGER,'页内起点');
  if (typeof query !== 'string' || query.length > 4000) throw new Error('检索词无效。');
  const needle = query.trim();
  // RegExp provides a case-insensitive match index in the original string, even
  // for Unicode characters whose lower-case form has a different length.
  const matchTerm = needle ? new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'iu') : null;
  const doc = await storeCall('documentInfo',{id:docId});
  const source = await openLibrarySource(doc);
  try {
    if (page > source.count) throw new Error('页码超出文档范围，共 ' + source.count + ' 页。');
    const pages = [], emptyPages = [];
    let next = page;
    while (next <= source.count && pages.length < limit && next-page < scanBatch) {
      context.signal?.throwIfAborted();
      const number = next++;
      const text = await source.text(number);
      const from = number === page ? offset : 0;
      if (!text.trim()) emptyPages.push(number);
      if (from > text.length) throw new Error('页内起点超出第 ' + number + ' 页的文字范围（' + text.length + ' 字符）。');
      let start = from, hit;
      if (matchTerm) {
        const found = matchTerm.exec(text.slice(from));
        if (!found) continue;
        hit = from + found.index;
        start = Math.max(from,hit-350);
      }
      const length = needle ? Math.max(searchLength,hit-start+needle.length) : readLength;
      const end = Math.min(text.length,start+length);
      pages.push({page:number, text:text.slice(start,end), offset:start, nextOffset:end<text.length ? end : null,
        length:text.length, ...(needle ? {matchOffset:hit} : {})});
    }
    return {...locator(doc), pageCount:source.count, pages, scannedFrom:page, scannedTo:next-1,
      nextPage:next<=source.count ? next : null,
      ...(emptyPages.length ? {emptyPages, note:doc.kind==='pdf'
        ? '所列页无可提取文本，可能是扫描图或空白页。可用支持图片的模型调用 paper_reader_page_image 查看。' : '所列页没有正文文字。'} : {})};
  } finally { await source.close?.(); }
}

export async function pageImage({docId,page,region}, signal) {
  bounded(page,1,Number.MAX_SAFE_INTEGER,'页码');
  const {x,y,width,height} = region ?? {x:0,y:0,width:1,height:1};
  if (![x,y,width,height].every(Number.isFinite) || x<0 || y<0 || width<=0 || height<=0 ||
      x+width>1.000001 || y+height>1.000001) throw new Error('区域须使用页内 0～1 的归一化坐标。');
  const doc = await storeCall('documentInfo',{id:docId});
  if (doc.kind !== 'pdf') throw new Error('按页查看图像适用于 PDF，文本论文请用 paper_reader_pages。');
  signal?.throwIfAborted();
  const source = await openLibrarySource(doc);
  try {
    if (page>source.count) throw new Error('页码超出文档范围，共 ' + source.count + ' 页。');
    const p = await source.guard(source.pdf.getPage(page));
    const base = p.getViewport({scale:1});
    const scale = Math.min(1550 / Math.max(base.width*width,base.height*height), 6200 / Math.max(base.width,base.height));
    const viewport = p.getViewport({scale});
    const canvas = source.pdf.canvasFactory.create(Math.max(1,Math.ceil(viewport.width*width)),Math.max(1,Math.ceil(viewport.height*height)));
    try {
      signal?.throwIfAborted();
      const render = p.render({canvas:canvas.canvas,canvasContext:canvas.context,viewport,
        transform:[1,0,0,1,-viewport.width*x,-viewport.height*y],background:'#ffffff'});
      const cancel = () => render.cancel();
      signal?.addEventListener('abort',cancel,{once:true});
      try { await source.guard(render.promise); } finally { signal?.removeEventListener('abort',cancel); }
      return {data:canvas.canvas.toBuffer('image/png'),name:doc.filename + ' p.' + page + '.png'};
    } finally { source.pdf.canvasFactory.destroy(canvas); p.cleanup(); }
  } finally { await source.close(); }
}
