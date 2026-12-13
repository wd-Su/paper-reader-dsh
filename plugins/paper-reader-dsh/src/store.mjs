import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open } from 'node:fs/promises';
import { dataDir, defaultDir } from './storage-paths.mjs';
import { storageSchema, recordChange, saveStorageSettings } from './storage.mjs';
import { setTimeout as wait } from 'node:timers/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import assetTags from '../ui/asset-tags.cjs';
import { buildSearchIndex, hasPendingSearchUpdates, refreshSearchIndex, runAssetSearch, searchIndexExists } from './asset-search.mjs';
import { searchLibraryInBackground } from './library-search-client.mjs';
import { captureFromBase64, captureFromBytes, captureList, captureMeta, isCaptureRef } from './captures.mjs';
import { inkPng } from './ink-image.mjs';
import { getGroups, groupIds, saveGroup, restoreGroups } from './annotation-groups.mjs';
import { createFolder, ensureFolder, foldersReady, initializeFolders, listFolders, moveFolder, removeFolder, requireFolder } from './shelf-folders.mjs';

const MiB = 1024 * 1024;
const textLimit = 100 * MiB;
const chunkLimit = 2 * MiB;
const imageLimit = 12 * MiB;
const documentImagesLimit = 48 * MiB;
const annotationStyles = new Map([
  ['highlight','高亮'], ['underline','下划线'], ['wavy','波浪线'], ['strikeout','删除线'],
]);
const annotationScopes = new Set([...annotationStyles.keys(),'translation','note',...Object.keys(assetTags.noteKindLabels)]);
const now = () => new Date().toISOString();
const fail = message => { throw new Error(message); };
export { dataDir };

const schema = `
${storageSchema}
CREATE TABLE IF NOT EXISTS docs (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, filename TEXT NOT NULL, kind TEXT NOT NULL, size INTEGER NOT NULL,
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, progress TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS originals (
  id TEXT PRIMARY KEY REFERENCES docs(id) ON DELETE CASCADE, data BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS assets (
  doc TEXT NOT NULL REFERENCES docs(id) ON DELETE CASCADE, id TEXT NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY (doc,id));
CREATE TABLE IF NOT EXISTS threads (
  doc TEXT NOT NULL REFERENCES docs(id) ON DELETE CASCADE, id TEXT NOT NULL, title TEXT NOT NULL, createdAt TEXT NOT NULL,
  PRIMARY KEY (doc,id));
CREATE TABLE IF NOT EXISTS turns (
  doc TEXT NOT NULL, thread TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY (doc,thread,id), FOREIGN KEY (doc,thread) REFERENCES threads(doc,id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS pages (
  doc TEXT NOT NULL REFERENCES docs(id) ON DELETE CASCADE, page INTEGER NOT NULL, text TEXT NOT NULL, PRIMARY KEY(doc,page));
CREATE TABLE IF NOT EXISTS uploads (
  token TEXT PRIMARY KEY, filename TEXT NOT NULL, title TEXT NOT NULL, size INTEGER NOT NULL, offset INTEGER NOT NULL, touched INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS chunks (
  token TEXT NOT NULL REFERENCES uploads(token) ON DELETE CASCADE, offset INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY(token,offset));
CREATE TABLE IF NOT EXISTS pdf_sources (
  token TEXT PRIMARY KEY, doc TEXT UNIQUE REFERENCES docs(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS pdf_chunks (
  token TEXT NOT NULL REFERENCES pdf_sources(token) ON DELETE CASCADE, offset INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY(token,offset));
CREATE TRIGGER IF NOT EXISTS remove_unfinished_pdf AFTER DELETE ON uploads BEGIN
  DELETE FROM pdf_sources WHERE token=OLD.token AND doc IS NULL;
END;
CREATE TABLE IF NOT EXISTS image_uploads (token TEXT PRIMARY KEY REFERENCES uploads(token) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS doc_images (
  doc TEXT NOT NULL REFERENCES docs(id) ON DELETE CASCADE, ref TEXT NOT NULL, mime TEXT NOT NULL,
  size INTEGER NOT NULL, digest TEXT NOT NULL, updatedAt TEXT NOT NULL, data BLOB NOT NULL, PRIMARY KEY(doc,ref));
CREATE TABLE IF NOT EXISTS prefs (id INTEGER PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS annotation_groups (id TEXT PRIMARY KEY, label TEXT NOT NULL, color TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS shelf_info (
  doc TEXT PRIMARY KEY REFERENCES docs(id) ON DELETE CASCADE, data TEXT NOT NULL);
`;

function transaction(db,work, mode = 'IMMEDIATE') {
  db.exec('BEGIN ' + mode);
  try {
    const value = work();
    db.exec('COMMIT');
    return value;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function string(value, max, label, required = false) {
  if (value == null && !required) return '';
  if (typeof value !== 'string' || value.length > max || (required && !value.trim()))
    fail(label + '为空或超出长度限制（' + max + ' 字符）。');
  return value;
}
function integer(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) fail(label + '无效。');
  return value;
}
const pageNumber = n => integer(n ?? 1,1,Number.MAX_SAFE_INTEGER,'页码');
function key(value) {
  if (typeof value !== 'string' || !/^[\w-]{1,96}$/.test(value)) fail('标识无效。');
  return value;
}
function normalizedDate(value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) fail('备份时间无效。');
  return new Date(value).toISOString();
}
function fileInfo(filename, title) {
  const name = path.win32.basename(string(filename,1024,'文件名',true)).trim();
  if (!name || name.includes('\0')) fail('文件名无效。');
  const ext = path.extname(name).toLowerCase();
  const kind = {'.pdf':'pdf','.md':'markdown','.markdown':'markdown','.txt':'text'}[ext];
  if (!kind) fail('可导入 PDF、Markdown 或 UTF-8 文本。');
  return {filename:name,kind,title:string(title,32000,'标题').trim() || path.basename(name,ext) || name};
}
function fileSize(kind,size) {
  return kind === 'pdf' ? integer(size,1,Number.MAX_SAFE_INTEGER,'PDF 文件大小') :
    integer(size,1,textLimit,'文本文件大小（最大 100 MiB）');
}
function decode(base64, limit) {
  if (typeof base64 !== 'string' || !base64.length || base64.length > 4 * Math.ceil(limit / 3) ||
      base64.length % 4 || /[^A-Za-z0-9+/=]/.test(base64)) fail('文件编码或大小无效。');
  const bytes = Buffer.from(base64,'base64');
  if (!bytes.length || bytes.length > limit || bytes.toString('base64') !== base64) fail('文件编码无效。');
  return bytes;
}
function verifyPdfHeader(bytes) {
  if (bytes.subarray(0,1024).indexOf('%PDF-') < 0) fail('文件缺少 PDF 文件头。');
}
function inspectFile(info, bytes) {
  fileSize(info.kind,bytes.length);
  if (info.kind === 'pdf') {
    verifyPdfHeader(bytes);
  } else {
    if (bytes.includes(0)) fail('文本文件需使用 UTF-8 编码。');
    try { new TextDecoder('utf-8',{fatal:true}).decode(bytes); }
    catch { fail('文本文件需使用 UTF-8 编码。'); }
  }
  return createHash('sha256').update(bytes).digest('hex');
}

const summarySelect = `SELECT d.*,
  (SELECT data FROM shelf_info WHERE doc=d.id) AS shelfInfo,
  (SELECT COUNT(*) FROM assets WHERE doc=d.id) AS assetCount,
  (SELECT COUNT(*) FROM turns WHERE doc=d.id) AS turnCount,
  (SELECT COUNT(*) FROM pages WHERE doc=d.id) AS indexedPageCount FROM docs d`;
