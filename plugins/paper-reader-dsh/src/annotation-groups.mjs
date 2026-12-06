import { randomUUID } from 'node:crypto';
import tags from '../ui/asset-tags.cjs';

const builtin=new Map(tags.builtinGroups.map(group=>[group.id,group]));
const customId=/^group-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const upsert='INSERT INTO annotation_groups (id,label,color) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET label=excluded.label,color=excluded.color';
const stored=db=>db.prepare('SELECT id,label,color FROM annotation_groups ORDER BY rowid').all();

export function getGroups(db) {
  const groups=new Map(builtin);
  for (const {id,label,color} of stored(db)) groups.set(id,{id,label,color});
  return [...groups.values()];
}
export function groupIds(db) {
  return new Set(getGroups(db).map(group=>group.id));
}

export function saveGroup(db,{id,label,color}) {
  const groups=getGroups(db);
  const previous=groups.find(group=>group.id===id);
  if (id!=null && !previous) throw new Error('找不到这项批注分类。');
  label=tags.groupLabel(label);
  if (groups.some(group=>group.id!==id && group.label.toLowerCase()===label.toLowerCase())) throw new Error('已有同名分类。');
  color=tags.normalizeColor(color ?? previous?.color ?? tags.groupColors.evidence);
  db.prepare(upsert).run(previous?.id ?? 'group-'+randomUUID(),label,color);
  return getGroups(db);
}

export function restoreGroups(db,definitions) {
  if (definitions==null) return;
  if (!Array.isArray(definitions)) throw new Error('备份分类清单无效。');
  const incoming=new Map(), incomingNames=new Set();
  for (const row of definitions) {
    const id=row?.id;
    if (typeof id!=='string' || (!builtin.has(id) && !customId.test(id)) || incoming.has(id)) throw new Error('备份分类标识无效或重复。');
    const label=tags.groupLabel(row.label), color=tags.normalizeColor(row.color);
    if (incomingNames.has(label.toLowerCase())) throw new Error('备份分类名称重复。');
    incomingNames.add(label.toLowerCase());
    incoming.set(id,{id,label,color});
  }
  // Keep local edits to existing identities. Reserve their names before importing
  // anything so restoring a renamed pair works regardless of its order in the backup.
  const local=new Set(stored(db).map(group=>group.id));
  const reserved=new Set(getGroups(db).filter(group=>local.has(group.id) || !incoming.has(group.id)).map(group=>group.label.toLowerCase()));
  const put=db.prepare(upsert);
  for (const {id,label,color} of incoming.values()) {
    if (local.has(id)) continue;
    let display=label;
    for (let i=1;reserved.has(display.toLowerCase()) || (display!==label && incomingNames.has(display.toLowerCase()));i++) {
      const suffix=i===1?' (导入)':' (导入 '+i+')';
      display=Array.from(label).slice(0,32-suffix.length).join('').trimEnd()+suffix;
    }
    reserved.add(display.toLowerCase());
    if (display!==builtin.get(id)?.label || color!==builtin.get(id)?.color) put.run(id,display,color);
  }
}
