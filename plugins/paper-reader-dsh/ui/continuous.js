// Keep only a viewport-sized window of pages. Unvisited pages take no DOM
// nodes and no PDF requests. The two spacers also cap the scrollbar length on
// documents that would otherwise exceed Chromium's 33-million-pixel limit.
(() => {
  'use strict';
  const clamp=(n,min,max)=>Math.min(max,Math.max(min,n));
  const spacer=()=>{
    const div=document.createElement('div');
    div.className='pr-page-spacer';div.setAttribute('aria-hidden','true');
    return div;
  };
  function create({stage,count,first,load,activate,dispose,seek}) {
    const before=spacer(),after=spacer();
    const gap=16, average=Math.max(60,first.sheet.getBoundingClientRect().height);
    const unit=Math.min(average+gap,16_000_000/count);
    const pages=new Map([[first.number,first]]);
    const heights=new WeakMap();
    let active=first,stopped=false,waiting=null,adjustedTop=null;
    // Rotating the window may move the scrollbar while every visible pixel
    // stays put. That scroll event must not undo a click on a neighboring page.
    function retainPage() {adjustedTop=stage.scrollTop;}
    function compensate() {
      if (stopped) return;
      // An image or a differently sized PDF loaded before the current page
      // must not move the line under the reader's eyes.
      let delta=0;
      for (const {sheet,number} of pages.values()) {
        const previous=heights.get(sheet),height=sheet.getBoundingClientRect().height;
        if (previous && number<active.number) delta+=height-previous;
        heights.set(sheet,height);
      }
      if (delta) {stage.scrollTop+=delta;retainPage();}
    }
    const sizes=new ResizeObserver(compensate);
    function watch(sheet) {
      heights.set(sheet,sheet.getBoundingClientRect().height);sizes.observe(sheet);
    }
    function windowAround() {
      const center=active.number,anchor=active.sheet.getBoundingClientRect().top;
      const h=active.sheet.getBoundingClientRect().height;
      const radius=clamp(Math.ceil(stage.clientHeight/Math.max(1,h)),1,4);
      const from=Math.max(1,center-radius),to=Math.min(count,center+radius);
      const added=[];
      for (const [n,surface] of pages) if (n<from || n>to) {
        pages.delete(n);sizes.unobserve(surface.sheet);dispose(surface);surface.sheet.remove();
      }
      before.style.height=(from-1)*unit+'px';
      after.style.height=(count-to)*unit+'px';
      let next=after;
      for (let n=to;n>=from;n--) {
        let surface=pages.get(n);
        if (!surface) {
          const sheet=document.createElement('div');
          sheet.className='pr-sheet';sheet.dataset.page=n;
          sheet.setAttribute('aria-busy','true');sheet.style.height=average+'px';
          surface={sheet,number:n};
          next.before(sheet);pages.set(n,surface);added.push(surface);watch(sheet);
        }
        surface.sheet.style.marginBottom=n<count?gap+'px':'';
        next=surface.sheet;
      }
      stage.scrollTop+=active.sheet.getBoundingClientRect().top-anchor;
      for (const surface of added.sort((a,b)=>Math.abs(a.number-center)-Math.abs(b.number-center))) {
        load(surface).then(()=>{
          if (surface.disposed) return;
          surface.sheet.removeAttribute('aria-busy');
          if (waiting===surface) requestAnimationFrame(scroll);
        }).catch(error=>{
          if (surface.disposed || stopped) return;
          surface.sheet.removeAttribute('aria-busy');
          const retry=document.createElement('button');
          retry.className='pr-retry-page';retry.type='button';retry.textContent='第 '+surface.number+' 页载入失败，点击重试';
          retry.title=error.message;retry.onclick=()=>seek(surface.number,null);
          surface.sheet.replaceChildren(retry);
        });
      }
      // Markdown and text mounts finish synchronously. Account for their true
      // height before the caller restores progress or a zoom anchor.
      compensate();
      retainPage();
    }
    function focus(surface) {
      if (!surface?.ready || surface===active || stopped) return;
      waiting=null;active=surface;activate(active);windowAround();
    }
    function interaction(node) {
      const element=node?.nodeType===Node.TEXT_NODE?node.parentElement:node;
      const sheet=element?.closest?.('.pr-sheet[data-page]');
      const surface=sheet && pages.get(+sheet.dataset.page);
      if (sheet===surface?.sheet) focus(surface);
    }
    function scroll() {
      if (stopped || !stage.clientHeight) return;
      if (!waiting && adjustedTop===stage.scrollTop) return;
      adjustedTop=null;
      compensate();
      const view=stage.getBoundingClientRect();
      const start=before.getBoundingClientRect().bottom,end=after.getBoundingClientRect().top;
      const guide=view.top+Math.min(160,view.height*.32);
      if (view.bottom<start || view.top>end) {
        // A scrollbar drag can jump over the entire rendered window.
        const at=guide<start?stage.scrollTop/unit:count-(stage.scrollHeight-stage.scrollTop)/unit;
        const n=clamp(Math.floor(at)+1,1,count);
        if (stage.scrollTop<=1) seek(1,{x:0,y:0});
        else if (stage.scrollHeight-stage.scrollTop-stage.clientHeight<=1) seek(count,{x:0,y:1});
        else seek(n,{x:0,y:clamp(at-n+1,0,1)});
        return;
      }
      let best=active,nearest=Infinity;
      const atEnd=stage.scrollTop>0 && stage.scrollHeight-stage.scrollTop-stage.clientHeight<=1;
      for (const surface of pages.values()) {
        const rect=surface.sheet.getBoundingClientRect();
        const distance=Math.max(0,rect.top-guide,guide-rect.bottom);
        if (atEnd && surface.number===count) {best=surface;break;}
        if (distance<nearest) {nearest=distance;best=surface;}
      }
      waiting=best.ready?null:best;
      focus(best);
    }
    function destroy() {
      stopped=true;sizes.disconnect();
      for (const surface of pages.values()) {
        if (surface===active) continue;
        dispose(surface);surface.sheet.remove();
      }
      active.sheet.style.marginBottom='';
      before.remove();after.remove();pages.clear();
    }
    first.sheet.before(before);first.sheet.after(after);watch(first.sheet);
    windowAround();
    return {scroll,interaction,destroy,retainPage,all:()=>pages.values()};
  }
  window.paperContinuous={create};
})();
