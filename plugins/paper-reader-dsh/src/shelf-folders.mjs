// Library paths are virtual. Only '/' separates levels. No operation in this
// module reads a filesystem path or changes a document's reading timestamp.
const controls=/[\u0000-\u001f\u007f]/u;
const parent=path=>path.slice(0,Math.max(0,path.lastIndexOf('/')));
const exists=(db,path)=>!!db.prepare('SELECT 1 FROM shelf_folders WHERE path=?').get(path);

function canonical(value) {
  if (typeof value!=='string' || controls.test(value)) throw new Error('文件夹名称无效。');
  const parts=value.normalize('NFKC').split('/').map(name=>name.trim());
  if (parts.length>32) throw new Error('文件夹最多支持 32 级。');
  if (parts.some(name=>!name || name==='.' || name==='..' || name.length>64))
    throw new Error('文件夹每级应有 1 至 64 个字符，不能使用 . 或 ..。');
  return parts.join('/');
}

export function requireFolder(db,path) {
  if (path==='') return '';
  const name=canonical(path);
  if (!exists(db,name)) throw new Error('文件夹已移除或更名，请刷新书库后重试。');
  return name;
}

function addPath(db,path) {
  const put=db.prepare('INSERT OR IGNORE INTO shelf_folders(path) VALUES (?)');
  for (let name=path; name; name=parent(name)) {
    if (!put.run(name).changes) break; // An existing node already has its ancestors.
  }
  return path;
}

// Older releases allowed any trimmed 64-character label, including "." and
// "a / b". Keep ambiguous labels separate from genuine paths, even on restore.
function legacyName(raw) {
  if (typeof raw!=='string' || !raw || raw.length>64 || controls.test(raw) || raw.normalize('NFKC').trim()!==raw)
    return false;
  try { return canonical(raw)!==raw; } catch { return true; }
}
function addLegacy(db,raw) {
  const previous=db.prepare('SELECT path FROM shelf_folders WHERE legacy=?').get(raw);
  if (previous) return previous.path;
  const label=raw.replaceAll('/','∕');
  for (let n=1;;n++) {
    const suffix=n===1?' (旧)':' (旧 '+n+')';
    const name=label.slice(0,64-suffix.length).replace(/[\uD800-\uDBFF]$/u,'').trimEnd()+suffix;
    if (exists(db,name)) continue;
    db.prepare('INSERT INTO shelf_folders(path,legacy) VALUES (?,?)').run(name,raw);
    return name;
  }
}

export function ensureFolder(db,folder,restoring=false) {
  if (folder==null || folder==='') return '';
  if (restoring && legacyName(folder)) return addLegacy(db,folder);
  return addPath(db,canonical(folder));
}

// Creating the table and migrating old labels share one IMMEDIATE transaction.
// Table existence, never row count, records the migration: an empty library may
// have deliberately removed both starter folders.
export const foldersReady=db=>!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='shelf_folders'").get();
export function initializeFolders(db) {
  if (foldersReady(db)) return;
  db.exec("CREATE TABLE shelf_folders(path TEXT PRIMARY KEY,legacy TEXT UNIQUE)");
  for (const root of ['Book','Paper']) addPath(db,root);
  const legacy=[];
  for (const {folder} of db.prepare("SELECT DISTINCT json_extract(data,'$.folder') AS folder FROM shelf_info").all()) {
    if (!folder) continue;
    if (legacyName(folder)) legacy.push(folder);
    else addPath(db,canonical(folder));
  }
  // Reserve actual names first, so even a pre-existing label like "· (旧)"
  // cannot accidentally absorb another collection.
  const rename=db.prepare("UPDATE shelf_info SET data=json_set(data,'$.folder',?) WHERE json_extract(data,'$.folder')=?");
  for (const name of legacy) rename.run(addLegacy(db,name),name);
}

export function listFolders(db) {
  return db.prepare('SELECT path FROM shelf_folders ORDER BY path').all().map(row=>row.path);
}
export function createFolder(db,{path}) {
  const name=canonical(path);
  if (exists(db,name)) throw new Error('此位置已有同名文件夹。');
  addPath(db,name);
  return {ok:true};
}

// Use exact path segments. SQL LIKE would give %, _ and ASCII case variants
// special meaning. Check the entire plan before modifying any node.
function relocate(db,from,to,remove) {
  const nodes=db.prepare('SELECT path,legacy FROM shelf_folders').all();
  const occupied=new Set(nodes.map(node=>node.path));
  const affected=nodes.filter(node=>node.path===from || node.path.startsWith(from+'/'));
  const changes=new Map();
  for (const {path} of affected) occupied.delete(path);
  for (const {path} of affected) {
    const suffix=path.slice(from.length+1);
    const target=[to,suffix].filter(Boolean).join('/');
    if (!(remove && path===from)) {
      canonical(target);
      if (occupied.has(target)) throw new Error('目标位置已有同名文件夹「'+target+'」，请先重命名。');
      occupied.add(target);
    }
    changes.set(path,target);
  }
  // When removing A, A/A can legitimately become the new A. Reinsert after
  // removing all source paths, then rewrite each document exactly once.
  const drop=db.prepare('DELETE FROM shelf_folders WHERE path=?');
  const put=db.prepare('INSERT INTO shelf_folders(path,legacy) VALUES (?,?)');
  for (const {path} of affected) drop.run(path);
  for (const {path,legacy} of affected) {
    if (!(remove && path===from)) put.run(changes.get(path),legacy);
  }
  const update=db.prepare("UPDATE shelf_info SET data=json_set(data,'$.folder',?,'$.updatedAt',?) WHERE doc=?");
  const updatedAt=new Date().toISOString();
  for (const {doc,folder} of db.prepare("SELECT doc,json_extract(data,'$.folder') AS folder FROM shelf_info").all()) {
    if (changes.has(folder)) update.run(changes.get(folder),updatedAt,doc);
  }
  return {ok:true};
}

export function moveFolder(db,{path,to}) {
  const from=requireFolder(db,path), target=canonical(to);
  if (!from) throw new Error('不能移动书库根目录。');
  if (from===target) return {ok:true};
  if (target.startsWith(from+'/')) throw new Error('不能将文件夹移入自身或子文件夹。');
  requireFolder(db,parent(target));
  return relocate(db,from,target,false);
}
export function removeFolder(db,{path}) {
  const from=requireFolder(db,path);
  if (!from) throw new Error('不能移除书库根目录。');
  return relocate(db,from,parent(from),true);
}
