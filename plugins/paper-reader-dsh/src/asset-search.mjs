import tags from '../ui/asset-tags.cjs';

const fold=text=>text.normalize('NFKC').toLowerCase();
// Keep field boundaries distinct when looking up literal substrings.
const boundary='\u001f';
const searchableText=item=>[item.quote,item.text,item.question,item.answer,...(item.tags||[]).map(tags.tagKey)]
  .filter(Boolean).map(fold).join(boundary);

const schema=`
CREATE TABLE reader_search_meta (fts INTEGER NOT NULL);
CREATE TABLE asset_search (
  seq INTEGER PRIMARY KEY, doc TEXT NOT NULL, asset TEXT NOT NULL, updated TEXT NOT NULL,
  category TEXT, body TEXT NOT NULL, UNIQUE(doc,asset),
  FOREIGN KEY(doc,asset) REFERENCES assets(doc,id) ON DELETE CASCADE
);
CREATE TABLE asset_tag_index (
  seq INTEGER NOT NULL REFERENCES asset_search(seq) ON DELETE CASCADE,
  tag TEXT NOT NULL, doc TEXT NOT NULL, updated TEXT NOT NULL, PRIMARY KEY(seq,tag)
) WITHOUT ROWID;
CREATE TABLE asset_search_pending (
  doc TEXT NOT NULL, asset TEXT NOT NULL, PRIMARY KEY(doc,asset),
  FOREIGN KEY(doc,asset) REFERENCES assets(doc,id) ON DELETE CASCADE
) WITHOUT ROWID;
CREATE TRIGGER asset_search_added AFTER INSERT ON assets BEGIN
  INSERT OR IGNORE INTO asset_search_pending VALUES(new.doc,new.id);
END;
CREATE TRIGGER asset_search_changed AFTER UPDATE OF data ON assets BEGIN
  INSERT OR IGNORE INTO asset_search_pending VALUES(new.doc,new.id);
END;`;

const indexes=`
CREATE INDEX asset_search_recent ON asset_search(updated DESC,seq DESC);
CREATE INDEX asset_search_doc_recent ON asset_search(doc,updated DESC,seq DESC);
CREATE INDEX asset_search_category_recent ON asset_search(category,updated DESC,seq DESC) WHERE category IS NOT NULL;
CREATE INDEX asset_tag_recent ON asset_tag_index(tag,updated DESC,seq DESC);
CREATE INDEX asset_doc_tag_recent ON asset_tag_index(doc,tag,updated DESC,seq DESC);`;

const fullTextSchema=`
CREATE VIRTUAL TABLE asset_search_fts USING fts5(body,content='asset_search',content_rowid='seq',tokenize='trigram');
CREATE TRIGGER search_fts_add AFTER INSERT ON asset_search BEGIN
  INSERT INTO asset_search_fts(rowid,body) VALUES(new.seq,new.body);
END;
CREATE TRIGGER search_fts_del AFTER DELETE ON asset_search BEGIN
  INSERT INTO asset_search_fts(asset_search_fts,rowid,body) VALUES('delete',old.seq,old.body);
END;
CREATE TRIGGER search_fts_change AFTER UPDATE OF body ON asset_search WHEN old.body<>new.body BEGIN
  INSERT INTO asset_search_fts(asset_search_fts,rowid,body) VALUES('delete',old.seq,old.body);
  INSERT INTO asset_search_fts(rowid,body) VALUES(new.seq,new.body);
END;`;

export function searchIndexExists(db) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='reader_search_meta' AND type='table'").get());
}

// All tables and the readiness marker become visible in one transaction. Raw JSON
// remains authoritative. Writes by a still-running older plugin also enter the queue.
export function buildSearchIndex(db) {
  if (searchIndexExists(db)) return;
  db.exec(schema);
  const fts=Boolean(db.prepare("SELECT 1 FROM pragma_module_list WHERE name='fts5'").get());
  db.function('reader_search_body',{deterministic:true},raw=>searchableText(JSON.parse(raw)));
  db.function('reader_tag_key',{deterministic:true},tags.tagKey);
  db.exec(`INSERT INTO asset_search(doc,asset,updated,category,body)
    SELECT doc,id,json_extract(data,'$.updatedAt'),
      CASE WHEN json_extract(data,'$.type') IN ('note','annotation') THEN json_extract(data,'$.group') END,
      reader_search_body(data) FROM assets ORDER BY rowid;
    INSERT OR IGNORE INTO asset_tag_index(seq,tag,doc,updated)
    SELECT s.seq,reader_tag_key(t.value),s.doc,s.updated FROM assets a
    JOIN asset_search s ON s.doc=a.doc AND s.asset=a.id CROSS JOIN json_each(a.data,'$.tags') t WHERE t.type='text'`);
  db.exec(indexes);
  if (fts) {
    db.exec(fullTextSchema);
    db.exec("INSERT INTO asset_search_fts(asset_search_fts) VALUES('rebuild')");
  }
  db.prepare('INSERT INTO reader_search_meta VALUES(?)').run(Number(fts));
}

export function hasPendingSearchUpdates(db) {
  return Boolean(db.prepare('SELECT 1 FROM asset_search_pending LIMIT 1').get());
}

