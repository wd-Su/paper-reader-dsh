import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import fontkit from '@pdf-lib/fontkit';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, PDFStream, PDFString, clip, concatTransformationMatrix, drawEllipse, drawObject, endPath, numberToString, popGraphicsState, pushGraphicsState, rectangle, rgb } from 'pdf-lib';
import assetTags from '../ui/asset-tags.cjs';
import markGeometry from '../ui/mark-geometry.cjs';
import { findQuoteLocations } from './pdf-quote-locations.mjs';

const ink = rgb(.16,.17,.25);
function rgbChannels(hex) {
  return [1,3,5].map(start=>parseInt(hex.slice(start,start+2),16)/255);
}
function groupColor(asset) {
  return rgbChannels(asset.groupInfo.color);
}
function markColor(asset) {
  return asset.color ? rgbChannels(assetTags.normalizeColor(asset.color)) : groupColor(asset);
}
const purple = rgbChannels(assetTags.groupColors.evidence);
const muted = rgb(.34,.36,.45);
const sheet = {width:595.28,height:841.89,margin:47,bottom:55};
const fontFile = new URL('./fonts/NotoSansSC-Regular.ttf.gz',import.meta.url);
const categories = {annotation:'批注', note:'笔记', bookmark:'书签', qa:'收藏问答'};
const positionedKinds = assetTags.noteKindLabels;
const markStyles = {
  highlight:['Highlight','高亮'], underline:['Underline','下划线'],
  wavy:['Squiggly','波浪线'], strikeout:['StrikeOut','删除线'],
};

function tagLabel(asset) {
  return asset.tags?.length ? '标签　'+asset.tags.map(tag=>'#'+tag).join('　') : '';
}

// PDF.js displays the intersection of MediaBox and CropBox, with inherited Rotate applied.
function visibleBounds(page) {
  const crop=page.getCropBox(), media=page.getMediaBox();
  let left=Math.max(crop.x,media.x), bottom=Math.max(crop.y,media.y);
  let right=Math.min(crop.x+crop.width,media.x+media.width), top=Math.min(crop.y+crop.height,media.y+media.height);
  if (right<=left || top<=bottom) {
    left=media.x; bottom=media.y; right=left+media.width; top=bottom+media.height;
  }
  return [left,bottom,right,top];
}

function displayToPage(page) {
  const [left,bottom,right,top]=visibleBounds(page);
  const w=right-left, h=top-bottom, angle=((page.getRotation().angle%360)+360)%360;
  return (x,y) => {
    switch(angle) {
      case 90: return [left+y*w,bottom+x*h];
      case 180: return [right-x*w,bottom+y*h];
      case 270: return [right-y*w,top-x*h];
      default: return [left+x*w,top-y*h];
    }
  };
}
function pageUserUnit(page) {
  const unit=page.node.lookup(PDFName.of('UserUnit'))?.asNumber?.();
  return Number.isFinite(unit) && unit>0 ? unit : 1;
}

function numbers(dict,key) {
  const array=dict.lookup(PDFName.of(key));
  return array instanceof PDFArray ? array.asArray().map((_,i)=>array.lookup(i)?.asNumber?.()) : [];
}

// Restrict an existing annotation appearance to its formerly visible portion.
// Changing /Rect alone would rescale the original drawing to the smaller box.
function clippedAppearances(pdf,ap,original,visible) {
  function crop(ref,level) {
    const value=pdf.context.lookup(ref);
    if (value instanceof PDFDict && level<2) {
      const states=value.clone();
      for (const [k,r] of value.entries()) states.set(k,crop(r,level+1));
      return states;
    }
    if (!(value instanceof PDFStream)) return ref;
    const [x0,y0,x1,y1]=numbers(value.dict,'BBox');
    const [a=1,b=0,c=0,d=1,e=0,f=0]=numbers(value.dict,'Matrix');
    const xs=[],ys=[];
    for (const x of [x0,x1]) for (const y of [y0,y1]) {
      xs.push(a*x+c*y+e);ys.push(b*x+d*y+f);
    }
    const left=Math.min(...xs),bottom=Math.min(...ys);
    const sx=(original[2]-original[0])/(Math.max(...xs)-left),sy=(original[3]-original[1])/(Math.max(...ys)-bottom);
    if (![sx,sy].every(Number.isFinite)) return ref;
    const matrix=[sx,0,0,sy,original[0]-sx*left,original[1]-sy*bottom];
    const drawing=ref===value ? pdf.context.register(value) : ref;
    return pdf.context.register(pdf.context.flateStream('q '+matrix.map(n=>pdf.context.obj(n).toString()).join(' ')+' cm /Source Do Q',{
      Type:'XObject',Subtype:'Form',BBox:visible,Resources:{XObject:{Source:drawing}},
    }));
  }
  return crop(ap,0);
}

function clipOriginalContents(pdf,page,bounds) {
  if (!page.node.Contents()) return;
  page.node.normalize();
  const clipStream=pdf.context.register(pdf.context.contentStream([pushGraphicsState(),
    rectangle(bounds[0],bounds[1],bounds[2]-bounds[0],bounds[3]-bounds[1]),clip(),endPath()]));
  page.node.wrapContentStreams(clipStream,pdf.context.getPopGraphicsStateContentStream());
}

