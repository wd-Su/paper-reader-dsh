// Run with node scripts/benchmark-asset-search.mjs [number-of-notes]. Never opens the user's library.
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { assetSearchQuery } from '../src/asset-search.mjs';
import { storeCall } from '../src/store.mjs';
import tags from '../ui/asset-tags.cjs';

const count=Number(process.argv[2] || 100000);
if (!Number.isSafeInteger(count) || count<1000) throw Error('Provide at least 1000 notes.');
const root=await mkdtemp(path.join(tmpdir(),'reader-search-bench-'));
process.env.PAPER_READER_HOME=root;
const file=path.join(root,'library.sqlite3');
const categories=['idea','question','evidence','method','limitation'];
function insertFixture(db) {
  const document=db.prepare('INSERT INTO docs VALUES(?,?,?,?,?,?,?,?)');
  const asset=db.prepare('INSERT INTO assets VALUES(?,?,?)');
  db.exec('BEGIN');
  for (let d=0;d<200;d++) document.run('d'+d,'航线研究 '+d,'research.pdf','pdf',1,'2026-01-01','2026-01-01','{}');
  for (let i=0;i<count;i++) {
    const updatedAt=new Date(Date.UTC(2026,0,1)+i*1000).toISOString();
    const labels=['课题'+(i%61),'待复核'];
    if (i%389===0) labels.push('Ocean Ice');
    let text='逐页核对船舶速度、冰区航行条件、成本假设和试验记录。 Number '+i+' for subgroup '+(i%19)+'.';
    if (i%107===0) text+=' 记录北极冬季航行条件。';
    asset.run('d'+(i%200),'a'+i,JSON.stringify({id:'a'+i,type:'note',page:1+i%90,group:categories[i%5],
      quote:'冰区的航线具有不确定性。',tags:labels,text,updatedAt,createdAt:updatedAt}));
  }
  db.exec('COMMIT');
}
function statistics(ms) {
  const sorted=[...ms].sort((a,b)=>a-b);
  const at=q=>+sorted[Math.ceil(q*sorted.length)-1].toFixed(2);
  return {runs:ms.length,p50:at(.5),p95:at(.95)};
}
async function samples(fn,n) {
  const values=[];
  for(let i=0;i<n;i++) {const start=performance.now();await fn();values.push(performance.now()-start);}
  return statistics(values);
}
try {
  await storeCall('list');
  const db=new DatabaseSync(file);
  insertFixture(db);
  db.close();
  const oldSize=(await stat(file)).size;
  const queries=[{query:'#Ocean Ice'},{query:'#待复核'},{query:'#待复核',group:'idea',id:'d0'},{query:'北极冬季'},{query:'北极'},{query:'缺席'}];
  // The old exact-tag predicate applied JavaScript normalization inside json_each for every note.
  const legacy=new DatabaseSync(file);
  legacy.function('tag_key',{deterministic:true},tags.tagKey);
  const old=legacy.prepare(`SELECT a.id FROM assets a WHERE EXISTS(SELECT 1 FROM json_each(a.data,'$.tags') t
    WHERE tag_key(t.value)=?) ORDER BY json_extract(a.data,'$.updatedAt') DESC,a.rowid DESC LIMIT 40`);
  const baseline=await samples(()=>old.all('ocean ice'),12);
  legacy.close();
  const first=performance.now();
  const results=await storeCall('searchAssets',{...queries[0],preview:true,limit:40});
  const migrationMs=+(performance.now()-first).toFixed(1);
  if (!results.length) throw Error('Expected matches.');
  const firstInProcess=[];
  const storeUrl=new URL('../src/store.mjs',import.meta.url).href;
  const startProcess=promisify(execFile);
  const firstLookup=`import {storeCall} from ${JSON.stringify(storeUrl)};const t=performance.now();
    await storeCall('searchAssets',{query:'#Ocean Ice',preview:true,limit:40});console.log(performance.now()-t);`;
  for(let i=0;i<12;i++) {
    const {stdout}=await startProcess(process.execPath,['--no-warnings','--input-type=module','-e',firstLookup]);
    firstInProcess.push(Number(stdout.trim()));
  }
  const timings=[];
  for(const query of queries) {
    const args={...query,preview:true,limit:40};
    // Every call opens a fresh SQLite connection. Subsequent calls reuse the worker and OS page cache.
    const firstQueryMs=await samples(()=>storeCall('searchAssets',args),1);
    const distribution=await samples(()=>storeCall('searchAssets',args),30);
    timings.push({query,firstQueryMs:firstQueryMs.p50,...distribution});
  }
  const ready=new DatabaseSync(file);
  ready.function('reader_search_fold',{deterministic:true},s=>s.normalize('NFKC').toLowerCase());
  const plans=queries.map(params=>{
    const {sql,args}=assetSearchQuery({tag:'',offset:0,limit:40,preview:true,...params},true);
    return {params,steps:ready.prepare('EXPLAIN QUERY PLAN '+sql).all(args).map(row=>row.detail)};
  });
  ready.close();
  console.log(JSON.stringify({notes:count,documents:200,oldDbMiB:oldSize/2**20,newDbMiB:(await stat(file)).size/2**20,
    legacyTagQueryMs:baseline,firstSearchIncludingIndexBuildMs:migrationMs,
    firstTagLookupInFreshProcessMs:statistics(firstInProcess),subsequentSearchMs:timings,plans},null,2));
} finally {
  await rm(root,{recursive:true,force:true});
}