const summary = ({shelfInfo,...row}) => ({...row,progress:JSON.parse(row.progress),...(shelfInfo && {shelfInfo:JSON.parse(shelfInfo)})});
// Keep document organization out of both the bounded global preferences and
// the reading timestamp. Starring an older paper must not change "continue".
function setShelfInfo(db,{id,info},restoring=false) {
  const current=docRow(db,id).shelfInfo;
  if (!info || typeof info!=='object' || Array.isArray(info)) fail('无效的书库设置。');
  const updatedAt=restoring ? normalizedDate(info.updatedAt,now()) : now();
  if (restoring && current && current.updatedAt>=updatedAt) return current;
  const {favorite=false,status='auto',folder='',tags=[]}={...current,...info};
  if (typeof favorite!=='boolean') fail('收藏状态无效。');
  if (!['auto','unread','reading','read'].includes(status)) fail('阅读状态无效。');
  const normalized=ensureFolder(db,folder,restoring);
  const value={favorite,status,folder:normalized,tags:assetTags.normalizeTags(tags),updatedAt};
  db.prepare('INSERT INTO shelf_info(doc,data) VALUES (?,?) ON CONFLICT(doc) DO UPDATE SET data=excluded.data')
    .run(id,JSON.stringify(value));
  return value;
}
function moveDocuments(db,{ids,folder}) {
  if (!Array.isArray(ids) || !ids.length) fail('请选择要移动的文档。');
  const target=requireFolder(db,folder);
  for (const id of new Set(ids)) setShelfInfo(db,{id,info:{folder:target}});
  return {ok:true};
}
const parsedRows = rows => rows.map(row => JSON.parse(row.data));
function docRow(db,id) {
  const row = db.prepare(summarySelect + ' WHERE d.id=?').get(key(id));
  if (!row) fail('书库中找不到该论文。');
  return summary(row);
}
function state(db,id) {
  const doc = docRow(db,id);
  doc.groups=getGroups(db);
  const images=imageRows(db,id);
  if (doc.kind === 'markdown' || images.length) doc.images=images;
  doc.assets = parsedRows(db.prepare('SELECT data FROM assets WHERE doc=? ORDER BY rowid').all(id));
  const threads = db.prepare('SELECT id,title,createdAt FROM threads WHERE doc=? ORDER BY rowid').all(id);
  const byId = new Map(threads.map(t => [t.id,{...t,turns:[]}]));
  for (const row of db.prepare('SELECT thread,data FROM turns WHERE doc=? ORDER BY rowid').all(id))
    byId.get(row.thread).turns.push(JSON.parse(row.data));
  doc.threads = [...byId.values()];
  return doc;
}
function touch(db,id) { db.prepare('UPDATE docs SET updatedAt=? WHERE id=?').run(now(),id); }
function insertDocument(db, info, size, id, folder) {
  const date = now();
  const inserted=db.prepare(`INSERT OR IGNORE INTO docs (id,title,filename,kind,size,createdAt,updatedAt,progress)
    VALUES (?,?,?,?,?,?,?,?)`).run(id,info.title,info.filename,info.kind,size,date,date,'{"page":1}').changes;
  if (inserted && folder!=null && folder!=='') setShelfInfo(db,{id,info:{folder:requireFolder(db,folder)}});
  return inserted;
}
function insertOriginal(db, info, bytes, id, folder) {
  if (!insertDocument(db,info,bytes.length,id,folder)) return;
  if (info.kind === 'pdf' && bytes.length > chunkLimit) {
    const token=randomUUID();
    db.prepare('INSERT INTO pdf_sources VALUES (?,?)').run(token,id);
    const put=db.prepare('INSERT INTO pdf_chunks VALUES (?,?,?)');
    for (let offset=0;offset<bytes.length;offset+=chunkLimit) put.run(token,offset,bytes.subarray(offset,offset+chunkLimit));
  } else db.prepare('INSERT INTO originals VALUES (?,?)').run(id,bytes);
}
function importBytes(db, params, bytes, expectedId) {
  const info = fileInfo(params.filename,params.title);
  const id = inspectFile(info,bytes);
  if (expectedId !== undefined && id !== key(expectedId)) fail('备份原件校验未通过。');
  insertOriginal(db,info,bytes,id,params.folder);
  return state(db,id);
}
function normalizedProgress(old,value) {
  const next = {...old,page:pageNumber(value.page ?? old.page)};
  if (value.pageCount != null) next.pageCount = pageNumber(value.pageCount);
  if (value.zoom != null) {
    if (value.zoom === 'fit' || value.zoom === 'width' || value.zoom === 'fit-width') next.zoom = value.zoom;
    else if (Number.isFinite(value.zoom) && value.zoom >= 0.1 && value.zoom <= 1000) next.zoom = value.zoom;
    else fail('缩放比例无效。');
  }
  if (value.position != null) {
    const {x,y,inset,char,lineOffset}=value.position;
    const valid=n=>Number.isFinite(n) && n>=0 && n<=1;
    if (!valid(x) || !valid(y) || (inset!=null && !valid(inset))) fail('阅读位置无效。');
    next.position={x,y};
    if (inset!=null) next.position.inset=inset;
    if (char!=null) {
      next.position.char=integer(char,0,200000000,'阅读字符位置');
      if (!Number.isFinite(lineOffset) || Math.abs(lineOffset)>100) fail('阅读行位置无效。');
      next.position.lineOffset=lineOffset;
    }
  } else if (next.page!==old.page || Object.hasOwn(value,'position')) delete next.position;
  if (next.pageCount && next.page > next.pageCount) fail('页码超过文档范围。');
  return next;
}
function normalizedAnchor(value) {
  const anchor = {};
  if (value == null) return anchor;
  if (typeof value !== 'object' || Array.isArray(value)) fail('标记位置无效。');
  for (const name of ['start','end'])
    if (value[name] != null) anchor[name] = integer(value[name],0,200000000,'选文位置');
  if (anchor.end != null && anchor.start > anchor.end) fail('选文结束位置早于开始位置。');
  if (value.rects != null) {
    if (!Array.isArray(value.rects) || value.rects.length > 3000) fail('标记范围过大。');
    anchor.rects = value.rects.map(rect => Object.fromEntries(['x','y','width','height'].map(name => {
      const n = rect?.[name];
      if (!Number.isFinite(n) || n < 0 || n > 1.00001) fail('标记坐标无效。');
      return [name,Math.min(n,1)];
    })));
  }
  return anchor;
}
function normalizedGroup(groupIds,group = 'evidence') {
  if (!groupIds.has(group)) fail('请选择有效的批注分类。');
  return group;
}
function normalizedTextboxSize(size) {
  const {min,max,step}=assetTags.textboxFont;
  if (!Number.isFinite(size) || size<min || size>max || !Number.isInteger(size/step)) fail('文本框字号应为 '+min+' 至 '+max+' pt，以 '+step+' pt 为单位。');
  return size;
}
function normalizedLineWidth(width) {
  const {min,max}=assetTags.inkPen;
  if (!Number.isFinite(width) || width<min || width>max) fail('画笔线宽应为 '+min+' 至 '+max+' pt。');
  return width;
}
function inkStrokes(strokes) {
  if (!Array.isArray(strokes) || !strokes.length) fail('请至少画一笔。');
  let count=0;
  for (const stroke of strokes) {
    if (!Array.isArray(stroke) || !stroke.length) fail('每笔墨迹至少需要一个点。');
    count+=stroke.length;
    if (count>assetTags.inkPen.maxPoints) fail('这条墨迹包含的点过多，请分开保存。');
    for (const point of stroke) {
      if (!Array.isArray(point) || point.length!==2 ||
          ![point[0],point[1]].every(n=>Number.isFinite(n) && n>=0 && n<=1)) fail('墨迹坐标应在页面内。');
    }
  }
  return strokes;
}
function normalizeAsset(groupIds,raw,previous,restoring = false) {
  if (!raw || typeof raw !== 'object') fail('缺少笔记内容。');
  const v = {...previous,...raw};
  if (!['annotation','bookmark','note','qa'].includes(v.type)) fail('未知的笔记类型。');
  const group = normalizedGroup(groupIds,v.group ?? 'evidence');
  const item = {id:key(v.id ?? randomUUID()),type:v.type,group,page:pageNumber(v.page),
    quote:string(v.quote,120000,'摘录'),text:string(v.text,120000,'笔记'),anchor:normalizedAnchor(v.anchor)};
  if (v.color!=null) item.color=assetTags.normalizeColor(v.color);
  if (v.noteKind==='ink') {
    if (v.type!=='note') fail('墨迹应保存为笔记。');
    item.noteKind='ink';
    item.strokes=inkStrokes(v.strokes);
    item.lineWidth=normalizedLineWidth(v.lineWidth ?? assetTags.inkPen.defaultWidth);
    if (v.inkPageSize!=null) {
      const {width,height}=v.inkPageSize;
      if (![width,height].every(n=>Number.isFinite(n) && n>0 && n<=1e9)) fail('画布尺寸无效。');
      item.inkPageSize={width,height};
    }
  } else if (v.noteKind!=null || v.placement!=null) {
    if (v.type!=='note' || !['sticky','textbox'].includes(v.noteKind) || !v.placement) fail('请选择笔记类型和页内位置。');
    const {x,y,width=.30,height=.12}=v.placement;
    if (![x,y].every(n=>Number.isFinite(n) && n>=0 && n<=1)) fail('笔记位置超出页面。');
    item.noteKind=v.noteKind;
    if (v.noteKind==='textbox') {
      if (![width,height].every(n=>Number.isFinite(n) && n>0 && n<=1)) fail('文本框尺寸无效。');
      item.fontSize=normalizedTextboxSize(v.fontSize ?? assetTags.textboxFont.defaultSize);
      item.placement={x:Math.min(x,1-width),y:Math.min(y,1-height),width,height};
    } else item.placement={x,y};
  }
  if (v.tags != null) {
    const tags=assetTags.normalizeTags(v.tags);
    if (tags.length) item.tags=tags;
  }
  if (item.type === 'annotation' && v.style != null) {
    if (!annotationStyles.has(v.style)) fail('未知的批注样式。');
    item.style = v.style;
  }
  for (const k of ['question','answer']) if (v[k] != null) item[k] = string(v[k],120000,'问答');
  if (v.captures?.length) {
    if (item.type!=='qa') fail('只有收藏问答能附带该轮截图。');
    item.captures=captureList(v.captures).map(captureMeta);
  }
  if (item.type!=='bookmark' && item.noteKind!=='ink' && ![item.quote,item.text,item.answer].some(x=>x?.trim())) fail('请先选择原文或填写笔记。');
  const stamp = now();
  item.createdAt = restoring ? normalizedDate(raw.createdAt,stamp) : previous?.createdAt ?? stamp;
  item.updatedAt = restoring ? normalizedDate(raw.updatedAt,item.createdAt) : stamp;
  return item;
}
function normalizeThread(raw,restoring = false) {
  return {id:key(raw.id ?? randomUUID()),title:string(raw.title,512,'会话名称').trim() || '阅读问答',
    createdAt:restoring ? normalizedDate(raw.createdAt,now()) : now()};
}
function normalizeTurn(raw,restoring = false) {
  if (!raw || typeof raw !== 'object') fail('缺少问答。');
  if (raw.evidencePages && (!Array.isArray(raw.evidencePages) || raw.evidencePages.length>16)) fail('问答来源页码无效。');
  return {id:key(raw.id ?? randomUUID()),page:pageNumber(raw.page),quote:string(raw.quote,120000,'选文'),
    question:string(raw.question,24000,'问题',true),answer:string(raw.answer,120000,'回答',true),
    ...(raw.captures?.length ? {captures:captureList(raw.captures).map(captureMeta)} : {}),
    ...(raw.evidencePages ? {evidencePages:raw.evidencePages.map(pageNumber)} : {}),
    createdAt:restoring ? normalizedDate(raw.createdAt,now()) : now()};
}
const assetWrite = 'INSERT INTO assets VALUES (?,?,?) ON CONFLICT(doc,id) DO UPDATE SET data=excluded.data';
function readPages(db,{id,page,limit = 1,query = ''}) {
  docRow(db,id);
  const needle = string(query,4000,'检索词').trim();
  return db.prepare(`SELECT page,text FROM pages WHERE doc=? AND page>=?
    AND instr(lower(text), lower(?)) > 0 ORDER BY page LIMIT ?`).all(id,pageNumber(page),needle,integer(limit,1,500,'返回页数'));
}
function savePages(db,id,pages,maxBatch = 200) {
  if (!Array.isArray(pages) || pages.length > maxBatch) fail('每批索引页数过多。');
  const put = db.prepare('INSERT INTO pages VALUES (?,?,?) ON CONFLICT(doc,page) DO UPDATE SET text=excluded.text');
  for (const p of pages) put.run(id,pageNumber(p.page),string(p.text,600000,'页内文字'));
  return {indexed:pages.length};
}
function snapshot(db,{id,includeFile = true,includePages = true,includeImages = true}) {
  const document = state(db,id);
  const pages = includePages ? db.prepare('SELECT page,text FROM pages WHERE doc=? ORDER BY page').all(id) : [];
  const file = {};
  if (includeFile) file.base64 = originalBytes(db,document).toString('base64');
  const backup = {format:'paper-reader-backup',version:1,document,pages,file};
  if (document.images?.length) {
    backup.images = includeImages ? db.prepare('SELECT ref,mime,size,digest,updatedAt,data FROM doc_images WHERE doc=? ORDER BY ref').all(id)
      .map(({data,...meta}) => ({...meta,base64:Buffer.from(data).toString('base64')})) : document.images;
  }
  return backup;
}
function restore(db,{backup}) {
  if (backup?.format !== 'paper-reader-backup' || backup.version !== 1 || !backup.document) fail('不是支持的论文阅读器备份。');
  const doc = backup.document;
  const id = key(doc.id);
  const existing = db.prepare('SELECT createdAt,updatedAt,progress FROM docs WHERE id=?').get(id);
  if (backup.file?.base64 != null) {
    const info = fileInfo(doc.filename,doc.title);
    const bytes = decode(backup.file.base64,info.kind === 'pdf' ? Number.MAX_SAFE_INTEGER : textLimit);
    if (inspectFile(info,bytes) !== id || doc.size !== bytes.length || info.kind !== doc.kind) fail('备份原件校验未通过。');
    insertOriginal(db,info,bytes,id);
  } else if (!existing) fail('此备份未包含原件，请先导入与备份匹配的原论文。');
  const original = docRow(db,id);
  if (original.size !== doc.size || original.kind !== doc.kind) fail('原件与备份不匹配。');
  const date = normalizedDate(doc.updatedAt,now());
  // A chunked restore imports the original first. Its fresh, empty reading position
  // should not override the older backup just because the import occurred today.
  const freshImport = existing?.createdAt === existing?.updatedAt && existing?.progress === '{"page":1}';
  if (!existing || freshImport || existing.updatedAt <= date) db.prepare('UPDATE docs SET title=?,progress=?,createdAt=?,updatedAt=? WHERE id=?')
    .run(string(doc.title,32000,'标题',true),JSON.stringify(normalizedProgress({},doc.progress ?? {})),normalizedDate(doc.createdAt,date),date,id);
  if (!Array.isArray(doc.assets) || !Array.isArray(doc.threads)) fail('备份缺少笔记或会话列表。');
  if (doc.shelfInfo!=null) setShelfInfo(db,{id,info:doc.shelfInfo},true);
  restoreGroups(db,doc.groups);
  const allowedGroups=groupIds(db);
  const getAsset = db.prepare('SELECT data FROM assets WHERE doc=? AND id=?');
  const putAsset = db.prepare(assetWrite);
  for (const raw of doc.assets) {
    const item = normalizeAsset(allowedGroups,raw,undefined,true);
    const prev = getAsset.get(id,item.id);
    if (!prev || JSON.parse(prev.data).updatedAt < item.updatedAt) putAsset.run(id,item.id,JSON.stringify(item));
  }
  const putThread = db.prepare('INSERT OR IGNORE INTO threads VALUES (?,?,?,?)');
  const putTurn = db.prepare('INSERT OR IGNORE INTO turns VALUES (?,?,?,?)');
  for (const raw of doc.threads) {
    const thread = normalizeThread(raw,true);
    putThread.run(id,thread.id,thread.title,thread.createdAt);
    if (!Array.isArray(raw.turns)) fail('会话数据无效。');
    for (const value of raw.turns) {
      const turn = normalizeTurn(value,true);
      putTurn.run(id,thread.id,turn.id,JSON.stringify(turn));
    }
  }
  savePages(db,id,backup.pages ?? [],Math.max(100000,doc.progress?.pageCount || 0));
  if (doc.images?.length && !Array.isArray(backup.images)) fail('备份缺少配图清单。');
  if (backup.images != null) {
    if (!Array.isArray(backup.images) || backup.images.length > 2000) fail('备份配图列表无效。');
    const entries=new Map(backup.images.map(item=>[item?.ref,item?.digest]));
    if (entries.size!==backup.images.length || (doc.images!=null && (!Array.isArray(doc.images) ||
        doc.images.length!==entries.size || doc.images.some(item=>entries.get(item?.ref)!==item?.digest))))
      fail('备份配图清单校验未通过。');
    for (const entry of backup.images) restoreImage(db,id,entry);
  }
  for(const v of [...doc.assets,...doc.threads.flatMap(t=>t.turns)]) checkCaptureRefs(db,id,v.captures);
  return state(db,id);
}

