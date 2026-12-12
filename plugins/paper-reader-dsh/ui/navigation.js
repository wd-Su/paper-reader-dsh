// One drawer per reader instance. Thumbnails are decoded serially, only on
// demand and in small batches, so a large scan never renders a full contact sheet.
(() => {
  'use strict';
  function node(tag, cls, text) {
    const item=document.createElement(tag);
    item.className=cls;
    if(text!==undefined)item.textContent=text;
    return item;
  }
  function button(cls,label,action) {
    const b=node('button',cls,label);b.type='button';b.onclick=action;
    return b;
  }
  function create({ui,signal,run,page,count,marks,group,preview,chapterPage,closePanels,goTo}) {
    const {outlineBox:drawer,outlineList:tree,stage}=ui;
    const head=node('div','pr-drawer-head'), pane=node('section','pr-thumbnails');
    const grid=node('div','pr-thumb-grid'), foot=node('div','pr-thumb-footer');
    const range=node('span','pr-thumb-range');
    range.setAttribute('role','status');
    const batch=6;
    let start=1, previous=0, generation=0, queue=Promise.resolve();
    const contents=button('','目录',()=>switchView(false));
    const pages=button('','缩略图',()=>switchView(true));
    const dismiss=button('pr-dismiss-drawer','×',()=>{closePanels();stage.focus({preventScroll:true})});
    dismiss.setAttribute('aria-label','关闭目录');
    const prev=button('','‹',()=>show(start-batch)),next=button('','›',()=>show(start+batch));
    prev.setAttribute('aria-label','上一组缩略图');next.setAttribute('aria-label','下一组缩略图');
    head.append(contents,pages,dismiss);foot.append(prev,range,next);
    pane.append(grid,foot);drawer.prepend(head);drawer.append(pane);
    drawer.setAttribute('aria-label','文档导航');
    function show(from) {
      if(!count())return;
      const ticket=++generation;
      start=Math.max(1,Math.min(from,count()));
      const end=Math.min(count(),start+batch-1);
      const buttons=[];
      grid.replaceChildren();grid.scrollTop=0;
      for(let i=start;i<=end;i++) {
        const b=button('pr-thumb','',run(async()=>{
          closePanels();await goTo(i);stage.focus({preventScroll:true});
        }));
        const holder=node('span','pr-thumb-art','…');
        b.setAttribute('aria-label','跳到第 '+i+' 页');
        b.dataset.page=i;
        b.append(holder,node('span','pr-thumb-number','第 '+i+' 页'));
        grid.append(b);buttons.push([i,holder]);
      }
      range.textContent=start+' – '+end+' / '+count();
      prev.disabled=start===1;next.disabled=end===count();
      markPage();
      // Rapid previous/next clicks invalidate queued renders, never navigation.
      queue=queue.then(async()=>{
        for (const [i,holder] of buttons.sort(([a],[b])=>Math.abs(a-page())-Math.abs(b-page()))) {
          if(signal.aborted||ticket!==generation||drawer.hidden||pane.hidden)return;
          try {
            const thumb=await preview(i);
            if(signal.aborted||ticket!==generation)return;
            if(thumb instanceof HTMLCanvasElement)holder.replaceChildren(thumb);
            else holder.textContent=String(thumb||'空白页').slice(0,220);
          } catch {holder.textContent='预览不可用'}
        }
      });
    }
    function markPage() {
      for(const b of grid.children)b.setAttribute('aria-current',Number(b.dataset.page)===page()?'page':'false');
    }
    function switchView(thumbnails) {
      contents.setAttribute('aria-pressed',String(!thumbnails));pages.setAttribute('aria-pressed',String(thumbnails));
      tree.hidden=thumbnails;pane.hidden=!thumbnails;
      if(thumbnails)show(1+Math.floor((page()-1)/batch)*batch);
      else {generation++;grid.replaceChildren();highlight()}
    }
    // Resolve only visible chapter titles. Reading every bookmark in a large
    // PDF can otherwise cause thousands of range requests when opening a drawer.
    let active;
    const chapters=new WeakMap();
    const chapterObserver=new IntersectionObserver(entries=>{
      for(const entry of entries) {
        if(!entry.isIntersecting)continue;
        const b=entry.target;
        chapterObserver.unobserve(b);
        chapterPage(chapters.get(b)).then(n=>{
          if(signal.aborted||!b.isConnected||!(n>=1&&n<=count()))return;
          b.dataset.page=n;
          b.title=b.textContent+' · 第 '+n+' 页';
          highlight();
        }).catch(()=>{}); // An unresolved named destination is still clickable.
      }
    },{root:tree,rootMargin:'120px'});
    function watchChapter(b,item){chapters.set(b,item);chapterObserver.observe(b)}
    function highlight() {
      if(drawer.hidden||tree.hidden)return;
      let best=null;
      for(const b of tree.querySelectorAll('[data-page]')) {
        if(b.closest('[hidden]')||Number(b.dataset.page)>page())continue;
        if(!best||Number(b.dataset.page)>Number(best.dataset.page))best=b;
      }
      if(active!==best) {
        active?.removeAttribute('aria-current');active=best;
        active?.setAttribute('aria-current','location');
      }
    }
    tree.addEventListener('click',highlight,{signal});
    function changedPage(){
      if(previous===page())return;
      previous=page();
      if(drawer.hidden)return;
      if(!pane.hidden&&(page()<start||page()>=start+batch))show(1+Math.floor((page()-1)/batch)*batch);
      else {markPage();highlight()}
    }
    const visibility=new MutationObserver(()=>{
      if(drawer.hidden){generation++;grid.replaceChildren()}
    });
    visibility.observe(drawer,{attributes:true,attributeFilter:['hidden']});
    switchView(false);
    // Overlays are deliberately pointer-transparent to keep text selectable.
    // Inspect their geometry only once the pointer comes to rest on a page.
    const tip=node('div','pr-mark-preview');
    tip.hidden=true;tip.setAttribute('role','tooltip');stage.parentElement.append(tip);
    let timer;
    function clear(){clearTimeout(timer);tip.hidden=true;tip.replaceChildren()}
    function reveal(sheet,x,y,direct) {
      if(signal.aborted||!sheet.isConnected||!ui.actions.hidden||!ui.contextMenu.hidden||
        !drawer.hidden||document.querySelector('dialog[open],.pr-placement-target,.pr-capture-layer,.pr-ink-pad'))return;
      const ids=new Set();
      if(direct)ids.add(direct);
      for(const box of sheet.querySelectorAll('[data-mark]')){
        const r=box.getBoundingClientRect();
        if(x>=r.left&&x<=r.right&&y>=r.top-2&&y<=r.bottom+2)ids.add(box.dataset.mark);
      }
      if(!ids.size)return;
      const selected=marks(Number(sheet.dataset.page)||page()).filter(a=>ids.has(a.id));
      for(const asset of selected.slice(0,3)){
        const label=group(asset.group);
        const part=node('div','pr-mark-summary');
        part.style.borderColor=asset.color||label?.color||'var(--purple)';
        const tags=(asset.tags||[]).map(t=>'#'+t).join(' ');
        part.append(node('div','pr-summary-origin',[(label?.label||'笔记'),tags].filter(Boolean).join(' · ')));
        part.append(node('div','pr-summary-content',String(asset.text||asset.quote||'自由画线').slice(0,400)));
        tip.append(part);
      }
      if(!tip.childElementCount)return;
      tip.hidden=false;
      const bounds=stage.getBoundingClientRect();
      tip.style.maxWidth=Math.min(340,bounds.width-18)+'px';
      const top=y+20+tip.offsetHeight<bounds.bottom ? y+20 : y-tip.offsetHeight-16;
      tip.style.top=Math.max(bounds.top+4,top)+'px';
      tip.style.left=Math.max(bounds.left+8,Math.min(x+12,bounds.right-tip.offsetWidth-8))+'px';
    }
    stage.addEventListener('pointermove',e=>{
      clear();
      if(e.buttons||e.pointerType==='touch'||e.ctrlKey||e.altKey)return;
      const sheet=e.target.closest('.pr-sheet');
      if(!sheet)return;
      const id=e.target.closest('[data-note-id]')?.dataset.noteId;
      timer=setTimeout(()=>reveal(sheet,e.clientX,e.clientY,id),300);
    },{signal});
    for(const type of ['pointerleave','pointerdown','scroll','keydown'])stage.addEventListener(type,clear,{signal,passive:true});
    // The host may take the pointer straight out of the embedded reader.
    window.addEventListener('pointerout',e=>{if(!e.relatedTarget)clear()},{signal});
    window.addEventListener('blur',clear,{signal});
    document.addEventListener('pointermove',e=>{if(!stage.contains(e.target))clear()},{signal});
    signal.addEventListener('abort',()=>{
      clear();tip.remove();generation++;chapterObserver.disconnect();visibility.disconnect();
    },{once:true});
    return {watchChapter,opened:()=>switchView(!pane.hidden),changedPage};
  }
  window.paperNavigation={create};
})();