export function refreshSearchIndex(db) {
  if (!hasPendingSearchUpdates(db)) return;
  const records='SELECT a.doc,a.id,a.data FROM asset_search_pending p CROSS JOIN assets a ON a.doc=p.doc AND a.id=p.asset ORDER BY a.rowid';
  const upsert=db.prepare(`INSERT INTO asset_search(doc,asset,updated,category,body) VALUES(?,?,?,?,?)
    ON CONFLICT(doc,asset) DO UPDATE SET updated=excluded.updated,category=excluded.category,body=excluded.body RETURNING seq`);
  const clear=db.prepare('DELETE FROM asset_tag_index WHERE seq=?');
  const add=db.prepare('INSERT INTO asset_tag_index(seq,tag,doc,updated) VALUES(?,?,?,?)');
  for (const {doc,id,data} of db.prepare(records).iterate()) {
    const item=JSON.parse(data);
    const keys=[...new Set((item.tags||[]).map(tags.tagKey).filter(Boolean))];
    const category=['note','annotation'].includes(item.type) ? item.group : null;
    const {seq}=upsert.get(doc,id,item.updatedAt,category,searchableText(item));
    clear.run(seq);
    for (const key of keys) add.run(seq,key,doc,item.updatedAt);
  }
  db.exec('DELETE FROM asset_search_pending');
}

// Build only the predicates that are present. An optional-filter OR expression would
// prevent SQLite from seeking into the ordered tag index.
export function assetSearchQuery({query,tag,group,id,limit,offset,preview},hasFts) {
  const needle=fold(query), byTag=/^[#＃]/u.test(query);
  const keys=[...new Set([tag,byTag ? tags.tagKey(query) : ''].filter(Boolean))];
  const where=[],args={limit,offset};
  let from='asset_search s', order='s.updated DESC,s.seq DESC';
  if (keys.length) {
    from='asset_tag_index hit CROSS JOIN asset_search s ON s.seq=hit.seq';
    order='hit.updated DESC,hit.seq DESC';
    where.push('hit.tag=$tag'); args.tag=keys[0];
    if (keys.length>1) {
      where.push('EXISTS (SELECT 1 FROM asset_tag_index other WHERE other.seq=hit.seq AND other.tag=$other)');
      args.other=keys[1];
    }
  }
  if (id!=null) {
    where.push((keys.length?'hit.doc':'s.doc')+'=$doc'); args.doc=id;
  }
  if (group!=null) { where.push('s.category=$category'); args.category=group; }
  if (byTag && !tags.tagKey(query)) where.push('0');
  if (needle && !byTag) {
    args.needle=needle;
    const tagNeedle=tags.tagKey(query);
    const alternateTag=tagNeedle!==needle && tagNeedle!=='';
    const phrase=s=>'"'+s.replaceAll('"','""')+'"';
    const titleMatches='SELECT id FROM docs WHERE instr(reader_search_fold(title),$needle)>0';
    const useFts=hasFts && !keys.length && Array.from(needle).length>=3 && !needle.includes('\0') && !needle.includes(boundary)
      && (!alternateTag || Array.from(tagNeedle).length>=3);
    if (useFts) {
      args.phrase=alternateTag ? phrase(needle)+' OR '+phrase(tagNeedle) : phrase(needle);
      from=`(SELECT rowid AS seq FROM asset_search_fts WHERE asset_search_fts MATCH $phrase UNION
        SELECT seq FROM asset_search WHERE doc IN (${titleMatches})) candidate CROSS JOIN asset_search s ON s.seq=candidate.seq`;
    }
    // Explicit verification retains literal substring semantics (including punctuation)
    // after the tokenizer has narrowed the candidates. Very short CJK terms use the same test.
    let contains=needle.includes(boundary) ?
      "EXISTS (SELECT 1 FROM json_each(json_array(json_extract(a.data,'$.quote'),json_extract(a.data,'$.text'),json_extract(a.data,'$.question'),json_extract(a.data,'$.answer'))) f WHERE instr(reader_search_fold(f.value),$needle))" :
      'instr(s.body,$needle)>0';
    if (alternateTag) {
      args.tagNeedle=tagNeedle;
      contains+=' OR EXISTS (SELECT 1 FROM asset_tag_index t WHERE t.seq=s.seq AND instr(t.tag,$tagNeedle))';
    }
    where.push(`(s.doc IN (${titleMatches}) OR ${contains})`);
  }
  const result=preview ? `json_object('id',a.id,'page',json_extract(a.data,'$.page'),'type',json_extract(a.data,'$.type'),
    'group',json_extract(a.data,'$.group'),'style',json_extract(a.data,'$.style'),'tags',json_extract(a.data,'$.tags'),
    'noteKind',json_extract(a.data,'$.noteKind'),'text',substr(json_extract(a.data,'$.text'),1,180),
    'quote',substr(json_extract(a.data,'$.quote'),1,180),'question',substr(json_extract(a.data,'$.question'),1,180))` : 'a.data';
  const sql=`SELECT s.doc AS docId,d.title,${result} AS data FROM ${from}
    CROSS JOIN assets a ON a.doc=s.doc AND a.id=s.asset CROSS JOIN docs d ON d.id=s.doc
    ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY ${order} LIMIT $limit OFFSET $offset`;
  return {sql,args};
}

export function runAssetSearch(db,params) {
  db.function('reader_search_fold',{deterministic:true},v=>typeof v==='string'?fold(v):'');
  const {fts}=db.prepare('SELECT fts FROM reader_search_meta').get();
  const {sql,args}=assetSearchQuery(params,Boolean(fts));
  return db.prepare(sql).all(args).map(({docId,title,data})=>({docId,title,asset:JSON.parse(data)}));
}
