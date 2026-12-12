(() => {
  'use strict';

  // Every record has a keyboard-accessible page button. Make its text area
  // convenient to click too, without stealing selections or nested controls.
  function linkCard(card, button) {
    card.addEventListener('click', event=>{
      if (event.target.closest('button,a,summary,input,textarea,select,video,audio') ||
          !window.getSelection()?.isCollapsed) return;
      button.click();
    });
  }

  function matchesNote(asset, query, label) {
    if (!query) return true;
    return [asset.text,asset.quote,asset.question,asset.answer,label,...(asset.tags || []).map(tag=>'#'+tag)]
      .some(value=>value && value.toLowerCase().includes(query));
  }

  function createWordList({$,el,action,rpc,locate,currentId}) {
    const input=$('words-query'), status=$('words-status'), list=$('words-list');
    const paging=$('words-paging'), prev=$('words-prev'), next=$('words-next');
    let serial=0, timer, open=false, dirty=true, history=[null], cursor=null;
    function row(item) {
      const card=el('article','word-entry');
      const head=el('div','line-head');
      const page=action('第 '+item.page+' 页',()=>locate({page:item.page}),'cite');
      head.append(el('strong','word-entry-title',item.text),page);
      card.append(head);
      if(item.phonetic) card.append(el('div','word-phonetic',item.phonetic));
      card.append(el('p','word-meaning',item.translation));
      if (item.snippet && item.snippet!==item.text) {
        const detail=el('details','word-context');
        detail.append(el('summary','','原文'),el('blockquote','',item.snippet));
        card.append(detail);
      }
      linkCard(card,page);
      return card;
    }
    async function load(stack,scroll=false) {
      const id=currentId();
      if (!open || !id) return;
      clearTimeout(timer);
      const request=++serial, query=input.value.trim();
      dirty=true;
      status.textContent='正在读取本地词库…';
      prev.disabled=next.disabled=true;
      if (stack.length===1) { list.replaceChildren(); paging.hidden=true; }
      try {
        const result=await rpc('paperWords',{id,query,cursor:stack.at(-1)});
        if (request!==serial || currentId()!==id) return;
        history=stack;
        cursor=result.next;
        dirty=false;
        list.replaceChildren(...result.items.map(row));
        status.textContent=result.items.length ? '' : (cursor || stack.length>1)
          ? '这批记录没有匹配的词条。'
          : query?'本篇词库没有匹配的词条。':'选中原文并翻译，译文就会自动收录在这里。';
        if (scroll) $('reader-notebook').scrollTop=0;
      } catch(error) {
        if (request!==serial || currentId()!==id) return;
        dirty=true;
        status.textContent='读取词库失败。'+error.message;
      } finally {
        if (request===serial) {
          prev.disabled=history.length<2;
          next.disabled=!cursor;
          paging.hidden=prev.disabled && next.disabled;
        }
      }
    }
    function refresh() {
      dirty=true;
      history=[null]; cursor=null;
      if (open) void load(history);
    }
    input.addEventListener('input',()=>{
      ++serial; dirty=true; clearTimeout(timer);
      paging.hidden=true;
      timer=setTimeout(refresh,220);
    });
    prev.onclick=()=>load(history.slice(0,-1),true);
    next.onclick=()=>load([...history,cursor],true);
    $('words-refresh').onclick=refresh;
    window.addEventListener('paper-reader:wordbook-changed',event=>{
      if (event.detail?.docId===currentId()) refresh();
    });
    return {
      reset() {
        open=false; dirty=true; ++serial; clearTimeout(timer);
        history=[null]; cursor=null; input.value='';
        list.replaceChildren(); status.textContent=''; paging.hidden=true;
      },
      show(visible) {
        open=visible;
        if (!open) {++serial; clearTimeout(timer);}
        else if (dirty) refresh();
      }
    };
  }
  window.paperSidebar={createWordList,linkCard,matchesNote};
})();
