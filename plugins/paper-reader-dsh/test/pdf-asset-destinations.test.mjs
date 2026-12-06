import assert from 'node:assert/strict';
import test from 'node:test';
import { PDFDocument, degrees } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { makeAnnotatedPdf } from '../src/annotated-pdf.mjs';

test('each appendix entry and its continuation link back to its own mark in the original crop and rotation',async()=>{
  const input=await PDFDocument.create(), assets=[];
  for (const rotation of [0,90,180,270]) {
    const source=input.addPage([470,540]), page=input.getPageCount();
    source.setCropBox(21,47,350,400); source.setRotation(degrees(rotation));
    assets.push({type:'annotation',page,text:'selection'+page,style:'underline',anchor:{rects:[
      {x:.45,y:.85,width:0,height:.02}, {x:.26,y:.71,width:.35,height:.03}, {x:.1,y:.75,width:.2,height:.03}]}},
    {type:'note',noteKind:'sticky',page,text:'pin'+page,placement:{x:1,y:1}},
    {type:'note',noteKind:'textbox',page,text:'box'+page,placement:{x:.3,y:.23,width:.2,height:.09}},
    {type:'bookmark',page,text:'bookmark'+page});
  }
  assets.push({type:'annotation',page:4,text:'longhead\n'+('a longer note\n').repeat(72)+'longtail',
    anchor:{rects:[{x:.22,y:.49,width:.4,height:.05}]}});
  const original=await input.save();
  const output=await makeAnnotatedPdf({bytes:original,doc:{kind:'pdf',title:'positions',assets}});
  const beforeTask=getDocument({data:original,isEvalSupported:false}), afterTask=getDocument({data:output,isEvalSupported:false});
  try {
    const [before,after]=await Promise.all([beforeTask.promise,afterTask.promise]);
    const expected=new Map();
    for (let i=1;i<=4;i++) {
      const originalPage=await before.getPage(i);
      const vp=originalPage.getViewport({scale:1});
      const entry=(x,y)=>({page:i,point:vp.convertToPdfPoint(x,y)});
      expected.set('selection'+i,entry(vp.width*.26,vp.height*.71));
      expected.set('box'+i,entry(vp.width*.3,vp.height*.23));
      expected.set('pin'+i,entry(vp.width-18,vp.height-18));
      expected.set('bookmark'+i,{page:i});
      if (i===4) {
        const long=entry(vp.width*.22,vp.height*.49);
        expected.set('longhead',long); expected.set('longtail',long);
      }
    }
    const found=new Map();
    for (let i=5;i<=after.numPages;i++) {
      const page=await after.getPage(i);
      const refs=(await page.getAnnotations()).filter(a=>a.subtype==='Link');
      for (const row of (await page.getTextContent()).items) {
        const target=expected.get(row.str.trim());
        if (!target) continue;
        const x=row.transform[4]+row.width/2, y=row.transform[5]+row.height/3;
        const hits=refs.filter(({rect:[l,b,r,t]})=>x>=l && x<=r && y>=b && y<=t);
        assert.equal(hits.length,1,'unique clickable body for '+row.str);
        const {dest,contentsObj}=hits[0];
        assert.equal(await after.getPageIndex(dest[0])+1,target.page);
        if (target.point) {
          assert.equal(contentsObj.str,'定位原文标注');
          assert.equal(dest[1].name,'XYZ');
          assert.ok(Math.abs(dest[2]-target.point[0])<.01 && Math.abs(dest[3]-target.point[1])<.01,row.str);
          assert.equal(dest[4],null);
        } else {
          assert.equal(contentsObj.str,'回到论文原页');
          assert.equal(dest[1].name,'Fit');
        }
        found.set(row.str.trim(),i);
      }
    }
    assert.deepEqual([...found.keys()].sort(),[...expected.keys()].sort());
    assert.ok(found.get('longhead')<found.get('longtail'));
  } finally { await Promise.all([beforeTask.destroy(),afterTask.destroy()]); }
});

test('old selections and saved quotations locate their source line only when the match is unambiguous',async()=>{
  const input=await PDFDocument.create(), source=input.addPage([450,600]);
  source.drawText('Unique historical quote',{x:42,y:450,size:12});
  source.drawText('repeated',{x:43,y:350,size:12});
  source.drawText('repeated',{x:47,y:250,size:12});
  const first='Unique historical quote'.length+'repeated'.length;
  const assets=[
    {type:'annotation',page:1,text:'unambiguous',quote:'historical quote',anchor:{}},
    {type:'annotation',page:1,text:'duplicate',quote:'repeated',anchor:{}},
    {type:'qa',page:1,text:'offset-match',quote:'repeated',anchor:{start:first,end:first+8}},
    {type:'annotation',page:1,text:'unmatched',quote:'absent words',anchor:{}},
  ];
  const output=await makeAnnotatedPdf({bytes:await input.save(),doc:{kind:'pdf',title:'legacy',assets}});
  const task=getDocument({data:output,isEvalSupported:false});
  try {
    const pdf=await task.promise, appendix=await pdf.getPage(2);
    const rows=(await appendix.getTextContent()).items, annots=await appendix.getAnnotations();
    for (const {text} of assets) {
      const row=rows.find(r=>r.str===text);
      assert.ok(row,text);
      const x=row.transform[4]+row.width/2, y=row.transform[5]+row.height/2;
      const [hit]=annots.filter(({rect:[l,b,r,t]})=>x>=l && x<=r && y>=b && y<=t);
      assert.ok(hit);
      if (text==='unambiguous' || text==='offset-match') {
        assert.equal(hit.dest[1].name,'XYZ',text);
        assert.equal(hit.dest[2],text==='unambiguous'?42:47);
        const baseline=text==='unambiguous'?450:250;
        assert.ok(hit.dest[3]>=baseline && hit.dest[3]<=baseline+12);
      } else assert.equal(hit.dest[1].name,'Fit',text);
    }
  } finally { await task.destroy(); }
});