export function markdown(db,{id,threadId}) {
  const doc = state(db,id);
  const labels = {annotation:'批注',bookmark:'书签',note:'笔记',qa:'已收藏问答'};
  const groups = new Map(doc.groups.map(group=>[group.id,group]));
  const quoted = t => t.split(/\r?\n/).map(line => '> ' + line).join('\n');
  const sections = ['# ' + doc.title,'原件：' + doc.filename,'文档指纹（SHA-256）：' + doc.id];
  const figures=new Map();
  function includeFigures(captures) {
    for (const c of captures||[]) {
      if (!figures.has(c.ref)) figures.set(c.ref,'reader-image-'+(figures.size+1));
      sections.push('![第 '+c.page+' 页框选截图]['+figures.get(c.ref)+']');
    }
  }
  if (!threadId) {
    sections.push('## 阅读笔记');
    if (!doc.assets.length) sections.push('尚未保存笔记。');
    for (const a of doc.assets) {
      const label=assetTags.noteKindLabels[a.noteKind] || labels[a.type];
      sections.push(['### 第 ' + a.page + ' 页',label,groups.get(a.group)?.label.replace(/[\\`*_{}\[\]<>#~|]/g,'\\$&'),annotationStyles.get(a.style)].filter(Boolean).join(' · '));
      if (a.tags?.length) sections.push('标签　'+a.tags.map(t=>'#'+t.replace(/[\\*_<>[\]\x60~]/g,'\\$&')).join('　'));
      if (a.quote) sections.push(quoted(a.quote));
      if (a.noteKind==='ink') sections.push('![第 '+a.page+' 页自由画线](data:image/png;base64,'+inkPng(a,groups.get(a.group)?.color).toString('base64')+')');
      includeFigures(a.captures);
      if (a.question) sections.push('**提问**\n\n' + a.question);
      if (a.answer) sections.push('**回答**\n\n' + a.answer);
      if (a.text && a.text !== a.answer) sections.push(a.text);
    }
  }
  const threads = threadId ? doc.threads.filter(t => t.id === key(threadId)) : doc.threads;
  if (threadId && !threads.length) fail('找不到这段会话。');
  for (const t of threads) {
    sections.push('## 会话 · ' + t.title);
    for (const turn of t.turns) {
      sections.push('### 第 ' + turn.page + ' 页 · ' + turn.createdAt);
      if (turn.quote) sections.push(quoted(turn.quote));
      includeFigures(turn.captures);
      sections.push('**提问**\n\n' + turn.question,'**回答**\n\n' + turn.answer);
    }
  }
  for (const [ref,label] of figures) {
    const {data,mime}=db.prepare('SELECT data,mime FROM doc_images WHERE doc=? AND ref=?').get(id,ref);
    sections.push('['+label+']: data:'+mime+';base64,'+Buffer.from(data).toString('base64'));
  }
  const name = doc.title.replace(/[<>:"/\\|?*\x00-\x1F]/g,'_').slice(0,120);
  return {filename:(name || '论文') + (threadId ? '-会话' : '-阅读笔记') + '.md',text:sections.join('\n\n')+'\n'};
}

function originalBytes(db,doc,offset=0,length=doc.size) {
  const end=offset+Math.min(length,doc.size-offset);
  if (offset===end) return Buffer.alloc(0);
  const source=db.prepare('SELECT token FROM pdf_sources WHERE doc=?').get(doc.id);
  if (!source) {
    const {part}=db.prepare('SELECT substr(data,?,?) AS part FROM originals WHERE id=?').get(offset+1,end-offset,doc.id);
    return Buffer.from(part.buffer,part.byteOffset,part.byteLength);
  }
  const rows=db.prepare(`SELECT offset,data FROM pdf_chunks WHERE token=?
    AND offset >= (SELECT MAX(offset) FROM pdf_chunks WHERE token=? AND offset<=?)
    AND offset < ? ORDER BY offset`).iterate(source.token,source.token,offset,end);
  const bytes=Buffer.allocUnsafe(end-offset);
  let cursor=offset;
  for (const row of rows) {
    if (row.offset>cursor) break;
    const part=row.data.subarray(cursor-row.offset,end-row.offset);
    bytes.set(part,cursor-offset);
    cursor+=part.length;
  }
  if (cursor!==end) fail('论文原件的数据块不完整。');
  return bytes;
}
function readRange(db,{id,offset = 0,length = 512 * 1024}) {
  const doc=db.prepare('SELECT id,size FROM docs WHERE id=?').get(key(id));
  if (!doc) fail('书库中找不到该论文。');
  integer(offset,0,doc.size,'读取起点');
  integer(length,1,chunkLimit,'每次读取大小（最大 2 MiB）');
  return {base64:originalBytes(db,doc,offset,length).toString('base64'),size:doc.size};
}
function beginImport(db,{filename,title,size}) {
  const info = fileInfo(filename,title);
  fileSize(info.kind,size);
  const token = randomUUID();
  const time = Date.now();
  db.prepare('DELETE FROM uploads WHERE touched<?').run(time - 24*60*60*1000);
  db.prepare('INSERT INTO uploads VALUES (?,?,?,?,0,?)').run(token,info.filename,info.title,size,time);
  if (info.kind==='pdf') db.prepare('INSERT INTO pdf_sources VALUES (?,NULL)').run(token);
  return {token};
}
function getUpload(db,token) {
  const upload = db.prepare('SELECT * FROM uploads WHERE token=?').get(key(token));
  if (!upload) fail('上传已过期，请重新选择文件。');
  return upload;
}
function appendChunk(db,{token,offset},bytes) {
  const upload = getUpload(db,token);
  const pdf=!!db.prepare('SELECT 1 FROM pdf_sources WHERE token=? AND doc IS NULL').get(token);
  const table=pdf?'pdf_chunks':'chunks';
  integer(offset,0,upload.size-1,'上传起点');
  if (offset < upload.offset) {
    const old = db.prepare('SELECT data FROM '+table+' WHERE token=? AND offset=?').get(token,offset);
    if (old && bytes.equals(old.data)) return pdf;
  }
  if (offset !== upload.offset || offset + bytes.length > upload.size) fail('数据块顺序或长度不正确。');
  db.prepare('INSERT INTO '+table+' VALUES (?,?,?)').run(token,offset,bytes);
  db.prepare('UPDATE uploads SET offset=?,touched=? WHERE token=?').run(offset+bytes.length,Date.now(),token);
  return pdf;
}
// Each RPC opens a fresh connection. The cache skips a second pass after ordinary uploads.
// Another host process or a restart can always reconstruct the hash from committed chunks.
const pdfDigests=new Map();
function newDigest() {return {offset:0,hash:createHash('sha256'),header:Buffer.alloc(1024)};}
function addDigestPart(digest,bytes) {
  if (digest.offset<1024) digest.header.set(bytes.subarray(0,1024-digest.offset),digest.offset);
  digest.hash.update(bytes);
  digest.offset+=bytes.length;
}
function rememberPart(token,offset,bytes) {
  if (!pdfDigests.has(token) && offset===0) {
    if (pdfDigests.size>=64) pdfDigests.delete(pdfDigests.keys().next().value);
    pdfDigests.set(token,newDigest());
  }
  const digest=pdfDigests.get(token);
  if (digest?.offset===offset) addDigestPart(digest,bytes);
}
function uploadedPdfId(db,upload) {
  let digest=pdfDigests.get(upload.token);
  if (digest?.offset!==upload.size) {
    digest=newDigest();
    for (const row of db.prepare('SELECT offset,data FROM pdf_chunks WHERE token=? ORDER BY offset').iterate(upload.token)) {
      if (row.offset!==digest.offset) fail('论文原件的数据块不完整。');
      addDigestPart(digest,row.data);
    }
    if (digest.offset!==upload.size) fail('上传未完成。');
  }
  verifyPdfHeader(digest.header.subarray(0,Math.min(1024,upload.size)));
  return digest.hash.copy().digest('hex');
}
function uploadBytes(db,upload) {
  if (upload.offset !== upload.size) fail('上传未完成。');
  const bytes = Buffer.allocUnsafe(upload.size);
  for (const row of db.prepare('SELECT offset,data FROM chunks WHERE token=? ORDER BY offset').iterate(upload.token))
    bytes.set(row.data,row.offset);
  return bytes;
}
function finishImport(db,{token,expectedId,backup,folder}) {
  const upload = getUpload(db,token);
  if (db.prepare('SELECT 1 FROM image_uploads WHERE token=?').get(token)) fail('配图需要通过图片入口保存。');
  if (backup != null && (!expectedId || backup.document?.id !== expectedId || backup.file?.base64 != null))
    fail('备份元数据与原件标识不一致。');
  if (upload.offset!==upload.size) fail('上传未完成。');
  if (backup!=null) folder=undefined;
  let id;
  if (db.prepare('SELECT 1 FROM pdf_sources WHERE token=? AND doc IS NULL').get(token)) {
    id=uploadedPdfId(db,upload);
    if (expectedId!==undefined && id!==key(expectedId)) fail('备份原件校验未通过。');
    const info=fileInfo(upload.filename,upload.title);
    if (insertDocument(db,info,upload.size,id,folder)) db.prepare('UPDATE pdf_sources SET doc=? WHERE token=?').run(id,token);
  } else {
    // Text and uploads started by an older reader have the original bounded staging format.
    id=importBytes(db,{...upload,folder},uploadBytes(db,upload),expectedId).id;
  }
  db.prepare('DELETE FROM uploads WHERE token=?').run(token);
  // Both the original and its annotations commit together when importing a backup.
  return backup == null ? state(db,id) : restore(db,{backup});
}

function imageRows(db,id) {
  return db.prepare('SELECT ref,mime,size,digest,updatedAt FROM doc_images WHERE doc=? ORDER BY ref').all(id);
}
function imageType(bytes) {
  const prefix = bytes.subarray(0,16);
  if (prefix.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
  if (prefix[0]===255 && prefix[1]===216 && prefix[2]===255) return 'image/jpeg';
  if (/^GIF8[79]a/.test(prefix.toString('latin1'))) return 'image/gif';
  if (prefix.toString('ascii',0,4)==='RIFF' && prefix.toString('ascii',8,12)==='WEBP') return 'image/webp';
  if (prefix.toString('ascii',4,8)==='ftyp' && ['avif','avis'].includes(prefix.toString('ascii',8,12))) return 'image/avif';
  fail('配图格式不支持，可选择 PNG、JPEG、GIF、WebP 或 AVIF 图片。');
}
function imageRef(value) {
  const ref=string(value,8192,'配图引用',true);
  if (/[\x00-\x1F]/.test(ref)) fail('配图引用无效。');
  // This is an opaque document reference, never an OS path or a server-side fetch target.
  return ref;
}
function beginImage(db,{size}) {
  integer(size,1,imageLimit,'单张配图大小（最大 12 MiB）');
  const upload=beginImport(db,{filename:'image.txt',size});
  db.prepare('INSERT INTO image_uploads VALUES (?)').run(upload.token);
  return upload;
}
function consumeImageUpload(db,token) {
  const upload=getUpload(db,token);
  if (!db.prepare('SELECT 1 FROM image_uploads WHERE token=?').get(token)) fail('配图上传标识无效。');
  const bytes=uploadBytes(db,upload);
  db.prepare('DELETE FROM uploads WHERE token=?').run(token);
  return bytes;
}
function writeImage(db,id,ref,bytes,{digest,size,updatedAt}={}) {
  if (docRow(db,id).kind!=='markdown' && !isCaptureRef(ref)) fail('只有 Markdown 文档可关联配图。');
  integer(bytes.length,1,imageLimit,'单张配图大小');
  const mime=imageType(bytes), hash=createHash('sha256').update(bytes).digest('hex');
  if (isCaptureRef(ref) && (ref!=='paper-capture:'+hash || !['image/png','image/jpeg'].includes(mime) || bytes.length>1024*1024))
    fail('备份截图校验未通过。');
  if (digest!=null && (digest!==hash || size!==bytes.length)) fail('备份配图校验未通过。');
  const previous=db.prepare('SELECT digest,updatedAt FROM doc_images WHERE doc=? AND ref=?').get(id,ref);
  if (isCaptureRef(ref) && previous?.digest===hash) return;
  const stamp=normalizedDate(updatedAt,now());
  if (updatedAt!=null && previous && previous.updatedAt>stamp) return;
  const usage=db.prepare('SELECT COALESCE(SUM(size),0) AS total,COUNT(*) AS n FROM doc_images WHERE doc=? AND ref<>?').get(id,ref);
  if (usage.total+bytes.length>documentImagesLimit || usage.n>=2000) fail('本篇配图总量已达上限（48 MiB，最多 2000 张）。');
  db.prepare('INSERT INTO doc_images VALUES (?,?,?,?,?,?,?) ON CONFLICT(doc,ref) DO UPDATE SET mime=excluded.mime,size=excluded.size,digest=excluded.digest,updatedAt=excluded.updatedAt,data=excluded.data')
    .run(id,ref,mime,bytes.length,hash,stamp,bytes);
  return {ref,mime,size:bytes.length,digest:hash,updatedAt:stamp};
}
function restoreImage(db,id,entry) {
  const ref=imageRef(entry?.ref);
  if (typeof entry.digest!=='string' || !/^[a-f0-9]{64}$/.test(entry.digest)) fail('备份配图指纹无效。');
  const raw=entry.base64!=null ? decode(entry.base64,imageLimit) : entry.token ? consumeImageUpload(db,entry.token) : null;
  if (!raw) {
    if (db.prepare('SELECT digest FROM doc_images WHERE doc=? AND ref=?').get(id,ref)?.digest!==entry.digest)
      fail('备份缺少配图数据。');
    return;
  }
  writeImage(db,id,ref,raw,entry);
}
function readImage(db,{id,ref,offset=0,length=512*1024}) {
  key(id); imageRef(ref);
  integer(offset,0,imageLimit,'读取图片起点'); integer(length,1,chunkLimit,'每次读取配图大小');
  const row=db.prepare('SELECT mime,size,digest,substr(data,?,?) AS bytes FROM doc_images WHERE doc=? AND ref=?')
    .get(offset+1,length,id,ref);
  if (!row) fail('此配图尚未关联。');
  return {mime:row.mime,size:row.size,digest:row.digest,base64:Buffer.from(row.bytes).toString('base64')};
}
function checkCaptureRefs(db,id,captures) {
  for(const value of captureList(captures)) {
    const c=captureMeta(value);
    const stored=db.prepare('SELECT mime,size,digest FROM doc_images WHERE doc=? AND ref=?').get(id,c.ref);
    if (stored?.digest!==c.digest || stored.size!==c.size || stored.mime!==c.mimeType) fail('找不到这张截图的原件。');
  }
}
function prepareCaptures(db,{id,captures}) {
  const doc=docRow(db,id);
  const result=captureList(captures).map(c=>{
    if (doc.progress.pageCount && c?.page>doc.progress.pageCount) fail('截图页码超过论文页数。');
    if (c?.data!=null) return captureFromBase64(c);
    if (!isCaptureRef(c?.ref)) fail('请选择当前论文中的截图。');
    const row=db.prepare('SELECT data,mime FROM doc_images WHERE doc=? AND ref=?').get(id,c.ref);
    if (!row || c.mimeType!==row.mime) fail('找不到当前论文的截图。');
    const anchor=db.prepare(`SELECT 1 FROM (
      SELECT data FROM turns WHERE doc=? UNION ALL SELECT data FROM assets WHERE doc=?
    ) record, json_each(record.data,'$.captures') c
    WHERE json_extract(c.value,'$.ref')=? AND json_extract(c.value,'$.page')=? LIMIT 1`).get(id,id,c.ref,c.page);
    if(!anchor) fail('找不到该页原有的截图。');
    return captureFromBytes(c,Buffer.from(row.data));
  });
  if (result.length) {
    const existing=imageRows(db,id);
    const refs=new Map(existing.map(x=>[x.ref,x.size]));
    for (const {meta} of result) refs.set(meta.ref,meta.size);
    if (refs.size>2000 || [...refs.values()].reduce((a,b)=>a+b,0)>documentImagesLimit)
      fail('本篇论文的图片存储已满，请移除不再需要的截图后提问。');
  }
  return result;
}
function removeUnreferencedCaptures(db,id) {
  db.prepare(`DELETE FROM doc_images AS im WHERE doc=? AND ref LIKE 'paper-capture:%'
    AND NOT EXISTS (SELECT 1 FROM turns t,json_each(t.data,'$.captures') c WHERE t.doc=im.doc AND json_extract(c.value,'$.ref')=im.ref)
    AND NOT EXISTS (SELECT 1 FROM assets a,json_each(a.data,'$.captures') c WHERE a.doc=im.doc AND json_extract(c.value,'$.ref')=im.ref)`).run(id);
}
// The UI retains only inverse changes for this reading session. A fingerprint
// covers the document, key, and every saved field except the edit clock, which
// advances on each replay. Check it inside the same transaction as the write.
function assetRevision(id,assetId,value) {
  return createHash('sha256').update(JSON.stringify([id,assetId,value && {...value,updatedAt:undefined}])).digest('hex');
}
function assetChange(id,before,after,images=[]) {
  const asset=after || before;
  return {asset:after,change:{
    assetId:asset.id,page:asset.page,expected:assetRevision(id,asset.id,after),restore:before,images
  }};
}
function checkAssetTime(before,ifUpdatedAt) {
  if (ifUpdatedAt!==undefined && before?.updatedAt!==ifUpdatedAt)
    fail('这条记录已在别处更改，请重新打开论文后再试。');
}
function captureCopies(db,id,item,next) {
  if (!item?.captures?.some(c=>!next?.captures?.some(n=>n.ref===c.ref))) return [];
  // A saved answer may be the last owner of a screenshot after the original
  // chat is removed. Copy the bytes before cascading image cleanup.
  return item.captures.map(c=>readImage(db,{id,ref:c.ref,length:c.size}).base64);
}
function restoreAssetState(db,{id,assetId,expected,restore,images=[]}) {
  docRow(db,id);
  const row=db.prepare('SELECT data FROM assets WHERE doc=? AND id=?').get(id,key(assetId));
  const before=row ? JSON.parse(row.data) : null;
  if (assetRevision(id,assetId,before)!==expected)
    fail('这条记录已在别处更改，已保留最新版本。');
  if (restore===null && before) return removeAsset(db,{id,assetId,history:true});
  if (!restore || restore.id!==assetId || !Array.isArray(images)) fail('无效的批注撤销记录。');
  const item=normalizeAsset(groupIds(db),restore,undefined,true);
  item.updatedAt=now();
  if (images.length && images.length!==item.captures?.length) fail('撤销记录中的截图数量不匹配。');
  const copies=captureCopies(db,id,before,item);
  for (const [i,data] of images.entries()) {
    const c=item.captures[i], {bytes}=captureFromBase64({...c,data});
    writeImage(db,id,c.ref,bytes,c);
  }
  checkCaptureRefs(db,id,item.captures);
  db.prepare(assetWrite).run(id,item.id,JSON.stringify(item));
  if(before?.captures?.length) removeUnreferencedCaptures(db,id);
  touch(db,id);
  return assetChange(id,before,item,copies);
}
function removeAsset(db,{id,assetId,history=false,ifUpdatedAt}) {
  docRow(db,id);
  const row=db.prepare('SELECT data FROM assets WHERE doc=? AND id=?').get(id,key(assetId));
  const before=row ? JSON.parse(row.data) : null;
  checkAssetTime(before,ifUpdatedAt);
  if (history && !before) fail('这条记录已经被删除。');
  const images=history ? captureCopies(db,id,before) : [];
  db.prepare('DELETE FROM assets WHERE doc=? AND id=?').run(id,assetId);
  removeUnreferencedCaptures(db,id);
  touch(db,id);
  return history ? assetChange(id,before,null,images) : {ok:true};
}
function writeAsset(db,{id,asset,requireExisting=false,createOnly=false,defaultPrefs,history=false,ifUpdatedAt}) {
  docRow(db,id);
  const row = asset?.id && db.prepare('SELECT data FROM assets WHERE doc=? AND id=?').get(id,key(asset.id));
  if (requireExisting && !row) fail('这条记录已经被删除。');
  const before=row ? JSON.parse(row.data) : null;
  if (createOnly && row) return history ? {asset:before,change:null} : before;
  checkAssetTime(before,ifUpdatedAt);
  const item = normalizeAsset(groupIds(db),asset,before);
  const copies=history ? captureCopies(db,id,before,item) : [];
  checkCaptureRefs(db,id,item.captures);
  db.prepare(assetWrite).run(id,item.id,JSON.stringify(item));
  if (defaultPrefs!==undefined) {
    if (!defaultPrefs || typeof defaultPrefs!=='object' || Array.isArray(defaultPrefs) ||
        Object.keys(defaultPrefs).some(key=>key!=='annotationDefaults' && key!=='defaultMarkStyle')) fail('批注默认设置无效。');
    savePrefs(db,{prefs:defaultPrefs});
  }
  if(before?.captures?.length) removeUnreferencedCaptures(db,id);
  touch(db,id);
  return history ? assetChange(id,before,item,copies) : item;
}
function appendTurn(db,{id,threadId,turn}) {
  docRow(db,id);
  if (!db.prepare('SELECT 1 FROM threads WHERE doc=? AND id=?').get(id,key(threadId))) fail('找不到这段会话。');
  const value = normalizeTurn(turn);
  checkCaptureRefs(db,id,value.captures);
  const prev = db.prepare('SELECT data FROM turns WHERE doc=? AND thread=? AND id=?').get(id,threadId,value.id);
  if (prev) {
    const saved = JSON.parse(prev.data);
    if (['question','answer','page','quote'].some(k => saved[k] !== value[k]) ||
      JSON.stringify(saved.captures||[])!==JSON.stringify(value.captures||[])) fail('此消息标识已用于另一条问答。');
    return saved;
  }
  db.prepare('INSERT INTO turns VALUES (?,?,?,?)').run(id,threadId,value.id,JSON.stringify(value));
  touch(db,id);
  return value;
}
function getPrefs(db) {
  return JSON.parse(db.prepare('SELECT data FROM prefs WHERE id=1').get()?.data ?? '{}');
}
function mergeAnnotationDefaults(current,changes,groupIds) {
  if (!changes || typeof changes!=='object' || Array.isArray(changes)) fail('批注默认设置无效。');
  const result={...current};
  for (const [scope,value] of Object.entries(changes)) {
    if (!annotationScopes.has(scope)) fail('未知的默认批注类型。');
    if (value===null) {delete result[scope];continue;}
    if (!value || typeof value!=='object' || Array.isArray(value)) fail('批注默认设置无效。');
    const defaults={group:normalizedGroup(groupIds,value.group),tags:assetTags.normalizeTags(value.tags ?? [])};
    if (value.color!=null) defaults.color=assetTags.normalizeColor(value.color);
    if (value.fontSize!=null) {
      if (scope!=='textbox') fail('只有文本框可以设置默认字号。');
      defaults.fontSize=normalizedTextboxSize(value.fontSize);
    }
    if (value.lineWidth!=null) {
      if (scope!=='ink') fail('只有自由画线可以设置默认线宽。');
      defaults.lineWidth=normalizedLineWidth(value.lineWidth);
    }
    result[scope]=defaults;
  }
  return result;
}
function savePrefs(db,{prefs}) {
  if (prefs == null || Array.isArray(prefs) || typeof prefs !== 'object') fail('偏好设置无效。');
  const current=getPrefs(db), next={...current,...prefs};
  if (Object.hasOwn(prefs,'annotationDefaults')) {
    next.annotationDefaults=mergeAnnotationDefaults(current.annotationDefaults,prefs.annotationDefaults,groupIds(db));
    if (!Object.keys(next.annotationDefaults).length) delete next.annotationDefaults;
  }
  if (Object.hasOwn(prefs,'defaultMarkStyle')) {
    if (prefs.defaultMarkStyle===null) delete next.defaultMarkStyle;
    else if (!annotationStyles.has(prefs.defaultMarkStyle)) fail('未知的默认批注样式。');
  }
  const data = JSON.stringify(next);
  if (data.length > 32000) fail('偏好设置过长。');
  db.prepare('INSERT OR REPLACE INTO prefs VALUES (1,?)').run(data);
  return JSON.parse(data);
}
function searchAssets(db,{query = '',tag = '',group,id,limit = 100,offset = 0,preview=false}) {
  const needle=string(query,4000,'检索词').trim();
  const exactTag=assetTags.tagKey(string(tag,4000,'标签'));
  if (group!=null) normalizedGroup(groupIds(db),group);
  if (id!=null && !db.prepare('SELECT 1 FROM docs WHERE id=?').get(key(id))) fail('书库中找不到该论文。');
  return runAssetSearch(db,{query:needle,tag:exactTag,group,id,preview:preview===true,
    limit:integer(limit,1,1000,'返回条数'),offset:integer(offset,0,Number.MAX_SAFE_INTEGER,'记录起点')});
}
const readers = {
  listFolders,
  list:db => db.prepare(summarySelect + ' ORDER BY d.updatedAt DESC,d.rowid DESC').all().map(summary),
  documentInfo:(db,{id}) => docRow(db,id),
  // Internal access by document ID for reading tools. No filesystem path is accepted.
  agentOriginal(db,{id}) {
    const doc=docRow(db,id);
    return {doc,bytes:originalBytes(db,doc)};
  },
  pdfExportSource(db,{id}) {
    const doc=docRow(db,id);
    doc.groups=getGroups(db);
    if (doc.kind !== 'pdf') fail('合并笔记导出需要 PDF 原件。');
    doc.assets=parsedRows(db.prepare('SELECT data FROM assets WHERE doc=? ORDER BY rowid').all(id));
    const captureImages=new Map();
    const image=db.prepare('SELECT mime,data AS bytes FROM doc_images WHERE doc=? AND ref=?');
    for (const asset of doc.assets) {
      for (const capture of asset.captures ?? []) {
        if (captureImages.has(capture.ref)) continue;
        const row=image.get(id,capture.ref);
        if (row) captureImages.set(capture.ref,row);
      }
    }
    return {doc,captureImages,bytes:originalBytes(db,doc)};
  },
  get:(db,{id}) => state(db,id),
  readFile:readRange,readPages,readImage,prepareCaptures,backup:snapshot,exportMarkdown:markdown,searchAssets,
  getPrefs,getGroups,
};
const writers = {
  saveStorageSettings,
  createFolder,moveFolder,removeFolder,moveDocuments,
  setPrefs:savePrefs,saveGroup,beginImport,finishImport,beginImage,restore,setShelfInfo,
  abortImport(db,{token}) {
    db.prepare('DELETE FROM uploads WHERE token=?').run(key(token));
    return {ok:true};
  },
  saveImage(db,{id,ref,token}) {
    if(isCaptureRef(ref)) fail('此配图引用由问答截图专用。');
    const result=writeImage(db,id,imageRef(ref),consumeImageUpload(db,token));
    touch(db,id); return result;
  },
  importFile(db,params) {
    const {kind}=fileInfo(params.filename,params.title);
    return importBytes(db,params,decode(params.base64,kind==='pdf' ? Number.MAX_SAFE_INTEGER : textLimit),params.expectedId);
  },
  importBuffer:(db,params) => importBytes(db,params,params.bytes),
  renameDoc(db,{id,title}) {
    docRow(db,id);
    db.prepare('UPDATE docs SET title=?,updatedAt=? WHERE id=?').run(string(title,32000,'标题',true).trim(),now(),id);
    return docRow(db,id);
  },
  deleteDoc(db,{id}) {
    db.prepare('DELETE FROM docs WHERE id=?').run(key(id));
    return {ok:true};
  },
  progress(db,{id,...input}) {
    const next = normalizedProgress(docRow(db,id).progress,input);
    db.prepare('UPDATE docs SET updatedAt=?,progress=? WHERE id=?').run(now(),JSON.stringify(next),id);
    if (input.pageCount!=null) db.prepare('DELETE FROM pages WHERE doc=? AND page>?').run(id,next.pageCount);
    return next;
  },
  saveAsset:writeAsset,removeAsset,restoreAssetState,
  newThread(db,params) {
    docRow(db,params.id);
    const t = normalizeThread({title:params.title,id:params.threadId});
    db.prepare('INSERT INTO threads VALUES (?,?,?,?)').run(params.id,t.id,t.title,t.createdAt);
    touch(db,params.id);
    return {...t,turns:[]};
  },
  saveAnswer(db,{id,threadId,turn,captures}) {
    // Desktop and web profiles may complete a retry concurrently against the same library.
    const existing=db.prepare('SELECT thread,data FROM turns WHERE doc=? AND id=? LIMIT 1').get(id,key(turn.id));
    if(existing) {
      const saved=JSON.parse(existing.data);
      if ((threadId && existing.thread!==threadId) || saved.question!==turn.question ||
          JSON.stringify(saved.captures||[])!==JSON.stringify(turn.captures||[])) fail('该提问编号已经使用。');
      return {threadId:existing.thread,turn:saved};
    }
    for(const {meta,bytes} of captures) writeImage(db,id,meta.ref,bytes);
    if(!threadId) threadId=writers.newThread(db,{id,title:turn.question.slice(0,38)}).id;
    return {threadId,turn:appendTurn(db,{id,threadId,turn})};
  },
  appendTurn,deleteThread(db,{id,threadId}) {
    docRow(db,id);
    db.prepare('DELETE FROM threads WHERE doc=? AND id=?').run(id,key(threadId));
    removeUnreferencedCaptures(db,id);
    touch(db,id);
    return {ok:true};
  },
  indexPages(db,{id,pages}) { docRow(db,id); return savePages(db,id,pages); },
};
export const storeMethods = new Set([...Object.keys(readers),...Object.keys(writers),'importChunk','importPath']);

function openLibrary(directory,busyMs) {
  const db=new DatabaseSync(path.join(directory,'library.sqlite3'));
  try {
    db.exec('PRAGMA busy_timeout='+busyMs);
    if (!process.env.PAPER_READER_HOME && directory!==defaultDir() &&
        !db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='docs'").get())
      fail('自定义位置中的数据库不是阅读器书库，已停止读写。');
    db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
    db.exec(schema);
    if (!foldersReady(db)) transaction(db,()=>initializeFolders(db));
    return db;
  } catch(error) {db.close();throw error;}
}

export function searchLibraryOnDisk(directory,params) {
  const db=openLibrary(directory,120000);
  try {
    // Both first-use migration and searches run off the DSH host event loop.
    if (!searchIndexExists(db)) transaction(db,()=>buildSearchIndex(db));
    const hits=transaction(db,()=>hasPendingSearchUpdates(db)?null:searchAssets(db,params),'DEFERRED');
    if (hits!==null) return hits;
    // A writer using an older plugin can enqueue rows without understanding the index.
    return transaction(db,()=>{refreshSearchIndex(db);return searchAssets(db,params);});
  } finally {db.close();}
}

// An index backfill can hold SQLite's write lock for seconds. A concurrent edit
// waits asynchronously so the DSH host can still serve other tools and requests.
async function useLibrary(directory,work) {
  const until=Date.now()+120000;
  for (;;) {
    let db;
    try { db=openLibrary(directory,20);return work(db,directory); }
    catch(error) {
      if (error.code==='READER_MOVED') directory=dataDir();
      else if (![5,6].includes(error.errcode & 255) || Date.now()>=until) throw error;
    } finally {db?.close();}
    await wait(80);
  }
}

// Check after BEGIN IMMEDIATE. An edit waiting behind a migration must follow
// the newly published location, even when it came from a second DSH process.
function writeTransaction(db,directory,work) {
  return transaction(db,()=>{
    if (directory!==dataDir()) throw Object.assign(new Error('书库位置已更新。'),{code:'READER_MOVED'});
    return work();
  });
}

async function writeUploadPart(dir,params,bytes) {
  const pdf=await useLibrary(dir,(db,current)=>writeTransaction(db,current,()=>appendChunk(db,params,bytes)));
  if (pdf) rememberPart(params.token,params.offset,bytes);
  return {offset:params.offset+bytes.length};
}
async function callInLibrary(dir,method,params) {
  const result=await useLibrary(dir,(db,current)=>{
    if (Object.hasOwn(readers,method)) return transaction(db,() => readers[method](db,params),'DEFERRED');
    return writeTransaction(db,current,() => {
      const result=writers[method](db,params);
      recordChange(db,method,params,result);
      if (['saveAsset','restoreAssetState','restore','finishImport'].includes(method) && searchIndexExists(db)) refreshSearchIndex(db);
      return result;
    });
  });
  if (method==='finishImport' || method==='abortImport') pdfDigests.delete(params.token);
  return result;
}

// Keep each disk transaction short. Only the final transaction publishes the staged original.
export async function importRanges(params,read,verify) {
  const dir=dataDir();
  await mkdir(dir,{recursive:true,mode:0o700});
  const {token}=await callInLibrary(dir,'beginImport',params);
  try {
    for (let offset=0;offset<params.size;) {
      const length=Math.min(chunkLimit,params.size-offset);
      const part=await read(offset,length);
      if (part.byteLength!==length) fail('论文文件已变动，请重新打开。');
      const bytes=Buffer.from(part.buffer,part.byteOffset,part.byteLength);
      await writeUploadPart(dir,{token,offset},bytes);
      offset+=length;
    }
    await verify();
    return await callInLibrary(dir,'finishImport',{token});
  } catch (error) {
    await callInLibrary(dir,'abortImport',{token});
    throw error;
  }
}
async function importPath(params) {
  const full=string(params.path,32768,'本地路径',true);
  if (!path.isAbsolute(full)) fail('请使用本地原件的绝对路径。');
  const filename=params.filename || path.basename(full);
  const handle=await open(full,'r');
  try {
    const file=await handle.stat({bigint:true});
    if (!file.isFile()) fail('请选择普通文档文件。');
    return await importRanges({filename,title:params.title,size:Number(file.size)},async (offset,length)=>{
      const bytes=Buffer.allocUnsafe(length);
      let used=0;
      while (used<length) {
        const {bytesRead}=await handle.read(bytes,used,length-used,offset+used);
        if (!bytesRead) break;
        used+=bytesRead;
      }
      return bytes.subarray(0,used);
    },async ()=>{
      const latest=await handle.stat({bigint:true});
      if (file.size!==latest.size || file.mtimeNs!==latest.mtimeNs || file.ctimeNs!==latest.ctimeNs)
        fail('论文文件已变动，请重新打开。');
    });
  } finally {await handle.close();}
}
// Open and close per operation so an application shutdown or a profile switch never
// leaves a stale process lock. SQLite transactions arbitrate desktop/CLI callers.
export async function storeCall(method, params = {}) {
  if (!storeMethods.has(method)) fail('未知的阅读器操作。');
  if (method==='importPath') return importPath(params);
  const dir=dataDir();
  await mkdir(dir,{recursive:true,mode:0o700});
  if (method==='searchAssets') return searchLibraryInBackground(dir,params);
  if (method==='importChunk') return writeUploadPart(dir,params,decode(params.base64,chunkLimit));
  return callInLibrary(dir,method,params);
}
