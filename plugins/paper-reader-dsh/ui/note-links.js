// Reading notes and Q&A share the same document. Match selections only on
// their source page, without needing another database or sending a request.
(() => {
  'use strict';
  const normalize=s=>String(s||'').replace(/\s+/gu,' ').trim();
  const excerpt=(s,limit)=>s.length<=limit?s:s.slice(0,limit-1).replace(/[\uD800-\uDBFF]$/,'')+'…';
  const content=a=>[a.quote,a.text,a.question,a.answer].filter(Boolean).map(normalize).join(' · ');
  function create({$,el,action,state,modal,closeModal,toast,locate,setPane,setAskMode,focusChat,
    renderSelection,rememberAgentDraft,rememberDraft,label,chatProse,answerBody}) {
    function draft(text,mode=state.askMode) {
      const field=$(mode==='agent'?'agent-question':'ask-text');
      const previous=field.value,limit=field.maxLength;
      const apply=value=>{
        closeModal();
        setAskMode(mode);setPane('chat');
        field.value=value;
        renderSelection();rememberAgentDraft();rememberDraft();focusChat();
        field.setSelectionRange(value.length,value.length);
        toast('已填入提问草稿，请核对内容后再发送。');
      };
      if(!previous.trim() && !state.captures.length && !state.selection?.quote)return apply(text);
      const box=el('div','note-draft');
      if(previous.trim())box.append(el('strong','','原草稿'),el('blockquote','',previous));
      if(state.selection?.quote||state.captures.length)
        box.append(el('p','meta','当前选文或截图仍会附在问题中，发送前可以移除。'));
      const combined=previous.trimEnd()+'\n\n'+text;
      box.append(el('strong','','新内容'),el('blockquote','',text));
      const ops=el('div','dialog-actions');
      ops.append(action('取消',closeModal));
      if(previous.trim()) {
        ops.append(action('替换原草稿',()=>apply(text),'secondary'));
        if(combined.length<=limit)ops.append(action('追加到原草稿',()=>apply(combined),'primary'));
        else box.append(el('p','meta','两段内容合计超过 '+limit+' 字，无法追加。取消可保留原草稿。'));
      } else ops.append(action('填入草稿',()=>apply(text),'primary'));
      modal('确认提问草稿',box,ops);
    }
    function prepare(items,mode) {
      const intro=items.length===1?'请结合论文解释这条笔记，核对依据并指出仍需验证之处。':
        '请对照这些笔记，结合论文梳理观点、证据和疑问，并指出可能的矛盾。';
      const budget=Math.floor((3000-intro.length)/items.length);
      const parts=items.map(a=>{
        const prefix='[p.'+a.page+'] '+label(a)+' · ';
        const pieces=[a.quote,a.text,a.question,a.answer].map(normalize).filter(Boolean);
        const length=Math.floor((budget-prefix.length-10)/pieces.length);
        return prefix+pieces.map(s=>excerpt(s,length)).join(' · ');
      });
      draft([intro,...parts].join('\n\n'),mode);
    }
    function choose() {
      const records=state.doc.assets.filter(a=>content(a) && a.type!=='bookmark').sort((a,b)=>a.page-b.page);
      if(!records.length)return toast('先保存一些文字批注、笔记或问答，再从这里选择。');
      const selected=new Set(), box=el('div','note-picker'), query=el('input');
      query.type='search';query.placeholder='搜索笔记、原文或标签';query.setAttribute('aria-label',query.placeholder);
      const list=el('div','note-picker-list'), count=el('span','meta'), ops=el('div','dialog-actions');
      const quick=action('快速问答',()=>prepare([...selected],'quick'),'secondary');
      const agent=action('问智能体',()=>prepare([...selected],'agent'),'primary');
      ops.append(count,quick,agent);
      function update() {
        quick.disabled=agent.disabled=!selected.size;
        count.textContent='已选 '+selected.size+' / 10';
        for(const input of list.querySelectorAll('input'))input.disabled=!input.checked&&selected.size>=10;
      }
      function show() {
        list.replaceChildren();list.scrollTop=0;
        const q=query.value.trim().toLowerCase();
        const matches=q?records.filter(a=>window.paperSidebar.matchesNote(a,q,label(a))):records;
        let i=0;
        function more() {
          for(const a of matches.slice(i,i+40)){
            const item=el('label'), input=el('input'), body=el('span');
            input.type='checkbox';input.checked=selected.has(a);
            input.onchange=()=>{if(input.checked)selected.add(a);else selected.delete(a);update()};
            body.append(el('small','meta','第 '+a.page+' 页 · '+label(a)),el('span','',excerpt(content(a),180)));
            item.append(input,body);list.append(item);
          }
          i+=40;
          if(i<matches.length) {
            const next=action('显示更多',()=>{next.remove();more()});
            list.append(next);
          }
          update();
        }
        if(!matches.length)list.append(el('p','empty','没有符合条件的笔记。'));
        more();
      }
      query.oninput=show;show();
      box.append(query,list,el('small','meta','长笔记会节选为文字，保留页码。生成后可编辑，确认发送前不会调用模型。'));
      modal('选择笔记提问',box,ops);query.focus();
    }
    const indexes=new WeakMap();
    function index(doc) {
      if(indexes.has(doc))return indexes.get(doc);
      const pages=new Map(),seen=new Set();
      function add(a) {
        if(!a.answer||seen.has(a.id))return;
        seen.add(a.id);
        if(!pages.has(a.page))pages.set(a.page,[]);
        pages.get(a.page).push({item:a,quote:normalize(a.quote)});
      }
      for(const t of doc.threads||[])for(const turn of t.turns)add(turn);
      for(const a of doc.assets)if(a.type==='qa')add(a);
      indexes.set(doc,pages);
      return pages;
    }
    function related(node,a) {
      const quote=normalize(a?.quote);
      if(!quote||!state.doc||a.type==='qa')return;
      const matches=(index(state.doc).get(a.page)||[]).filter(row=>row.quote===quote ||
        (Math.min(quote.length,row.quote.length)>=8 && (row.quote.includes(quote)||quote.includes(row.quote))));
      if(!matches.length)return;
      node.append(action('相关问答 '+matches.length,()=>{
        const list=el('div','related-answers');
        for(const {item} of matches){
          const row=el('article','asset-card');
          row.append(action('第 '+item.page+' 页',()=>locate(item),'cite'),
            chatProse(item.question,'utterance'),answerBody(item.answer,item.page));
          row.addEventListener('click',e=>{if(e.target.closest('button,a'))closeModal()},true);
          list.append(row);
        }
        modal('这段原文的相关问答',list);
      }));
    }
    function addActions(node,a) {
      related(node,a);
      if(a.type!=='bookmark'&&content(a))node.append(action('追问',()=>prepare([a],state.askMode)));
    }
    function showRelated(a) {
      const node=$('selection-answers');node.replaceChildren();
      related(node,a);node.hidden=!node.childElementCount;
    }
    return {draft,choose,addActions,showRelated};
  }
  window.paperNoteLinks={create};
})();
