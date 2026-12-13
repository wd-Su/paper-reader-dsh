// null is the entire library. An empty path is the unfiled collection.
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const parent=path=>path.slice(0,Math.max(0,path.lastIndexOf('/')));
  const name=path=>path.slice(path.lastIndexOf('/')+1);
  const within=(path,base)=>path===base||path.startsWith(base+'/');
  const sort=new Intl.Collator('zh-Hans',{numeric:true});
  const icons={
    folder:'<path d="M2 5a1 1 0 0 1 1-1h5l2 2h7a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z"/>',
    open:'<path d="M2 14V5a1 1 0 0 1 1-1h5l2 2h7v3M2 16l2-7h15l-2 7z"/>',
    arrow:'<path d="m8 5 5 5-5 5"/>',
    more:'<path d="M5 10h.1M10 10h.1M15 10h.1" style="stroke-width:2.8"/>'
  };
  function icon(kind) {
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 20 20');svg.setAttribute('aria-hidden','true');
    svg.innerHTML=icons[kind];
    return svg;
  }
  function indexFolders(paths,docs) {
    const tree=new Map();
    const add=path=>{
      if(!tree.has(path)) {
        const node={path,children:[],total:0};
        tree.set(path,node);
        if(path)add(parent(path)).children.push(node);
      }
      return tree.get(path);
    };
    add('');
    for(const path of paths)add(path);
    for(const doc of docs) {
      let path=doc.shelfInfo?.folder||'';
      if(!path)add('').total++;
      while(path){add(path).total++;path=parent(path);}
    }
    for(const node of tree.values())node.children.sort((a,b)=>sort.compare(name(a.path),name(b.path)));
    return tree;
  }
  window.createLibraryFolders=function(helpers) {
    const {el,action,wrap,rpc,toast,refresh,reload,chooseImport}=helpers;
    const nav=$('folder-tree'),pane=$('folder-pane'),trail=$('folder-trail'),children=$('folder-children');
    const compact=matchMedia('(max-width:780px)');
    const selected=new Set();
    let docs=[],tree,paths=[],expanded=new Set(),visible=[],current=null;
    let recursive=false,batch=false,active=false,collapsed=false,mobileOpen=false;
    const dialogs=window.createFolderDialogs({...helpers,paths:()=>paths,documents:()=>docs,changed});
    let writes=Promise.resolve();
    function remember() {
      const shelfLocation={current,recursive,collapsed};
      writes=writes.then(()=>rpc('setPrefs',{prefs:{shelfLocation}}))
        .catch(()=>toast('未能记住书库位置，下次打开时可能回到全部文献。'));
    }
    function expandPath(path) {
      for(let item=path;item;item=parent(item)) expanded.add(item);
    }
    function populate(list,folders,prefs) {
      if(!tree) {
        current=typeof prefs?.current==='string'?prefs.current:null;
        recursive=prefs?.recursive===true;collapsed=prefs?.collapsed===true;
      }
      docs=list;paths=folders;tree=indexFolders(folders,docs);
      if(current && !tree.has(current))current=null;
      expandPath(current);drawTree();drawTrail();syncPane();
    }
    function syncPane() {
      const open=compact.matches?mobileOpen:!collapsed;
      pane.hidden=!active||!open;
      $('folder-head').hidden=!active;
      $('folder-toggle').setAttribute('aria-expanded',String(open));
      $('folder-toggle').title=open?'收起文件夹栏':'展开文件夹栏';
      $('shelf-layout').classList.toggle('has-folders',!pane.hidden);
      if(!pane.hidden) {
        const row=nav.querySelector('.folder-go[aria-current="location"]');
        if(!row)return;
        const bounds=pane.getBoundingClientRect(),position=row.getBoundingClientRect();
        if(position.bottom>bounds.bottom)pane.scrollTop+=position.bottom-bounds.bottom+6;
        else if(position.top<bounds.top)pane.scrollTop-=bounds.top-position.top+6;
      }
    }
    function show(documentsMode) {
      active=documentsMode&&!!tree;
      if(!active){endBatch();mobileOpen=false;children.hidden=true;}
      syncPane();
    }
    function setCurrent(path) {
      current=path;expandPath(path);mobileOpen=false;
      $('library-query').value='';endBatch();remember();
    }
    function navigate(path) {
      setCurrent(path);
      drawTree();drawTrail();syncPane();helpers.showResume();
      return refresh(true);
    }
    async function changed({method,params}) {
      if(method==='createFolder')setCurrent(params.path);
      if(method==='moveFolder'||method==='removeFolder') {
        // Keep the user's place even when a parent folder was moved.
        const {path}=params,base=method==='removeFolder'?parent(path):params.to;
        const next=item=>[base,item.slice(path.length+1)].filter(Boolean).join('/');
        expanded=new Set([...expanded].map(p=>within(p,path)?next(p):p).filter(Boolean));
        if(current&&within(current,path))setCurrent(next(current)||null);
        expandPath(base);
      }
      endBatch();
      await reload();
    }
    function control(cls,path,label,fn) {
      const button=action('',fn,cls);
      button.dataset.path=path;
      button.title=label;button.setAttribute('aria-label',label);
      return button;
    }
    function drawTree() {
      const all=$('folder-all'),inbox=$('folder-inbox');
      all.querySelector('span').textContent=docs.length;
      inbox.querySelector('span').textContent=tree.get('').total;
      all.setAttribute('aria-current',current===null?'location':'false');
      inbox.setAttribute('aria-current',current===''?'location':'false');
      const fragment=document.createDocumentFragment();
      function render(node,depth) {
        const {path,children,total}=node,isOpen=expanded.has(path),here=path===current;
        const row=el('div','folder-row');
        row.style.setProperty('--level',Math.min(depth,6));
        if(here)row.classList.add('is-current');
        const toggle=control('folder-expand',path,(isOpen?'折叠 ':'展开 ')+path,()=>{
          if(isOpen)expanded.delete(path);else expanded.add(path);
          drawTree();
          [...nav.querySelectorAll('.folder-expand')].find(b=>b.dataset.path===path)?.focus({preventScroll:true});
        });
        toggle.append(icon('arrow'));
        toggle.setAttribute('aria-expanded',String(isOpen));
        toggle.disabled=!children.length;
        const go=control('folder-go',path,path,()=>navigate(path));
        go.setAttribute('aria-current',here?'location':'false');
        go.append(icon(here?'open':'folder'),el('span','folder-title',name(path)),el('small','folder-count',total));
        go.title=path+' · '+total+' 篇（含子文件夹）';
        const more=control('folder-more',path,'管理 '+path,()=>dialogs.manage(path));
        more.append(icon('more'));
        row.append(toggle,go,more);fragment.append(row);
        draggable(go,()=>({path}));destination(row,path);
        if(isOpen)for(const child of children)render(child,depth+1);
      }
      for(const node of tree.get('').children)render(node,0);
      nav.replaceChildren(fragment);
    }
    function drawTrail() {
      trail.replaceChildren();
      function crumb(path,label) {
        const part=action(label,()=>navigate(path),'folder-crumb');
        part.title=path||label;
        if(path===current)part.setAttribute('aria-current','location');
        destination(part,path);
        if(trail.childElementCount)trail.append(icon('arrow'));
        trail.append(part);
      }
      crumb(null,'全部文献');
      if(current==='')crumb('','未分组');
      if(current) {
        let prefix='';
        for(const segment of current.split('/')) {
          prefix=prefix?prefix+'/'+segment:segment;crumb(prefix,segment);
        }
        const manage=control('folder-actions',current,'管理当前文件夹',()=>dialogs.manage(current));
        manage.append(icon('more'));trail.append(manage);
      }
      requestAnimationFrame(()=>{trail.scrollLeft=trail.scrollWidth;});
      const rec=$('folder-recursive');
      rec.hidden=!current||!tree.get(current).children.length;
      rec.setAttribute('aria-pressed',String(recursive));
      $('folder-new').title=current?'在 '+current+' 下新建子文件夹':'新建顶层文件夹';
    }
    function includes(path,query) {
      if(current===null)return true;
      if(!current)return !path;
      return path===current||((recursive||!!query)&&within(path,current));
    }
    function results(matches,query) {
      visible=matches;
      const list=current===''||!tree?[]:tree.get(current||'').children;
      children.replaceChildren();
      children.hidden=!list.length||!!query||batch||(current===null&&!pane.hidden);
      if(!children.hidden)for(const {path,total} of list) {
        const card=control('folder-child',path,'打开 '+path,()=>navigate(path));
        card.append(icon('folder'),el('span','folder-title',name(path)),el('small','folder-count',total));
        card.title=path+' · '+total+' 篇（含子文件夹）';
        children.append(card);
        draggable(card,()=>({path}));destination(card,path);
      }
      updateBatch();
    }
    function empty() {
      const hasChildren=current&&tree.get(current).children.length;
      const node=el('div','empty folder-empty',current===''?'这里会列出尚未归入文件夹的文献。':
        hasChildren&&!recursive?'本层没有文献。打开子文件夹，或开启「含子文件夹」。':'可以从「全部文献」多选并移动到这里。');
      node.append(action('查看全部文献',()=>navigate(null)));
      return node;
    }

    function endBatch() {
      batch=false;selected.clear();
      $('folder-batch-bar').hidden=true;
      $('folder-batch').setAttribute('aria-pressed','false');
    }
    function updateBatch() {
      $('folder-batch-bar').hidden=!batch;
      $('folder-batch').setAttribute('aria-pressed',String(batch));
      if(!batch)return;
      const ids=new Set(visible.map(d=>d.id));
      for(const id of selected)if(!ids.has(id))selected.delete(id);
      $('folder-selected').textContent='已选 '+selected.size+' 篇';
      $('folder-select-all').textContent=visible.length&&visible.length===selected.size?'全不选':'全选';
      $('folder-select-all').disabled=!visible.length;
      $('folder-move-selected').disabled=!selected.size;
      for(const input of $('shelf-list').querySelectorAll('.folder-check')) {
        input.checked=selected.has(input.value);
        input.closest('.shelf-item').classList.toggle('is-selected',input.checked);
      }
    }
    function toggleDoc(id) {
      if(selected.has(id))selected.delete(id);else selected.add(id);
      updateBatch();
    }
    function attachDoc(card,doc) {
      if(batch) {
        const check=el('input','folder-check');check.type='checkbox';check.value=doc.id;
        check.setAttribute('aria-label','选择 '+doc.title);check.checked=selected.has(doc.id);
        check.onchange=()=>toggleDoc(doc.id);
        card.classList.toggle('is-selected',check.checked);card.prepend(check);
      }
      draggable(card,()=>({ids:batch&&selected.has(doc.id)?[...selected]:[doc.id]}));
    }
    $('folder-all').onclick=wrap(()=>navigate(null));
    $('folder-inbox').onclick=wrap(()=>navigate(''));
    $('folder-new').onclick=wrap(()=>dialogs.create(current||''));
    $('folder-root-new').onclick=wrap(()=>dialogs.create(''));
    $('folder-recursive').onclick=wrap(()=>{
      recursive=!recursive;remember();drawTrail();return refresh(true);
    });
    $('folder-toggle').onclick=wrap(()=>{
      if(compact.matches)mobileOpen=!mobileOpen;
      else {collapsed=!collapsed;remember();}
      syncPane();return refresh();
    });
    compact.addEventListener('change',wrap(()=>{
      mobileOpen=false;syncPane();if(active&&tree)return refresh();
    }));
    $('folder-batch').onclick=wrap(()=>{if(batch)endBatch();else batch=true;return refresh();});
    $('folder-batch-cancel').onclick=wrap(()=>{endBatch();return refresh()});
    $('folder-select-all').onclick=()=>{
      if(selected.size===visible.length)selected.clear();else for(const d of visible)selected.add(d.id);
      updateBatch();
    };
    $('folder-move-selected').onclick=wrap(()=>dialogs.moveDocs([...selected]));

    // Internal moves stay inside this iframe. Native file drops are separate:
    // neither a pasted payload nor another app can supply a library document id.
    const targets=new WeakMap();
    function destination(node,folder) {
      node.dataset.folderDrop='';
      targets.set(node,folder);
      node.ondragover=e=>{
        if(!e.dataTransfer.types.includes('Files') || $('sheet-modal').open)return;
        e.preventDefault();e.dataTransfer.dropEffect='copy';
        node.classList.add('is-drop');$('library').classList.remove('dragging');
      };
      node.ondragleave=e=>{if(!node.contains(e.relatedTarget))node.classList.remove('is-drop')};
      node.ondrop=wrap(e=>{
        node.classList.remove('is-drop');
        if(!e.dataTransfer.types.includes('Files') || $('sheet-modal').open)return;
        e.preventDefault();
        const files=e.dataTransfer.files;
        if(files.length!==1)return toast('请一次拖入一篇文献。');
        return chooseImport(files[0],false,folder||'');
      });
    }
    function planMove(item,target) {
      if(target===undefined)return;
      if(item.path) {
        if(target===''||within(target||'',item.path)||parent(item.path)===(target||''))return;
        return {method:'moveFolder',params:{path:item.path,to:[target,name(item.path)].filter(Boolean).join('/')}};
      }
      if(target!==null)return {method:'moveDocuments',params:{ids:item.ids,folder:target}};
    }
    function draggable(node,read) {
      node.ondragstart=e=>e.preventDefault();
      node.onpointerdown=down=>{
        if(down.button!==0||!down.isPrimary||down.pointerType==='touch'||
          down.target.closest('input,.paper-star,.paper-organize'))return;
        const item=read(), id=down.pointerId, listeners=new AbortController();
        const options={capture:true,signal:listeners.signal};
        let badge,targetNode;
        function hit(e) {
          return document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-folder-drop]');
        }
        function move(e) {
          if(e.pointerId!==id)return;
          if(!badge) {
            if(Math.hypot(e.clientX-down.clientX,e.clientY-down.clientY)<6)return;
            if(!node.isConnected || !e.buttons)return stop();
            node.setPointerCapture(id);
            badge=el('div','folder-drag-badge',item.path?name(item.path):'移动 '+item.ids.length+' 份文献');
            document.body.append(badge);document.body.classList.add('folder-dragging');
          }
          badge.style.left=Math.min(innerWidth-badge.offsetWidth-8,e.clientX+12)+'px';
          badge.style.top=Math.min(innerHeight-badge.offsetHeight-8,e.clientY+14)+'px';
          targetNode?.classList.remove('is-drop');
          targetNode=hit(e);
          if(planMove(item,targets.get(targetNode)))targetNode.classList.add('is-drop');
          const bounds=pane.getBoundingClientRect();
          if(!pane.hidden && e.clientX>=bounds.left && e.clientX<=bounds.right) {
            if(e.clientY<bounds.top+20)pane.scrollTop-=12;
            if(e.clientY>bounds.bottom-20)pane.scrollTop+=12;
          }
        }
        function stop() {
          listeners.abort();
          if(node.hasPointerCapture(id))node.releasePointerCapture(id);
          if(!badge)return;
          badge.remove();document.body.classList.remove('folder-dragging');
          targetNode?.classList.remove('is-drop');
          // A captured pointer can synthesize a click on the source after drop.
          const skip=event=>{event.stopImmediatePropagation();event.preventDefault();};
          document.addEventListener('click',skip,{capture:true,once:true});
          setTimeout(()=>document.removeEventListener('click',skip,true),0);
        }
        window.addEventListener('pointermove',move,options);
        window.addEventListener('pointerup',wrap(async e=>{
          if(e.pointerId!==id)return;
          const target=badge?targets.get(hit(e)):undefined;
          stop();
          const change=planMove(item,target);
          if(!change)return;
          await rpc(change.method,change.params);
          await changed(change);
          toast('已移动到'+(target?'「'+target+'」':item.path?'顶层':'未分组'));
        }),options);
        window.addEventListener('pointercancel',stop,options);
        window.addEventListener('blur',stop,{signal:listeners.signal});
        window.addEventListener('keydown',e=>{if(e.key==='Escape')stop()},options);
      };
    }
    destination($('folder-all'),null);
    destination($('folder-inbox'),'');
    return {populate,show,includes,results,empty,attachDoc,selecting:()=>batch,toggleDoc,
      inFolder:()=>current!==null,importFolder:()=>active&&current||'',pick:dialogs.pick,
      title:()=>current?name(current):'未分组',
      relative:path=>current&&path&&within(path,current)?path.slice(current.length+1):path,
      searchLabel:()=>current?'搜索当前目录及子文件夹':current===''?'搜索未分组文献':'搜索文献、文件夹或 #标签'};
  };
})();
