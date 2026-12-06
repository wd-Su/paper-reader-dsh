import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { PDFDocument, PDFName, PDFNumber, PDFString, degrees, rgb } from 'pdf-lib';
import { AnnotationMode, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { makeAnnotatedPdf } from '../src/annotated-pdf.mjs';

const originalLink='https://example.org/edge-link', croppedLink='https://example.org/cropped-link';
const partialLink='https://example.org/partially-visible-link';
const linkRect=[30,33,100,46];

function fillSource(page,doc) {
  // Paint even the invisible MediaBox margins to reveal accidental CropBox expansion.
  page.drawRectangle({x:0,y:0,width:410,height:460,color:rgb(1,0,1)});
  page.drawRectangle({x:24,y:31,width:320,height:360,color:rgb(.94,.92,.86)});
  for(let n=0;n<15;n++) {
    const y=31+n*24;
    page.drawLine({start:{x:24,y},end:{x:344,y:y+18},thickness:2,color:rgb(.2,.55,.45)});
  }
  for(const [word,x,y] of [['Left',24.2,210],['Right',322,210],['Top',170,383],['Bottom',170,32]]) {
    page.drawText(word,{x,y,size:9,color:rgb(.1,.12,.2)});
  }
  function addUri(rect,uri) {
    const link=doc.context.obj({Type:'Annot',Subtype:'Link',Rect:rect,Border:[0,0,0],A:{S:'URI',URI:PDFString.of(uri)}});
    page.node.addAnnot(doc.context.register(link));
  }
  addUri(linkRect,originalLink);
  addUri([160,21,210,40],partialLink);
  for (const rect of [[3,195,19,210],[351,195,368,210],[154,9,171,24],[154,400,171,415]]) addUri(rect,croppedLink);
}

async function render(doc,page,viewport) {
  const image=doc.canvasFactory.create(Math.ceil(viewport.width),Math.ceil(viewport.height));
  try {
    await page.render({canvas:image.canvas,canvasContext:image.context,viewport,annotationMode:AnnotationMode.DISABLE}).promise;
    return image.context.getImageData(0,0,image.canvas.width,image.canvas.height);
  } finally {doc.canvasFactory.destroy(image);}
}

test('printed sticky links preserve the source image, selected text and links up to a rotated crop boundary',async()=>{
  const input=await PDFDocument.create(), assets=[];
  for (const angle of [0,90,180,270]) {
    const page=input.addPage([410,460]), number=input.getPageCount();
    page.setCropBox(24,31,320,360);page.setRotation(degrees(angle));
    if(angle===90) page.node.set(PDFName.of('UserUnit'),PDFNumber.of(2));
    fillSource(page,input);
    for(const [i,[x,y]] of [[.21,.45],[.46,.45],[1,1]].entries()) {
      assets.push({id:'pin-'+number+'-'+i,type:'note',noteKind:'sticky',page:number,placement:{x,y},text:'Entry '+number+'-'+i});
    }
    if(angle!==180) assets.push({id:'page-'+number,type:'note',page:number,text:'A written page note'});
  }
  const sourceBytes=await input.save(), result=await makeAnnotatedPdf({bytes:sourceBytes,doc:{kind:'pdf',assets}});
  const standardFontDataUrl=fileURLToPath(new URL('standard_fonts/',import.meta.resolve('pdfjs-dist/package.json'))).replaceAll('\\','/');
  const options={isEvalSupported:false,disableFontFace:true,useSystemFonts:false,standardFontDataUrl};
  const sourceTask=getDocument({data:sourceBytes,...options}), resultTask=getDocument({data:result,...options});
  try {
    const [sourceDoc,doc]=await Promise.all([sourceTask.promise,resultTask.promise]);
    for (let p=1;p<=4;p++) {
      const source=await sourceDoc.getPage(p), old=source.getViewport({scale:1});
      const page=await doc.getPage(p), vp=page.getViewport({scale:1});
      assert.equal(vp.width,old.width);assert.ok(vp.height>old.height);
      const {items,styles}=await page.getTextContent(), allText=items.map(t=>t.str).join('');
      assert.ok(['Left','Right','Top','Bottom'].every(word=>allText.includes(word)));
      const annots=await page.getAnnotations();
      assert.deepEqual(annots.find(a=>a.url===originalLink)?.rect,linkRect);
      const visibleLinkRect=(viewport,rect)=>{
        const [x,y,r,b]=viewport.convertToViewportRectangle(rect);
        return [Math.max(0,Math.min(x,r)),Math.max(0,Math.min(y,b)),
          Math.min(viewport.width,Math.max(x,r)),Math.min(viewport.height,Math.max(y,b))];
      };
      assert.deepEqual(visibleLinkRect(vp,annots.find(a=>a.url===partialLink).rect),
        visibleLinkRect(old,[160,21,210,40]),'A source link gained a hit target over the new footer');
      const links=annots.filter(a=>a.contentsObj?.str==='查看便利贴全文');
      assert.equal(links.length,3);
      for(const link of links) {
        const [x,y,r,b]=vp.convertToViewportRectangle(link.rect);
        assert.ok(Math.min(y,b)>=old.height-.01 && Math.max(y,b)<=vp.height+.01,'Original text intercepted by a link');
        assert.ok(Math.min(x,r)>=-.01 && Math.max(x,r)<=vp.width+.01);
      }
      for (const hidden of annots.filter(a=>a.url===croppedLink && !(a.annotationFlags & (1|2|32)))) {
        const [x,y,r,b]=vp.convertToViewportRectangle(hidden.rect);
        assert.ok(Math.max(x,r)<=0 || Math.min(x,r)>=vp.width || Math.max(y,b)<=0 || Math.min(y,b)>=vp.height,
          'An external link hidden by the original CropBox became clickable');
      }
      const labels=items.filter(row=>row.str?.includes('看全文'));
      assert.equal(labels.length,3);
      for(const label of labels) {
        const [a,b,c,d,x,y]=label.transform, {ascent,descent}=styles[label.fontName];
        const baseline=Math.hypot(a,b);
        for (const w of [0,label.width]) for (const h of [descent,ascent]) {
          const [,screenY]=vp.convertToViewportPoint(x+w*a/baseline+h*c,y+w*b/baseline+h*d);
          assert.ok(screenY>=old.height-.01 && screenY<=vp.height+.01,'Printed glyphs must be entirely in the new footer');
        }
      }
      const pins=annots.filter(a=>a.subtype==='Text').map(a=>vp.convertToViewportPoint(a.rect[0],a.rect[3]));
      const before=await render(sourceDoc,source,old), after=await render(doc,page,vp);
      for (let k=0;k<before.data.length;k+=4) {
        if(before.data[k]===after.data[k] && before.data[k+1]===after.data[k+1] && before.data[k+2]===after.data[k+2]) continue;
        const x=(k/4)%old.width, y=Math.floor(k/4/old.width);
        assert.ok(pins.some(([l,t])=>x>=l-1 && x<=l+19 && y>=t-1 && y<=t+19),
          'Source page '+p+' changed outside all pin rectangles at '+x+','+y);
      }
      for (let k=before.data.length;k<after.data.length;k+=4) {
        if(after.data[k]>230 && after.data[k+1]<25 && after.data[k+2]>230) assert.fail('Cropped paint leaked into the footer');
      }
    }
  } finally {await Promise.all([sourceTask.destroy(),resultTask.destroy()]);}
});
