(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const labels={unread:'未读',reading:'阅读中',read:'已读'};
  const star='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m10 2 2.4 5 5.6.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9 5.6-.8Z"/></svg>';
  const edit='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2 6V4a1 1 0 0 1 1-1h5l2 2h7a1 1 0 0 1 1 1v2M9 16H3a1 1 0 0 1-1-1V6M11 17l.6-2.7 5-5 2 2-5 5Z"/></svg>';
  function status(doc) {
    const choice=doc.shelfInfo?.status;
    if (choice && choice!=='auto') return choice;
    const p=doc.progress;
    if (!p?.pageCount) return 'unread';
    return p.pageCount>1 && p.page===p.pageCount ? 'read' : 'reading';
  }
  function position(doc) {
    const p=doc.progress;
    return p?.pageCount ? '第 '+p.page+' / '+p.pageCount+' 页' : '第 '+(p?.page||1)+' 页';
  }

  // A single lazy preview renderer shares the reader's PDF module. No thumbnail
  // or page text is persisted to disk. Stop range requests when opening a paper.
  function createPreviews({el,formats,rpc,readOriginalRange}) {
    const cache=new Map(), pending=new Map(), sources=new WeakMap();
    let active;
    function remember(id,value) {
      cache.set(id,value);
      if(cache.size>48) cache.delete(cache.keys().next().value);
    }
    function rememberPage(doc,source) {
      if(!source?.width || !source.height || cache.get(doc.id)) return;
      const canvas=el('canvas'), ratio=Math.min(280/source.width,380/source.height,1);
      canvas.width=Math.max(1,Math.round(source.width*ratio));
      canvas.height=Math.max(1,Math.round(source.height*ratio));
      const context=canvas.getContext('2d');
      if(context) {
        context.drawImage(source,0,0,canvas.width,canvas.height);
        remember(doc.id,canvas);
      }
    }
    async function pdfCover(doc,signal) {
      // PDF.js reserves a contiguous backing array even in range mode. Large
      // scans reuse the first page when read, never allocating a second copy.
      if(doc.size>100*1024*1024) return null;
      const load=name=>rpc('readerAsset',{name});
      const lib=await window.createPaperReader.pdfLibrary(load);
      signal.throwIfAborted();
      const options={useWorkerFetch:false,cMapPacked:true,isEvalSupported:false,enableXfa:false,
        useSystemFonts:true,maxImageSize:24_000_000,BinaryDataFactory:window.createPaperReader.binaryFactory(load)};
      const loading=window.paperPdfRange.openRangePdf(lib,doc.size,
        (start,end,abort)=>readOriginalRange(doc,start,end,abort),options);
      let stopped;
      const stop=()=>stopped??=loading.destroy().catch(()=>{});
      signal.addEventListener('abort',stop,{once:true});
      try {
        const pdf=await loading.promise, page=await loading.guard(pdf.getPage(1));
        const base=page.getViewport({scale:1});
        const viewport=page.getViewport({scale:Math.min(280/base.width,380/base.height)});
        const canvas=el('canvas');
        canvas.width=Math.max(1,Math.ceil(viewport.width));
        canvas.height=Math.max(1,Math.ceil(viewport.height));
        await loading.guard(page.render({canvas,viewport}).promise);
        return canvas;
      } finally {
        signal.removeEventListener('abort',stop);
        await stop();
      }
    }
    async function textCover(doc,signal) {
      const bytes=await readOriginalRange(doc,0,Math.min(doc.size,2048),signal);
      return new TextDecoder().decode(bytes).replace(/!\[[^\]]*\]\([^)]*(?:\)|$)/g,'')
        .replace(/^[#>*\s]+/gm,'').replace(/\s+/gu,' ').slice(0,240).trim();
    }
    function paint(target,value) {
      if(typeof value==='string' && value) target.replaceChildren(el('span','shelf-excerpt',value));
      else if(value) {
        const canvas=el('canvas');
        canvas.width=value.width;canvas.height=value.height;
        const context=canvas.getContext('2d');
        if(context) {context.drawImage(value,0,0);target.replaceChildren(canvas);}
      }
    }
    async function run() {
      while(!active && pending.size && !$('library').hidden) {
        const [target,doc]=pending.entries().next().value;
        pending.delete(target);
        if(!target.isConnected) continue;
        if(!cache.has(doc.id)) {
          const handle=active=new AbortController();
          const timeout=setTimeout(()=>handle.abort(),9000);
          try {
            const preview=await (doc.kind==='pdf'?pdfCover:textCover)(doc,handle.signal);
            if (!handle.signal.aborted) remember(doc.id,preview);
          } catch {
            // An invalid/encrypted document should not stop other thumbnails.
            if(!handle.signal.aborted) remember(doc.id,null);
          } finally {clearTimeout(timeout);active=null;}
        }
        if(target.isConnected) paint(target,cache.get(doc.id));
      }
    }
    const observer=new IntersectionObserver(entries=>{
      for(const {target,isIntersecting} of entries) {
        if(isIntersecting) pending.set(target,sources.get(target));
        else pending.delete(target);
      }
      void run();
    },{rootMargin:'100px'});
    function pause() {observer.disconnect();pending.clear();active?.abort();}
    function observeCovers() {
      observer.disconnect();pending.clear();
      if($('library').hidden) return;
      for(const target of $('library').querySelectorAll('.shelf-cover')) {
        if(!cache.has(sources.get(target).id)) observer.observe(target);
        else paint(target,cache.get(sources.get(target).id));
      }
    }
    function cover(doc) {
      const target=el('span','shelf-cover',formats[doc.kind]);
      target.setAttribute('aria-hidden','true');sources.set(target,doc);
      return target;
    }
    return {cover,observeCovers,pause,rememberPage};
  }

  window.createPaperLibrary=function(helpers) {
    const {el,action,wrap,rpc,modal,closeModal,tagEditor,toast,formats,formatDate,refresh,openDocument,chooseImport}=helpers;
    const {cover,observeCovers,pause,rememberPage}=createPreviews(helpers);
    const {tagKey}=window.paperAssetTags;
    const options=$('shelf-options'),filters=$('shelf-filters'),starred=$('shelf-favorites');
    const tag=$('shelf-tag'),reading=$('shelf-status');
    const folders=window.createLibraryFolders({...helpers,showResume});
    let docs=[],view='list',showFavorites=false,filterOpen=false,resumeDoc;
    starred.insertAdjacentHTML('afterbegin',star);
    function updateOptions() {
      const tags=new Map();
      for(const {shelfInfo} of docs) {
        for(const t of shelfInfo?.tags||[]) if(!tags.has(tagKey(t))) tags.set(tagKey(t),t);
      }
      const prevTag=tag.value;
      tag.replaceChildren(new Option('全部标签',''),...[...tags.values()].sort().map(t=>new Option('#'+t,tagKey(t))));
      tag.value=tags.has(prevTag)?prevTag:'';
    }
    function populate(list,paths,initial) {
      docs=list;
      folders.populate(list,paths,initial);
      updateOptions();
      showResume();
    }
    function showResume() {
      const last=docs.find(doc=>folders.includes(doc.shelfInfo?.folder||'',true));
      const holder=$('resume-cover'),extra=$('hero-extra');
      const caption=$('shelf-resume').querySelector('.resume-caption');
      const emptyFolder=!last&&folders.inFolder();
      caption.textContent=emptyFolder?'书库目录':folders.inFolder()?'当前目录上次读到':'上次读到';
      extra.textContent=docs.length?(folders.inFolder()?'导入文献':'导入论文'):'打开阅读示例';
      extra.hidden=!!docs.length&&!last;
      extra.className=docs.length?'primary':'secondary';
      if(docs.length)options.after(extra);
      else $('resume-buttons').append(extra);
      resumeDoc=last;
      $('shelf-resume').classList.toggle('welcome',!last);
      holder.replaceChildren();
      if(last) holder.append(cover(last));
      holder.hidden=!last;
      caption.hidden=!last&&!emptyFolder;
      $('hero-title').textContent=last?.title || (emptyFolder?folders.title():'从一篇论文开始');
      $('hero-title').title=last?.title || '';
      $('hero-detail').textContent=last
        ? [formats[last.kind],position(last),last.assetCount+' 条笔记与标记'].join(' · ')
        : emptyFolder?'拖入 PDF、Markdown 或 TXT 文件即可添加到当前目录。':'拖入 PDF、Markdown 或 TXT 文件，或打开示例体验阅读、翻译与批注。';
      if(last?.progress?.pageCount>1) {
        const meter=el('progress');
        meter.max=last.progress.pageCount;meter.value=last.progress.page;
        meter.setAttribute('aria-label','阅读进度');
        $('hero-detail').append(meter);
      }
      $('hero-action').textContent=last?'继续阅读':emptyFolder?'导入文献':'导入论文';
    }
    function showControls(docsMode) {
      options.hidden=!docsMode || !docs.length;
      filters.hidden=options.hidden || !filterOpen;
      const toggle=$('shelf-filter-toggle');
      toggle.setAttribute('aria-expanded',String(!filters.hidden));
      toggle.classList.toggle('filtered',!!(tag.value||reading.value));
      starred.setAttribute('aria-pressed',String(showFavorites));
      $('shelf-list').classList.toggle('shelf-grid',docsMode && view==='grid');
      $('shelf-resume').hidden=!docsMode;
      folders.show(docsMode);
    }
    function setView(mode) {
      view=mode==='grid'?'grid':'list';
      for(const name of ['list','grid']) $('shelf-view-'+name).setAttribute('aria-pressed',String(name===view));
      showControls($('shelf-docs').getAttribute('aria-pressed')==='true');
    }
    for(const name of ['list','grid']) {
      $('shelf-view-'+name).onclick=wrap(async()=>{
        if(name===view) return;
        setView(name);
        await rpc('setPrefs',{prefs:{shelfView:view}});
      });
    }
    function clearFilters() {
      tag.value=reading.value='';showFavorites=false;
      return refresh(true);
    }
    $('shelf-filter-toggle').onclick=()=>{filterOpen=!filterOpen;showControls(true);};
    starred.onclick=wrap(()=>{showFavorites=!showFavorites;return refresh(true);});
    $('shelf-reset').onclick=wrap(clearFilters);
    tag.onchange=reading.onchange=wrap(()=>refresh(true));
    function filter(query) {
      const matches=docs.filter(doc=>{
        const info=doc.shelfInfo || {}, tags=info.tags || [];
        if(showFavorites && !info.favorite) return false;
        if(reading.value && status(doc)!==reading.value) return false;
        if(!folders.includes(info.folder||'',query)) return false;
        if(tag.value && !tags.some(t=>tagKey(t)===tag.value)) return false;
        if(!query) return true;
        if(query.startsWith('#')) return tags.some(t=>tagKey(t).includes(tagKey(query)));
        return [doc.title,doc.filename,info.folder,...tags].some(v=>v?.toLowerCase().includes(query));
      });
      folders.results(matches,query);
      return matches;
    }
    function noResults(query) {
      if(!query&&!showFavorites&&!tag.value&&!reading.value&&folders.inFolder())return folders.empty();
      const notice=el('div','empty','没有匹配的论文。');
      notice.append(action('清空搜索与筛选',()=>{$('library-query').value='';return clearFilters();}));
      return notice;
    }
    async function update(doc,info) {
      const previous=doc.shelfInfo?.folder||'';
      doc.shelfInfo=await rpc('setShelfInfo',{id:doc.id,info});
      if(previous!==doc.shelfInfo.folder)return helpers.reload();
      updateOptions();
      await refresh();
    }
    function organize(doc) {
      const info=doc.shelfInfo||{}, form=el('form','shelf-organize');
      const folderInput=el('input'),choice=el('select');
      const heading=el('p','meta',doc.title);
      folderInput.maxLength=2079;folderInput.value=info.folder||'';
      folderInput.placeholder='例如 Paper/机器学习/项目 A，留空移出';
      choice.add(new Option('自动识别','auto'));
      for(const [id,label] of Object.entries(labels)) choice.add(new Option(label,id));
      choice.value=info.status||'auto';
      const tags=tagEditor(info,docs.map(d=>d.shelfInfo||{}),{prefix:'shelf-',suggestionsLabel:'书库标签'});
      form.append(heading);
      for(const [label,input] of [['书库文件夹',folderInput],['阅读状态',choice]]) {
        const field=el('label','field-label',label);field.append(input);form.append(field);
        if(input===folderInput)form.append(folders.pick(()=>folderInput.value,path=>{folderInput.value=path;}));
      }
      const actions=el('div','dialog-actions'),save=el('button','primary','保存'),error=el('p','feedback');
      error.setAttribute('role','alert');save.type='submit';
      actions.append(action('取消',closeModal),save);
      form.append(tags.field,error,actions);
      form.onsubmit=async event=>{
        event.preventDefault();
        const list=tags.read();
        if(!list||save.disabled) return;
        save.disabled=true;
        try {
          await update(doc,{folder:folderInput.value,tags:list,status:choice.value});
          if(form.isConnected) closeModal();
        } catch(e) {error.textContent=e.message;}
        finally {save.disabled=false;}
      };
      modal('整理论文',form);
    }
    function row(doc) {
      const info=doc.shelfInfo||{}, card=el('article','shelf-item');
      const button=action('',()=>folders.selecting()?folders.toggleDoc(doc.id):openDocument(doc.id),'paper-row');
      const body=el('span','item-body'),title=el('strong','',doc.title);
      title.title=doc.title;
      const meta=el('small','paper-metrics');
      const notes=doc.assetCount+' 条笔记';
      for(const t of [formats[doc.kind],labels[status(doc)],position(doc),notes]) meta.append(el('span','',t));
      body.append(title,meta);
      const names=[folders.relative(info.folder),...(info.tags||[]).map(t=>'#'+t)].filter(Boolean).join('　');
      if(names) {
        const grouping=el('small','paper-tags',names);
        grouping.title=names;body.append(grouping);
      }
      button.append(cover(doc),body,el('small','paper-date',formatDate(doc.updatedAt)));
      const favorite=action('',async()=>{
        favorite.disabled=true;
        try {await update(doc,{favorite:!info.favorite});}
        finally {favorite.disabled=false;}
      },'quiet paper-star');
      favorite.innerHTML=star;favorite.setAttribute('aria-pressed',String(!!info.favorite));
      favorite.title=info.favorite?'取消收藏':'收藏论文';
      const editButton=action('',()=>organize(doc),'quiet paper-organize');
      editButton.innerHTML=edit;editButton.title='整理文件夹、标签与阅读状态';
      for(const control of [favorite,editButton]) control.setAttribute('aria-label',control.title+' '+doc.title);
      card.append(button,el('small','grid-notes',notes),favorite,editButton);
      folders.attachDoc(card,doc);
      return card;
    }
    const library=$('library');
    function stopDrop(){library.classList.remove('dragging');}
    document.addEventListener('dragover',e=>{
      if(e.defaultPrevented || library.hidden || !e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      if($('sheet-modal').open || $('hero-action').disabled) return;
      e.dataTransfer.dropEffect='copy';
      library.classList.add('dragging');
    });
    document.addEventListener('dragleave',e=>{if(!e.relatedTarget) stopDrop();});
    document.addEventListener('dragend',stopDrop);
    document.addEventListener('drop',wrap(e=>{
      stopDrop();
      if(e.defaultPrevented || library.hidden || !e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      if($('sheet-modal').open || $('hero-action').disabled) return;
      const files=e.dataTransfer.files;
      if(files.length!==1) return toast('请一次拖入一篇论文。');
      return chooseImport(files[0]);
    }));
    return {populate,showControls,filter,row,noResults,setView,observeCovers,pause,rememberPage,
      searchLabel:folders.searchLabel,inFolder:folders.inFolder,importFolder:folders.importFolder,
      resume:()=>resumeDoc?openDocument(resumeDoc.id):$('import-file').click()};
  };
})();
