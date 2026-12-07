// Figure geometry stays in the same rotated, top-left coordinate system as the reader.
// The enlarged image is painted again from the original PDF, including vector marks and labels.
(() => {
  'use strict';
  const unit = {x:0,y:0,width:1,height:1};
  const right = r => r.x+r.width, bottom = r => r.y+r.height;
  const size = r => r.width*r.height;
  const clamp = (n,lo,hi) => Math.max(lo,Math.min(hi,n));
  const union = (a,b) => {
    if (!a) return {...b};
    const x = Math.min(a.x,b.x), y = Math.min(a.y,b.y);
    return {x,y,width:Math.max(right(a),right(b))-x,height:Math.max(bottom(a),bottom(b))-y};
  };
  const overlapX = (a,b) => Math.max(0,Math.min(right(a),right(b))-Math.max(a.x,b.x));
  const overlapY = (a,b) => Math.max(0,Math.min(bottom(a),bottom(b))-Math.max(a.y,b.y));
  function inside(box,clip=unit) {
    const x=Math.max(box.x,clip.x), y=Math.max(box.y,clip.y);
    const width=Math.min(right(box),right(clip))-x, height=Math.min(bottom(box),bottom(clip))-y;
    return width>0 && height>0 ? {x,y,width,height} : null;
  }
  function matrix(a,b) {
    return [a[0]*b[0]+a[2]*b[1], a[1]*b[0]+a[3]*b[1],
      a[0]*b[2]+a[2]*b[3], a[1]*b[2]+a[3]*b[3],
      a[0]*b[4]+a[2]*b[5]+a[4], a[1]*b[4]+a[3]*b[5]+a[5]];
  }
  function transformedBounds(m,coords,viewport) {
    const [x0,y0,x1,y1]=coords, xa=m[0]*x0, xb=m[0]*x1, xc=m[2]*y0, xd=m[2]*y1;
    const ya=m[1]*x0, yb=m[1]*x1, yc=m[3]*y0, yd=m[3]*y1;
    return {x:(Math.min(xa,xb)+Math.min(xc,xd)+m[4])/viewport.width,
      y:(Math.min(ya,yb)+Math.min(yc,yd)+m[5])/viewport.height,
      width:(Math.abs(xa-xb)+Math.abs(xc-xd))/viewport.width,
      height:(Math.abs(ya-yb)+Math.abs(yc-yd))/viewport.height};
  }
  function padded(box,dx,dy) {
    return inside({x:box.x-dx,y:box.y-dy,width:box.width+dx*2,height:box.height+dy*2});
  }
  const isScan = box => box.width>.84 && box.height>.84 && size(box)>.80;
  function pageGraphics(ops,viewport,op) {
    const pictures=[],paths=[],hiddenOrigins=[],small=new Map(),stack=[];
    const identity=[1,0,0,1,0,0];
    let transform=viewport.transform, clip=unit, annotation=false;
    let text={matrix:identity,x:0,y:0,leading:0,mode:0};
    const save=()=>stack.push({transform,clip,text:{...text}});
    function restore() {
      const previous=stack.pop();
      if (previous) ({transform,clip,text}=previous);
    }
    function recordHiddenLine() {
      if (text.mode!==3) return;
      // The baseline start locates this invisible OCR line in the text layer.
      // Reuse its measured text bounds below instead of estimating glyph widths.
      const m=matrix(transform,text.matrix);
      const x=(m[0]*text.x+m[2]*text.y+m[4])/viewport.width;
      const y=(m[1]*text.x+m[3]*text.y+m[5])/viewport.height;
      const previous=hiddenOrigins.at(-1);
      if (x!==previous?.x || y!==previous?.y) hiddenOrigins.push({x,y});
    }
    function picture(t=transform) {
      if (!clip) return;
      const box=inside(transformedBounds(t,[0,0,1,1],viewport),clip);
      if (!box || box.width<.025 || box.height<.014 || size(box)<.0018) return;
      pictures.push(box);
    }
    function vector(coords) {
      if (!clip || !coords || coords.length!==4) return;
      let rect=transformedBounds(transform,coords,viewport);
      // Horizontal/vertical strokes have a zero-area centreline.
      rect=inside({x:rect.x-.0006,y:rect.y-.0006,width:rect.width+.0012,height:rect.height+.0012},clip);
      if (!rect || isScan(rect) || (rect.height<.005 && rect.width>.80)) return;
      if ((rect.width<.06 && rect.height<.05) || paths.length>=6000) {
        // Collapse thousands of individual scatter points/glyph paths into small spatial bins.
        const key=Math.floor(rect.x*80)+Math.floor(rect.y*100)*81;
        small.set(key,union(small.get(key),rect));
      } else paths.push(rect);
    }
    for (let i=0;i<ops.fnArray.length;i++) {
      const fn=ops.fnArray[i], args=ops.argsArray[i];
      if (fn===op.beginAnnotation) {annotation=true;continue;}
      if (fn===op.endAnnotation) {annotation=false;continue;}
      if (annotation) continue;
      switch(fn) {
        case op.beginText: text.matrix=identity;text.x=text.y=0;break;
        case op.setTextMatrix: text.matrix=args[0];text.x=text.y=0;break;
        case op.setTextRenderingMode: text.mode=args[0];break;
        case op.setLeading: text.leading=-args[0];break;
        case op.setLeadingMoveText: text.leading=args[1]; // also moves the line
        case op.moveText: text.x+=args[0];text.y+=args[1];break;
        case op.nextLine: text.y+=text.leading;break;
        case op.nextLineShowText: case op.nextLineSetSpacingShowText: text.y+=text.leading; // also shows glyphs
        case op.showText: case op.showSpacedText: recordHiddenLine();break;
        case op.save: case op.beginGroup: save();break;
        case op.restore: case op.paintFormXObjectEnd: case op.endGroup: restore();break;
        case op.transform: transform=matrix(transform,args);break;
        case op.paintFormXObjectBegin:
          save();
          if (args[0]) transform=matrix(transform,args[0]);
          if (clip && args[1]) clip=inside(transformedBounds(transform,args[1],viewport),clip);
          break;
        case op.constructPath:
          if (args[0]!==op.endPath) vector(args[2]);
          break;
        case op.paintImageXObject: case op.paintImageMaskXObject: case op.paintInlineImageXObject:
          picture();break;
        case op.paintInlineImageXObjectGroup: case op.paintImageMaskXObjectGroup:
          for (const entry of (fn===op.paintImageMaskXObjectGroup?args[0]:args[1])) picture(matrix(transform,entry.transform));
          break;
        case op.paintImageXObjectRepeat: case op.paintImageMaskXObjectRepeat: {
          const mask=fn===op.paintImageMaskXObjectRepeat;
          const [a,b,c,d]=mask?args.slice(1,5):[args[1],0,0,args[2]];
          const positions=args[mask?5:3];
          for (let j=0;j<positions.length;j+=2) picture(matrix(transform,[a,b,c,d,positions[j],positions[j+1]]));
          break;
        }
      }
    }
    return {pictures,paths:paths.concat([...small.values()]),hiddenOrigins};
  }
  function textLines(content,viewport) {
    const lines=[];
    let line;
    for (const item of content.items) {
      if (typeof item.str!=='string') continue;
      if (!item.str.trim()) { if (item.hasEOL) line=null; continue; }
      const t=item.transform, advance=Math.hypot(t[0],t[1]) || 1, style=content.styles[item.fontName] || {};
      const bounds=transformedBounds(matrix(viewport.transform,t),[0,style.descent??-.17,item.width/advance,style.ascent??.83],viewport);
      if (![bounds.x,bounds.y,bounds.width,bounds.height].every(Number.isFinite)) continue;
      const previous=line?.box;
      const merge=previous && Math.abs(bottom(previous)-bottom(bounds))<Math.max(previous.height,bounds.height)*.48 &&
        bounds.x>=previous.x-.003 && bounds.x-right(previous)<.027;
      if (merge) {
        const space=bounds.x-right(previous)>.0025 && !/\s$/.test(line.text) ? ' ' : '';
        line.text+=space+item.str; line.box=union(previous,bounds);
      } else {
        line={text:item.str,box:bounds};lines.push(line);
      }
      if (item.hasEOL) line=null;
    }
    return lines;
  }
  function captionTitle(text) {
    const m=text.trim().match(/^(?:fig(?:ure)?\.?\s*|图\s*)(?:[A-Z]\s*)?(?:\d+(?:\s*[.－–-]\s*\d+)*|[一二三四五六七八九十]+)(?:\s*[（(][a-z][)）])?(.*)$/iu);
    if (!m) return '';
    const rest=m[1].trim();
    if (/^(?:所示|所列|可见|表明|显示|给出|中|和图|与图|说明了|展示了|shows?\b|illustrates?\b|depicts?\b|summari[sz]es?\b|presents?\b|is\b|and\b|of\b|in\b)/iu.test(rest)) return '';
    return text.trim().slice(0,280);
  }
  function tableCaption(text) {
    const match=text.trim().match(/^(?:表\s*|tab(?:le)?\.?\s*)(?:[A-Z]\s*)?(?:\d+|[一二三四五六七八九十]+)(.*)$/iu);
    return !!match && !/^(?:中|所示|显示|可见|表明|shows?\b|lists?\b)/iu.test(match[1].trim());
  }
  function figureCaptions(lines) {
    const result=[];
    for (const start of lines.filter(l=>captionTitle(l.text)).slice(0,80)) {
      const members=new Set([start]); let box=start.box, title=start.text.trim();
      // PDF.js may split one printed caption at a wide space or a font change
      // and flag the figure number itself as the end of a line.
      const neighbors=lines.filter(l=>l!==start && l.box.x>=right(start.box)-.003 &&
        overlapY(start.box,l.box)>.55*Math.min(l.box.height,start.box.height) &&
        l.box.height<1.65*start.box.height).sort((a,b)=>a.box.x-b.box.x);
      for(const line of neighbors) {
        if (line.box.x-right(box)>.095 || captionTitle(line.text) || tableCaption(line.text)) break;
        if (line.box.x<right(box)-.009) continue;
        members.add(line);box=union(box,line.box);title+=' '+line.text.trim();
      }
      if (!captionTitle(title)) continue;
      // A long caption can wrap under its own first line. Keep a tight line/column
      // constraint so the following paragraph stays separate.
      let last=box;
      for(let n=0;n<2 && title.length<260;n++) {
        const labelOnly=/^(?:fig(?:ure)?\.?|图)\s*[A-Z]?\s*[\d一二三四五六七八九十]+[.:：]?$/iu.test(title.trim());
        if (!labelOnly && (last.width<.32 || /[。.!?！？]$/.test(title))) break;
        const next=lines.filter(l=>!members.has(l) && l.box.y>=bottom(last)-.002 && l.box.y-bottom(last)<.007 &&
          Math.abs(l.box.x-box.x)<.022 && l.box.height>=last.height*.7 && l.box.height<=last.height*1.25)
          .sort((a,b)=>a.box.y-b.box.y)[0];
        if (!next || captionTitle(next.text) || tableCaption(next.text)) break;
        members.add(next);title+=' '+next.text.trim();last=next.box;
      }
      const number=title.match(/(?:fig(?:ure)?\.?|图)\s*([A-Z]?\s*[\d一二三四五六七八九十]+(?:[.－–-]\d+)*)/i)?.[1];
      const parallel=result.find(c=>number && c.number===number && overlapX(c.box,box)>.015 &&
        Math.abs(bottom(c.box)-box.y)<.038 && /^(?:图)/u.test(c.text)!==/^(?:图)/u.test(title));
      if (parallel) {for(const l of members) parallel.members.add(l);continue;}
      result.push({box,text:title.slice(0,280),number,members});
    }
    return result;
  }
  function spatialGroups(boxes) {
    // Adjacent vector marks often describe a single diagram. Rasterizing occupancy alone
    // bounds the cost even for scientific pages with thousands of plotted data points.
    const cols=60, rows=80, occupied=new Uint16Array(cols*rows);
    function cell(rect) {
      const x=clamp(Math.floor(rect.x*cols),0,cols-1), y=clamp(Math.floor(rect.y*rows),0,rows-1);
      return y*cols+x;
    }
    for (const r of boxes) {
      const l=clamp(Math.floor(r.x*cols),0,cols-1), t=clamp(Math.floor(r.y*rows),0,rows-1);
      const h=clamp(Math.floor(right(r)*cols),0,cols-1), b=clamp(Math.floor(bottom(r)*rows),0,rows-1);
      for (let y=t;y<=b;y++) occupied.fill(1,y*cols+l,y*cols+h+1);
    }
    let label=1;
    for (let i=0;i<occupied.length;i++) {
      if (occupied[i]!==1) continue;
      const queue=[i];occupied[i]=++label;
      for (let j=0;j<queue.length;j++) {
        const idx=queue[j],y=Math.floor(idx/cols),x=idx%cols;
        for(let ny=Math.max(0,y-1);ny<=Math.min(rows-1,y+1);ny++) for(let nx=Math.max(0,x-1);nx<=Math.min(cols-1,x+1);nx++) {
          const pos=ny*cols+nx;
          if (occupied[pos]===1) {occupied[pos]=label;queue.push(pos);}
        }
      }
    }
    const groups=new Map();
    for (const r of boxes) {
      const id=occupied[cell(r)], g=groups.get(id) || {box:null,count:0};
      g.box=union(g.box,r); g.count++; groups.set(id,g);
    }
    return [...groups.values()];
  }
  function associateCaption(cap,columns,caps,graphics,lines) {
    const {box}=cap;
    const aligned=c=>overlapX(box,c.box)>.02 || Math.abs(box.x-c.box.x)<.10;
    const halves=columns && (box.x>=.49 || right(box)<.54);
    const lane=halves ? {x:box.x>=.49?.47:0,width:.53} : {x:0,width:1};
    const inLane=r=>overlapX(r,lane)>.54*r.width;
    let upper=0,lower=1;
    for (const other of caps) if (cap!==other && aligned(other)) {
      if (bottom(other.box)<=box.y) upper=Math.max(upper,bottom(other.box));
      else if (other.box.y>=bottom(box)) lower=Math.min(lower,other.box.y);
    }
    // A full line of prose between the caption and a remote illustration is a boundary.
    for (const line of lines) {
      if (cap.members.has(line) || !inLane(line.box) || line.text.trim().length<32 || line.box.width<.27) continue;
      if (bottom(line.box)<box.y-.015) upper=Math.max(upper,bottom(line.box));
      if (line.box.y>bottom(box)+.035) lower=Math.min(lower,line.box.y);
    }
    function nearby(above) {
      const available=graphics.filter(g=>{
        const r=g.box;
        return inLane(r) && r.height>.006 && r.width>.012 && r.y>=upper-.006 && bottom(r)<=lower+.006 &&
          (above ? bottom(r)<=box.y+.015 : r.y>=bottom(box)-.009);
      }).map(g=>({g,gap:Math.max(0,above?box.y-bottom(g.box):g.box.y-bottom(box))})).sort((a,b)=>a.gap-b.gap);
      if (!available.length || available[0].gap>.15) return null;
      let region=null;
      const selected=[];
      for(const {g,gap} of available) {
        if (region && (above ? region.y-bottom(g.box) : g.box.y-bottom(region))>.065) break;
        if (gap>.61) break;
        region=union(region,g.box); selected.push(g);
      }
      return region && size(region)>.005 ? {region,selected,gap:available[0].gap} : null;
    }
    const above=nearby(true), below=nearby(false);
    const match=above && (!below || above.gap<=below.gap+.035) ? above : below;
    if (!match) return null;
    let region=match.region;
    const labels=padded(region,.055,.027);
    for (const line of lines) {
      if (cap.members.has(line) || line.text.length>58 || line.box.width>region.width+.04 || !inLane(line.box)) continue;
      if (line.box.width>.36 && line.text.length>18 && /[。！？;；.!?]$/.test(line.text.trim())) continue;
      if (line.box.y<upper-.002 || bottom(line.box)>lower+.002 || captionTitle(line.text)) continue;
      if (match===above ? bottom(line.box)>box.y+.001 : line.box.y<bottom(box)-.003) continue;
      if (!overlapY(match.region,line.box) && /[。！？;；]|[.!?]\s*$/.test(line.text)) continue;
      if (overlapX(labels,line.box)>0 && overlapY(labels,line.box)>.2*line.box.height) region=union(region,line.box);
    }
    // A plotted axis can have two text bands beyond the drawn grid (ticks, then
    // the axis name). A short plot title may also sit above the first gridline.
    // Use the presence of several numeric ticks along an edge to distinguish a
    // plot from body text around a nearby photograph or flow diagram.
    const graph=match.region;
    const ticks=lines.filter(l=>/^[-+−]?\d+(?:[.,]\d+)*(?:%|[kKMG])?$/.test(l.text.trim()) &&
      overlapX(labels,l.box)>0 && overlapY(labels,l.box)>0 &&
      (Math.abs(right(l.box)-graph.x)<.06 || Math.abs(l.box.y-bottom(graph))<.05));
    if (ticks.length>=2 && match.selected.some(g=>!g.picture)) {
      const plot=region;
      for (const line of lines) {
        const r=line.box,t=line.text.trim();
        if (cap.members.has(line) || t.length>52 || t.length<2 || /[。！？；;]|[.!?]\s*$/.test(t) ||
            captionTitle(t) || tableCaption(t) || !inLane(r) || r.width>graph.width*.87 || r.height>.045) continue;
        if (r.y<upper || bottom(r)>lower || (match===above ? bottom(r)>box.y : r.y<bottom(box))) continue;
        if (overlapX(graph,r)<r.width*.63 || overlapY(graph,r)>0) continue;
        const topTitle=bottom(r)<=graph.y && graph.y-bottom(r)<.055;
        const axisName=r.y>=bottom(graph) && r.y-bottom(plot)<.043 && r.y-bottom(graph)<.085;
        if (topTitle || axisName) region=union(region,r);
      }
    }
    return {box:padded(region,.009,.008),components:match.selected};
  }
  function identify(page,ops,text,lib) {
    const viewport=page.getViewport({scale:1});
    const {pictures,paths,hiddenOrigins}=pageGraphics(ops,viewport,lib.OPS);
    const lines=textLines(text,viewport);
    const ocrLines=hiddenOrigins.length && pictures.some(p=>!isScan(p)) ? lines.filter(({box})=>
      hiddenOrigins.some(p=>p.x>=box.x-.001 && p.x<=right(box)+.001 && p.y>=box.y-.001 && p.y<=bottom(box)+.001)) : [];
    // An inset scan or a raster tile can back just part of an OCR line.
    const backsOcrText=box=>ocrLines.some(({box:line})=>
      overlapY(line,box)>.5*line.height && overlapX(line,box)>.25*Math.min(line.width,box.width));
    const caps=figureCaptions(lines);
    const tables=lines.filter(l=>tableCaption(l.text));
    // A vertical imprint in the printer's margin (e.g. a repository watermark)
    // should not extend a chart sideways just because it occupies the same rows.
    const groups=spatialGroups(paths).filter(({box:b})=>!(b.width<.065 && b.height>.20 && (right(b)<.09 || b.x>.91)));
    const graphics=[...pictures.filter(p=>!isScan(p)).map(box=>({box,picture:true,backsText:backsOcrText(box)})),...groups];
    const columns=lines.filter(l=>l.box.x<.17 && right(l.box)<.53 && l.box.width>.22).length>=2 &&
      lines.filter(l=>l.box.x>=.48 && l.box.width>.21).length>=2 ||
      caps.some(c=>caps.some(o=>o!==c && Math.abs(o.box.y-c.box.y)<.065 && Math.abs(o.box.x-c.box.x)>.32));
    const result=[],used=new Set();
    function add(box,caption,kind,galleryOnly=false) {
      if (!box || result.some(r=>overlapX(r.box,box)*overlapY(r.box,box)>.92*Math.max(size(box),size(r.box)))) return;
      result.push({page:page.pageNumber,box,caption,kind,galleryOnly});
    }
    for(const cap of caps) {
      const match=associateCaption(cap,columns,caps,graphics,lines);
      if (!match) continue;
      match.components.forEach(c=>used.add(c));
      add(match.box,captionTitle(cap.text),match.components.some(c=>c.picture)?'image':'chart',match.components.some(c=>c.backsText));
    }
    for(const p of pictures.filter(isScan)) add(p,'整页图像','scan',lines.length>0);
    for(const g of graphics) {
      if (used.has(g)) continue;
      if (g.picture) {add(g.box,'页内插图','image',g.backsText);continue;}
      if (g.count<4 || g.box.width<.12 || g.box.height<.07 || size(g.box)<.015) continue;
      if (tables.some(t=>overlapX(g.box,t.box)>.35*t.box.width &&
        Math.min(Math.abs(g.box.y-bottom(t.box)),Math.abs(bottom(g.box)-t.box.y))<.045)) continue;
      const body=lines.filter(l=>l.text.length>42 && overlapX(g.box,l.box)>.8*l.box.width && overlapY(g.box,l.box)>.8*l.box.height);
      if (body.length<3) add(padded(g.box,.015,.017),'矢量图形','chart');
    }
    return result.sort((a,b)=>a.box.y-b.box.y || a.box.x-b.box.x).map((f,i)=>({...f,id:'pdf-'+page.pageNumber+'-'+(i+1)}));
  }
  function limited(max) {
    let active=0;
    const queue=[];
    return async job=>{
      if (active===max) await new Promise(resolve=>queue.push(resolve)); else active++;
      try {return await job();} finally {
        const next=queue.shift();
        if (next) next(); else active--;
      }
    };
  }
  const reading=limited(2),painting=limited(2),cache=new WeakMap();
  async function inspect(page,lib,{signal}={}) {
    signal?.throwIfAborted();
    if (cache.has(page)) return cache.get(page);
    return reading(async()=>{
      signal?.throwIfAborted();
      if (cache.has(page)) return cache.get(page);
      const [ops,text]=await Promise.all([page.getOperatorList({annotationMode:0}),page.getTextContent()]);
      signal?.throwIfAborted();
      const result=identify(page,ops,text,lib);
      cache.set(page,result);
      return result;
    });
  }
  async function draw(page,rect=unit,{width=1200,signal}={}) {
    return painting(async()=>{
      signal?.throwIfAborted();
      const box=inside(rect);
      if (!box) throw new Error('选取的图片范围无效。');
      const base=page.getViewport({scale:1}), w=base.width*box.width, h=base.height*box.height;
      const scale=Math.min(clamp(Number(width)||1200,16,4096)/w,Math.sqrt(8e6/(w*h)),8192/h,16384/Math.max(base.width,base.height));
      const viewport=page.getViewport({scale}), canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.ceil(w*scale));canvas.height=Math.max(1,Math.ceil(h*scale));
      const transform=[1,0,0,1,-box.x*viewport.width,-box.y*viewport.height];
      const task=page.render({canvasContext:canvas.getContext('2d',{alpha:false}),viewport,transform,annotationMode:0,background:'#fff'});
      const cancel=()=>task.cancel();
      signal?.addEventListener('abort',cancel,{once:true});
      try {await task.promise;signal?.throwIfAborted();return canvas;}
      catch(error) {canvas.width=canvas.height=0;throw error;}
      finally {signal?.removeEventListener('abort',cancel);}
    });
  }
  window.paperPdfFigures={inspect,draw};
})();
