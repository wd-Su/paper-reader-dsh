// Session only. Store the inverse returned by the same transaction that
// committed the change, not a potentially stale copy of the sidebar record.
(() => {
  'use strict';
  const maxSteps=50, maxBytes=24*1024*1024;
  const inputSelector='input,textarea,select,[contenteditable],[role="textbox"]';
  const editorSelector='dialog[open],.pr-ink-controls:not([hidden]),.pr-textbox-controls:not([hidden]),.pr-note-dragging';
  window.createAssetHistory=({rpc,refresh,toast,uniqueId})=>{
    const undo=document.getElementById('history-undo'),redo=document.getElementById('history-redo');
    let session;
    function paint() {
      for (const [button,name,key,entries] of [[undo,'撤销','Ctrl+Z',session.undo],[redo,'重做','Ctrl+Y',session.redo]]) {
        const next=entries.at(-1);
        button.disabled=!session.id || !next || session.busy || session.writes>0;
        button.title=name+(next ? next.label+' · 第 '+next.change.page+' 页' : '')+'（'+key+'）';
        button.setAttribute('aria-keyshortcuts',key.replace('Ctrl','Control'));
      }
    }
    function reset(id=null) {
      session={id,token:uniqueId(),undo:[],redo:[],busy:false,writes:0,arrivals:[]};
      document.querySelector('#toast button[data-history]')?.remove();
      paint();
    }
    function push(stack,entry) {
      const other=stack===session.undo?session.redo:session.undo;
      entry.bytes=JSON.stringify(entry.change).length*2;
      stack.push(entry);
      let total=[...stack,...other].reduce((n,item)=>n+item.bytes,0);
      while(stack.length+other.length>maxSteps || total>maxBytes) {
        const discard=other.length?other:stack;
        total-=discard.shift().bytes;
      }
      paint();
    }
    function record({asset,change},cardId) {
      if(!change)return;
      const label=!asset?'删除':!change.restore?'新增':asset.placement &&
        JSON.stringify(asset.placement)!==JSON.stringify(change.restore.placement)?'移动或缩放':'编辑';
      session.redo.length=0;
      push(session.undo,{change,label,cardId});
    }
    async function write(method,params) {
      const s=session;
      if(s.id!==params.id || s.busy)throw new Error('阅读页面已切换或正在恢复记录，请稍后重试。');
      s.writes++;paint();
      try {
        const result=await rpc(method,{...params,history:true});
        if(s===session)record(result);
        return result.asset;
      } finally {
        s.writes--;paint();
      }
    }
    async function replay(forward) {
      const s=session, from=forward?s.redo:s.undo, to=forward?s.undo:s.redo, entry=from.at(-1);
      if(!s.id || !entry || s.busy || s.writes) return;
      if(document.querySelector(editorSelector)) {
        toast('请先完成或取消当前编辑。');
        return;
      }
      s.busy=true;paint();
      try {
        const {change}=await rpc('restoreAssetState',{id:s.id,...entry.change});
        if(s!==session)return;
        from.pop();
        push(to,{change,label:entry.label,cardId:entry.cardId});
        if(entry.cardId)window.paperReader.dismissTranslationCard?.(entry.cardId);
        if(await refresh(s.id) && s===session)
          toast('已'+(forward?'重做':'撤销')+'第 '+change.page+' 页的'+entry.label+'操作。');
      } catch(err) {
        if(s!==session)return;
        // An update in another window must not be overwritten. Discard only
        // this item's stale lineage, leaving other notes undoable.
        if(err.message.includes('已在别处更改')) {
          for(const name of ['undo','redo']) s[name]=s[name].filter(x=>x.change.assetId!==entry.change.assetId);
          await refresh(s.id).catch(()=>{});
        }
        if(s===session)toast(err.message);
      } finally {
        s.busy=false;
        // A translation card saves in the parent frame. Its asynchronous
        // result must not change which stack entry this replay removed.
        if(s===session)for(const item of s.arrivals.splice(0))record(item,item.cardId);
        paint();
      }
    }
    function offerUndo() {
      const entry=session.undo.at(-1);
      if(!entry || entry.label!=='删除')return;
      const button=document.createElement('button');
      button.type='button';button.textContent='撤销';button.dataset.history='undo';
      button.onclick=()=>{
        if(session.undo.at(-1)===entry)void replay(false);
        else toast('已有新的批注操作，请在阅读菜单中逐步撤销。');
      };
      document.getElementById('toast').append(button);
    }
    undo.onclick=()=>replay(false);
    redo.onclick=()=>replay(true);
    window.addEventListener('keydown',e=>{
      if(!session.id || e.defaultPrevented || e.isComposing || e.altKey || !(e.ctrlKey || e.metaKey))return;
      const key=e.key.toLowerCase();
      if(key!=='z' && key!=='y')return;
      if(e.target.closest?.(inputSelector) || document.activeElement?.closest(inputSelector) ||
        document.querySelector(editorSelector))return;
      const forward=key==='y' || e.shiftKey;
      if((forward?redo:undo).disabled)return;
      e.preventDefault();
      void replay(forward);
    });
    reset();
    return {
      reset,offerUndo,
      save:params=>write('saveAsset',params),
      remove:(id,asset)=>write('removeAsset',{id,assetId:asset.id,ifUpdatedAt:asset.updatedAt}),
      get token(){return session.token;},
      translation(item) {
        const {docId,historyToken,asset,change,cardId}=item;
        if(docId!==session.id || historyToken!==session.token || !change || change.restore || change.assetId!==asset.id)return;
        if(session.busy)session.arrivals.push(item);
        else record(item,cardId);
      },
    };
  };
})();