// Only annotations touching the new strip can be newly exposed. Preserve all
// other references, including widgets whose identity belongs to an AcroForm.
function clipOriginalAnnotations(pdf,page,annotations,bounds,expanded) {
  const growth=[bounds[0]-expanded[0],bounds[1]-expanded[1],expanded[2]-bounds[2],expanded[3]-bounds[3]];
  const edge=growth.indexOf(Math.max(...growth)), strip=[...expanded];
  strip[(edge+2)%4]=bounds[edge];
  const hidden=new Set(),copies=new Map();
  const popup=PDFName.of('Popup'), parent=PDFName.of('Parent'), relation=[popup,parent];
  function copy(ref,dict) {
    if (!copies.has(ref)) {
      const node=dict.clone();
      // AcroForm Kids refer to the widget by object identity. An ordinary widget
      // belongs to just this page, so its adjusted view can retain that identity.
      const widget=dict.get(PDFName.of('Subtype'))===PDFName.of('Widget');
      const exclusive=widget && ref instanceof PDFRef && !pdf.getPages().some(other=>
        other!==page && other.node.Annots()?.asArray().includes(ref));
      if (exclusive) pdf.context.assign(ref,node);
      copies.set(ref,{node,ref:exclusive ? ref : pdf.context.register(node)});
    }
    return copies.get(ref).node;
  }
  for (const ref of annotations) {
    const dict=pdf.context.lookup(ref);
    if (!(dict instanceof PDFDict)) continue;
    const coords=numbers(dict,'Rect');
    if (coords.length!==4 || !coords.every(Number.isFinite)) continue;
    const [x0,y0,x1,y1]=coords;
    const rect=[Math.min(x0,x1),Math.min(y0,y1),Math.max(x0,x1),Math.max(y0,y1)];
    if (rect[0]>=strip[2] || rect[1]>=strip[3] || rect[2]<=strip[0] || rect[3]<=strip[1]) continue;
    const visible=[Math.max(rect[0],bounds[0]),Math.max(rect[1],bounds[1]),Math.min(rect[2],bounds[2]),Math.min(rect[3],bounds[3])];
    if (visible.every((n,i)=>n===rect[i])) continue;
    if (visible[0]>=visible[2] || visible[1]>=visible[3]) {hidden.add(ref);continue;}
    const node=copy(ref,dict);
    node.set(PDFName.of('Rect'),pdf.context.obj(visible));
    const ap=dict.get(PDFName.of('AP'));
    if (ap) node.set(PDFName.of('AP'),clippedAppearances(pdf,ap,rect,visible));
    const points=numbers(dict,'QuadPoints');
    if (points.length && points.every(Number.isFinite)) node.set(PDFName.of('QuadPoints'),pdf.context.obj(points.map((v,i)=>
      Math.min(visible[i%2+2],Math.max(visible[i%2],v)))));
  }
  if (!hidden.size && !copies.size) return annotations;
  for (const ref of annotations) {
    const dict=pdf.context.lookup(ref);
    if (!(dict instanceof PDFDict)) continue;
    if (dict.get(PDFName.of('Subtype'))===popup && hidden.has(dict.get(parent))) hidden.add(ref);
    else if (relation.some(key=>hidden.has(dict.get(key)) || copies.has(dict.get(key)))) copy(ref,dict);
  }
  for (const {node} of copies.values()) for (const key of relation) {
    const target=node.get(key);
    if (hidden.has(target)) node.delete(key);
    else if (copies.has(target)) node.set(key,copies.get(target).ref);
  }
  return annotations.filter(ref=>!hidden.has(ref)).map(ref=>copies.get(ref)?.ref ?? ref);
}

function* markRectangles(asset,page) {
  const [left,bottom,right,top]=visibleBounds(page), rotated=page.getRotation().angle%180!==0;
  const aspect=rotated?(right-left)/(top-bottom):(top-bottom)/(right-left);
  for (const r of markGeometry.mergeMarkRects(asset.anchor?.rects ?? asset.rects,aspect)) {
    yield {x:r.x,y:r.y,right:r.x+r.width,bottom:r.y+r.height};
  }
}

