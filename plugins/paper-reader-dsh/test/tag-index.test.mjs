import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { assetSearchQuery } from '../src/asset-search.mjs';
import { storeCall } from '../src/store.mjs';

test('lazy search index backfills, seeks by tag and stays consistent through legacy writes, renames, restores and cascades',async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'reader-index-test-'));
  const previous=process.env.PAPER_READER_HOME;
  process.env.PAPER_READER_HOME=root;
  t.after(async()=>{
    if(previous==null) delete process.env.PAPER_READER_HOME;else process.env.PAPER_READER_HOME=previous;
    await rm(root,{recursive:true,force:true});
  });
  const {id}=await storeCall('importFile',{filename:'原始.md',base64:Buffer.from('content').toString('base64')});
  const asset={type:'note',page:2,group:'idea',tags:['Ocean Ice','采样'],text:'中文跨字符；“Ice” samples, 10% and _under_'.repeat(10)};
  const mark=await storeCall('saveAsset',{id,asset});
  const db=new DatabaseSync(path.join(root,'library.sqlite3'));
  try {
    const meta=()=>db.prepare("SELECT 1 FROM sqlite_schema WHERE name='reader_search_meta'").get();
    assert.equal(meta(),undefined);
    const api=(args={})=>storeCall('searchAssets',args);
    const found=await api({query:'＃ＯＣＥＡＮ　ＩＣＥ',preview:true});
    assert.ok(meta());
    // Model a simultaneous indexer holding the SQLite write lock. The timer that
    // releases it can run only if saving the annotation yields the host event loop.
    db.exec('BEGIN IMMEDIATE');
    let lockReleased=false;
    const timer=setTimeout(()=>{db.exec('ROLLBACK');lockReleased=true;},110);
    try { await storeCall('saveAsset',{id,asset:{id:mark.id,text:asset.text}}); }
    finally {clearTimeout(timer);if (!lockReleased) db.exec('ROLLBACK');}
    assert.ok(lockReleased);
    assert.equal(found[0].asset.text.length,180);
    assert.deepEqual(found[0].asset.tags,asset.tags);
    assert.equal((await api({query:'跨字符'}))[0].asset.text,asset.text);
    for (const q of ['ＥＡＮ　ＩＣ','ean   ic','中文','“ice”','10%','_un']) assert.equal((await api({query:q}))[0].asset.id,mark.id);
    assert.deepEqual(await api({query:'＃ocean'}),[]);
    assert.equal((await api({tag:'采样',query:'#ocean ice',group:'idea'})).length,1);
    assert.deepEqual(await api({tag:'采样',query:'#ocean ice',group:'method'}),[]);
    const stmt=assetSearchQuery({query:'#采样',tag:'',offset:0,limit:40},true);
    const plan=db.prepare('EXPLAIN QUERY PLAN '+stmt.sql).all(stmt.args).map(r=>r.detail).join('\n');
    assert.match(plan,/SEARCH hit USING COVERING INDEX asset_tag_recent/);
    assert.doesNotMatch(plan,/SCAN a|TEMP B-TREE/);
    await storeCall('renameDoc',{id,title:'Renamed shipping'});
    assert.equal((await api({query:'NAMED SHIP'}))[0].asset.id,mark.id);
    // Simulate a writer from the previous release; no custom functions or new API are needed.
    const revised={...mark,text:'替换后的数据',tags:['船速'],updatedAt:'2030-01-02T00:00:00.000Z'};
    db.prepare('UPDATE assets SET data=? WHERE doc=? AND id=?').run(JSON.stringify(revised),id,mark.id);
    assert.equal((await api({query:'#船速'}))[0].asset.text,revised.text);
    assert.deepEqual(await api({query:'#采样'}),[]);
    assert.deepEqual(await api({query:'跨字符'}),[]);
    const backup=await storeCall('backup',{id});
    await storeCall('removeAsset',{id,assetId:mark.id});
    assert.deepEqual(await api({query:'替换后的'}),[]);
    await storeCall('restore',{backup});
    assert.equal((await api({query:'替换后的',tag:'船速'}))[0].asset.id,mark.id);
    const bad=structuredClone(backup);
    bad.document.assets[0]={...revised,updatedAt:'2034-01-02T00:00:00.000Z',tags:['应回滚']};
    bad.document.assets.push({type:'unknown'});
    await assert.rejects(storeCall('restore',{backup:bad}));
    assert.deepEqual(await api({query:'#应回滚'}),[]);
    assert.equal((await api({query:'替换后的'}))[0].asset.id,mark.id);
    await storeCall('deleteDoc',{id});
    assert.deepEqual(await api({query:'#船速'}),[]);
    assert.equal(db.prepare('SELECT count(*) AS n FROM asset_search').get().n,0);
    assert.equal(db.prepare('SELECT count(*) AS n FROM asset_tag_index').get().n,0);
  } finally {db.close();}
});
