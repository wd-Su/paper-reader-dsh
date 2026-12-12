// The attachment contains only pixels inside the selected page region.
(() => {
  'use strict';
  const maxEdge=1600, byteLimit=1024*1024;
  const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
  const element=(name,cls)=>Object.assign(document.createElement(name),{className:cls});
  const imageError=()=>new Error('所选区域包含无法复制的外链图片。请在原图处选择本地副本后再框选。');
  function canvas(w,h) {
    const c=document.createElement('canvas');
    c.width=Math.max(1,Math.round(w));c.height=Math.max(1,Math.round(h));return c;
  }
  function fit(w,h) {return Math.min(1,maxEdge/Math.max(w,h));}
  async function encode(source,page,signal) {
    let w=source.naturalWidth||source.width,h=source.naturalHeight||source.height;
    if(!w||!h) throw new Error('图片尚未完成渲染，请再试一次。');
    const ratio=fit(w,h);w=Math.max(1,Math.round(w*ratio));h=Math.max(1,Math.round(h*ratio));
    for(let i=0;i<5;i++) {
      signal?.throwIfAborted();
      const target=canvas(w,h),c=target.getContext('2d',{alpha:false});
      c.fillStyle='#fff';c.fillRect(0,0,w,h);c.drawImage(source,0,0,w,h);
      let blob;
      try {
        const as=(mime,quality)=>new Promise(resolve=>target.toBlob(resolve,mime,quality));
        blob=await as('image/png');
        if(!blob || blob.size>byteLimit) blob=await as('image/jpeg',.88);
      } catch(e) {if(e.name==='SecurityError') throw imageError();throw e;}
      finally {target.width=target.height=1;}
      if(blob?.size && blob.size<=byteLimit) {
        const url=await new Promise((resolve,reject)=>{
          const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.readAsDataURL(blob);
        });
        signal?.throwIfAborted();
        return {page,mimeType:blob.type,data:url.slice(url.indexOf(',')+1),width:w,height:h};
      }
      w=Math.max(1,Math.round(w*.7));h=Math.max(1,Math.round(h*.7));
    }
    throw new Error('截图过大，请缩小框选范围。');
  }
  // Serialize the layout with local styles and already-decoded image pixels.
  // No document URL, external stylesheet or image reference is copied to the snapshot.
  const properties=('display box-sizing width height min-width max-width min-height max-height margin padding '+
    'border-width border-style border-color border-radius border-collapse border-spacing background-color color '+
    'font-family font-size font-weight font-style line-height letter-spacing word-spacing text-align text-indent '+
    'text-decoration text-transform direction writing-mode vertical-align white-space word-break overflow-wrap '+
    'overflow-x overflow-y list-style-type list-style-position flex-direction flex-wrap align-items justify-content '+
    'row-gap column-gap object-fit object-position opacity visibility').split(' ');
  const mathAttrs=new Set(['display','mathvariant','mathsize','displaystyle','scriptlevel','stretchy','fence','separator','form','accent','accentunder','linethickness','columnalign','rowalign','columnspacing','rowspacing','columnspan','rowspan','lspace','rspace','notation','encoding','width','height','depth','minsize','maxsize','symmetric','movablelimits','subscriptshift','superscriptshift','voffset','lquote','rquote']);
  function styledCopy(source,area,scale) {
    if(source.nodeType===Node.TEXT_NODE) return document.createTextNode(source.data);
    if(source.nodeType!==Node.ELEMENT_NODE || source.matches('.pr-capture-layer,.pr-overlay,.pr-position-notes,.pr-placement-target,.pr-note-arrival,style,script')) return null;
    const isMath=source.namespaceURI==='http://www.w3.org/1998/Math/MathML';
    const dest=isMath?document.createElementNS(source.namespaceURI,source.localName):document.createElement(source.localName);
    const computed=getComputedStyle(source);
    for(const prop of properties) dest.style.setProperty(prop,computed.getPropertyValue(prop));
    if(isMath) for(const {name,value} of source.attributes) {if(mathAttrs.has(name)) dest.setAttribute(name,value);}
    else for(const attr of ['rowspan','colspan','start','dir','lang']) {if(source.hasAttribute(attr)) dest.setAttribute(attr,source.getAttribute(attr));}
    if(source.matches('.pr-md-controls,.pr-md-message')) dest.style.visibility='hidden';
    if(source instanceof HTMLImageElement) {
      const r=source.getBoundingClientRect();
      if(r.right>area.left && r.left<area.right && r.bottom>area.top && r.top<area.bottom) {
        if(!source.complete || !source.naturalWidth) throw new Error('所选区域内的图片还没有载入。');
        const ratio=Math.min(1,Math.max(r.width*scale/source.naturalWidth,r.height*scale/source.naturalHeight),2400/Math.max(source.naturalWidth,source.naturalHeight));
        const img=canvas(source.naturalWidth*ratio,source.naturalHeight*ratio);
        try {
          img.getContext('2d').drawImage(source,0,0,img.width,img.height);dest.src=img.toDataURL('image/png');
        } catch(e) {if(e.name==='SecurityError') throw imageError();throw e;}
        finally {img.width=img.height=1;}
      }
      dest.alt='';return dest;
    }
    for(const child of source.childNodes) {const copy=styledCopy(child,area,scale);if(copy) dest.append(copy);}
    return dest;
  }
  async function renderHtml(sheet,box,signal) {
    const r=sheet.getBoundingClientRect(), x=box.x*r.width,y=box.y*r.height,w=box.width*r.width,h=box.height*r.height;
    const scale=Math.min(2,maxEdge/Math.max(w,h));
    const area={left:r.left+x,top:r.top+y,right:r.left+x+w,bottom:r.top+y+h};
    const copy=styledCopy(sheet,area,scale);
    Object.assign(copy.style,{margin:'0',width:r.width+'px',height:r.height+'px',minHeight:'0',maxWidth:'none'});
    const xml=new XMLSerializer().serializeToString(copy);
    const out=canvas(w*scale,h*scale);
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+out.width+'" height="'+out.height+'" viewBox="'+[x,y,w,h].join(' ')+'" preserveAspectRatio="none"><foreignObject x="0" y="0" width="'+r.width+'" height="'+r.height+'">'+xml+'</foreignObject></svg>';
    const image=new Image();image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
    await image.decode();signal?.throwIfAborted();
    const ctx=out.getContext('2d',{alpha:false});ctx.fillStyle='#f0f1f5';ctx.fillRect(0,0,out.width,out.height);ctx.drawImage(image,0,0);
    return out;
  }
  function controller({sheet,stage,trigger,bar,notice,render,attach}) {
    let active=null,bounds=null,start=null,pointer=null,select=null,busy=false;
    const instruction='拖动选择本页内容，松开即加入对话。';
    function cancel(refocus=false) {
      if(!active) return;
      active.abort();active=null;select.remove();select=null;busy=false;pointer=null;start=bounds=null;
      bar.hidden=true;trigger.setAttribute('aria-pressed','false');
      if(refocus) trigger.focus({preventScroll:true});
    }
    function show() {
      if(active) {cancel(true);return;}
      active=new AbortController();const {signal}=active;
      select=element('div','pr-capture-layer');select.tabIndex=0;
      select.setAttribute('aria-label','框选区域，方向键移动，Shift 加方向键调整大小，Enter 加入对话，Esc 取消');
      const frame=element('span','pr-capture-rect');frame.hidden=true;select.append(frame);sheet.append(select);
      trigger.setAttribute('aria-pressed','true');bar.hidden=false;notice.textContent=instruction;select.focus({preventScroll:true});
      const listen=(target,type,fn)=>target.addEventListener(type,fn,{signal});
      function paint() {
        frame.hidden=!bounds;if(!bounds) return;
        Object.assign(frame.style,{left:bounds.x*100+'%',top:bounds.y*100+'%',width:bounds.width*100+'%',height:bounds.height*100+'%'});
      }
      const norm=e=>{const r=sheet.getBoundingClientRect();return {x:clamp((e.clientX-r.left)/r.width,0,1),y:clamp((e.clientY-r.top)/r.height,0,1)};};
      function extend(e) {
        const p=norm(e);bounds={x:Math.min(p.x,start.x),y:Math.min(p.y,start.y),width:Math.abs(p.x-start.x),height:Math.abs(p.y-start.y)};paint();
      }
      async function finish() {
        if(busy||!bounds) return;
        const r=sheet.getBoundingClientRect();
        if(bounds.width*r.width<5 || bounds.height*r.height<5) {notice.textContent='请拖出至少 5 × 5 像素的区域。';bounds=null;paint();return;}
        busy=true;notice.textContent='正在生成截图…';
        try {
          const payload=await render({...bounds},signal);signal.throwIfAborted();
          await attach(payload);if(!signal.aborted) cancel();
        } catch(e) {
          if(!signal.aborted) {busy=false;notice.textContent=e.message||'截图未完成，请重新框选。';}
        }
      }
      listen(select,'click',e=>{e.preventDefault();e.stopPropagation();});
      listen(select,'pointerdown',e=>{
        e.stopPropagation();if(busy||e.button!==0||pointer!==null) return;
        e.preventDefault();pointer=e.pointerId;start=norm(e);bounds=null;paint();select.setPointerCapture(pointer);
      });
      listen(select,'pointermove',e=>{e.stopPropagation();if(e.pointerId===pointer && start) extend(e);});
      listen(select,'pointerup',e=>{
        e.stopPropagation();if(e.pointerId!==pointer||!start) return;
        extend(e);pointer=null;start=null;void finish();
      });
      listen(select,'pointercancel',()=>{pointer=null;start=bounds=null;paint();});
      listen(bar.querySelector('button'),'click',()=>cancel(true));
      listen(document,'keydown',e=>{if(e.key==='Escape'){e.preventDefault();cancel(true);}});
      listen(select,'keydown',e=>{
        if(busy||e.altKey||e.ctrlKey||e.metaKey) return;
        if(e.key==='Enter'&&bounds) {e.preventDefault();void finish();return;}
        if(!['ArrowDown','ArrowUp','ArrowLeft','ArrowRight'].includes(e.key)) return;
        e.preventDefault();e.stopPropagation();
        const r=sheet.getBoundingClientRect(),v=stage.getBoundingClientRect();
        if(!bounds) {
          const x=clamp((v.left-r.left)/r.width,0,1),y=clamp((v.top-r.top)/r.height,0,1);
          const width=Math.max(.01,Math.min(1-x,v.width/r.width)*.54),height=Math.max(.01,Math.min(1-y,v.height/r.height)*.38);
          bounds={x:x+(Math.min(1-x,v.width/r.width)-width)/2,y:y+(Math.min(1-y,v.height/r.height)-height)/2,width,height};
        }
        const dx=(e.key==='ArrowRight'?1:e.key==='ArrowLeft'?-1:0)*8/r.width,dy=(e.key==='ArrowDown'?1:e.key==='ArrowUp'?-1:0)*8/r.height;
        if(e.shiftKey) {bounds.width=clamp(bounds.width+dx,5/r.width,1-bounds.x);bounds.height=clamp(bounds.height+dy,5/r.height,1-bounds.y);}
        else {bounds.x=clamp(bounds.x+dx,0,1-bounds.width);bounds.y=clamp(bounds.y+dy,0,1-bounds.height);}
        paint();notice.textContent='方向键移动，Shift 加方向键调整大小，Enter 加入，Esc 取消。';
      });
    }
    return {toggle:show,cancel,isActive:()=>!!active,setSheet(next){
      if(next===sheet)return;
      if(busy)cancel();
      sheet=next;if(active)sheet.append(select);
    }};
  }
  window.paperCapture={encode,renderHtml,controller,maxEdge};
})();