function createMark(pdf, page, asset) {
  const point=displayToPage(page), quads=[], strokes=[];
  const color=markColor(asset);
  const xy=p=>p.map(v=>String(Math.round(v*1000)/1000)).join(' ');
  const style=Object.hasOwn(markStyles,asset.style) ? asset.style : 'highlight';
  for (const {x,y,right,bottom} of markRectangles(asset,page)) {
    const [tl,tr,bl,br]=[point(x,y),point(right,y),point(x,bottom),point(right,bottom)];
    quads.push(...tl,...tr,...bl,...br);
    if (style==='highlight') {
      strokes.push('/Tint gs',xy(tl)+' m',xy(tr)+' l',xy(br)+' l',xy(bl)+' l h f');
      continue;
    }
    strokes.push('/Line gs');
    if (style==='wavy') {
      const length=Math.hypot(tr[0]-tl[0],tr[1]-tl[1]);
      const height=Math.hypot(bl[0]-tl[0],bl[1]-tl[1]);
      const amplitude=Math.min(1.15,height*.13), steps=Math.max(1,Math.min(2048,Math.round(length/2.7)));
      const wavePoint=(t,rise)=>xy([bl[0]+(br[0]-bl[0])*t+(tl[0]-bl[0])*rise/height,
        bl[1]+(br[1]-bl[1])*t+(tl[1]-bl[1])*rise/height]);
      strokes.push(wavePoint(0,amplitude)+' m');
      for (let i=1;i<=steps;i++) {
        const rise=amplitude*(i%2===0 ? -1/3 : 7/3);
        strokes.push(wavePoint((i-2/3)/steps,rise)+' '+wavePoint((i-1/3)/steps,rise)+' '+wavePoint(i/steps,amplitude)+' c');
      }
      strokes.push('S');
    } else {
      const pos=style==='strikeout' ? (y+bottom)/2 : bottom;
      strokes.push(xy(point(x,pos))+' m',xy(point(right,pos))+' l S');
    }
  }
  if (!quads.length) return;
  let left=Infinity, bottom=Infinity, right=-Infinity, top=-Infinity;
  for(let i=0;i<quads.length;i+=2) {
    left=Math.min(left,quads[i]); right=Math.max(right,quads[i]);
    bottom=Math.min(bottom,quads[i+1]); top=Math.max(top,quads[i+1]);
  }
  const bounds=[left-.8,bottom-.8,right+.8,top+.8];
  const commands=['q',color.join(' ')+' rg',color.join(' ')+' RG','0.8 w','[] 0 d',...strokes,'Q'].join('\n');
  const ap=pdf.context.register(pdf.context.flateStream(commands,{
    Type:'XObject',Subtype:'Form',BBox:bounds,Resources:{ExtGState:{
      Tint:{Type:'ExtGState',ca:.20,CA:.20}, Line:{Type:'ExtGState',ca:.85,CA:.85},
    }},
  }));
  return pdf.context.register(pdf.context.obj({
    Type:'Annot',Subtype:markStyles[style]?.[0] || 'Highlight',P:page.ref,Rect:bounds,QuadPoints:quads,C:color,F:4,AP:{N:ap},
    NM:PDFHexString.fromText('paper-reader-'+asset.id),
    T:PDFHexString.fromText(asset.groupInfo.label),
    Contents:PDFHexString.fromText([asset.text || asset.quote,tagLabel(asset)].filter(Boolean).join('\n\n')),
  }));
}

function linkRef(pdf,page,rect,dest,description,id) {
  const link=pdf.context.obj({Type:'Annot',Subtype:'Link',P:page.ref,Rect:rect,
    Border:[0,0,0],Dest:dest,Contents:PDFHexString.fromText(description),
    ...(id ? {NM:PDFHexString.fromText(id)} : {})});
  return pdf.context.register(link);
}
function addLink(pdf,page,rect,dest,description) {
  page.node.addAnnot(linkRef(pdf,page,rect,dest,description));
}

// Keep words intact when they fit on a line, and allow breaks between Chinese characters.
function* wrappedParagraph(text, measure, size, width, charset) {
  let line='', used=0;
  for (const [raw] of text.matchAll(/[\p{Script=Latin}\p{Script=Greek}\p{N}]+|[^\S\n]+|./gu)) {
    const token=Array.from(raw,ch=>charset.has(ch.codePointAt(0)) ? ch : '[U+'+ch.codePointAt(0).toString(16).toUpperCase()+']').join('');
    if (!line && !token.trim()) continue;
    const length=token.length>256 ? Infinity : measure(token)*size;
    if (used+length<=width) { line+=token; used+=length; continue; }
    if (line) { yield line.trimEnd(); line=''; used=0; }
    if (!token.trim()) continue;
    if (length<=width) { line=token; used=length; continue; }
    for (const ch of token) {
      const charWidth=measure(ch)*size;
      if (line && used+charWidth>width) { yield line; line=''; used=0; }
      line+=ch; used+=charWidth;
    }
  }
  if (line) yield line.trimEnd();
}

function textboxAppearance(text,width,height,color,background,fontKey,{font,charset,measure},size,userUnit) {
  const pad=Math.min(4/userUnit,size*.4,width/5,height/5), leading=size*1.35, usable=width-2*pad;
  const capacity=Math.max(1,Math.floor((height-2*pad-size)/leading)+1);
  const lines=[];
  const paragraphs=text.replace(/\r\n?/g,'\n').replace(/\t/g,'    ').replace(/[\x00-\x08\x0b-\x1f\x7f]/g,'').split('\n');
  for (const paragraph of paragraphs) {
    if (!paragraph.trim()) lines.push('');
    else for (const line of wrappedParagraph(paragraph,measure,size,usable,charset)) {
      lines.push(line);
      if (lines.length>capacity) break;
    }
    if (lines.length>capacity) break;
  }
  if (lines.length>capacity) {
    lines.length=capacity;
    const last=Array.from(lines[capacity-1]);
    while (last.length && measure(last.join('')+'…')*size>usable) last.pop();
    lines[capacity-1]=last.join('')+'…';
  }
  const commands=['q',background+' rg',color.join(' ')+' RG','0.8 w',
    '0.4 0.4 '+(width-.8)+' '+(height-.8)+' re B','0 0 '+width+' '+height+' re W n',
    'BT',fontKey+' '+size+' Tf','0.16 0.17 0.25 rg'];
  lines.forEach((line,i)=>{
    if (line) commands.push('1 0 0 1 '+pad+' '+(height-pad-size-i*leading)+' Tm',font.encodeText(line).toString()+' Tj');
  });
  commands.push('ET','Q');
  return commands.join('\n');
}

