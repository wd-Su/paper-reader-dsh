(() => {
  'use strict';
  const labels={paper:'论文',chat:'聊天',all:'全部来源'};

  // Quote every field, keep one physical line per entry, and avoid treating
  // model output or a PDF's title as a formula when opening in a spreadsheet.
  function csvLine(values) {
    return values.map(value=>{
      let text=String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g,' ');
      if (/^[\s\p{Cf}]*[=+@＝＋＠－-]/u.test(text)) text="'"+text;
      return '"'+text.replace(/"/g,'""')+'"';
    }).join(',')+'\r\n';
  }

  window.createWordbookView=({$,el,action,rpc,modal,closeModal,download,toast,openDocument,documents,prefs})=>{
    const root=$('wordbook-view'), list=$('wordbook-results'), input=$('wordbook-query');
    const status=$('wordbook-status'), nav=$('wordbook-paging');
    const prev=$('wordbook-prev'), next=$('wordbook-next'), exportButton=$('wordbook-export');
    const sources=root.querySelectorAll('[data-scope]');
    const reviewFilter=$('wordbook-review'), hints=$('wordbook-hints');
    let scope='paper', history=[null], cursor=null, revision=null, rows=[], titles=new Map();
    let serial=0, timer;
    const titleOf=item=>titles.get(item.docId) || item.title || '';
    const hintsEnabled=()=>prefs().wordHints!==false;
    async function setHints(enabled) {
      hints.disabled=true;
      try {
        await rpc('setPrefs',{prefs:{wordHints:enabled}});
        prefs().wordHints=enabled;
        if(!enabled && root.hidden) toast('已关闭提示。可在书库的「我的词库」中重新开启。');
      } finally { hints.checked=hintsEnabled(); hints.disabled=false; }
    }
    function review(docId,annotate) {
      return {docId,annotate,enabled:hintsEnabled,
        lookup:(text,cursor,revision)=>rpc('wordHint',{text,cursor,revision}),
        disable:()=>setHints(false),
        async master(text,revision) {
          await rpc('setMastered',{text,mastered:true,revision});
          toast('已掌握。可在「我的词库」中将它重新加入复习。');
        }
      };
    }

    function renderWord(item) {
      const row=el('article','vocab-entry'), term=el('div','vocab-term'), origin=el('div','vocab-origin');
      term.append(el('strong','',item.text));
      if(item.phonetic) term.append(el('span','vocab-ipa',item.phonetic));
      if(item.source==='paper') {
        const name=titleOf(item) || '来源论文';
        const label=name+' · 第 '+item.page+' 页';
        if(titles.has(item.docId)) {
          const link=action(label,()=>openDocument(item.docId,undefined,{page:item.page}),'vocab-jump');
          link.title='在论文中打开 '+label;
          origin.append(link);
        } else {
          origin.append(el('span','vocab-missing',label+' · 原文不在书库'));
        }
      } else {
        origin.append(el('span','','DSH 聊天'));
      }
      origin.append(el('time','meta',item.day));
      const mastery=action(item.mastered?'重新复习':'标为已掌握',async()=>{
        const ticket=serial;
        mastery.disabled=true;
        try {
          await rpc('setMastered',{text:item.text,mastered:!item.mastered,revision});
          if(ticket===serial) await load(history);
        } finally { mastery.disabled=false; }
      },'vocab-mastery');
      mastery.title='对词库中相同的词句一起生效';
      if(item.mastered) origin.append(el('span','vocab-learned','已掌握'));
      origin.append(mastery);
      row.append(term,el('p','vocab-translation',item.translation),origin);
      if(item.snippet && item.snippet!==item.text) {
        const context=el('details','vocab-context');
        context.append(el('summary','','原文'),el('blockquote','',item.snippet));
        row.append(context);
      }
      return row;
    }

    function resetResults() {
      ++serial; clearTimeout(timer);
      history=[null];cursor=revision=null;rows=[];
      status.textContent='';list.replaceChildren();
      list.removeAttribute('aria-busy');
      nav.hidden=exportButton.disabled=true;
    }
    async function load(stack,scroll=false) {
      if(root.hidden) return;
      const key=++serial,query=input.value.trim();
      status.textContent='正在读取本地词库…';
      list.setAttribute('aria-busy','true');
      prev.disabled=next.disabled=exportButton.disabled=true;
      try {
        const result=await rpc('wordbookEntries',{scope,query,cursor:stack.at(-1),revision,review:reviewFilter.value});
        if(key!==serial) return;
        revision=result.revision;
        history=stack;cursor=result.next;rows=result.items;
        list.replaceChildren(...rows.map(renderWord));
        if(rows.length) {
          status.textContent=(cursor || history.length>1?'本批 ':'共 ')+rows.length+' 条 · 最近收录优先';
        } else if(cursor) {
          status.textContent='本批没有匹配项。可继续查看更早的记录。';
        } else if(history.length>1) {
          status.textContent='已查看到最后一批。';
        } else {
          status.textContent=query || reviewFilter.value!=='all'?'没有匹配的词条。':scope==='chat'?'尚未收录聊天词条。':'选中文字进行翻译，译文会自动保存在本地词库。';
        }
        $('wordbook-page').textContent='第 '+history.length+' 批';
        if(scroll) root.scrollIntoView({block:'start'});
      } catch(error) {
        if(key!==serial) return;
        status.textContent='读取失败。'+error.message;
      } finally {
        if(key===serial) {
          list.removeAttribute('aria-busy');
          prev.disabled=history.length<2;
          next.disabled=!cursor;
          nav.hidden=prev.disabled && next.disabled;
          exportButton.disabled=!rows.length;
        }
      }
    }
    function refresh(){
      resetResults();
      return load([null]);
    }
    function setScope(value) {
      scope=value;
      for(const button of sources) button.setAttribute('aria-pressed',String(button.dataset.scope===value));
    }

    function confirmExport() {
      const filter={scope,query:input.value.trim(),revision,review:reviewFilter.value};
      const section=el('div','vocab-export');
      const summary=labels[scope]+' · '+reviewFilter.selectedOptions[0].text+(filter.query?' · “'+filter.query+'”':'');
      section.append(el('p','',summary));
      const range=el('select'), field=el('label','field-label','导出范围');
      range.append(new Option('当前批次（'+rows.length+' 条）','page'),new Option('全部匹配记录','all'));
      field.append(range);
      const context=el('label','vocab-export-context','包含所选词句附近的原文');
      const include=el('input');include.type='checkbox';context.prepend(include);
      const warning=el('p','meta',scope==='paper'
        ?'文件包含词句、音标、释义、论文题名、页码和日期。转发前请核对内容。'
        :'导出范围含聊天记录中的选词与译文，可能涉及隐私。不会导出会话标题和地址。');
      const feedback=el('p','feedback');feedback.setAttribute('role','status');
      const buttons=el('div','dialog-actions');
      const dialog=$('sheet-modal');
      let cancelled=false;
      dialog.addEventListener('close',()=>{cancelled=true;},{once:true});
      const active=()=>!cancelled && dialog.open && section.isConnected && !root.hidden;
      const cancel=action('取消',()=>{cancelled=true;closeModal()});
      const save=action('保存 CSV',async()=>{
        if(save.disabled) return;
        save.disabled=range.disabled=include.disabled=true;
        const contextEnabled=include.checked, all=range.value==='all';
        const head=['收录日期','来源','论文题名','页码','词句','音标','释义'];
        if(contextEnabled) head.push('原文');
        const parts=['\uFEFF',csvLine(head)];
        let position=null,count=0;
        try {
          do {
            if(!active()) return;
            const result=all?await rpc('wordbookEntries',{...filter,cursor:position}):{items:rows};
            if(!active()) return;
            const lines=result.items.map(item=>{
              const fields=[item.day,labels[item.source],titleOf(item),item.page,item.text,item.phonetic,item.translation];
              if(contextEnabled) fields.push(item.snippet);
              return csvLine(fields);
            });
            // Let the browser manage completed chunks. Never fetch the entire
            // JSONL collection as a single IPC response or JavaScript string.
            if(lines.length) parts.push(new Blob(lines));
            count+=lines.length;position=result.next;
            feedback.textContent='已整理 '+count+' 条…';
          } while(position);
          if(!count){feedback.textContent='当前没有匹配记录。';return;}
          download('词库-'+labels[filter.scope]+'.csv',new Blob(parts,{type:'text/csv;charset=utf-8'}));
          closeModal();toast('已生成含 '+count+' 条记录的 CSV。');
        } catch(error) {
          if(active()) feedback.textContent='导出失败。'+error.message;
        } finally {save.disabled=range.disabled=include.disabled=false;}
      },'primary');
      buttons.append(cancel,save);
      section.append(field,context,warning,feedback,buttons);
      modal('导出词库',section);
    }

    input.addEventListener('input',()=>{
      resetResults();
      timer=setTimeout(refresh,200);
    });
    for(const button of sources) button.onclick=()=>{setScope(button.dataset.scope);void refresh();};
    $('wordbook-refresh').onclick=refresh;
    reviewFilter.onchange=refresh;
    hints.onchange=()=>setHints(hints.checked).catch(error=>toast(error.message));
    exportButton.onclick=confirmExport;
    prev.onclick=()=>load(history.slice(0,-1),true);
    next.onclick=()=>load([...history,cursor],true);
    return {
      review,
      show() {
        root.hidden=false;
        hints.checked=hintsEnabled();
        titles=new Map(documents().map(d=>[d.id,d.title]));
        return load(history);
      },
      hide() {
        if(root.hidden) return;
        root.hidden=true;
        ++serial;clearTimeout(timer);titles.clear();list.replaceChildren();rows=[];
        // Never leave a chat excerpt in the hidden document, or reveal the
        // chat feed by default when returning from a paper or another tab.
        if(scope!=='paper') {
          setScope('paper');input.value='';resetResults();
        }
      }
    };
  };
})();
