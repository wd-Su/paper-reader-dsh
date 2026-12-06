/* The index stores figure coordinates and captions. Render only the open figure
   and visible thumbnails; a scan does not change the reader's current page. */
(() => {
  'use strict';
  const fullBox = () => ({x:0,y:0,width:1,height:1});
  const clamp = (n,min,max) => Math.min(max,Math.max(min,n));
  const zoomSteps = [1,1.5,2,3,4,6];
  const scanBatch = 32;
  const waitFrame = () => new Promise(resolve => setTimeout(resolve,12));
  let instance = 0;
  function node(tag,cls,text) {
    const n=document.createElement(tag);
    if (cls) n.className=cls;
    if (text!==undefined) n.textContent=text;
    return n;
  }
  function release(element) {
    if (element instanceof HTMLCanvasElement) {element.width=1;element.height=1;}
    element?.remove();
  }
  function dimensions(element) {
    return [element.naturalWidth||element.width,element.naturalHeight||element.height];
  }
  function caption(fig) {
    return String(fig.caption || (fig.kind==='scan'?'扫描页':fig.kind==='manual'?'框选区域':'插图'));
  }
  window.createFigureViewer = function(container,opts) {
    const dialog=node('dialog','pr-fig-dialog'), id='pr-fig-title-'+(++instance);
    dialog.setAttribute('aria-labelledby',id);
    dialog.innerHTML =
      '<header class="pr-fg-head"><div><h2 data-f="title">论文插图</h2><span data-f="progress" role="status"></span></div>'+
      '<div><button data-f="locate" type="button">回到图所在页</button><button data-f="close" type="button" aria-label="关闭看图">关闭</button></div></header>'+
      '<div class="pr-fg-body"><nav class="pr-fg-rail" aria-label="插图目录"><div data-f="index" class="pr-fg-items"></div>'+
      '<button data-f="load" type="button" hidden>继续查找</button></nav>'+
      '<section class="pr-fg-main" aria-label="插图预览"><div class="pr-fg-tools">'+
      '<div class="pr-fg-nav"><button data-f="prev" type="button" aria-label="上一幅图">‹</button><span data-f="position"></span><button data-f="next" type="button" aria-label="下一幅图">›</button></div>'+
      '<div class="pr-fg-zoom"><button data-f="minus" type="button" aria-label="缩小插图">−</button><button data-f="fit" type="button" title="适合窗口">适合窗口</button>'+
      '<button data-f="plus" type="button" aria-label="放大插图">＋</button></div><button data-f="crop" type="button">框选看图</button><button data-f="attach" type="button">加入对话</button></div>'+
      '<div data-f="cropbar" class="pr-fg-cropbar" hidden><label>第 <input data-f="cropPage" type="number" min="1" aria-label="框选的页码"> 页</label>'+
      '<span>在页上拖出图的范围</span><button data-f="cropWhole" type="button">选整页</button><button data-f="cropCancel" type="button">取消</button>'+
      '<button data-f="cropApply" type="button">查看选区</button></div>'+
      '<div data-f="viewer" class="pr-fg-viewport" tabindex="0" aria-label="大图，可在放大后拖动或滚动">'+
      '<div data-f="stage" class="pr-fg-stage"><div data-f="art" class="pr-fg-art"><div data-f="bounds" class="pr-fg-bounds" hidden></div></div></div></div>'+
      '<div class="pr-fg-feedback" data-f="feedback" role="status"><span data-f="message"></span> <button type="button" data-f="retry" hidden>重试</button></div>'+
      '<div class="pr-fg-caption" data-f="captionBox"><span data-f="page"></span><p data-f="caption"></p></div></section></div>';
    const u=Object.fromEntries([...dialog.querySelectorAll('[data-f]')].map(n=>[n.dataset.f,n]));
    u.title.id=id; container.append(dialog);
    const index=new Map(), ordered=[], pages=new Set(), failed=new Set(), cards=new Map(), visible=new Set();
    let selected=null, trigger=null, openingPage=1, cropStartPage=1, scanOrder=[], scanEpoch=0, scanning=false;
    let generation=0, request=null, current=null, zoom=1, loadedWidth=0, zoomTimer=0, destroyed=false;
    let cropPage=null, cropBox=null, cropStart=null, pan=null, thumbBusy=false, thumbRequest=null;
    let sampleId=0,captureRequest=null;
    const compare=(a,b)=>a.page-b.page||(a.box?.y??0)-(b.box?.y??0)||(a.box?.x??0)-(b.box?.x??0);
    function nearestFigure() {
      return ordered.reduce((best,f)=>!best||Math.abs(f.page-openingPage)<Math.abs(best.page-openingPage)?f:best,null);
    }
    const activeFigure=()=>cropPage ? {id:'page-'+cropPage,page:cropPage,kind:'page',box:fullBox()} : selected;
    function updateAttach() {
      u.attach.hidden=!opts.capture;
      u.attach.disabled=!!captureRequest || !current || (cropPage?!cropBox:!selected);
    }
    function feedback(msg,action) {
      u.message.textContent=msg||''; u.retry.hidden=!action; u.retry.textContent=action||'重试';
      u.feedback.hidden=!msg;
    }
    function cleanArt() {
      release(current);current=null;loadedWidth=0;u.art.style.width='';u.art.style.height='';
    }
    function sizeArt(focalPoint) {
      if (!current) return;
      const [w,h]=dimensions(current);
      const scale=Math.min(Math.max(1,u.viewer.clientWidth-28)/w,Math.max(1,u.viewer.clientHeight-28)/h)*zoom;
      u.art.style.width=Math.max(1,Math.round(w*scale))+'px';
      u.art.style.height=Math.max(1,Math.round(h*scale))+'px';
      if (focalPoint) {
        const box=u.art.getBoundingClientRect(), vp=u.viewer.getBoundingClientRect();
        u.viewer.scrollLeft+=box.left+box.width*focalPoint.x-vp.left-u.viewer.clientWidth/2;
        u.viewer.scrollTop+=box.top+box.height*focalPoint.y-vp.top-u.viewer.clientHeight/2;
      }
    }
    function controls() {
      updateAttach();
      const pos=selected?ordered.indexOf(selected):-1;
      u.position.textContent=pos<0?'—':(pos+1)+' / '+ordered.length;
      u.prev.disabled=cropPage!==null||pos<=0;u.next.disabled=cropPage!==null||pos<0||pos>=ordered.length-1;
      u.minus.disabled=!current||zoom<=zoomSteps[0]||!!cropPage;u.plus.disabled=!current||zoom>=zoomSteps.at(-1)||!!cropPage;
      u.fit.disabled=!current||!!cropPage;u.fit.textContent=zoom===1?'适合窗口':Math.round(zoom*100)+'%';
      u.crop.hidden=opts.kind()!=='pdf';u.crop.disabled=!!cropPage;u.cropbar.hidden=!cropPage;
      u.cropWhole.disabled=!current;u.cropApply.disabled=!cropBox||!current;
      u.locate.disabled=!selected||!!cropPage;
      u.title.textContent=cropPage?'框选看图':'论文插图';
      u.viewer.classList.toggle('is-cropping',!!cropPage);
      u.viewer.classList.toggle('can-pan',!!current&&zoom>1&&!cropPage);
      u.captionBox.hidden=!selected||!!cropPage;
      if (selected) {u.page.textContent='第 '+selected.page+' 页';u.caption.textContent=caption(selected);}
    }
    function updateScanStatus() {
      const total=opts.count()||0, done=pages.size+failed.size, n=index.size;
      u.progress.textContent=(n?n+' 幅插图':'插图目录')+' · '+(done>=total?'已查完 '+total+' 页':'已查 '+done+' / '+total+' 页')+
        (failed.size?'，'+failed.size+' 页未读到':'');
      u.load.hidden=scanning || (!scanOrder.length&&!failed.size);
      u.load.textContent=scanOrder.length?'继续查找':'重试未读页';
      if (!selected&&!cropPage && dialog.open) {
        feedback(scanning?'正在查找论文中的插图…':(done>=total&&!failed.size?'没有找到可自动识别的插图。':'已查页面中尚无插图。')+
          (opts.kind()==='pdf'?'可以用「框选看图」查看任意区域。':''));
      }
    }
    function badge(fig) {return fig.kind==='scan'?'扫描页':fig.kind==='manual'?'选区':'图';}
    function add(fig) {
      if (!fig || !fig.id || index.has(fig.id)) return;
      index.set(fig.id,fig);
      const btn=node('button','pr-fg-card');btn.type='button';btn.dataset.fig=fig.id;
      const preview=node('span','pr-fg-thumb',badge(fig)), words=node('span','pr-fg-words');
      words.append(node('small','', '第 '+fig.page+' 页'),node('span','',caption(fig)));
      btn.append(preview,words);btn.title=caption(fig);btn.setAttribute('aria-current','false');
      btn.addEventListener('click',()=>choose(fig));
      let lo=0,hi=ordered.length;
      while(lo<hi) {
        const mid=Math.floor((lo+hi)/2);
        if(compare(ordered[mid],fig)<=0) lo=mid+1;else hi=mid;
      }
      const successor=ordered[lo];ordered.splice(lo,0,fig);
      u.index.insertBefore(btn,successor?cards.get(successor.id)?.btn||null:null);
      cards.set(fig.id,{btn,preview,element:null,tried:false});
      observed.observe(btn);
    }
    const observed=new IntersectionObserver(entries=>{
      for (const e of entries) {
        const key=e.target.dataset.fig;
        if(e.isIntersecting) visible.add(key);
        else {
          visible.delete(key);
          const card=cards.get(key);
          if(card?.element) {
            release(card.element);card.element=null;card.tried=false;card.preview.textContent=badge(index.get(key));
          }
        }
      }
      void thumbnails();
    },{root:u.index,rootMargin:'40px'});
    async function thumbnails() {
      if (thumbBusy || !dialog.open) return;
      thumbBusy=true;
      try {
        for (const key of visible) {
          const fig=index.get(key), card=cards.get(key);
          if (!dialog.open || destroyed) break;
          if (!fig || !card || card.tried || fig.actionLabel) continue;
          card.tried=true;const ac=new AbortController();thumbRequest=ac;
          let rendered;
          try {
            rendered=await opts.render(fig,{width:144,signal:ac.signal,thumbnail:true});
            if (ac.signal.aborted || !dialog.open || !visible.has(key) || cards.get(key)!==card) {
              release(rendered);card.tried=false;continue;
            }
            rendered.setAttribute('aria-hidden','true');rendered.draggable=false;
            card.preview.replaceChildren(rendered);card.element=rendered;
          } catch {
            if(ac.signal.aborted) card.tried=false;
          }
        }
      } finally {
        thumbBusy=false;thumbRequest=null;
        if(dialog.open&&[...visible].some(key=>cards.has(key)&&!cards.get(key).tried&&!index.get(key)?.actionLabel)) void thumbnails();
      }
    }
    function renderWidth() {
      const dpr=clamp(window.devicePixelRatio||1,1,2);
      let width=Math.max(1,u.viewer.clientWidth-28)*zoom;
      if (current) width=u.art.clientWidth;
      return clamp(Math.ceil(width*dpr),160,5200);
    }
    async function draw(preserve=false) {
      const fig=activeFigure();if (!dialog.open || !fig) return;
      const width=renderWidth();
      request?.abort();const ac=new AbortController();request=ac;
      if(!preserve) cleanArt();
      if(fig.actionLabel) {
        feedback('此插图需要先加载对应的图片。',fig.actionLabel);controls();return;
      }
      if(!current) feedback('正在打开插图…');
      try {
        const result=await opts.render(fig,{width,signal:ac.signal,thumbnail:false});
        if (ac.signal.aborted || !dialog.open || destroyed) {release(result);return;}
        const [w,h]=dimensions(result);
        if(!(w>0 && h>0)) {release(result);throw Error('未能读取图像尺寸。');}
        const old=current;current=result;loadedWidth=width;
        current.classList.add('pr-fg-image');current.draggable=false;
        current.setAttribute('role','img');current.setAttribute('aria-label',cropPage?'第 '+cropPage+' 页原图':caption(fig));
        u.art.insertBefore(current,u.bounds);release(old);
        sizeArt();feedback('');controls();
      } catch(e) {
        if(ac.signal.aborted || !dialog.open) return;
        feedback('插图未能打开。'+(e.message||''),fig.actionLabel||'重试');controls();
      }
    }
    function zoomTo(z) {
      if (!current || cropPage) return;
      const art=u.art.getBoundingClientRect(), vp=u.viewer.getBoundingClientRect();
      const focus={x:clamp((vp.left+u.viewer.clientWidth/2-art.left)/art.width,0,1),
        y:clamp((vp.top+u.viewer.clientHeight/2-art.top)/art.height,0,1)};
      zoom=z;sizeArt(focus);controls();scheduleSharper();
    }
    function scheduleSharper() {
      clearTimeout(zoomTimer);
      if(current&&renderWidth()>loadedWidth*1.12) zoomTimer=setTimeout(()=>draw(true),160);
    }
    function choose(fig,explicit=true) {
      if (!fig) return;
      if(explicit) cropStartPage=fig.page;
      add(fig);const prev=selected;selected=index.get(fig.id)||fig;
      if(prev) cards.get(prev.id)?.btn.setAttribute('aria-current','false');
      const btn=cards.get(selected.id)?.btn;
      if(btn) {
        btn.setAttribute('aria-current','true');
        const box=btn.getBoundingClientRect(), rail=u.index.getBoundingClientRect();
        if(box.top<rail.top) u.index.scrollTop+=box.top-rail.top;
        else if(box.bottom>rail.bottom) u.index.scrollTop+=box.bottom-rail.bottom;
        if(box.left<rail.left) u.index.scrollLeft+=box.left-rail.left;
        else if(box.right>rail.right) u.index.scrollLeft+=box.right-rail.right;
      }
      cropPage=null;cropBox=null;cropStart=null;u.bounds.hidden=true;zoom=1;
      clearTimeout(zoomTimer);cleanArt();controls();void draw();
    }
    async function scan() {
      if(scanning || !dialog.open || destroyed) return;
      if(!scanOrder.length && failed.size) {
        scanOrder=[...failed];failed.clear();
      }
      const ticket=++scanEpoch;scanning=true;updateScanStatus();
      for(let i=0;i<scanBatch && scanOrder.length;i++) {
        const p=scanOrder.shift();
        if(pages.has(p)) continue;
        try {
          const figs=await opts.listPage(p);
          if(ticket!==scanEpoch || !dialog.open) return;
          pages.add(p);for(const fig of figs) add(fig);
          if(!selected && !cropPage) {
            const first=figs[0] || (p===openingPage?nearestFigure():null);
            if(first) choose(first,false);
          }
        } catch {
          if(ticket!==scanEpoch || !dialog.open) return;
          failed.add(p);
        }
        controls();updateScanStatus();
        await waitFrame();
        if(ticket!==scanEpoch || !dialog.open) return;
      }
      if(ticket===scanEpoch) {
        scanning=false;
        if(!selected && !cropPage && index.size) choose(nearestFigure(),false);
        updateScanStatus();
      }
    }
    function zoomStep(dir) {
      const i=clamp(zoomSteps.indexOf(zoom)+dir,0,zoomSteps.length-1);zoomTo(zoomSteps[i]);
    }
    function step(dir) {
      if(cropPage||!selected) return;
      const next=ordered[ordered.indexOf(selected)+dir];
      if(next) choose(next);
    }
    function drawBounds() {
      updateAttach();
      u.bounds.hidden=!cropPage||!cropBox;
      if(cropBox) Object.assign(u.bounds.style,{left:cropBox.x*100+'%',top:cropBox.y*100+'%',
        width:cropBox.width*100+'%',height:cropBox.height*100+'%'});
      u.cropApply.disabled=!cropBox||!current;
    }
    function startCrop(p) {
      if (opts.kind()!=='pdf') return;
      const count=opts.count();
      cropPage=clamp(Math.round(Number(p))||1,1,count);cropBox=null;cropStart=null;zoom=1;
      u.cropPage.max=String(count);u.cropPage.value=String(cropPage);
      if(selected?.box && selected.page===cropPage) cropBox={...selected.box};
      clearTimeout(zoomTimer);cleanArt();drawBounds();controls();void draw();
    }
    function cancelCrop() {
      cropPage=null;cropBox=null;cropStart=null;zoom=1;drawBounds();
      if(selected) choose(selected,false);
      else if(index.size) choose(nearestFigure(),false);
      else {request?.abort();cleanArt();controls();updateScanStatus();}
    }
    function normPoint(e) {
      const r=u.art.getBoundingClientRect();
      return {x:clamp((e.clientX-r.left)/r.width,0,1),y:clamp((e.clientY-r.top)/r.height,0,1)};
    }
    u.viewer.addEventListener('pointerdown',e=>{
      if (e.button!==0 || !current) return;
      if(cropPage) {
        if(!u.art.contains(e.target)) return;
        cropStart={...normPoint(e),pointer:e.pointerId};cropBox=null;drawBounds();
      } else {
        if(zoom<=1||e.pointerType==='touch') return;
        pan={x:e.clientX,y:e.clientY,left:u.viewer.scrollLeft,top:u.viewer.scrollTop,pointer:e.pointerId};
      }
      e.preventDefault();u.viewer.setPointerCapture(e.pointerId);
    });
    u.viewer.addEventListener('pointermove',e=>{
      if(cropStart?.pointer===e.pointerId) {
        const pos=normPoint(e),dx=pos.x-cropStart.x,dy=pos.y-cropStart.y;
        cropBox={x:Math.min(pos.x,cropStart.x),y:Math.min(pos.y,cropStart.y),width:Math.abs(dx),height:Math.abs(dy)};
        drawBounds();
      } else if(pan?.pointer===e.pointerId) {
        u.viewer.scrollTo(pan.left-(e.clientX-pan.x),pan.top-(e.clientY-pan.y));
      }
    });
    function endPointer(e) {
      if(pan?.pointer===e.pointerId) pan=null;
      if(cropStart?.pointer===e.pointerId) {
        cropStart=null;
        if(!cropBox || cropBox.width*u.art.clientWidth<5 || cropBox.height*u.art.clientHeight<5) cropBox=null;
        drawBounds();
      }
    }
    u.viewer.addEventListener('pointerup',endPointer);u.viewer.addEventListener('lostpointercapture',endPointer);
    function moveCrop(e) {
      // In keyboard mode arrows move the box; Shift + arrows change its size.
      if(!current || !cropPage || !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) return false;
      cropBox||={x:.2,y:.2,width:.6,height:.6};
      const dx=(e.key==='ArrowRight'?1:e.key==='ArrowLeft'?-1:0)*.025;
      const dy=(e.key==='ArrowDown'?1:e.key==='ArrowUp'?-1:0)*.025;
      if(e.shiftKey) {
        cropBox.width=clamp(cropBox.width+dx,.025,1-cropBox.x);
        cropBox.height=clamp(cropBox.height+dy,.025,1-cropBox.y);
      } else {
        cropBox.x=clamp(cropBox.x+dx,0,1-cropBox.width);cropBox.y=clamp(cropBox.y+dy,0,1-cropBox.height);
      }
      drawBounds();return true;
    }
    u.viewer.addEventListener('keydown',e=>{
      if(moveCrop(e)) {e.preventDefault();e.stopPropagation();}
    });
    function stopOpen() {
      captureRequest?.abort();captureRequest=null;
      ++generation;++scanEpoch;scanning=false;thumbRequest?.abort();request?.abort();request=null;
      clearTimeout(zoomTimer);pan=cropStart=cropBox=cropPage=null;zoom=1;cleanArt();u.bounds.hidden=true;
      for(const [key,card] of cards) {
        release(card.element);card.element=null;card.tried=false;card.preview.textContent=badge(index.get(key));
      }
    }
    function close() {
      if(!dialog.open) return;
      stopOpen();dialog.close();
      if(trigger?.isConnected) trigger.focus({preventScroll:true});
      trigger=null;
    }
    function open(fig,opener) {
      if(destroyed || !opts.count()) return;
      const direct=!!fig;
      if(!dialog.open) {
        trigger=opener instanceof HTMLElement?opener:document.activeElement;
        openingPage=clamp(Number(opts.page())||1,1,opts.count());cropStartPage=openingPage;
        ++generation;dialog.showModal();u.close.focus({preventScroll:true});
        const order=[openingPage,...Array.from({length:opts.count()},(_,i)=>i+1).filter(n=>n!==openingPage)];
        scanOrder=order.filter(n=>!pages.has(n)&&!failed.has(n));
        const nearest=nearestFigure();
        if (!fig && nearest && (nearest.page===openingPage||pages.has(openingPage))) fig=nearest;
        if(!fig && selected) {cards.get(selected.id)?.btn.setAttribute('aria-current','false');selected=null;}
      }
      if(fig) choose(fig,direct);
      if(!scanOrder.length && !selected && index.size) choose(nearestFigure(),false);
      controls();updateScanStatus();if(scanOrder.length) void scan();void thumbnails();
    }
    function reset() {
      close();index.clear();ordered.length=0;pages.clear();failed.clear();visible.clear();cards.clear();observed.disconnect();u.index.replaceChildren();
      selected=null;scanOrder=[];sampleId=0;
    }
    const resize=new ResizeObserver(()=>{if(dialog.open&&current) {sizeArt();scheduleSharper();}});
    resize.observe(u.viewer);
    u.prev.onclick=()=>step(-1);u.next.onclick=()=>step(1);u.fit.onclick=()=>zoomTo(1);
    u.plus.onclick=()=>zoomStep(1);u.minus.onclick=()=>zoomStep(-1);u.close.onclick=close;u.load.onclick=scan;
    u.attach.onclick=async()=>{
      if(captureRequest || !opts.capture) return;
      const source=activeFigure(),fig=cropPage&&cropBox?{...source,box:{...cropBox}}:source;
      if(!fig) return;
      const ac=new AbortController();captureRequest=ac;updateAttach();
      try {
        const payload=await opts.capture(fig,ac.signal);
        if(ac.signal.aborted || !dialog.open || activeFigure()?.id!==source.id) return;
        if(cropPage && (!cropBox || Object.keys(fig.box).some(k=>fig.box[k]!==cropBox[k]))) return;
        captureRequest=null;close();
        await opts.attach(payload);
      } catch(e) {
        if(!destroyed && !ac.signal.aborted) {
          if(!dialog.open) open(selected||null,trigger);
          feedback(e.message||'图片未能加入对话。');
        }
      } finally {if(captureRequest===ac) captureRequest=null;updateAttach();}
    };
    u.locate.onclick=async()=>{
      const fig=selected;if(!fig) return;
      close();
      try {await opts.locate(fig);} catch(e) {if(!destroyed){open(fig);feedback('未能定位原图。'+(e.message||''));}}
    };
    u.retry.onclick=async()=>{
      const fig=activeFigure();if(!fig) return;
      if(!fig.actionLabel || typeof opts.resolveFigure!=='function') {void draw();return;}
      const ticket=generation;u.retry.disabled=true;
      try {
        const updated=await opts.resolveFigure(fig);
        if(ticket!==generation || !dialog.open || selected?.id!==fig.id) return;
        if(updated && typeof updated==='object') Object.assign(fig,updated);
        void draw();void thumbnails();
      } catch(e) {
        if(ticket===generation && dialog.open && selected?.id===fig.id) feedback(e.message||'图片加载失败。',fig.actionLabel||'重试');
      } finally {u.retry.disabled=false;}
    };
    u.crop.onclick=()=>{startCrop(cropStartPage);u.viewer.focus();};
    u.cropPage.onchange=()=>startCrop(u.cropPage.value);
    u.cropWhole.onclick=()=>{cropBox=fullBox();drawBounds();};
    u.cropCancel.onclick=cancelCrop;
    u.cropApply.onclick=()=>{
      if(!cropBox||!cropPage||!current) return;
      choose({id:'manual-'+(++sampleId),page:cropPage,kind:'manual',box:{...cropBox},caption:'手动框选 '+sampleId});
      updateScanStatus();u.viewer.focus();
    };
    dialog.addEventListener('cancel',e=>{e.preventDefault();if(cropPage) cancelCrop();else close();});
    dialog.addEventListener('keydown',e=>{
      if(e.defaultPrevented||e.ctrlKey||e.altKey||e.metaKey||e.target.matches('input,select,textarea')||cropPage) return;
      if(e.key==='ArrowLeft'||e.key==='ArrowRight') {
        if(e.target===u.viewer&&zoom>1) return;
        e.preventDefault();step(e.key==='ArrowLeft'?-1:1);
      }
      if(e.key==='+'||e.key==='=') {e.preventDefault();zoomStep(1);}
      if(e.key==='-') {e.preventDefault();zoomStep(-1);}
      if(e.key==='0') {e.preventDefault();zoomTo(1);}
    });
    u.viewer.title='放大后可拖动查看；框选时方向键移动选区，Shift 加方向键调整大小';
    return {open,reset,close,destroy(){reset();destroyed=true;resize.disconnect();dialog.remove();}};
  };
})();
