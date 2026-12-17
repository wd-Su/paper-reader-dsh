// Selection geometry is measured inside the sandbox. Only clipped viewport
// coordinates cross the frame boundary, never DOM ranges or stored anchors.
(() => {
  'use strict';
  const defaults=['markChoice','translate','ask','lesson'];
  const actions=[...defaults,'copyQuote','evidence','question','idea'];
  let sequence=0;

  function markup(button,callbacks) {
    return '<div data-r="actions" class="pr-actions" role="group" aria-label="选文操作" hidden>'+
      '<div class="pr-selection-row" data-r="selectionRow">'+
        button('selectionMore','更多选文操作')+button('clearQuote','取消选文')+
      '</div>'+
      '<div class="pr-selection-extra" data-r="selectionExtra" hidden>'+
        '<div class="pr-selection-items" data-r="selectionItems">'+
          button('markChoice','按当前样式添加批注','高亮','evidence')+
          (callbacks.onTranslate?button('translate','翻译','翻译'):'')+
          button('ask','向 AI 提问所选文字','问 AI')+
          (callbacks.onLesson?button('lesson','为选文生成可视化讲解','讲解'):'')+button('copyQuote','复制原文','复制')+
          button('evidence','将选文标记为证据','证据')+button('question','将选文标记为疑问','疑问')+button('idea','记下选文引发的想法','想法')+
        '</div>'+
        '<div class="pr-selection-options">'+
          '<label class="pr-mark-choice">样式 <select data-r="markStyle" aria-label="标记样式"></select></label>'+
          '<select data-r="moreGroups" aria-label="其他批注分类"></select>'+
        '</div>'+
        '<button type="button" data-r="customize">自定义常用操作</button>'+
      '</div>'+
      '<div class="pr-selection-settings" data-r="selectionSettings" hidden>'+
        '<strong>常用操作</strong><div data-r="selectionList"></div>'+
        '<div class="pr-selection-foot"><button type="button" data-r="resetActions">恢复智能排序</button>'+
        '<button type="button" data-r="cancelActions">取消</button><button type="button" data-r="saveActions">保存</button></div>'+
      '</div></div>';
  }

  // An opened menu can own focus, so copy the original text explicitly.
  async function copy(quote) {
    const handle=event=>{event.clipboardData.setData('text/plain',quote);event.preventDefault();};
    document.addEventListener('copy',handle);
    try {
      if (!document.execCommand('copy')) await navigator.clipboard.writeText(quote);
    } finally {document.removeEventListener('copy',handle);}
  }

  function bounds(ui,value) {
    const stage=ui.stage.getBoundingClientRect(), sheet=ui.sheet.getBoundingClientRect();
    let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
    for (const r of value.rects) {
      const x=sheet.left+r.x*sheet.width,y=sheet.top+r.y*sheet.height;
      const l=Math.max(0,stage.left,x),t=Math.max(0,stage.top,y);
      const b=Math.min(innerHeight,stage.bottom,y+r.height*sheet.height);
      const end=Math.min(innerWidth,stage.right,x+r.width*sheet.width);
      if (end<=l || b<=t) continue;
      left=Math.min(left,l);right=Math.max(right,end);top=Math.min(top,t);bottom=Math.max(bottom,b);
    }
    return left<right && top<bottom ? {left,right,top,bottom} : null;
  }

  function place(ui,rect) {
    const bar=ui.actions,stage=ui.stage.getBoundingClientRect();
    const start=Math.max(stage.left,0)+5,end=Math.min(stage.right,innerWidth)-5;
    bar.style.maxWidth=Math.max(0,end-start)+'px';
    bar.style.maxHeight='none';
    const stageTop=Math.max(0,stage.top)+5,stageBottom=Math.min(innerHeight,stage.bottom)-5;
    const gap=7,above=rect.top-gap-stageTop,below=stageBottom-rect.bottom-gap;
    const {offsetHeight:h,offsetWidth:w}=bar;
    let left=(rect.left+rect.right-w)/2;
    // Keep controls inside the reading surface. Use a side margin when
    // selecting a long passage that would otherwise hide behind the toolbar.
    const down=below>=h || below>=above;
    bar.classList.toggle('pr-actions-above',!down);
    let available=down?below:above;
    let top=down?rect.bottom+gap:rect.top-gap-h;
    if (available<h && (rect.left-start>=w+gap || end-rect.right>=w+gap)) {
      left=rect.left-start>=w+gap ? rect.left-w-gap : rect.right+gap;
      top=(rect.top+rect.bottom-h)/2;
      available=stageBottom-stageTop;
    }
    bar.style.maxHeight=Math.min(stageBottom-stageTop,Math.max(100,available))+'px';
    bar.style.left=Math.max(start,Math.min(end-w,left))+'px';
    bar.style.top=Math.max(stageTop,Math.min(stageBottom-bar.offsetHeight,top))+'px';
  }

  // Hints are a passive, local-only lookup. An old response must never be
  // offered for the user's next selection, or replace a live translation.
  function attachReview({ui,api,signal,run,layout,clearSelection}) {
    if (!api) return ()=>{};
    const panel=document.createElement('section');
    panel.className='pr-word-hint';
    panel.setAttribute('aria-label','历史释义');
    panel.hidden=true;
    ui.selectionRow.after(panel);
    let timer, current;
    const button=(name,fn)=>{
      const b=document.createElement('button');
      b.type='button'; b.textContent=name; b.onclick=run(fn);
      return b;
    };
    function hide() {
      panel.hidden=true;
      panel.replaceChildren();
      layout();
    }
    function show(value,{items,revision}) {
      let index=0;
      const title=document.createElement('div'), meaning=document.createElement('div');
      const source=document.createElement('div'), controls=document.createElement('div');
      const caption=document.createElement('span');
      title.className='pr-history-head';controls.className='pr-history-controls';
      source.className='pr-history-source';meaning.className='pr-history-meaning';
      function choose() {
        const item=items[index];
        caption.textContent='历史释义'+(items.length>1?' · '+(index+1)+'/'+items.length:'');
        meaning.textContent=[item.phonetic,item.translation].filter(Boolean).join('  ');
        source.textContent=(item.docId===api.docId?'本篇':item.title||'其他论文')+' · 第 '+item.page+' 页';
        source.title=source.textContent;
        layout();
      }
      function operation(name,fn,clear=false) {
        return button(name,async()=>{
          if (current!==value || signal.aborted) return;
          const buttons=panel.querySelectorAll('button');
          for(const b of buttons) b.disabled=true;
          try {
            await fn();
            if (current===value && !signal.aborted) {
              hide();
              if(clear) clearSelection();
            }
          } finally {for(const b of buttons) b.disabled=false;}
        });
      }
      title.append(caption);
      if(items.length>1) title.append(button('下一条',()=>{index=(index+1)%items.length;choose()}));
      title.append(operation('关闭提示',api.disable));
      controls.append(operation('用此释义批注',()=>{
        // Match the existing translation-card ID even if the selection includes
        // a trailing space from a double click.
        const raw=ui.sheet.querySelector('.pr-prose,.pr-pdf-text')?.textContent.slice(value.start,value.end) || value.quote;
        const anchor={...value.anchor,start:value.start+raw.length-raw.trimStart().length,end:value.start+raw.trimEnd().length};
        return api.annotate({...value,anchor},items[index]);
      },true),operation('标为已掌握',()=>api.master(value.quote,revision)));
      panel.replaceChildren(title,meaning,source,controls);
      panel.hidden=false;
      choose();
    }
    signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});
    return value=>{
      if (value && current && value.quote===current.quote && value.page===current.page &&
          value.start===current.start && value.end===current.end) return;
      current=value;
      clearTimeout(timer);
      panel.hidden=true; panel.replaceChildren();
      if (!value || !api.enabled() || value.quote.length>80 || value.quote.split(/\s+/u).length>5 ||
          !/\p{L}/u.test(value.quote) || /[。！？!?]/u.test(value.quote)) return;
      timer=setTimeout(async()=>{
        let result;
        try {
          do {
            result=await api.lookup(value.quote,result?.next,result?.revision);
            if(current!==value || signal.aborted || !api.enabled()) return;
            if(result.items.length) {show(value,result);return;}
          } while(result.next);
        } catch { /* Missing or unreadable optional history never blocks the selection toolbar. */ }
      },200);
    };
  }

  function create({ui,callbacks,listen,run,signal,clearSelection,selectionChanged}) {
    const bar=ui.actions,items=actions.filter(key=>ui[key]);
    // An empty preference means smart ordering. Explicit ordering always wins.
    let pinned=Array.isArray(callbacks.selectionActions)
      ? [...new Set(callbacks.selectionActions.filter(key=>items.includes(key)))] : [];
    let current=null,card=null,dragging=false,frame=0;
    function configure() {
      const short=current && current.quote.length<=40 && current.quote.split(/\s+/u).length<=3 &&
        /^[\p{L}\p{M}\p{N}'’ -]+$/u.test(current.quote) &&
        (!/\p{Script=Han}/u.test(current.quote) || current.quote.length<=8);
      const order=pinned.length?pinned:short?['translate','markChoice','ask']:defaults;
      for (const key of items) if (!order.includes(key)) ui.selectionItems.append(ui[key]);
      for (const key of order) if (items.includes(key)) ui.selectionRow.insertBefore(ui[key],ui.selectionMore);
      ui.selectionItems.hidden=!ui.selectionItems.childElementCount;
    }
    function showPanel(mode) {
      ui.selectionSettings.hidden=mode!=='settings';
      ui.selectionExtra.hidden=mode!=='extra';
      ui.selectionMore.setAttribute('aria-expanded',String(Boolean(mode)));
      bar.scrollTop=0;
    }
    function layout() {
      if (signal.aborted) return;
      const rect=current && !dragging && ui.contextMenu.hidden && bounds(ui,current);
      const showingCard=card && current && current.page===card.value.page &&
        current.start===card.value.start && current.end===card.value.end;
      bar.hidden=!rect || Boolean(showingCard);
      if (!bar.hidden) place(ui,rect);
    }
    const review=attachReview({ui,api:callbacks.wordReview,signal,run,layout,clearSelection});
    function update(value) {
      current=value;
      review(value);
      showPanel(null);
      if (current) configure();
      layout();
    }
    function closeCard(id) {
      if (id!==card?.id) return;
      card=null;layout();
    }
    function openCard(value) {
      card={id:++sequence,value};
      layout();
      return {cardId:card.id,viewportAnchor:bounds(ui,value),theme:document.documentElement.dataset.theme};
    }
    function reposition() {
      if (frame || (!current && !card)) return;
      frame=requestAnimationFrame(()=>{
        frame=0;
        layout();
        if (card) window.paperReader?.moveTranslationCard?.(card.id,
          current?.page===card.value.page?bounds(ui,card.value):null,document.documentElement.dataset.theme);
      });
    }
    // Keep the original passage available while interacting with the popup.
    // Do not display a moving toolbar underneath the pointer during a drag.
    listen(ui.stage,'pointerdown',event=>{
      if (event.button!==0 || !ui.sheet.contains(event.target)) return;
      dragging=true;bar.hidden=true;
      if (card) window.paperReader?.dismissTranslationCard?.(card.id);
    });
    function endDrag(){if (dragging) {dragging=false;selectionChanged();}}
    listen(document,'selectionchange',()=>{if (!dragging) selectionChanged();});
    listen(document,'pointerup',endDrag);listen(document,'pointercancel',endDrag);listen(window,'blur',endDrag);
    listen(ui.stage,'scroll',reposition);
    listen(window,'scroll',reposition);
    listen(window,'resize',reposition);
    const observer=new ResizeObserver(reposition);
    observer.observe(ui.stage);observer.observe(ui.sheet);
    const themes=new MutationObserver(reposition);
    themes.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
    signal.addEventListener('abort',()=>{observer.disconnect();themes.disconnect();cancelAnimationFrame(frame);},{once:true});
    listen(window,'paper-reader:translation-closed',event=>closeCard(event.detail.cardId));
    listen(ui.clearQuote,'click',clearSelection);
    listen(ui.selectionMore,'click',()=>{
      showPanel(ui.selectionExtra.hidden && ui.selectionSettings.hidden?'extra':null);
      layout();
    });
    listen(document,'keydown',event=>{
      if (bar.hidden || event.key!=='Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return;
      if (!ui.selectionExtra.hidden || !ui.selectionSettings.hidden) {
        showPanel(null);layout();ui.selectionMore.focus({preventScroll:true});
      } else clearSelection();
      event.preventDefault();
    });

    function choices() {
      return Array.from(ui.selectionList.querySelectorAll('input:checked'),input=>input.value);
    }
    function edit() {
      ui.selectionList.replaceChildren();
      const order=Array.from(ui.selectionRow.children,node=>node.dataset.r).filter(key=>items.includes(key));
      for (const key of [...order,...items.filter(k=>!order.includes(k))]) {
        const name=ui[key].querySelector('span').textContent;
        const row=document.createElement('div'),label=document.createElement('label'),box=document.createElement('input');
        box.type='checkbox';box.value=key;box.checked=order.includes(key);
        label.append(box,name);row.append(label);
        for (const up of [true,false]) {
          const arrow=document.createElement('button');
          arrow.type='button';arrow.textContent=up?'↑':'↓';
          arrow.setAttribute('aria-label',(up?'上移':'下移')+name);
          arrow.onclick=()=>{
            const target=up?row.previousElementSibling:row.nextElementSibling;
            if (!target) return;
            if (up) target.before(row);else target.after(row);
            arrow.focus({preventScroll:true});
          };
          row.append(arrow);
        }
        ui.selectionList.append(row);
      }
      ui.saveActions.disabled=false;
      showPanel('settings');layout();
    }
    async function save(next) {
      ui.saveActions.disabled=ui.resetActions.disabled=true;
      try {
        await callbacks.onSelectionActions?.(next);
        pinned=next;
        if (!signal.aborted) update(current);
      } finally {
        ui.resetActions.disabled=false;
        ui.saveActions.disabled=!choices().length;
      }
    }
    listen(ui.selectionList,'change',()=>{ui.saveActions.disabled=!choices().length;});
    listen(ui.customize,'click',edit);
    listen(ui.cancelActions,'click',()=>{showPanel(null);layout();});
    listen(ui.resetActions,'click',run(()=>save([])));
    listen(ui.saveActions,'click',run(()=>save(choices())));
    showPanel(null);
    return {update,openCard,closeCard};
  }
  window.paperSelection={markup,create,copy};
})();