function positionedGeometry(page,asset) {
  const p=asset.placement;
  if (!['sticky','textbox'].includes(asset.noteKind) || !p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
  const toPage=displayToPage(page);
  const [tlx,tly]=toPage(0,0), [trx,topRightY]=toPage(1,0), [blx,bly]=toPage(0,1);
  const pw=Math.hypot(trx-tlx,topRightY-tly), ph=Math.hypot(blx-tlx,bly-tly);
  const userUnit=pageUserUnit(page);
  const sticky=asset.noteKind==='sticky', side=Math.min(18/userUnit,pw,ph);
  const width=sticky ? side : Math.min(pw,Math.max(1,(p.width ?? .30)*pw));
  const height=sticky ? side : Math.min(ph,Math.max(1,(p.height ?? .12)*ph));
  const x=Math.max(0,Math.min(p.x,1-width/pw)), y=Math.max(0,Math.min(p.y,1-height/ph));
  return {sticky,side,userUnit,toPage,pw,ph,width,height,x,y,tlx,tly,trx,topRightY,blx,bly};
}

function createInk(pdf,page,asset) {
  const point=displayToPage(page), color=markColor(asset);
  const width=(asset.lineWidth ?? assetTags.inkPen.defaultWidth)/pageUserUnit(page), radius=width/2;
  const commands=['q',color.join(' ')+' RG',numberToString(width)+' w','1 J 1 j'];
  const inkList=[];
  let left=Infinity,bottom=Infinity,right=-Infinity,top=-Infinity;
  for (const stroke of asset.strokes) {
    const coords=[];
    let distinct=false;
    for (const [u,v] of stroke) {
      const [x,y]=point(u,v);
      if (coords.length && (x!==coords[0] || y!==coords[1])) distinct=true;
      coords.push(x,y);
      left=Math.min(left,x-radius);bottom=Math.min(bottom,y-radius);
      right=Math.max(right,x+radius);top=Math.max(top,y+radius);
    }
    inkList.push(coords);
    if (distinct) {
      for (let i=0;i<coords.length;i+=2) commands.push(numberToString(coords[i])+' '+numberToString(coords[i+1])+(i?' l':' m'));
      commands.push('S');
    } else {
      // Some viewers drop a zero-length stroked path. Keep its editable InkList
      // coordinates and paint the round pen tip in the normal appearance.
      commands.push(...drawEllipse({x:coords[0],y:coords[1],xScale:radius,yScale:radius,color:rgb(...color),borderWidth:0}).map(op=>op.toString()));
    }
  }
  commands.push('Q');
  const crop=visibleBounds(page);
  const bounds=[Math.max(crop[0],left),Math.max(crop[1],bottom),Math.min(crop[2],right),Math.min(crop[3],top)];
  const ap=pdf.context.register(pdf.context.flateStream(commands.join('\n'),{Type:'XObject',Subtype:'Form',BBox:bounds,Resources:{}}));
  return pdf.context.register(pdf.context.obj({Type:'Annot',Subtype:'Ink',P:page.ref,Rect:bounds,InkList:inkList,
    C:color,BS:{W:width,S:'S'},F:4,AP:{N:ap},NM:PDFHexString.fromText('paper-reader-'+asset.id),
    T:PDFHexString.fromText(positionedKinds.ink),
    Contents:PDFHexString.fromText([asset.text || positionedKinds.ink,tagLabel(asset)].filter(Boolean).join('\n\n'))}));
}

function positionedNote(pdf,page,asset,typography,geometry,number) {
  const {sticky,side,userUnit,toPage,pw,ph,width,height,x,y,tlx,tly,trx,topRightY,blx,bly}=geometry;
  const rectangle=(x1,y1,x2,y2)=>{
    const [a,b]=toPage(x1,y1), [c,d]=toPage(x2,y2);
    return [Math.min(a,c),Math.min(b,d),Math.max(a,c),Math.max(b,d)];
  };
  const bounds=rectangle(x,y,x+width/pw,y+height/ph);
  const color=markColor(asset);
  const kind=positionedKinds[asset.noteKind];
  const info=[asset.groupInfo.label,tagLabel(asset)].filter(Boolean).join(' · ');
  // An appearance draws in upright local coordinates. This matrix carries its
  // horizontal/vertical axes into the unrotated PDF annotation rectangle.
  const appearance={Type:'XObject',Subtype:'Form',BBox:[0,0,width,height]};
  const entry={Type:'Annot',P:page.ref,Subtype:sticky?'Text':'FreeText',Rect:bounds,F:4,C:color,
    NM:PDFHexString.fromText('paper-reader-'+asset.id),T:PDFHexString.fromText(kind),
    Subj:PDFHexString.fromText(info),Contents:PDFHexString.fromText(asset.text || '')};
  let commands;
  if (sticky) {
    // PDF text-note icons remain upright. NoRotate fixes the upper-left point
    // of the unrotated annotation Rect in place, also on 90/180/270 degree pages.
    const [left,top]=toPage(x,y);
    entry.Rect=[left,top-side,left+side,top];
    entry.F=4+16; // Print, NoRotate. Scale with the drawn icon and its separate link.
    entry.Name='Note';
    entry.Open=false;
    const scale=side/18;
    const label=String(number), advance=typography.measure(label), size=Math.min(10,12/advance);
    const [r,g,b]=color.map(c=>c<=.04045 ? c/12.92 : ((c+.055)/1.055)**2.4);
    const lettering=asset.color && .2126*r+.7152*g+.0722*b>.179 ? '0 0 0' : '1 1 1';
    appearance.Resources={Font:{NumberFont:typography.font.ref}};
    commands=['q',scale+' 0 0 '+scale+' 0 0 cm',color.join(' ')+' rg',
      '1 1 m 12 1 l 17 6 l 17 17 l 1 17 l h f',
      lettering+' rg BT /NumberFont '+size+' Tf 1 0 0 1 '+(9-advance*size/2)+' 5.7 Tm '+typography.font.encodeText(label)+' Tj ET',
      lettering+' RG .7 w 12 2 m 12 6 l 16 6 l S Q'].join('\n');
  } else {
    appearance.Matrix=[(trx-tlx)/pw,(topRightY-tly)/pw,(tlx-blx)/ph,(tly-bly)/ph,0,0];
    let fontKey=typography.pageFonts.get(page);
    if (!fontKey) {
      fontKey=page.node.newFontDictionary('ReaderNote',typography.font.ref);
      typography.pageFonts.set(page,fontKey);
    }
    appearance.Resources={Font:{[fontKey.decodeText()]:typography.font.ref}};
    const size=(asset.fontSize ?? assetTags.textboxFont.defaultSize)/userUnit;
    const background=asset.color ? color.map(c=>.93+.07*c).join(' ') : '0.978 0.975 0.991';
    commands=textboxAppearance(asset.text || '',width,height,color,background,fontKey,typography,size,userUnit);
    entry.DA=PDFString.of(fontKey+' '+size+' Tf 0.16 0.17 0.25 rg');
    entry.Rotate=((page.getRotation().angle%360)+360)%360;
    entry.Q=0;
  }
  const ap=pdf.context.register(pdf.context.flateStream(commands,appearance));
  const dictionary=pdf.context.obj({...entry,AP:{N:ap}});
  const ref=pdf.context.register(dictionary);
  if (!sticky) {
    // Reuse the same upright drawing in the page and the interactive annotation.
    // The exported snapshot remains readable in print and annotation-free previews.
    const [left,bottom]=toPage(x,y+height/ph);
    const form=page.node.newXObject('ReaderTextbox',ap);
    page.pushOperators(pushGraphicsState(),concatTransformationMatrix(1,0,0,1,left,bottom),drawObject(form),popGraphicsState());
    return [ref];
  }
  const popupWidth=Math.min(230/pw,.9), popupHeight=Math.min(125/ph,.9);
  const px=Math.min(x+width/pw,1-popupWidth), py=Math.min(y,1-popupHeight);
  const popup=pdf.context.register(pdf.context.obj({Type:'Annot',Subtype:'Popup',Parent:ref,P:page.ref,
    Rect:rectangle(px,py,px+popupWidth,py+popupHeight),Open:false}));
  dictionary.set(PDFName.of('Popup'),popup);
  // The only mark painted on the source page is the pin at the chosen anchor.
  page.pushOperators(pushGraphicsState(),concatTransformationMatrix((trx-tlx)/pw,(topRightY-tly)/pw,
    (tlx-blx)/ph,(tly-bly)/ph,blx,bly));
  const icon=page.node.newXObject('ReaderSticky',ap);
  page.pushOperators(concatTransformationMatrix(1,0,0,1,x*pw,ph-y*ph-side),drawObject(icon),popGraphicsState());
  return [ref,popup];
}

function sourceLink(page,asset,quoteLocations) {
  if (!page) return;
  if (asset.noteKind==='ink') return {dest:[page.ref,'XYZ',...displayToPage(page)(...asset.strokes[0][0]),null],
    label:'定位原文',description:'定位原文标注'};
  const anchor=(asset.noteKind && positionedGeometry(page,asset)) || markRectangles(asset,page).next().value;
  if (anchor) return {dest:[page.ref,'XYZ',...displayToPage(page)(anchor.x,anchor.y),null],
    label:'定位原文',description:'定位原文标注'};
  const recovered=quoteLocations.get(asset);
  if (recovered) return {dest:[page.ref,'XYZ',...recovered,null],label:'定位原文',description:'定位原文标注'};
  return {dest:[page.ref,'Fit'],label:'回到原页',description:'回到论文原页'};
}

async function appendNotes(pdf,doc,assets,originals,captureImages,quoteLocations) {
  pdf.registerFontkit(fontkit);
  const font=await pdf.embedFont(gunzipSync(await readFile(fontFile)),{subset:true});
  const charset=new Set(font.getCharacterSet()), advances=new Map(), images=new Map();
  const destinations=new Map();
  const x=sheet.margin, width=sheet.width-x*2;
  let page, y, appendixCount=0, entry;
  function measure(token) {
    if (!advances.has(token)) advances.set(token,font.widthOfTextAtSize(token,1));
    return advances.get(token);
  }
  function write(text,x,y,size,color=ink) {
    page.drawText(text,{x,y,size,color});
  }
  function coverEntry(top,bottom) {
    if (!entry) return;
    const previous=entry.regions.get(page);
    entry.regions.set(page,previous ? [Math.min(bottom,previous[0]),Math.max(top,previous[1])] : [bottom,top]);
  }
  function writeSourceHint(baseline) {
    const size=9, hintWidth=measure(entry.label)*size, left=x+width-hintWidth;
    write(entry.label,left,baseline,size,rgb(...purple));
    page.drawLine({start:{x:left,y:baseline-1.5},end:{x:left+hintWidth,y:baseline-1.5},color:rgb(...purple),thickness:.5});
    return [left-2,baseline-4,x+width+2,baseline+size+2];
  }
  function newPage() {
    page=pdf.addPage([sheet.width,sheet.height]); appendixCount++;
    page.setFont(font);
    write('阅读笔记',x,sheet.height-43,appendixCount===1 ? 22 : 13);
    page.drawLine({start:{x,y:sheet.height-59},end:{x:x+width,y:sheet.height-59},color:rgb(.77,.77,.83),thickness:.65});
    write('笔记 · '+appendixCount,x,28,9,muted);
    if (entry) addLink(pdf,page,writeSourceHint(sheet.height-43),entry.dest,entry.description);
    y=sheet.height-88;
  }
  function room(points) {
    if (y-points<sheet.bottom) newPage();
  }
  function paragraph(raw,{size=10.5,color=ink,indent=0}={}) {
    if (!raw) return;
    const clean=String(raw).replace(/\r\n?/g,'\n').replace(/\t/g,'    ').replace(/[\x00-\x08\x0b-\x1f\x7f]/g,'');
    for (const part of clean.split('\n')) {
      if (!part.trim()) { y-=size*.65; continue; }
      for (const line of wrappedParagraph(part,measure,size,width-indent,charset)) {
        room(size*.35);
        write(line,x+indent,y,size,color); coverEntry(y+size+1,y-size*.3); y-=size*1.62;
      }
    }
    y-=4;
  }
  async function capture(item) {
    const entry=captureImages.get(item.ref);
    if (!entry) throw new Error('未能读取收藏问答的截图，请重新导出。');
    if (!images.has(item.ref)) images.set(item.ref,entry.mime==='image/jpeg' ? await pdf.embedJpg(entry.bytes) : await pdf.embedPng(entry.bytes));
    const image=images.get(item.ref), scale=Math.min((width-12)/image.width,230/image.height,1);
    const w=image.width*scale, h=image.height*scale;
    room(h+35); coverEntry(y+10,y-h-10);
    write('第 '+item.page+' 页 · 框选截图',x+12,y,9,muted); y-=10;
    page.drawImage(image,{x:x+12,y:y-h,width:w,height:h}); y-=h+17;
  }
  newPage();
  paragraph(doc.title || doc.filename,{size:12,color:muted});
  let lastPage;
  for (const asset of assets) {
    room(asset.page!==lastPage ? 78 : 44);
    const original=originals[asset.page-1];
    if (asset.page!==lastPage) {
      const title='原文第 '+asset.page+' 页';
      write(title,x,y,14,rgb(...purple));
      if (original) addLink(pdf,page,[x,y-3,x+measure(title)*14,y+14],[original.ref,'Fit'],'回到论文原页');
      y-=25; lastPage=asset.page;
    }
    const group=asset.groupInfo.label;
    const [r,g,b]=groupColor(asset);
    const pale=(.2126*r+.7152*g+.0722*b)>.60;
    const color=pale ? ink : rgb(r,g,b);
    if (asset.color || pale) page.drawRectangle({x:x-13,y:y+1,width:8,height:8,color:rgb(...markColor(asset)),
      borderColor:muted,borderWidth:.4});
    destinations.set(asset,[page.ref,'XYZ',x,y+18,null]);
    const style=asset.type==='annotation' && markStyles[asset.style]?.[1];
    write([positionedKinds[asset.noteKind] || categories[asset.type],style,group].filter(Boolean).join(' · '),x,y,11,color);
    const link=sourceLink(original,asset,quoteLocations);
    if (link) {
      entry={...link,regions:new Map()};
      writeSourceHint(y); coverEntry(y+13,y-4);
    }
    y-=18;
    // Lead with the author's comment, including when its quotation spans several pages.
    if (asset.text && asset.text!==asset.answer) paragraph(asset.text);
    if (asset.tags?.length) paragraph(tagLabel(asset),{size:9,color:muted});
    if (asset.quote) paragraph(asset.quote,{indent:12,color:muted});
    if (asset.question) paragraph('提问　'+asset.question);
    if (asset.answer) paragraph('回答　'+asset.answer);
    for (const item of asset.captures || []) await capture(item);
    if (entry) {
      // One clickable region per visible portion, including pages of a long note.
      // Bound it to the written lines so adjacent entries never share a target.
      for (const [entryPage,[bottom,top]] of entry.regions) {
        addLink(pdf,entryPage,[x-2,bottom,x+width+2,top],entry.dest,entry.description);
      }
      entry=null;
    }
    y-=11;
  }
  return {font,charset,measure,destinations,pageFonts:new Map()};
}

// Footer coordinates use the displayed orientation. The original bottom-left corner is
// (0,0), and the new strip extends toward negative y without moving any original object.
function appendPageNotes(pdf,page,notes,stickies,{font,charset,measure,destinations}) {
  const point=displayToPage(page);
  const [ox,oy]=point(0,1), [rx,ry]=point(1,1), [tx,ty]=point(0,0);
  const width=Math.hypot(rx-ox,ry-oy), height=Math.hypot(tx-ox,ty-oy);
  const scale=Math.min(1/pageUserUnit(page),width/300), lineWidth=width/scale;
  const a=scale*(rx-ox)/width, b=scale*(ry-oy)/width;
  const c=scale*(tx-ox)/height, d=scale*(ty-oy)/height;
  const local=(x,y)=>[ox+a*x+c*y,oy+b*x+d*y];
  const pad=13, size=9.5, rows=[], buttons=[], links=[];
  const cellWidth=measure('便利贴 '+stickies.length+'　看全文')*size+18;
  const columns=Math.max(1,Math.floor((lineWidth-2*pad)/cellWidth));
  for (const [i,sticky] of stickies.entries()) {
    buttons.push({...sticky,label:'便利贴 '+(i+1)+'　看全文',
      x:pad+(i%columns)*cellWidth,y:-16-Math.floor(i/columns)*19});
  }
  let y=buttons.length?buttons.at(-1).y-19:-18;
  if (notes.length) {
    const title='本页批注 · '+notes.length+' 条';
    rows.push({text:title,y,size:10.5,color:rgb(...purple),asset:notes[0],header:true});
    y-=16;
  }
  // A selection can be saved without a personal comment. Show written notes first.
  const previews=[...notes.filter(a=>a.text?.trim()),...notes.filter(a=>!a.text?.trim())].slice(0,3);
  for (const [i,asset] of previews.entries()) {
    const style=asset.type==='note' ? '页笔记' : markStyles[asset.style]?.[1] || '批注';
    const body=(asset.text || asset.quote || '').replace(/\s+/g,' ').trim();
    const category=asset.type==='annotation' && asset.groupInfo.label;
    const label=(i+1)+'　'+[style,category].filter(Boolean).join(' · ')+'　'+body;
    let count=0;
    for (const line of wrappedParagraph(label,measure,size,lineWidth-2*pad,charset)) {
      if (count===2) {
        const row=rows.at(-1);
        while (row.text && measure(row.text+'…')*size>lineWidth-2*pad) row.text=Array.from(row.text).slice(0,-1).join('');
        row.text+='…'; break;
      }
      rows.push({text:line,y,size,asset});
      y-=13; count++;
    }
    // Keep both preview lines available for a long comment. A short one leaves
    // room for tags without increasing the maximum footer height.
    if (count<2 && asset.tags?.length) {
      const tagSize=8.5;
      const lines=wrappedParagraph(tagLabel(asset),measure,tagSize,lineWidth-2*pad-measure('…')*tagSize,charset);
      const first=lines.next().value;
      if (first) {
        rows.push({text:first+(lines.next().done?'':'…'),y,size:tagSize,color:muted,asset});
        y-=13;
      }
    }
    y-=2;
  }
  if (notes.length>3) {
    rows.push({text:'另有 '+(notes.length-3)+' 条 · 查看本页全部笔记',y,size,color:rgb(...purple),asset:notes[0]});
    y-=13;
  }
  const depth=notes.length ? -y+2 : -buttons.at(-1).y+9;
  const corners=[point(0,0),point(1,0),local(0,-depth),local(lineWidth,-depth)];
  const xs=corners.map(p=>p[0]), ys=corners.map(p=>p[1]);
  const left=Math.min(...xs), right=Math.max(...xs), bottom=Math.min(...ys), top=Math.max(...ys);
  const media=page.getMediaBox(), mx=Math.min(media.x,left), my=Math.min(media.y,bottom);
  page.setMediaBox(mx,my,Math.max(media.x+media.width,right)-mx,Math.max(media.y+media.height,top)-my);
  page.setCropBox(left,bottom,right-left,top-bottom);

  page.pushOperators(pushGraphicsState(),concatTransformationMatrix(a,b,c,d,ox,oy));
  page.drawRectangle({x:0,y:-depth,width:lineWidth,height:depth,color:rgb(.966,.966,.985)});
  page.drawLine({start:{x:0,y:-.6},end:{x:lineWidth,y:-.6},thickness:1.2,color:rgb(.74,.70,.81)});
  page.setFont(font);
  for (const {asset,refs,x,y,label} of buttons) {
    const textWidth=measure(label)*size;
    page.drawText(label,{x,y,size,color:rgb(...purple)});
    page.drawLine({start:{x:x+textWidth-measure('看全文')*size,y:y-1.5},end:{x:x+textWidth,y:y-1.5},
      thickness:.55,color:rgb(...purple)});
    const [p,q]=[local(x-2,y-4),local(x+textWidth+2,y+12)];
    const rect=[Math.min(p[0],q[0]),Math.min(p[1],q[1]),Math.max(p[0],q[0]),Math.max(p[1],q[1])];
    // Keep the native Text, Popup and outbound link adjacent in /Annots.
    refs.push(linkRef(pdf,page,rect,destinations.get(asset),'查看便利贴全文',asset.id && 'paper-reader-sticky-link-'+asset.id));
  }
  for (const row of rows) {
    page.drawText(row.text,{x:pad,y:row.y,size:row.size,color:row.color || ink});
    if (row.header) {
      const hint='查看完整笔记';
      page.drawText(hint,{x:lineWidth-pad-measure(hint)*size,y:row.y,size,color:muted});
    }
    const [p,q]=[local(0,row.y-3),local(lineWidth,row.y+row.size+1)];
    const rect=[Math.min(p[0],q[0]),Math.min(p[1],q[1]),Math.max(p[0],q[0]),Math.max(p[1],q[1])];
    links.push(linkRef(pdf,page,rect,destinations.get(row.asset),'查看完整笔记'));
  }
  page.pushOperators(popGraphicsState());
  return links;
}

export async function makeAnnotatedPdf({bytes,doc,captureImages=new Map()}) {
  if (doc.kind!=='pdf') throw new Error('合并笔记导出仅支持 PDF 原件。');
  const groups=new Map((doc.groups ?? assetTags.builtinGroups).map(group=>[group.id,group]));
  const assets=(doc.assets || []).map(asset=>({...asset,groupInfo:groups.get(asset.group) || groups.get('evidence') || assetTags.builtinGroups[0]}))
    .sort((a,b)=>a.page-b.page);
  if (!assets.length) return bytes;
  let pdf;
  try { pdf=await PDFDocument.load(bytes,{updateMetadata:false}); }
  catch(error) {
    if (/encrypt|password/i.test(error.message)) throw new Error('此 PDF 已加密，请导入已解锁的副本后再合并笔记。');
    throw new Error('无法读取 PDF 原件：'+error.message);
  }
  const originals=pdf.getPages(), notesByPage=new Map();
  const unpositioned=new Map();
  for (const asset of assets) {
    if (!originals[asset.page-1] || !asset.quote?.trim() || asset.noteKind || markRectangles(asset,originals[asset.page-1]).next().value) continue;
    if (!unpositioned.has(asset.page)) unpositioned.set(asset.page,[]);
    unpositioned.get(asset.page).push(asset);
  }
  const quoteLocations=await findQuoteLocations(bytes,unpositioned);
  const appendix=await appendNotes(pdf,doc,assets,originals,captureImages,quoteLocations);
  for (const asset of assets) {
    const page=originals[asset.page-1];
    if (!page || (asset.type!=='annotation' && asset.type!=='note')) continue;
    if (!notesByPage.has(page)) notesByPage.set(page,[]);
    notesByPage.get(page).push(asset);
  }
  for (const [page,notes] of notesByPage) {
    // pdf-lib can append to a shared Contents array even while normalizing resources.
    // Detach before adding the first textbox or footer to this particular page.
    const contents=page.node.Contents();
    if (contents instanceof PDFArray) page.node.set(PDFName.Contents,contents.clone());
    const positions=new Map(), inkMarks=[], footer=[];
    let hasSticky=false;
    for (const note of notes) {
      if (note.noteKind==='ink') {
        inkMarks.push(createInk(pdf,page,note));
        continue;
      }
      const g=note.type==='note' && positionedGeometry(page,note);
      if (g) {
        positions.set(note,g);
        if (g.sticky) hasSticky=true;
      } else footer.push(note);
    }
    const extend=hasSticky || footer.length>0;
    const originalAnnots=page.node.Annots()?.asArray() || [];
    const originalBounds=visibleBounds(page);
    if (extend) clipOriginalContents(pdf,page,originalBounds);
    const marks=notes.filter(a=>a.type==='annotation').map(a=>createMark(pdf,page,a)).filter(Boolean);
    const placed=[],stickies=[];
    for (const [asset,g] of positions) {
      const refs=positionedNote(pdf,page,asset,appendix,g,stickies.length+1);
      placed.push(refs);
      if (g.sticky) stickies.push({asset,refs});
    }
    const footerLinks=extend ? appendPageNotes(pdf,page,footer,stickies,appendix) : [];
    // Older PDFs can share one Annots array across pages. Never edit that array
    // in place. Keep preexisting links/widgets on top of new highlights.
    const existing=extend ? clipOriginalAnnotations(pdf,page,originalAnnots,originalBounds,visibleBounds(page)) : originalAnnots;
    page.node.set(PDFName.of('Annots'),pdf.context.obj([...marks,...inkMarks,...existing,...placed.flat(),...footerLinks]));
  }
  return pdf.save({updateFieldAppearances:false});
}
