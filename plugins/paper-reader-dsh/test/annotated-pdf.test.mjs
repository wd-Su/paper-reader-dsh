import assert from 'node:assert/strict';
import test from 'node:test';
import { inflateSync } from 'node:zlib';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFString, degrees, rgb } from 'pdf-lib';
import { AnnotationMode, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { makeAnnotatedPdf } from '../src/annotated-pdf.mjs';

const name=PDFName.of;
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXxkAAAAASUVORK5CYII=','base64');

test('legacy selection fragments export a single underline per line segment without crossing columns',async()=>{
  const input=await PDFDocument.create(), page=input.addPage([400,400]);
  page.drawText('multi',{x:40,y:320,size:12});page.drawText('span',{x:65,y:320,size:12});
  page.drawText('COLUMN',{x:236,y:320,size:12});page.drawText('next line',{x:40,y:294,size:12});
  const box=(x,y,w,h)=>({x:x/400,y:y/400,width:w/400,height:h/400});
  const rects=[box(35,63,270,49),box(40,68,25,14),box(64.7,68.3,26,13.7),
    box(236,68,48,14),box(40,94,51,14),box(40,94.1,51,13.9)];
  const data=await makeAnnotatedPdf({bytes:await input.save(),doc:{kind:'pdf',title:'Geometry',
    assets:[{id:'old',type:'annotation',style:'underline',page:1,quote:'multispan COLUMN next line',anchor:{rects}}]}});
  const output=await PDFDocument.load(data), mark=output.getPages()[0].node.Annots().lookup(0,PDFDict);
  const points=mark.lookup(name('QuadPoints'),PDFArray).asArray().map(n=>Number(n.asNumber().toFixed(2)));
  assert.deepEqual(points,[40,332,90.7,332,40,318,90.7,318,
    236,332,284,332,236,318,284,318,40,306,91,306,40,292,91,292]);
  const appearance=mark.lookup(name('AP'),PDFDict).lookup(name('N'));
  assert.equal(inflateSync(appearance.getContents()).toString().match(/ l S/g)?.length,3);
});

test('export preserves original page objects and projects highlights into a cropped and rotated PDF',async()=>{
  const input=await PDFDocument.create();
  const page=input.addPage([340,450]); page.setCropBox(10,30,200,300); page.setRotation(degrees(90));
  page.drawText('Original paper text',{x:45,y:80,size:12});
  page.node.addAnnot(input.context.register(input.context.obj({Type:'Annot',Subtype:'Link',Rect:[40,60,160,100],
    A:{S:'URI',URI:PDFString.of('https://example.org/paper/123')}})));
  const bytes=await input.save();
  const doc={kind:'pdf',title:'论文阅读测试',assets:[
    {id:'1',type:'annotation',group:'question',page:1,quote:'Original paper',text:'公式的假设是什么？',
      anchor:{rects:[{x:.2,y:.25,width:.3,height:.1}]}},
    {id:'2',type:'bookmark',page:1,text:'回到实验方法'},
    {id:'3',type:'qa',page:1,question:'如何比较？',answer:'保持相同样本量。',captures:[{ref:'pic',page:1}]}]};
  const merged=await makeAnnotatedPdf({bytes,doc,captureImages:new Map([['pic',{mime:'image/png',bytes:png}]])});
  const document=await PDFDocument.load(merged), pages=document.getPages();
  assert.equal(pages.length,2);
  assert.equal(pages[0].getRotation().angle,90);
  const crop=pages[0].getCropBox();
  assert.equal(crop.x,10); assert.equal(crop.y,30); assert.equal(crop.height,300);
  assert.ok(crop.width>200); // At 90° the visual bottom extends toward the PDF's +X.
  const annots=pages[0].node.Annots();
  assert.ok(annots.size()>2);
  const mark=annots.lookup(0,PDFDict);
  assert.equal(mark.get(name('Subtype')).toString(),'/Highlight');
  assert.deepEqual(mark.lookup(name('QuadPoints'),PDFArray).asArray().map(n=>n.asNumber()),[60,90,60,180,80,90,80,180]);
  assert.match(mark.get(name('Contents')).decodeText(),/公式的假设/);
  assert.equal(annots.lookup(1,PDFDict).lookup(name('A'),PDFDict).get(name('URI')).decodeText(),'https://example.org/paper/123');
  assert.equal(annots.lookup(2,PDFDict).lookup(name('Dest'),PDFArray).get(0).toString(),pages[1].ref.toString());
  assert.equal(pages[1].node.Annots().lookup(0,PDFDict).lookup(name('Dest'),PDFArray).get(0).toString(),pages[0].ref.toString());
  assert.ok(pages[1].node.Resources().lookup(name('XObject'),PDFDict).keys().length);

  const task=getDocument({data:merged, isEvalSupported:false, disableFontFace:true, useSystemFonts:false});
  try {
    const pdf=await task.promise, appendix=await pdf.getPage(2);
    const plain=(await appendix.getTextContent()).items.map(row=>row.str).join('');
    for (const expected of ['阅读笔记','论文阅读测试','公式的假设是什么？','回到实验方法','如何比较？','保持相同样本量。']) assert.ok(plain.includes(expected), expected);
    // A corrupt subset can still expose correct ToUnicode text while painting blank characters.
    const vp=appendix.getViewport({scale:1}), image=pdf.canvasFactory.create(Math.ceil(vp.width),Math.ceil(vp.height));
    try {
      await appendix.render({canvasContext:image.context,canvas:image.canvas,viewport:vp}).promise;
      for (let glyph=0;glyph<4;glyph++) {
        const pixels=image.context.getImageData(47+glyph*22,21,22,26).data;
        let ink=0;
        for(let i=0;i<pixels.length;i+=4) if(pixels[i]<150 && pixels[i+3]>200) ink++;
        assert.ok(ink>30,'Expected visible outlines for 阅读笔记 glyph '+glyph);
      }
    } finally { pdf.canvasFactory.destroy(image); }
  } finally { await task.destroy(); }
  assert.equal(await makeAnnotatedPdf({bytes,doc:{...doc,assets:[]}}),bytes);
});

test('custom colors reach visible appearances and a transparent textbox preserves the underlying page',async()=>{
  const input=await PDFDocument.create();
  input.addPage([340,450]).drawRectangle({x:200,y:220,width:40,height:35,color:rgb(.2,.6,.4)});
  const styles=['highlight','underline','wavy','strikeout'];
  const colors=['#FF0000','#00FF00','#0000FF','#FF00FF','#FFFF00','#00FFFF','#327F80'];
  const assets=styles.map((style,i)=>({id:style,type:'annotation',group:'question',page:1,style,color:colors[i],
    quote:'text',anchor:{rects:[{x:.1,y:.1+i*.1,width:.3,height:.04}]}}));
  assets.push({id:'sticky',type:'note',noteKind:'sticky',page:1,color:colors[4],text:'pin',placement:{x:.5,y:.1}},
    {id:'textbox',type:'note',noteKind:'textbox',page:1,color:colors[5],text:'box',placement:{x:.5,y:.4}},
    {...assets[0],id:'legacy',color:undefined});
  const bytes=await makeAnnotatedPdf({bytes:await input.save(),doc:{kind:'pdf',assets}});
  const saved=await PDFDocument.load(bytes);
  const annotations=saved.getPage(0).node.Annots().asArray().map(ref=>saved.context.lookup(ref));
  for (const [i,asset] of assets.entries()) {
    const dict=annotations.find(a=>a.get(name('NM'))?.decodeText()==='paper-reader-'+asset.id);
    const values=dict.lookup(name('C'),PDFArray).asArray().map(x=>x.asNumber());
    const expected=[1,3,5].map(start=>parseInt(colors[i].slice(start,start+2),16));
    assert.deepEqual(values.map(x=>Math.round(x*255)),asset.noteKind==='textbox'?[]:expected);
    const stream=dict.lookup(name('AP'),PDFDict).lookup(name('N'));
    const commands=inflateSync(stream.getContents()).toString('ascii');
    const channels=expected.map(x=>x/255).join(' ');
    const painting=asset.noteKind==='textbox' || ['underline','wavy','strikeout'].includes(asset.style) ? 'RG' : 'rg';
    assert.ok(commands.includes(channels+' '+painting),asset.id);
    if (asset.noteKind==='sticky') assert.match(commands,/0 0 0 rg BT \/NumberFont/);
  }
  const task=getDocument({data:bytes});
  try {
    const pdf=await task.promise, page=await pdf.getPage(1), viewport=page.getViewport({scale:1});
    const image=pdf.canvasFactory.create(viewport.width,viewport.height);
    try {
      // Check the colored source artwork through both the printed page content and the live annotation.
      for (const annotationMode of [AnnotationMode.DISABLE,AnnotationMode.ENABLE]) {
        await page.render({canvas:image.canvas,canvasContext:image.context,viewport,annotationMode}).promise;
        const [x,y]=viewport.convertToViewportPoint(225,230);
        assert.deepEqual(Array.from(image.context.getImageData(x,y,1,1).data),[51,153,102,255]);
      }
    } finally {pdf.canvasFactory.destroy(image);}
  } finally {await task.destroy();}
});

test('editable PDF ink paints separate strokes and taps at the same locations on cropped and rotated pages',async()=>{
  const input=await PDFDocument.create(), assets=[];
  const strokes=[[[.12,.22],[.40,.22],[.40,.48]],[[.70,.67]],[[0,1]]];
  for (const angle of [0,90,180,270]) {
    const page=input.addPage([340,450]), n=input.getPageCount();
    page.setCropBox(17,29,260,350);page.setRotation(degrees(angle));
    if (angle===90) page.node.set(name('UserUnit'),PDFNumber.of(2));
    assets.push({id:'ink'+n,type:'note',noteKind:'ink',page:n,group:'question',color:'#C41E50',lineWidth:8,strokes});
  }
  const bytes=await makeAnnotatedPdf({bytes:await input.save(),doc:{kind:'pdf',assets}});
  const task=getDocument({data:bytes,isEvalSupported:false});
  try {
    const pdf=await task.promise, appendix=await pdf.getPage(5);
    const links=(await appendix.getAnnotations()).filter(a=>a.contentsObj.str==='定位原文标注');
    assert.ok((await appendix.getTextContent()).items.some(row=>row.str.includes('自由画线')));
    for (let n=1;n<=4;n++) {
      const page=await pdf.getPage(n), vp=page.getViewport({scale:1});
      const [ink]=await page.getAnnotations();
      assert.equal(ink.subtype,'Ink');
      assert.deepEqual(page.view,[17,29,277,379]);
      assert.deepEqual(Array.from(ink.color),[196,30,80]);
      assert.equal(ink.borderStyle.width*page.userUnit,8);
      assert.equal(ink.inkLists.length,strokes.length);
      for (const [i,stroke] of strokes.entries()) {
        const expected=stroke.flatMap(([x,y])=>vp.convertToPdfPoint(x*vp.width,y*vp.height));
        assert.equal(ink.inkLists[i].length,expected.length);
        assert.ok(expected.every((v,j)=>Math.abs(v-ink.inkLists[i][j])<.001));
      }
      const link=links.find(a=>a.dest[0].num===page.ref.num);
      assert.ok(link && link.dest[1].name==='XYZ');
      assert.ok(Math.abs(link.dest[2]-ink.inkLists[0][0])<.001 && Math.abs(link.dest[3]-ink.inkLists[0][1])<.001);
      const image=pdf.canvasFactory.create(vp.width,vp.height);
      try {
        await page.render({canvas:image.canvas,canvasContext:image.context,viewport:vp}).promise;
        const pixel=(x,y)=>Array.from(image.context.getImageData(Math.floor(x*vp.width),Math.floor(y*vp.height),1,1).data).slice(0,3);
        for (const [x,y] of [[.25,.22],[.4,.4],[.7,.67],[.001,.999]]) assert.deepEqual(pixel(x,y),[196,30,80]);
        assert.deepEqual(pixel(.55,.575),[255,255,255]);
      } finally {pdf.canvasFactory.destroy(image);}
    }
  } finally {await task.destroy();}
});

test('PDF annotations use the current category label and color while underline remains an explicit style',async()=>{
  const input=await PDFDocument.create();input.addPage();
  const groups=[{id:'question',label:'现场观察',color:'#FF6633'}];
  const rects=[{x:.2,y:.2,width:.35,height:.05}];
  const assets=[undefined,'underline'].map((style,i)=>({id:'m'+i,page:1,type:'annotation',group:'question',style,text:'记录',anchor:{rects}}));
  const data=await makeAnnotatedPdf({bytes:await input.save(),doc:{kind:'pdf',groups,assets}});
  const parsed=await PDFDocument.load(data), annots=parsed.getPage(0).node.Annots();
  for (const [i,subtype] of ['Highlight','Underline'].entries()) {
    const dict=annots.lookup(i,PDFDict);
    assert.equal(dict.get(name('T')).decodeText(),'现场观察');
    assert.equal(dict.get(name('Subtype')).decodeText(),subtype);
    assert.deepEqual(dict.lookup(name('C'),PDFArray).asArray().map(x=>Math.round(x.asNumber()*255)),[255,102,51]);
    const operators=inflateSync(dict.lookup(name('AP'),PDFDict).lookup(name('N')).getContents()).toString('ascii');
    assert.equal(operators.includes('/Line gs'),i===1);
    assert.doesNotMatch(operators,/\[1\.2 2\]/);
  }
  const task=getDocument({data,isEvalSupported:false});
  try {
    const pdf=await task.promise, appendix=await pdf.getPage(2);
    assert.ok((await appendix.getTextContent()).items.some(row=>row.str.includes('现场观察')));
  } finally {await task.destroy();}
});

test('long notes flow over pages and old text-only highlights retain their source quotations',async()=>{
  const input=await PDFDocument.create(); input.addPage();
  const data=await makeAnnotatedPdf({bytes:await input.save(),doc:{kind:'pdf',title:'Long notes',assets:[
    {type:'annotation',page:1,quote:'旧版摘录',text:'跨页归档。'.repeat(1100)+'最后一句。',anchor:{start:0,end:4}},
    {type:'note',page:3,text:'旧笔记的页码'}
  ]}});
  const task=getDocument({data,isEvalSupported:false});
  try {
    const pdf=await task.promise;
    assert.ok(pdf.numPages>3);
    let combined='';
    for (let i=2;i<=pdf.numPages;i++) combined+=(await (await pdf.getPage(i)).getTextContent()).items.map(v=>v.str).join('');
    assert.ok(combined.includes('旧版摘录') && combined.includes('最后一句。') && combined.includes('旧笔记的页码'));
  } finally { await task.destroy(); }
});

test('positioned notes keep their original page anchors, editable text and closed sticky popups',async()=>{
  const input=await PDFDocument.create(), assets=[];
  const fullSticky='便利贴里的长总结。'.repeat(23)+'最后一个想法。';
  const fullBox='中文文本框的可见内容。'.repeat(12)+'完整文本框末句。';
  for (const angle of [0,90,180,270]) {
    const page=input.addPage([420,510]), pageNumber=input.getPageCount();
    page.setCropBox(21,47,350,400); page.setRotation(degrees(angle));
    assets.push({id:'s'+angle,type:'note',noteKind:'sticky',page:pageNumber,group:'idea',
      placement:{x:.1,y:.28},text:fullSticky,tags:['待验证']},
    {id:'b'+angle,type:'note',noteKind:'textbox',page:pageNumber,group:'method',
      placement:{x:.3,y:.2,width:.45,height:.13},text:fullBox,tags:['要复核']});
  }
  assets.push({id:'n',type:'note',page:1,text:'普通页笔记正文。'});
  const original=await input.save(), bytes=await makeAnnotatedPdf({bytes:original,doc:{kind:'pdf',assets}});
  const saved=await PDFDocument.load(bytes);
  const source=getDocument({data:original,isEvalSupported:false});
  const output=getDocument({data:bytes,isEvalSupported:false,disableFontFace:true,useSystemFonts:false});
  try {
    const pdf=await output.promise, before=await source.promise;
    for (let i=1;i<=4;i++) {
      const page=await pdf.getPage(i), vp=page.getViewport({scale:1});
      const old=(await before.getPage(i)).getViewport({scale:1}), annots=await page.getAnnotations();
      const sticky=annots.find(a=>a.subtype==='Text'), box=annots.find(a=>a.subtype==='FreeText');
      assert.equal(sticky.contentsObj.str,fullSticky);
      assert.equal(box.contentsObj.str,fullBox);
      const raw=saved.getPages()[i-1].node.Annots().lookup(0,PDFDict);
      assert.equal(raw.lookup(name('Popup'),PDFDict).get(name('Open')).toString(),'false');
      assert.match(raw.get(name('Subj')).decodeText(),/#待验证/);
      const freeText=saved.getPages()[i-1].node.Annots().asArray().map(ref=>saved.context.lookup(ref))
        .find(dict=>dict.get(name('Subtype')).toString()==='/FreeText');
      assert.match(freeText.get(name('Subj')).decodeText(),/^方法.*#要复核$/);
      const pin=vp.convertToViewportPoint(sticky.rect[0],sticky.rect[3]);
      assert.ok(Math.abs(pin[0]-.1*old.width)<.01 && Math.abs(pin[1]-.28*old.height)<.01);
      const [x0,y0,x1,y1]=vp.convertToViewportRectangle(box.rect);
      const close=(a,b)=>assert.ok(Math.abs(a-b)<.01,a+' != '+b);
      close(Math.min(x0,x1),old.width*.3); close(Math.max(x0,x1),old.width*.75);
      close(Math.min(y0,y1),old.height*.2); close(Math.max(y0,y1),old.height*.33);
      const sourceText=(await page.getTextContent()).items.map(row=>row.str).join('');
      assert.ok(!sourceText.includes('便利贴里的'));
      assert.ok(sourceText.includes('中文文本框') && sourceText.includes('…') && !sourceText.includes('完整文本框末句'));
      if (i===1) assert.ok(sourceText.includes('普通页笔记正文'));
      close(vp.width,old.width);
      assert.ok(vp.height>old.height,'A sticky adds its own link below the source page');
      // Render the interior, avoiding the colored border. A missing or broken
      // CJK appearance font would otherwise pass the annotation metadata checks.
      const image=pdf.canvasFactory.create(Math.ceil(vp.width),Math.ceil(vp.height));
      try {
        await page.render({canvas:image.canvas,canvasContext:image.context,viewport:vp,annotationMode:AnnotationMode.DISABLE}).promise;
        const inner=image.context.getImageData(Math.ceil(old.width*.3)+3,Math.ceil(old.height*.2)+2,70,16).data;
        let dark=0;
        for (let j=0;j<inner.length;j+=4) if (inner[j]<130 && inner[j+3]>200) dark++;
        assert.ok(dark>45,'Expected visible Chinese textbox on page '+i);
      } finally { pdf.canvasFactory.destroy(image); }
    }
    let appendix='';
    for (let i=5;i<=pdf.numPages;i++) appendix+=(await (await pdf.getPage(i)).getTextContent()).items.map(r=>r.str).join('');
    assert.ok(appendix.includes(fullSticky) && appendix.includes(fullBox) && appendix.includes('#待验证') && appendix.includes('#要复核'));
  } finally { await source.destroy();await output.destroy(); }
});

test('each printed sticky action opens its own appendix entry, including on crowded or rotated page edges',async()=>{
  const input=await PDFDocument.create(), assets=[];
  const points=[[0,0],[1,0],[0,1],[1,1],[1,.93],[1,.93]];
  for (const angle of [0,90,180,270]) {
    const source=input.addPage([410,460]), page=input.getPageCount();
    source.setCropBox(24,31,320,360); source.setRotation(degrees(angle));
    if (angle===90) source.node.set(name('UserUnit'),PDFNumber.of(2));
    for (const [i,[x,y]] of points.entries()) assets.push({
      type:'note',noteKind:'sticky',id:'pin-'+angle+'-'+i,page,placement:{x,y},text:'Note '+angle+' / '+i});
    assets.push({type:'note',page,text:'普通页笔记'});
  }
  const bytes=await makeAnnotatedPdf({bytes:await input.save(),doc:{kind:'pdf',title:'多处页边便利贴',assets}});
  const raw=await PDFDocument.load(bytes);
  const task=getDocument({data:bytes,isEvalSupported:false,disableFontFace:true,useSystemFonts:false});
  try {
    const pdf=await task.promise;
    for (let p=1;p<=4;p++) {
      const page=await pdf.getPage(p), vp=page.getViewport({scale:1}), annots=await page.getAnnotations();
      const links=annots.filter(a=>a.subtype==='Link' && a.contentsObj.str==='查看便利贴全文');
      const stickers=annots.filter(a=>a.subtype==='Text');
      assert.equal(links.length,points.length); assert.equal(stickers.length,points.length);
      const pageText=(await page.getTextContent()).items.map(t=>t.str).join('');
      assert.equal(pageText.split('看全文').length-1,points.length);
      const rawAnnots=raw.getPage(p-1).node.Annots().asArray().map(ref=>raw.context.lookup(ref));
      const rects=links.map(a=>{
        const [x,y,r,b]=vp.convertToViewportRectangle(a.rect);
        return [Math.min(x,r),Math.min(y,b),Math.max(x,r),Math.max(y,b)];
      });
      const pins=stickers.map(a=>{
        const [x,y]=vp.convertToViewportPoint(a.rect[0],a.rect[3]); return [x,y,x+18,y+18];
      });
      const overlap=([l,t,r,b],[x,y,right,bottom])=>Math.min(r,right)-Math.max(l,x)>.001 && Math.min(b,bottom)-Math.max(t,y)>.001;
      const image=pdf.canvasFactory.create(Math.ceil(vp.width),Math.ceil(vp.height));
      try {
        await page.render({canvas:image.canvas,canvasContext:image.context,viewport:vp,annotationMode:AnnotationMode.DISABLE}).promise;
        for (const [i,link] of links.entries()) {
          const pin=stickers[i], wanted=pin.contentsObj.str;
          const rawPin=rawAnnots.findIndex(a=>a.get(name('Subtype')).toString()==='/Text' && a.get(name('Contents')).decodeText()===wanted);
          assert.equal(rawAnnots[rawPin+1].get(name('Subtype')).toString(),'/Popup');
          assert.equal(rawAnnots[rawPin+2].get(name('NM')).decodeText(),'paper-reader-sticky-link-pin-'+((p-1)*90)+'-'+i);
          const appendix=await pdf.getPage(await pdf.getPageIndex(link.dest[0])+1);
          const body=(await appendix.getTextContent()).items.find(row=>row.str===wanted);
          assert.ok(body && Math.abs(link.dest[3]-body.transform[5]-36)<.01,wanted);
          assert.equal(link.dest[1].name,'XYZ');
          const box=rects[i];
          assert.ok(Math.abs(box[3]-box[1]-16)<.01,'The label retains its physical size with non-default UserUnit');
          const oldHeight=(page.rotate%180===0 ? 360 : 320)*page.userUnit;
          assert.ok(box[0]>=-.001 && box[1]>=oldHeight-.001 && box[2]<=vp.width+.001 && box[3]<=vp.height+.001);
          assert.ok(!pins.some(other=>overlap(box,other)) && !rects.some((other,j)=>j!==i && overlap(box,other)));
          for (const rect of [box,pins[i]]) {
            const pixels=image.context.getImageData(Math.round(rect[0]),Math.round(rect[1]),Math.floor(rect[2]-rect[0]),Math.floor(rect[3]-rect[1])).data;
            let ink=0;
            for (let j=0;j<pixels.length;j+=4) if (pixels[j]<180 && pixels[j+1]<155) ink++;
            assert.ok(ink>20,'Expected printed ink when annotations are hidden: '+wanted);
          }
        }
      } finally {pdf.canvasFactory.destroy(image);}
    }
  } finally {await task.destroy();}
});

test('export prints the selected physical textbox size in regular page content and retains the interactive full text',async()=>{
  const input=await PDFDocument.create(), text='字号核对';
  const shared=input.context.register(input.context.obj([]));
  const sizes=[8,24,18.5,undefined], assets=[];
  for (let i=0;i<=sizes.length;i++) {
    const page=input.addPage([310,240]);
    page.node.set(PDFName.Contents,shared);
    if (i===2) page.node.set(name('UserUnit'),PDFNumber.of(2));
    if (i<sizes.length) assets.push({id:'box'+i,type:'note',noteKind:'textbox',page:i+1,
      fontSize:sizes[i],placement:{x:.15,y:.2,width:.66,height:.35},text});
  }
  const bytes=await makeAnnotatedPdf({bytes:await input.save(),doc:{kind:'pdf',assets}});
  const output=getDocument({data:bytes,isEvalSupported:false,disableFontFace:true,useSystemFonts:false});
  try {
    const pdf=await output.promise, glyphHeights=[];
    for (let i=0;i<sizes.length;i++) {
      const page=await pdf.getPage(i+1), size=sizes[i] ?? 10;
      const item=(await page.getTextContent()).items.find(row=>row.str===text);
      assert.ok(item,'Text extraction must see the actual original-page textbox');
      assert.equal(item.height*page.userUnit,size);
      const annotation=(await page.getAnnotations()).find(a=>a.subtype==='FreeText');
      assert.equal(annotation.contentsObj.str,text);
      assert.equal(annotation.defaultAppearanceData.fontSize*page.userUnit,size);
      const vp=page.getViewport({scale:1}), image=pdf.canvasFactory.create(vp.width,vp.height);
      try {
        await page.render({canvas:image.canvas,canvasContext:image.context,viewport:vp,annotationMode:AnnotationMode.DISABLE}).promise;
        const w=Math.floor(vp.width*.66)-6,h=Math.floor(vp.height*.35)-6;
        const pixels=image.context.getImageData(Math.ceil(vp.width*.15)+3,Math.ceil(vp.height*.2)+3,w,h).data;
        let first=h,last=-1;
        for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
          if (pixels[4*(y*w+x)]<145) {first=Math.min(first,y);last=y;break;}
        }
        const glyphHeight=last-first+1;
        assert.ok(glyphHeight>=size*.70 && glyphHeight<=size*1.15,'Painted glyph height '+glyphHeight+' for '+size+' pt');
        glyphHeights.push(glyphHeight);
      } finally {pdf.canvasFactory.destroy(image);}
    }
    assert.ok(glyphHeights[1]>2.4*glyphHeights[0]);
    const plain=await pdf.getPage(5);
    assert.equal((await plain.getTextContent()).items.length,0,'Unannotated pages with shared streams must stay blank');
  } finally {await output.destroy();}
});

test('tags travel with their comments and print in full across appendix pages',async()=>{
  const input=await PDFDocument.create(); input.addPage([340,480]);
  const anchor={rects:[{x:.2,y:.2,width:.25,height:.04}]};
  const tags=['航线','Risk assessment'];
  const manyTags=Array.from({length:12},(_,i)=>'第'+(i+1)+'组多目标航行优化风险分析及其假设条件与适用范围');
  const short='关注风险估计的适用范围。', long='先核对假设条件。'.repeat(340)+'末尾备注';
  const bytes=await makeAnnotatedPdf({bytes:await input.save(),doc:{kind:'pdf',assets:[
    {id:'tagged',type:'annotation',page:1,text:short,tags,anchor},
    {id:'existing',type:'annotation',page:1,quote:'没有标签的旧选区',anchor},
    {id:'long',type:'note',page:1,text:long,tags:manyTags},
  ]}});
  const saved=await PDFDocument.load(bytes);
  const comments=saved.getPages()[0].node.Annots();
  assert.equal(comments.lookup(0,PDFDict).get(name('Contents')).decodeText(),short+'\n\n标签　#航线　#Risk assessment');
  assert.equal(comments.lookup(1,PDFDict).get(name('Contents')).decodeText(),'没有标签的旧选区');
  const task=getDocument({data:bytes,isEvalSupported:false});
  try {
    const pdf=await task.promise;
    assert.ok(pdf.numPages>2);
    async function visibleText(n) {
      const page=await pdf.getPage(n);
      return (await page.getTextContent()).items.map(v=>v.str).join('').replace(/\s+/gu,'');
    }
    const footer=await visibleText(1);
    assert.ok(footer.includes(short) && footer.includes('#航线#Riskassessment'));
    assert.ok(footer.includes('先核对假设条件。') && !footer.includes(manyTags[0]));
    let appendix='';
    for (let n=2;n<=pdf.numPages;n++) appendix+=await visibleText(n);
    assert.ok(appendix.includes('#航线#Riskassessment'));
    assert.ok(appendix.indexOf('末尾备注')<appendix.indexOf('#'+manyTags[0]));
    for (const tag of manyTags) assert.ok(appendix.includes('#'+tag),tag);
  } finally { await task.destroy(); }
});

test('all four rotations match the viewer coordinates without changing other pages sharing Annots',async()=>{
  const input=await PDFDocument.create(), shared=input.context.register(input.context.obj([]));
  const assets=[];
  for (const angle of [0,90,180,270,0]) {
    const p=input.addPage([200,300]);
    p.setCropBox(-15,20,150,310); p.setRotation(degrees(angle));
    p.node.set(name('Annots'),shared);
    if (input.getPageCount()<=4) assets.push({id:String(angle),type:'annotation',page:input.getPageCount(),text:'页内标记',
      anchor:{rects:[{x:.2,y:.1,width:.4,height:.1}]}});
  }
  const originalBytes=await input.save();
  const bytes=await makeAnnotatedPdf({bytes:originalBytes,doc:{kind:'pdf',title:'旋转页',assets}});
  const data=await PDFDocument.load(bytes);
  assert.equal(data.getPages()[4].node.Annots().size(),0);
  const task=getDocument({data:bytes,isEvalSupported:false});
  const source=getDocument({data:originalBytes,isEvalSupported:false});
  try {
    const reader=await task.promise, original=await source.promise;
    for (let page=1;page<=4;page++) {
      const vp=(await original.getPage(page)).getViewport({scale:1});
      const merged=await reader.getPage(page), extended=merged.getViewport({scale:1});
      assert.equal(vp.width,extended.width); assert.ok(extended.height>vp.height);
      const links=(await merged.getAnnotations()).filter(a=>a.subtype==='Link');
      for (const link of links) {
        const box=extended.convertToViewportRectangle(link.rect);
        assert.ok(Math.min(box[1],box[3])>=vp.height && Math.max(box[1],box[3])<=extended.height);
      }
      const mark=data.getPages()[page-1].node.Annots().lookup(0,PDFDict);
      const quad=mark.lookup(name('QuadPoints'),PDFArray).asArray().map(x=>x.asNumber());
      const expected=[[.2,.1],[.6,.1],[.2,.2],[.6,.2]].flatMap(([x,y])=>vp.convertToPdfPoint(x*vp.width,y*vp.height));
      assert.ok(expected.every((x,i)=>Math.abs(quad[i]-x)<.001));
    }
  } finally { await task.destroy(); await source.destroy(); }
});

test('written notes take precedence over plain selections in a bounded, printable, linked footer',async()=>{
  const input=await PDFDocument.create(); input.addPage([550,650]); input.addPage([550,650]);
  const styles=['highlight','underline','wavy','strikeout'], groups=['evidence','idea','method','limitation'];
  const assets=styles.map((style,i)=>({page:1,type:'annotation',id:'s'+i,style,group:groups[i],
    quote:'Plain selection '+i,anchor:{rects:[{x:.2,y:.1+i*.1,width:.35,height:.03}]}}));
  assets.push({id:'n1',page:1,type:'note',text:'必须核对观测尺度。'},
    {id:'n2',page:1,type:'annotation',quote:'Old selection',text:'这条批注没有定位坐标。'});
  const bytes=await makeAnnotatedPdf({bytes:await input.save(),doc:{kind:'pdf',assets}});
  const saved=await PDFDocument.load(bytes), [original,unchanged,appendix]=saved.getPages();
  assert.deepEqual(unchanged.getCropBox(),{x:0,y:0,width:550,height:650});
  const arr=original.node.Annots().asArray().map(x=>saved.context.lookup(x));
  assert.deepEqual(arr.slice(0,4).map(x=>x.get(name('Subtype')).toString()),['/Highlight','/Underline','/Squiggly','/StrikeOut']);
  assert.deepEqual(arr.slice(0,4).map(x=>x.get(name('T')).decodeText()),['证据','想法','方法','局限']);
  const dest=arr.slice(4).map(x=>x.lookup(name('Dest'),PDFArray));
  assert.ok(dest.every(x=>x.get(0).toString()===appendix.ref.toString()));
  // Rows for two different notes on the same appendix page target their own headings.
  assert.notEqual(dest[1].get(3).asNumber(),dest[2].get(3).asNumber());
  const task=getDocument({data:bytes,isEvalSupported:false});
  try {
    const pdf=await task.promise;
    const first=await pdf.getPage(1), text=(await first.getTextContent()).items.map(row=>row.str).join('');
    for (const expected of ['本页批注','必须核对观测尺度。','这条批注没有定位坐标。','另有 3 条']) assert.ok(text.includes(expected),expected);
    assert.ok(text.indexOf('必须核对')<text.indexOf('Plain selection'));
    const full=(await (await pdf.getPage(3)).getTextContent()).items.map(row=>row.str).join('');
    for (const label of ['高亮','下划线','波浪线','删除线','想法','方法','局限','Plain selection 3']) assert.ok(full.includes(label),label);
  } finally { await task.destroy(); }
});
