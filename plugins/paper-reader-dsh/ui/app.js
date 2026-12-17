(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const rpc = (method, params = {}) => window.paperReader.call(method, params);
  const state = {docs:[], doc:null, viewer:null, bytes:null, shelf:'docs', pane:'notes', selection:null,
    thread:null, epoch:0, shelfTicket:0, pending:new Set(), prefs:{}, importing:false, ready:false,
    location:null, progressTimer:null, searchTimer:null, toastTimer:null, drafts:new Map(), assetPage:0,
    captures:[],imageModel:null, askMode:'agent', agentPage:0, agentDrafts:new Map(), agentBusy:false};
  const options = [
    ['includeTitle','论文标题',true],['includePage','当前页原文',true],['includeSelection','所选文字',true],
    ['includeHistory','近期对话',true],['includeNotes','我的笔记',false],['includeRelated','相关页面',false]
  ];
  const formats = {pdf:'PDF',markdown:'MD',text:'TXT'};
  const kinds = {annotation:'批注',bookmark:'书签',note:'笔记',qa:'收藏问答'};
  const markStyles = window.createPaperReader.markStyles;
  let groups=window.paperAssetTags.builtinGroups;
  let groupLabels=window.paperAssetTags.groupLabels,groupColors=window.paperAssetTags.groupColors;
  const chunkSize = 384 * 1024;
  const textFileLimit = 100 * 1024 * 1024;
  const eagerPdfIndexLimit = 100 * 1024 * 1024;
  const eagerPdfPageLimit = 100000;
  // A self-contained illustration in the exported Markdown example.
  const examplePlot = 'iVBORw0KGgoAAAANSUhEUgAAAcQAAABoBAMAAACd2J0NAAAAMFBMVEXw8fUpLEFnUJ0yf4Db3OsAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACe0yQ3AAADNUlEQVR42u2bQW7bQAxFP13txblB0BME6AWy6LG7yAUK9ARFb0Bm34RdzIw8khx7Gke1mPItYhGwAn2R5lDSFxAEQRAEQRAEwT+G3rbb5/L5812CryX49hdBP4c3KZz2unuPYKjBQ3+wucS7dverg+mQh/5gc4muCIkh0adEBojYy+GnVNY+BgBKAFLiUxLp+EcB2JMTjQng9UJPPYVq6iSLVvSwlgoEsDz2oZyMqmxUViRAfIxmSuMspwCbFcEziUIGgAwgECU/SZzV22uz6NCcAAFYSEDmZ8RmadQpn5Eo9XvJUQYBcClKy8XYk0Vpa9tDnRI1redsoU5ZhGbBTpKpHUv4cmoflRi+ihUAywWJxzMhpDBvxdqTRROw5j7KZUV01FQ7Z1RSsDGyXBic5NHAbKtfJy3mmwOmyeeJAdFmHnJz62lec3wqiwkpURqpzuxk8DGHy7oz2mr1GACQaU5cEiTTt96Vu43GdoozwYnpemjnPEESIJkyKT5UR82zTQJMs0IoyweTKMvcm8S9m48v8VfdeHmP4LEGv/uDzSW+tFqvDqZDfuwPgiAIgiAIgiAIgiDANk7GL+Xz+8bB7ZyMn+rG/bbBDZ2M963WDYOHcDKGxJD4n0jc/UNG6ncyrtbJ/K2nhc0R+3MWdTgZBzSWDdP8IG56JMkKgHfrUSFIOfT8sJBP2sQGzJ+1cbb8VdUJEElOHv2fczICc5cVGaxx+6klDyZV6nNP0Wnvx07djQYuNXfOybjuqLzsSLxnC1zx2Bjwqk34sJIz/TD5uouRG+S0xwNn65+vQPfbbdjo8sENtaFm7/TY5kyKTN2zN5y7nIxVnwHKUFJaFEBqfTxwaUrJZ8FY7ehlbKqWBUjifEa1Y1+Zug21Ovdq3mRGn5Ox2MGUAeiqM5ECrLTTF1Gsz8lYR9T5wK2zf2Z7XB513QtfczLWPViPeWy7FE2XHTtLY4+T8dDmywBgnE2r5WpMkZjh2BveJp5WM82oQIJMb1b5XDRwfE+KBSA2sIDqApLrQX1LlFmPKVdSpdL1wgzo9d7N+YvDH3XjedvgETdzMj63WjcMwskYBEEQBEEQBEEQbMYfumdbPu31ppIAAAAASUVORK5CYII=';
  const example = '# 怎样把论文读成自己的笔记\n\n这是一篇操作示例。你可以在上面练习，之后再导入自己的论文。\n\n## 先找证据\n\n阅读一个实验结论时，把作者的主张和支持它的证据分开。例如，一项方法在某个数据集上超过基线，能直接支持的是该设置下的结果。要推断它在其他场景同样有效，还需要额外的验证。\n\n选中上一段中的一句话，点“证据”，再写下你认为它支持了什么。\n\n![图 1　同一组 10 项任务的完成数](data:image/png;base64,' + examplePlot + ')\n\n图中是练习数据：在同一组 10 项任务上，基线完成 6 项，示例方法完成 8 项。点图可放大，再回到这里核对比较条件。\n\n## 再记疑问\n\n同样一句话也可以引出一个研究问题：如果实验更换了数据集、评价指标或对照方法，结论还成立吗？选中原文并标为“疑问”，回看时就能分清作者说了什么，以及你还想查什么。\n\n## 带着原文对话\n\n选中一段话后问 AI：“这段文字区分了哪两种结论？”回答旁的页码可以跳回原文。值得保留的问答可以收藏到阅读笔记，也可以与批注一起导出。\n';
  function el(tag, cls, value) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (value !== undefined) n.textContent = value;
    return n;
  }
  function action(label, fn, cls='quiet small') {
    const b = el('button',cls,label); b.type = 'button';
    b.addEventListener('click',wrap(fn)); return b;
  }
  function errorMessage(err) { return err?.message || String(err); }
  function toast(msg) {
    clearTimeout(state.toastTimer); $('toast').textContent = msg; $('toast').hidden = !msg;
    if (msg) state.toastTimer = setTimeout(() => { $('toast').hidden = true; }, 5500);
  }
  function wrap(fn) { return async (...args) => { try { await fn(...args); } catch (e) { toast(errorMessage(e)); } }; }
  function click(id,fn) { $(id).addEventListener('click',wrap(fn)); }
  function pressed(id,yes) { $(id).setAttribute('aria-pressed',String(yes)); }
  const layout = {toolbar:true, sidebar:true, mode:'normal', beforeFullscreen:null};
  const workspaceUI = window.createReaderWorkspace({
    layout, update:updateReadingLayout,
    persist:prefs=>rpc('setPrefs',{prefs}).catch(err=>toast('界面偏好未保存：'+errorMessage(err)))
  });
  function updateReadingLayout() {
    const full=layout.mode!=='normal';
    document.body.classList.toggle('full-reading',full);
    const workspace=$('workspace');
    workspace.classList.toggle('tools-collapsed',!layout.toolbar);
    workspace.classList.toggle('notebook-collapsed',!layout.sidebar);
    $('reader-notebook').hidden=!layout.sidebar;
    $('compact-paging').hidden=layout.toolbar;
    $('toggle-notebook').setAttribute('aria-expanded',String(layout.sidebar));
    $('toggle-notebook').setAttribute('aria-label',$('toggle-notebook').title=(layout.sidebar?'收起':'展开')+'侧栏');
    workspaceUI.paint();
    const label=full ? (layout.mode==='window'?'退出窗口阅读':'退出全屏') : '全屏阅读';
    const toggle=$('toggle-fullscreen');
    toggle.setAttribute('aria-label',toggle.title=label);
    toggle.querySelector('span').textContent=full ? label : '全屏';
    pressed('toggle-fullscreen',full);
  }
  function leaveReadingLayout() {
    if (layout.mode==='normal') return;
    Object.assign(layout,layout.beforeFullscreen,{mode:'normal',beforeFullscreen:null});
    updateReadingLayout();
    $('toggle-fullscreen').focus({preventScroll:true});
  }
  async function toggleReadingFullscreen() {
    const toggle=$('toggle-fullscreen');
    if (toggle.disabled) return;
    toggle.disabled=true;
    try {
      if (layout.mode!=='normal') {
        await rpc('readingFullscreen',{enable:false});
        leaveReadingLayout();
      } else {
        const mode=await rpc('readingFullscreen',{enable:true});
        if (mode==='normal' || $('workspace').hidden) return;
        Object.assign(layout,{beforeFullscreen:{toolbar:layout.toolbar,sidebar:layout.sidebar},mode,toolbar:false,sidebar:false});
        updateReadingLayout();
        document.querySelector('.pr-stage')?.focus({preventScroll:true});
        if (mode==='window') toast('当前宿主允许在 DSH 窗口内展开阅读。');
      }
    } finally {
      toggle.disabled=false;
      if (layout.mode==='normal') toggle.focus({preventScroll:true});
    }
  }
  function modal(title,...content) {
    $('dialog-title').textContent = title; $('dialog-content').replaceChildren(...content);
    if (!$('sheet-modal').open) $('sheet-modal').showModal();
  }
  function closeModal() { $('sheet-modal').close(); }
  function showEmbeddedNote({kind,text,page,jumpToAppendix}) {
    const content=el('div','embedded-note-text',text);
    content.tabIndex=0;
    const details=[el('p','meta','原文第 '+page+' 页'),content];
    if (jumpToAppendix) {
      const feedback=el('p','feedback');
      feedback.setAttribute('role','status');
      const current=()=>content.isConnected && $('sheet-modal').open;
      const jump=action('跳到文末全文',async()=>{
        jump.disabled=true;feedback.textContent='正在定位文末记录…';
        try {
          const found=await jumpToAppendix(current);
          if (!current()) return;
          if (found) closeModal();
          else feedback.textContent='这份 PDF 没有可核对的文末位置，便利贴全文可在此阅读。';
        } catch (error) {
          if (current()) feedback.textContent='文末定位失败：'+errorMessage(error);
        } finally {jump.disabled=false;}
      },'secondary');
      const actions=el('div','dialog-actions');
      actions.append(jump); details.push(actions,feedback);
    }
    modal('PDF 内的'+noteKinds[kind],...details);
  }
  function empty(text) { return el('p','empty',text); }
  function formatDate(input) {
    const d = new Date(input);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('zh-CN');
  }
  function asBase64(bytes) {
    if (typeof bytes.toBase64==='function') return bytes.toBase64();
    const parts = [];
    for(let i=0;i<bytes.length;i+=16384) parts.push(String.fromCharCode(...bytes.subarray(i,i+16384)));
    return btoa(parts.join(''));
  }
  function fromBase64(str) {
    if (typeof Uint8Array.fromBase64==='function') return Uint8Array.fromBase64(str);
    const raw=atob(str), result=new Uint8Array(raw.length);
    for (let i=0;i<raw.length;i++) result[i]=raw.charCodeAt(i);
    return result;
  }
  function download(filename,blob) {
    const url = URL.createObjectURL(blob), a = el('a'); a.href=url; a.download=filename;
    document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url),60000);
  }
  async function chooseImport(file,isExample=false,destination) {
    if (!file || state.importing) return;
    if (!/\.(pdf|md|markdown|txt)$/i.test(file.name)) throw new Error('请选择 PDF、Markdown 或 TXT 文档。');
    if (!file.size) throw new Error('所选文档为空。');
    if (!/\.pdf$/i.test(file.name) && file.size>textFileLimit) throw new Error('Markdown 和 TXT 文档最大支持 100 MiB。');
    const folder=isExample?'':destination??libraryView.importFolder();
    state.importing=true; $('hero-action').disabled=true; $('hero-extra').disabled=true;
    const button=isExample || (state.docs.length&&!$('hero-extra').hidden)?$('hero-extra'):$('hero-action'), oldLabel=button.textContent;
    button.textContent=isExample?'正在打开示例…':'正在导入…';
    let token;
    try {
      if(file.size<=chunkSize) {
        const data=new Uint8Array(await file.arrayBuffer());
        const doc=await rpc('importFile',{filename:file.name,base64:asBase64(data),folder});
        await openDocument(doc,data);
        return;
      }
      ({token}=await rpc('beginImport',{filename:file.name,size:file.size}));
      for(let pos=0;pos<file.size;pos+=chunkSize) {
        const bytes = new Uint8Array(await file.slice(pos,pos+chunkSize).arrayBuffer());
        await rpc('importChunk',{token,offset:pos,base64:asBase64(bytes)});
        button.textContent='正在导入 '+Math.floor((pos+bytes.length)/file.size*100)+'%';
      }
      const doc = await rpc('finishImport',{token,folder});
      token=null;
      await openDocument(doc);
    } catch (error) {
      if (token) await rpc('abortImport',{token}).catch(()=>{});
      throw error;
    } finally { state.importing=false; button.textContent=oldLabel; $('hero-action').disabled=false; $('hero-extra').disabled=false; }
  }
  async function readOriginalRange(doc,begin,end,signal) {
    if (!Number.isSafeInteger(begin) || !Number.isSafeInteger(end) || begin<0 || begin>=end || end>doc.size)
      throw new Error('原件读取范围无效。');
    signal?.throwIfAborted();
    const length=end-begin;
    const reply=await rpc('readFile',{id:doc.id,offset:begin,length});
    const part=fromBase64(reply.base64);
    if (reply.size!==doc.size || part.length!==length) throw new Error('读取文档时长度不一致，请重新打开。');
    return part;
  }
  async function fileBytes(doc,ticket) {
    const data = new Uint8Array(doc.size);
    for(let pos=0;pos<doc.size;) {
      if(ticket!==state.epoch) return null;
      const bytes=await readOriginalRange(doc,pos,Math.min(doc.size,pos+chunkSize));
      data.set(bytes,pos); pos+=bytes.length;
    }
    return data;
  }
  const assetHistory=window.createAssetHistory({rpc,refresh:refreshDoc,toast,uniqueId});
  const libraryView=window.createPaperLibrary({
    rpc,el,action,modal,closeModal,wrap,toast,tagEditor,readOriginalRange,formatDate,formats,openDocument,chooseImport,
    async reload() {
      const ticket=state.epoch;
      const [docs,paths]=await Promise.all([rpc('list'),rpc('listFolders')]);
      if(ticket!==state.epoch || $('library').hidden)return;
      state.docs=docs;
      libraryView.populate(docs,paths);
      state.assetPage=0;
      await renderShelf();
    },
    refresh(reset=false) { if(reset) state.assetPage=0; return renderShelf(); }
  });
  const wordbookView=window.createWordbookView({
    $,el,action,rpc,modal,closeModal,download,toast,openDocument,documents:()=>state.docs,prefs:()=>state.prefs
  });
  function showLessons(){
    if (!layout.sidebar) {layout.sidebar=true;updateReadingLayout();}
    setPane('lessons');
  }
  const lessons=window.createLessons({$,el,rpc,toast,modal,closeModal,state,openDocument,showLessons,
    goPage:page=>locate({page})});
  async function showLibrary() {
    const ticket=++state.epoch;
    if (layout.mode!=='normal') {await rpc('readingFullscreen',{enable:false});leaveReadingLayout();}
    rememberDraft(); rememberAgentDraft(); await flushProgress(); if(ticket!==state.epoch) return;
    assetHistory.reset();
    lessons.leave();
    state.viewer?.destroy(); state.viewer=null; state.bytes=null; state.ready=false; state.location=null; state.doc=null;
    resetSidebar();
    sidebarIndex=null; $('asset-list').replaceChildren(); $('asset-tag-filter').replaceChildren();
    $('workspace').hidden=true; $('library').hidden=false; $('crumb').textContent='我的书库';
    workspaceUI.showReader(false);
    const [docs,paths]=await Promise.all([rpc('list'),rpc('listFolders'),groupsReady,prefsReady]); if(ticket!==state.epoch) return;
    state.docs=docs;
    libraryView.populate(docs,paths,state.prefs.shelfLocation);
    $('hero-action').disabled=state.importing; $('hero-extra').disabled=state.importing;
    await renderShelf();
  }
  let activeShelfRequest;
  async function renderShelf() {
    const query=$('library-query').value.trim().toLowerCase(), docsMode=state.shelf==='docs', ticket=++state.shelfTicket;
    const wordsMode=state.shelf==='words';
    pressed('shelf-docs',docsMode); pressed('shelf-assets',state.shelf==='assets'); pressed('shelf-words',wordsMode);
    const label=docsMode?libraryView.searchLabel():'搜索阅读记录或 #标签';
    $('library-query').placeholder=label; $('library-query').setAttribute('aria-label',label);
    const list=$('shelf-list'), rows=[];
    libraryView.showControls(docsMode);
    $('shelf-tools').hidden=list.hidden=wordsMode;
    if (wordsMode) {
      libraryView.pause();
      $('shelf-resume').hidden=true;
      return wordbookView.show();
    }
    wordbookView.hide();
    if(docsMode) {
      list.removeAttribute('aria-busy');
      const docs=libraryView.filter(query);
      state.assetPage=Math.max(0,Math.min(state.assetPage,Math.ceil(docs.length/pageSize)-1));
      $('shelf-count').textContent=docs.length+(libraryView.inFolder()?' 份文献':' 篇论文');
      for(const d of docs.slice(state.assetPage*pageSize,(state.assetPage+1)*pageSize)) {
        rows.push(libraryView.row(d));
      }
      if(!rows.length && (state.docs.length || libraryView.inFolder())) rows.push(libraryView.noResults(query));
      if(docs.length>pageSize) rows.push(pageNavigation(state.assetPage,docs.length,p=>{state.assetPage=p;return renderShelf();}));
    } else {
      const limit=40, offset=state.assetPage*limit;
      // A slow first index build can outlive several edits in the search box.
      // Only the latest waiting query needs to reach SQLite.
      list.setAttribute('aria-busy','true');
      const notice=setTimeout(()=>{
        if(ticket===state.shelfTicket) $('shelf-count').textContent='正在检索阅读资产…';
      },250);
      let hits, request;
      try {
        if (activeShelfRequest) await activeShelfRequest.catch(()=>{});
        if (ticket!==state.shelfTicket) return;
        request=rpc('searchAssets',{query,limit:limit+1,offset,preview:true});
        activeShelfRequest=request;
        hits=await request;
      } catch (error) {
        if (ticket!==state.shelfTicket) return;
        $('shelf-count').textContent='检索未完成';
        throw error;
      } finally {
        clearTimeout(notice);
        if (activeShelfRequest===request) activeShelfRequest=null;
        if (ticket===state.shelfTicket) list.removeAttribute('aria-busy');
      }
      if(ticket!==state.shelfTicket) return;
      if(!hits.length && offset) { state.assetPage=0; return renderShelf(); }
      $('shelf-count').textContent=(offset || hits.length>limit) ? '第 '+(offset+1)+'–'+(offset+Math.min(limit,hits.length))+' 条' : hits.length+' 条记录';
      for(const {docId,title,asset} of hits.slice(0,limit)) {
        const sticky=asset.noteKind==='sticky';
        const row=action('',async()=>{
          await openDocument(docId);
          if(state.doc?.id!==docId) return;
          await locate(asset);
          if(sticky && state.doc?.id===docId) openMarkedAssets([asset.id]);
        },'asset-result'), body=el('span','item-body');
        const caption=sticky?'打开便利贴':(asset.text||asset.question||asset.quote||noteKinds[asset.noteKind]||'页书签').slice(0,100);
        body.append(el('strong','',caption),el('small','',title+' · 第 '+asset.page+' 页'));
        if (asset.tags?.length) body.append(tagList(asset.tags));
        row.append(el('span','kind',assetLabel(asset)),body,el('span','row-arrow','›')); rows.push(row);
      }
      if(!rows.length) rows.push(empty(query?'没有匹配的阅读记录。':'你标记的证据、疑问、书签和收藏问答会汇集在这里。'));
      if(offset || hits.length>limit) {
        const nav=el('div','row');
        if(offset) nav.append(action('上一页',()=>{state.assetPage--;return renderShelf();},'secondary small'));
        if(hits.length>limit) nav.append(action('下一页',()=>{state.assetPage++;return renderShelf();},'secondary small'));
        rows.push(nav);
      }
    }
    if(ticket===state.shelfTicket) {
      list.replaceChildren(...rows);
      libraryView.observeCovers();
    }
  }
  function changeShelf(which) { if(state.shelf!==which) $('library-query').value=''; state.assetPage=0; state.shelf=which; return renderShelf(); }
  function pageNavigation(current,total,onPage) {
    const last=Math.ceil(total/pageSize)-1, nav=el('div','row');
    if (current>0) nav.append(action('上一页',()=>onPage(current-1),'secondary small'));
    nav.append(el('span','meta',(current+1)+' / '+(last+1)));
    if (current<last) nav.append(action('下一页',()=>onPage(current+1),'secondary small'));
    return nav;
  }
  async function flushProgress(required=false) {
    clearTimeout(state.progressTimer); const p=state.location; state.location=null;
    if(p) {
      try { await rpc('progress',p); }
      catch(err) {
        if(required) throw new Error('页码保存失败，请重试。'+errorMessage(err));
        toast('进度保存失败：'+errorMessage(err));
      }
    }
  }
  function progress(id,p) {
    if(id!==state.doc?.id) return;
    $('compact-page').textContent=p.page+' / '+p.pageCount;
    $('compact-prev').disabled=p.page<=1;
    $('compact-next').disabled=p.page>=p.pageCount;
    showAgentPage(p.page);
    if (onlyThisPage && notesPageNumber!==p.page) {
      notesPage=0;
      renderNotes(p.page);
    }
    state.location={id,...p}; state.doc.progress=p; clearTimeout(state.progressTimer);
    state.progressTimer=setTimeout(flushProgress,160);
  }
  async function indexDocument(doc,viewer,ticket) {
    const total=viewer.pageCount;
    for(let page=1;page<=total;) {
      if(ticket!==state.epoch) return;
      const pages=[];
      while(page<=total && pages.length<6) {
        const text=await viewer.pageText(page);
        if(ticket!==state.epoch) return;
        pages.push({page,text:text.slice(0,32000)}); page++;
      }
      await rpc('indexPages',{id:doc.id,pages});
      await new Promise(resolve=>setTimeout(resolve,18));
    }
  }
  async function openDocument(input,importedBytes,launch) {
    const ticket=++state.epoch; rememberDraft(); rememberAgentDraft(); await flushProgress(); if(ticket!==state.epoch) return;
    await Promise.all([prefsReady,groupsReady]);
    const doc=typeof input==='string'?await rpc('get',{id:input}):input;
    if(ticket!==state.epoch) return;
    assetHistory.reset(doc.id);
    lessons.leave();
    state.viewer?.destroy(); state.viewer=null; state.bytes=null; state.ready=false; state.location=null;
    if (doc.groups) applyGroups(doc.groups);
    state.doc=doc; state.thread=doc.threads?.at(-1)?.id||null; state.selection=null;
    libraryView.pause();
    wordbookView.hide();
    $('library').hidden=true; $('workspace').hidden=false; $('crumb').textContent='阅读中';
    workspaceUI.showReader(true);
    $('paper-title').textContent=$('paper-title').title=doc.title; $('paper-format').textContent=formats[doc.kind]; $('ask-status').textContent='';
    resetSidebar();
    $('asset-filter').value='all'; $('asset-tag-filter').value=''; $('viewer').replaceChildren(empty('正在打开原文…'));
    setPane('notes'); restoreDraft(); restoreAgentDraft(); renderNotes(); renderChat();
    try {
      const rangedPdf=doc.kind==='pdf' && doc.size>2*1024*1024;
      const indexVisiblePages=()=>doc.kind==='pdf' && (doc.size>eagerPdfIndexLimit || viewer.pageCount>eagerPdfPageLimit);
      const indexedPages=new Set();
      const data=rangedPdf ? null : importedBytes ?? await fileBytes(doc,ticket);
      if(ticket!==state.epoch) return;
      const viewer=window.createPaperReader($('viewer'),{
        loadPdfAsset:name=>rpc('readerAsset',{name}),
        figureCall:rpc,
        onProgress:p=>progress(doc.id,p),
        onPageText:(page,text)=>{
          if (!indexVisiblePages() || indexedPages.has(page) || ticket!==state.epoch) return;
          indexedPages.add(page);
          rpc('indexPages',{id:doc.id,pages:[{page,text:text.slice(0,32000)}]}).catch(e=>{
            indexedPages.delete(page);
            if (ticket===state.epoch) toast('本页索引未完成：'+errorMessage(e));
          });
        },
        defaultMarkStyle:state.prefs.defaultMarkStyle || 'highlight',
        mountToolbar:workspaceUI.mountToolbar,
        pagePreview:n=>viewer.pagePreview(n),
        selectionActions:state.prefs.selectionActions,
        wordReview:wordbookView.review(doc.id,async(selection,item)=>{
          if(state.viewer!==viewer || state.doc?.id!==doc.id) return;
          const {page,quote,anchor}=selection;
          const id='translation-'+page+'-'+anchor.start+'-'+anchor.end;
          if(noteIndex(state.doc.assets).byId.has(id)) {
            toast('这处已有翻译批注，已保留原内容。');return;
          }
          const text=[item.phonetic,item.translation].filter(Boolean).join('\n');
          await saveAnnotation(doc.id,{...annotationDefaults('translation'),id,type:'annotation',style:'wavy',
            page,quote,anchor,text},false);
          if(await refreshDoc(doc.id)) toast('已将历史释义批注在第 '+page+' 页。');
        }),
        onSelectionActions:async actions=>{
          await rpc('setPrefs',{prefs:{selectionActions:actions}});
          state.prefs.selectionActions=actions;
        },
        groups,
        onAnnotate:(selection,preset)=>editAsset({type:'annotation',...selection},preset),
        onPlaceNote:location=>editAsset({type:'note',...location}),
        getTextboxDefaults:()=>annotationDefaults('textbox'),
        createTextboxTagEditor:asset=>tagEditor(asset,state.doc.assets,{prefix:'textbox-'}),
        getInkDefaults:()=>annotationDefaults('ink'),
        onSaveInk:async ({page,strokes,color,lineWidth,inkPageSize},makeDefault)=>{
          if(state.viewer!==viewer) throw new Error('请在当前论文中保存手绘笔记。');
          const settings=annotationDefaults('ink');
          const asset={type:'note',noteKind:'ink',page,strokes,inkPageSize,color:color ?? null,lineWidth,group:settings.group,tags:settings.tags};
          const saved=await saveAnnotation(doc.id,asset,false,makeDefault?'ink':null);
          await refreshDoc(doc.id);
          return saved;
        },
        onSaveTextbox:async (draft,makeDefault)=>{
          if (state.viewer!==viewer) throw new Error('请在当前论文中保存文本框。');
          const asset=draft.id ? {id:draft.id} : {type:'note',noteKind:'textbox',page:draft.page,placement:draft.placement};
          Object.assign(asset,{text:draft.text,fontSize:draft.fontSize,color:draft.color,group:draft.group,tags:draft.tags});
          const saved=await saveAnnotation(doc.id,asset,Boolean(draft.id),makeDefault?'textbox':null);
          await refreshDoc(doc.id);
          return saved;
        },
        onEmbeddedNote:showEmbeddedNote,
        onMoveNote:async (id,placement)=>{
          if(state.viewer!==viewer) return;
          const current=noteIndex(state.doc.assets).byId.get(id);
          const saved=await assetHistory.save({id:doc.id,asset:{id,placement},requireExisting:true,ifUpdatedAt:current?.updatedAt});
          if (state.viewer!==viewer) return;
          const local=noteIndex(state.doc.assets).byId.get(id);
          if (local) {local.placement=saved.placement;local.updatedAt=saved.updatedAt;}
          return saved.placement;
        },
        onTranslate:(passage,selection)=>{
          if (state.viewer!==viewer) return;
          const {page,quote,anchor}=selection;
          const id='translation-'+page+'-'+anchor.start+'-'+anchor.end;
          const {group,tags,color}=annotationDefaults('translation');
          return rpc('translateSelection',{...passage,id:doc.id,title:state.doc.title,historyToken:assetHistory.token,
            annotationSaved:noteIndex(state.doc.assets).byId.has(id),
            annotation:{id,quote,anchor,group,tags,color}});
        },
        onBookmark:p=>wrap(()=>saveBookmark(p.page))(),
        onLesson:({page,quote})=>lessons.ask({page,text:quote}),
        onAsk:selection=>{
          state.selection=selection;
          $('opt-includeSelection').checked=true;
          setPane('chat');
          renderSelection();rememberDraft();focusChat();
        },
        onCapture:capture=>addCapture(doc.id,capture),
        onMarkClick:(id,ids,command)=>openMarkedAssets(ids || [id],command)
      });
      state.viewer=viewer; state.bytes=data;
      const source=rangedPdf ? {size:doc.size,readRange:(begin,end,signal)=>readOriginalRange(doc,begin,end,signal)}
        : {data:doc.kind==='pdf'?data.slice():new TextDecoder().decode(data)};
      await viewer.open({id:doc.id,kind:doc.kind,...source,title:doc.title,continuous:state.prefs.continuous===true,
        page:doc.progress?.page||1,readingPosition:doc.progress?.position,launchPage:launch?.page,returnPage:launch?.returnPage,citation:launch?.citation,
        pageCount:doc.progress?.pageCount,zoom:doc.progress?.zoom||1,marks:doc.assets||[],images:doc.images||[]});
      if(ticket!==state.epoch) return;
      state.ready=true;
      lessons.refresh();
      paintReadingMode();
      if (doc.kind==='pdf' && viewer.context().page===1) libraryView.rememberPage(doc,$('viewer').querySelector('.pr-canvas'));
      if (launch?.page>viewer.pageCount) toast('引用页码超出原文范围，共 '+viewer.pageCount+' 页。');
      else if (launch?.citation) showCitation(viewer,launch.page,launch.citation);
      $('ask-agent').disabled=state.agentBusy;
      if(!indexVisiblePages() && (viewer.hasEmbeddedFigures || doc.indexedPageCount!==viewer.pageCount)) indexDocument(doc,viewer,ticket).catch(e=>{if(ticket===state.epoch) toast('全文索引未完成：'+errorMessage(e));});
    } catch(e) {
      if(ticket!==state.epoch) return;
      state.viewer?.destroy(); state.viewer=null; state.bytes=null;
      $('viewer').replaceChildren(empty('原文未能打开。'+errorMessage(e)),action('重新打开',()=>openDocument(doc.id),'secondary'));
      throw e;
    }
  }
  let refreshSequence=0;
  async function refreshDoc(id) {
    if(state.doc?.id!==id)return false;
    const seq=++refreshSequence, token=assetHistory.token;
    const doc=await rpc('get',{id});
    if(seq!==refreshSequence || state.doc?.id!==id || assetHistory.token!==token) return false;
    if (doc.groups) applyGroups(doc.groups);
    state.doc=doc; state.viewer?.setMarks(doc.assets); renderNotes(); renderChat(); return true;
  }
  function setPane(which) {
    const sidebar=$('reader-notebook');
    paneScroll[state.pane]=sidebar.scrollTop;
    state.pane=which;
    for (const name of ['notes','words','chat','lessons']) {
      pressed('tab-'+name,name===which);
      $(name+'-pane').hidden=name!==which;
    }
    sidebar.scrollTop=paneScroll[which] || 0;
    wordList.show(which==='words');
    if (which==='lessons') lessons.activate();
    window.dispatchEvent(new Event('paper-reader:lesson-layout'));
  }
  function setAskMode(mode) {
    state.askMode=mode; const agent=mode==='agent';
    pressed('mode-agent',agent); pressed('mode-quick',!agent);
    $('agent-form').hidden=!agent; $('quick-chat').hidden=agent;
    const materials=$('question-materials');
    if(agent) $('agent-page').parentElement.after(materials);
    else $('ask-form').prepend(materials);
    renderCaptureModel();
  }
  function showAgentPage(page) {
    page=state.selection?.page || state.captures.at(-1)?.page || page;
    if(page===state.agentPage) return;
    state.agentPage=page;
    $('agent-anchor').value='';
    $('agent-page').textContent='第 '+page+' 页';
    $('agent-status').textContent='';
  }
  function rememberAgentDraft() {
    if(!state.doc) return;
    const question=$('agent-question').value, anchor=$('agent-anchor').value;
    if(question || anchor || state.askMode==='quick') state.agentDrafts.set(state.doc.id,{question,anchor,page:state.agentPage,mode:state.askMode});
    else state.agentDrafts.delete(state.doc.id);
  }
  function restoreAgentDraft() {
    const doc=state.doc, d=state.agentDrafts.get(doc.id);
    setAskMode(d?.mode||'agent');
    state.agentPage=0;
    showAgentPage(doc.progress?.page||1);
    $('agent-file').textContent=doc.filename||doc.title;
    $('agent-file').title=$('agent-file').textContent;
    $('agent-question').value=d?.question||'';
    if(d?.page===state.agentPage) $('agent-anchor').value=d.anchor;
    $('ask-agent').disabled=!state.ready || state.agentBusy;
  }
  async function askAgent() {
    if(state.agentBusy || !state.ready || !state.doc) return;
    const captures=state.captures.slice();
    const question=$('agent-question').value.trim() || (captures.length?screenshotQuestion:'');
    if(!question) { $('agent-status').textContent='请先输入问题。'; $('agent-question').focus(); return; }
    const doc=state.doc, ticket=state.epoch, returnPage=state.viewer.context().page;
    const selection=state.selection?.quote, thread=state.thread;
    showAgentPage(returnPage);
    const page=state.agentPage;
    const anchor=$('agent-anchor').value.trim();
    state.agentBusy=true; $('ask-agent').disabled=true;
    $('agent-status').textContent='正在将问题发送至 DSH 对话…';
    try {
      state.location={...doc.progress,id:doc.id,page:returnPage,pageCount:state.viewer.pageCount};
      await flushProgress(true);
      const images=await Promise.all(captures.map(async c=>({
        page:c.page,mediaType:c.mimeType,data:c.data ?? (await loadCapture(doc.id,c)).split(',')[1]
      })));
      if(ticket!==state.epoch || thread!==state.thread) return;
      await rpc('askAgent',{id:doc.id,page,returnPage,question,anchor,selection,images});
      if(ticket===state.epoch) $('agent-status').textContent='问题已发送，请在 DSH 对话中查看回答。';
    } catch(err) {
      if(ticket===state.epoch) $('agent-status').textContent=errorMessage(err);
    } finally { state.agentBusy=false; $('ask-agent').disabled=!state.ready; }
  }
  function assetLabel(a) {
    if (a.type==='note') {
      const kind=noteKinds[a.noteKind] || kinds.note;
      return [kind,groupLabels[a.group]].filter(Boolean).join(' · ');
    }
    if (a.type!=='annotation') return kinds[a.type]||'笔记';
    return [groupLabels[a.group] || groupLabels.evidence,markStyles[a.style]].filter(Boolean).join(' · ');
  }
  const {normalizeTags,tagKey,textboxFont,inkPen,noteKindLabels:noteKinds} = window.paperAssetTags;
  const scopeLabels={...markStyles,...noteKinds,translation:'翻译批注',note:'页笔记'};
  function applyGroups(next) {
    if (groups===next && $('asset-group-filter').children.length) return;
    if (groups.length===next.length && $('asset-group-filter').children.length &&
        next.every((g,i)=>g.id===groups[i].id && g.label===groups[i].label && g.color===groups[i].color)) return;
    groups=next;
    groupLabels=Object.fromEntries(groups.map(g=>[g.id,g.label]));
    groupColors=Object.fromEntries(groups.map(g=>[g.id,g.color]));
    const selected=$('asset-filter').value;
    $('asset-group-filter').replaceChildren(...groups.map(g=>new Option(g.label,g.id)));
    $('asset-filter').value=selected || 'all';
    state.viewer?.setGroups(groups);
  }
  function groupManager(onSave) {
    const panel=el('div','group-manager'), list=el('select'), name=el('input'), color=el('input');
    const pick=el('label','field-label','选择分类'), nameLabel=el('label','field-label','分类名称');
    const custom=el('label','','自定义'), colors=el('fieldset','mark-field'), feedback=el('div','feedback');
    feedback.setAttribute('role','status');name.autocomplete='off';color.type='color';
    pick.append(list);nameLabel.append(name);custom.append(color);
    colors.append(el('legend','field-label','分类默认颜色'),custom);
    const palette=window.paperPalette.attach(color);
    color.addEventListener('input',()=>palette.select(color.value));
    const save=action('添加分类',async()=>{
      let label;
      try {label=window.paperAssetTags.groupLabel(name.value);} catch(err) {feedback.textContent=errorMessage(err);name.focus();return;}
      const id=list.value;
      save.disabled=list.disabled=name.disabled=true;
      try {
        const next=await rpc('saveGroup',{...(id?{id}:{}),label,color:color.value});
        applyGroups(next);
        const saved=next.find(g=>id?g.id===id:g.label===label);
        choices(saved.id);
        onSave?.(saved.id,!id);
        if (state.doc) renderNotes(); else await renderShelf();
        feedback.textContent='已保存分类「'+saved.label+'」。';
      } catch(err) {feedback.textContent=errorMessage(err);}
      finally {save.disabled=list.disabled=name.disabled=false;}
    },'secondary small');
    function show() {
      const group=groups.find(g=>g.id===list.value);
      name.value=group?.label || '';color.value=group?.color || '#67509D';palette.select(color.value);
      save.textContent=group?'保存分类':'添加分类';feedback.textContent='';
    }
    function choices(id) {
      list.replaceChildren(new Option('新建分类',''),...groups.map(g=>new Option(g.label,g.id)));
      list.value=id || '';show();
    }
    list.onchange=show;
    name.onkeydown=e=>{if(e.key==='Enter' && !e.isComposing){e.preventDefault();save.click();}};
    choices();panel.append(pick,nameLabel,colors,save,feedback);return panel;
  }
  function openGroupManager() {
    modal('管理分类',groupManager());
  }
  async function showWordbookSettings() {
    const {configFile,storageDir}=await rpc('wordbookSettings');
    const box=el('div','wordbook-settings');
    for (const [label,value] of [['配置文件',configFile],['当前词库目录',storageDir]]) {
      const field=el('label','field-label',label),input=el('input');
      input.readOnly=true;input.value=value;input.onclick=()=>input.select();
      field.append(input);box.append(field);
    }
    box.append(el('p','meta','用文本编辑器打开配置文件，将 storageDir 改为希望存放词库的目录。保存后，下一次翻译就会使用新位置。'));
    modal('词库设置',box);
  }
  function annotationDefaults(scope) {
    const saved=state.prefs.annotationDefaults?.[scope] || {};
    const group=scope==='note'||Object.hasOwn(noteKinds,scope)?'idea':'evidence';
    const tags=saved.tags || [];
    return {group,...saved,tags:scope==='translation'?normalizeTags(['翻译',...tags]):tags,
      ...(scope==='textbox'?{fontSize:saved.fontSize ?? textboxFont.defaultSize}:{}),
      ...(scope==='ink'?{lineWidth:saved.lineWidth ?? inkPen.defaultWidth}:{})};
  }
  function isTranslation(asset) {
    return asset.type==='annotation' && asset.style==='wavy' && asset.tags?.some(tag=>tagKey(tag)==='翻译');
  }
  async function saveAnnotation(docId,asset,requireExisting,scope,ifUpdatedAt) {
    const params={id:docId,asset,requireExisting,createOnly:!requireExisting && Boolean(asset.id)};
    if(requireExisting) params.ifUpdatedAt=ifUpdatedAt ?? noteIndex(state.doc.assets).byId.get(asset.id)?.updatedAt;
    if (scope) {
      const settings={group:asset.group,tags:asset.tags || [],color:asset.color ?? null};
      if(scope==='textbox') settings.fontSize=asset.fontSize;
      if(scope==='ink') settings.lineWidth=asset.lineWidth;
      params.defaultPrefs={annotationDefaults:{[scope]:settings}};
      if(Object.hasOwn(markStyles,scope)) params.defaultPrefs.defaultMarkStyle=scope;
    }
    const saved=await assetHistory.save(params);
    if (scope) {
      Object.assign(state.prefs.annotationDefaults ??= {},params.defaultPrefs.annotationDefaults);
      if(params.defaultPrefs.defaultMarkStyle) {
        state.prefs.defaultMarkStyle=scope;
        state.viewer?.setDefaultMarkStyle?.(scope);
      }
    }
    return saved;
  }
  const indexesByAssets=new WeakMap();
  const pageSize=40;
  const wordList=window.paperSidebar.createWordList({$,el,action,rpc,locate,currentId:()=>state.doc?.id});
  const noteLinks=window.paperNoteLinks.create({$,el,action,state,modal,closeModal,toast,locate,
    setPane,setAskMode,focusChat,renderSelection,rememberAgentDraft,rememberDraft,
    label:assetLabel,chatProse,answerBody});
  let notesPage=0, sidebarIndex, onlyThisPage=false, notesPageNumber, notesSearchTimer, paneScroll={};
  function resetSidebar() {
    clearTimeout(notesSearchTimer);
    wordList.reset();
    paneScroll={}; $('reader-notebook').scrollTop=0;
    notesPage=0; onlyThisPage=false;
    pressed('asset-page-only',false); $('asset-query').value='';
  }
  function noteIndex(assets) {
    const cached=indexesByAssets.get(assets);
    if (cached) return cached;
    const sorted=[...assets].sort((a,b)=>a.page-b.page||String(a.createdAt).localeCompare(String(b.createdAt)));
    const byId=new Map(), byTag=new Map();
    for (const a of sorted) {
      byId.set(a.id,a);
      const tags=a.tags || [];
      for (const tag of tags) {
        const key=tagKey(tag);
        if (!byTag.has(key)) byTag.set(key,{tag,assets:[]});
        byTag.get(key).assets.push(a);
      }
    }
    const tags=[...byTag.values()].map(row=>row.tag).sort((a,b)=>a.localeCompare(b,'zh-CN'));
    const index={sorted,byId,byTag,tags};
    indexesByAssets.set(assets,index);
    return index;
  }
  function tagList(tags,onChoose) {
    const list=el('span','asset-tags');
    for (const tag of tags) {
      const chip=onChoose ? action('#'+tag,()=>onChoose(tag),'tag-chip') : el('span','tag-chip','#'+tag);
      if (onChoose) chip.setAttribute('aria-label','筛选标签 '+tag);
      list.append(chip);
    }
    return list;
  }
  function tagEditor(asset,assets,{requiredTag,prefix='',suggestionsLabel='本篇标签'}={}) {
    const field=el('div','tag-editor'), input=el('input'), label=el('label','field-label','标签');
    label.htmlFor=input.id=prefix+'edit-tags'; input.autocomplete='off'; input.placeholder='输入标签，按回车添加，可用逗号分隔';
    const current=el('div','asset-tags'), choices=el('div','tag-choices'), entry=el('div','tag-entry');
    const all=noteIndex(assets).tags;
    let tags=[...(asset.tags || [])], composing=false, edited=false;
    function paint() {
      current.replaceChildren();
      for (const tag of tags) {
        if (tag===requiredTag) {current.append(el('span','tag-chip','#'+tag));continue;}
        const remove=action('#'+tag+' ×',()=>{
          edited=true; tags=tags.filter(t=>tagKey(t)!==tagKey(tag)); input.setCustomValidity(''); paint(); input.focus();
        },'tag-chip');
        remove.setAttribute('aria-label','移除标签 '+tag); current.append(remove);
      }
      const needle=tagKey(input.value);
      const selectedKeys=new Set(tags.map(tagKey)), available=[];
      for (const tag of all) {
        const key=tagKey(tag);
        if (!selectedKeys.has(key) && key.includes(needle)) available.push(tag);
        if (available.length===8) break;
      }
      choices.replaceChildren();
      if (available.length) choices.append(el('span','meta',suggestionsLabel));
      for (const tag of available) {
        const add=action('#'+tag,()=>{input.value=tag;commit();input.focus();},'tag-choice');
        add.setAttribute('aria-label','添加标签 '+tag); choices.append(add);
      }
    }
    function commit() {
      try {
        if (input.value.trim()) edited=true;
        tags=normalizeTags([...tags,...input.value.split(/[,，;；、\n]+/u)]);
      } catch(error) {
        input.setCustomValidity(error.message); input.reportValidity(); return false;
      }
      input.setCustomValidity(''); input.value=''; paint(); return true;
    }
    const add=action('添加',()=>{commit();input.focus();},'secondary small');
    add.id=prefix+'add-tag';
    input.addEventListener('compositionstart',()=>{composing=true;});
    input.addEventListener('compositionend',()=>{composing=false;paint();});
    input.addEventListener('input',()=>{
      input.setCustomValidity('');
      if (composing) return;
      if (/[,，;；、]$/u.test(input.value)) commit(); else paint();
    });
    input.addEventListener('keydown',event=>{
      if(event.key==='Enter' && !composing && !event.isComposing && event.keyCode!==229) {
        event.preventDefault(); commit();
      }
    });
    entry.append(input,add); field.append(label,current,entry,choices); paint();
    return {field,read:()=>commit()?tags:null,
      useDefaults(values){if(!edited && !input.value) {tags=[...values];paint();}}};
  }
  function showCitation(viewer,page,quote) {
    const reason=viewer.locateQuote(page,quote);
    if (!reason) return;
    if (reason==='located') {
      if ($('toast').textContent.startsWith('仅定位到第 ')) toast('');
      return true;
    }
    const message={missing:'未找到相同的原文',ambiguous:'引文在该页出现多次',unreadable:'无法读取该页的文字位置',short:'引文太短，无法可靠定位'};
    toast('仅定位到第 '+page+' 页，'+message[reason]+'。');
    return false;
  }
  async function locate(asset,position=null) {
    if(!state.viewer || !state.ready) throw new Error('请等待正文载入。');
    const viewer=state.viewer;
    await viewer.goTo(asset.page||1,position);
    if (viewer!==state.viewer || viewer.context().page!==(asset.page||1)) return;
    if(asset.type==='annotation' || asset.noteKind) await viewer.focusMark?.(asset.id);
    if(matchMedia('(max-width:720px)').matches && layout.sidebar) workspaceUI.toggleSidebar();
    if (asset.citation) return showCitation(viewer,asset.page,asset.citation);
  }
  function openMarkedAssets(ids,command='edit') {
    if (!state.doc) return;
    const index=noteIndex(state.doc.assets);
    const matches=ids.map(id=>index.byId.get(id)).filter(Boolean);
    const open=a=>command==='delete' ? deleteAsset(a) : editAsset(a);
    if (matches.length===1) return open(matches[0]);
    if (!matches.length) return;
    const choices=el('div');
    for (const a of matches) {
      const pick=action('',()=>open(a),'secondary export-option');
      const label=[assetLabel(a),...(a.tags || []).map(tag=>'#'+tag)].join(' · ');
      pick.append(el('strong','',label),el('small','',(a.text || a.quote || '').slice(0,160)));
      choices.append(pick);
    }
    modal(command==='delete'?'选择要删除的标注':'选择要编辑的标注',choices);
  }
  function renderNotes(page=state.viewer?.context().page || state.doc?.progress?.page || 1) {
    notesPageNumber=page;
    const assets=state.doc?.assets||[], filter=$('asset-filter').value;
    const index=noteIndex(assets), tagFilter=$('asset-tag-filter');
    if (index!==sidebarIndex) {
      const previousTag=tagFilter.value, options=document.createDocumentFragment();
      options.append(new Option('全部标签',''));
      for (const tag of index.tags) options.append(new Option('#'+tag,tagKey(tag)));
      tagFilter.replaceChildren(options);
      tagFilter.value=index.byTag.has(previousTag)?previousTag:'';
      tagFilter.hidden=!index.tags.length;
      sidebarIndex=index;
    }
    const tagged=tagFilter.value?index.byTag.get(tagFilter.value).assets:index.sorted;
    const query=$('asset-query').value.trim().toLowerCase();
    const selected=filter==='all' && !onlyThisPage && !query ? tagged : tagged.filter(a=>
      (!onlyThisPage || a.page===page) &&
      (filter==='all' || (a.type===filter && !a.noteKind) || a.noteKind===filter ||
        ((a.type==='annotation'||a.type==='note')&&a.group===filter)||(a.type==='annotation'&&a.style===filter)) &&
      (!query || window.paperSidebar.matchesNote(a,query,assetLabel(a))));
    $('note-count').textContent=selected.length;
    const list=$('asset-list'); list.replaceChildren();
    if(!selected.length) { list.append(empty(!assets.length?'选中原文可添加高亮或划线，也可以写下本页的想法。':'没有符合筛选条件的记录。')); return; }
    notesPage=Math.min(notesPage,Math.floor((selected.length-1)/pageSize));
    for(const a of selected.slice(notesPage*pageSize,(notesPage+1)*pageSize)) {
      const card=el('article','asset-card'), head=el('div','line-head');
      if(a.type==='annotation'||a.type==='note') card.dataset.group=a.group;
      card.style.setProperty('--note-color',a.color || groupColors[a.group] || 'var(--purple)');
      const pageButton=action('第 '+a.page+' 页',()=>locate(a),'cite');
      window.paperSidebar.linkCard(card,pageButton);
      head.append(el('strong','kind',assetLabel(a)),pageButton); card.append(head);
      if(a.quote) card.append(el('blockquote','',a.quote));
      if(a.type==='qa' && a.answer) card.append(chatProse(a.question,'utterance'),answerBody(a.answer,a.page));
      if(a.captures?.length) card.append(historicalCaptures(state.doc.id,a.captures));
      const pageLabel=a.type==='bookmark' && a.text===pageButton.textContent;
      if(a.text && a.noteKind!=='sticky' && !pageLabel) card.append(el('p','',a.text.length>800 ? a.text.slice(0,800)+'…' : a.text));
      const foot=el('div','note-footer');
      if(a.tags?.length) foot.append(tagList(a.tags,tag=>{notesPage=0;tagFilter.value=tagKey(tag);renderNotes();tagFilter.focus();}));
      const ops=el('div','card-ops');
      noteLinks.addActions(ops,a);
      ops.append(action(a.noteKind==='sticky'?'打开便利贴':'编辑',()=>editAsset(a)),action('删除',()=>deleteAsset(a)));
      foot.append(ops); card.append(foot); list.append(card);
    }
    if (selected.length>pageSize) list.append(pageNavigation(notesPage,selected.length,p=>{notesPage=p;renderNotes();list.firstElementChild?.scrollIntoView({block:'nearest'});}));
  }
  function colorEditor(initial,automaticColor) {
    const field=el('div','annotation-color'), label=el('label','field-label','批注颜色');
    const picker=el('input'), reset=action('自动配色',()=>{edited=true;show(null);});
    let value, edited=false;
    label.htmlFor=picker.id='annotation-color'; picker.type='color';picker.name='color';
    const custom=el('label','custom-color','自定义');
    picker.setAttribute('aria-label','批注颜色');custom.append(picker);
    field.append(label,custom,reset);
    const palette=window.paperPalette.attach(picker);
    function show(color) {
      value=color || null; picker.value=value || automaticColor();
      palette.select(value);
      reset.setAttribute('aria-pressed',String(!value));
    }
    picker.oninput=picker.onchange=()=>{edited=true;show(picker.value.toUpperCase());};
    show(initial);
    return {field,read:()=>value,refresh:()=>show(value),useDefault(color){if(!edited) show(color);}};
  }
  async function editManualTranslation({docId,page,annotation}) {
    if (state.doc?.id!==docId) await openDocument(docId,undefined,{page});
    else await state.viewer?.goTo(page);
    if (state.doc?.id!==docId) return;
    const existing=noteIndex(state.doc.assets).byId.get(annotation.id);
    editAsset(existing ?? {type:'annotation',page,quote:annotation.quote,anchor:annotation.anchor},'translation',annotation.id);
  }
  function editAsset(asset,preset,createId) {
    const doc=state.doc; if(!doc) return;
    const type=asset.type||'note', page=asset.page||state.viewer?.context().page||1;
    const annotating=type==='annotation', configurable=annotating || type==='note';
    const shortcut=preset==='translation', groupFromAction=asset.group;
    const editingTranslation=asset.id && isTranslation(asset);
    const initialScope=shortcut?'translation':annotating?(asset.style || state.prefs.defaultMarkStyle || 'highlight'):(asset.noteKind || 'note');
    if (!asset.id && configurable) {
      const defaults=annotationDefaults(initialScope);
      asset={...defaults,...asset,tags:normalizeTags([...(asset.tags || []),...defaults.tags])};
      if (annotating) asset.style=shortcut?'wavy':initialScope;
    }
    const form=el('form','annotation-editor'), area=el('textarea'), label=el('label','field-label','我的想法');
    const ops=el('div','dialog-actions'), save=el('button','primary','保存'), feedback=el('p','feedback');
    area.id='edit-note';area.rows=5;area.maxLength=16000;area.value=asset.text || '';label.htmlFor=area.id;
    area.placeholder=annotating?'可选，写下这段原文对你的意义':'记下你的想法或书签名称';
    if (asset.noteKind) {
      area.rows=asset.noteKind==='sticky'?10:5;area.maxLength=120000;
      label.textContent=noteKinds[asset.noteKind]+(asset.noteKind==='ink'?'说明':'内容');
      area.placeholder=asset.noteKind==='ink'?'可选，写下这幅手绘的说明':'写在原文旁的批注…';
    }
    if(shortcut || isTranslation(asset)) {label.textContent='译文';area.placeholder='写下这个词或句子的译文…';}
    form.append(el('div','meta','第 '+page+' 页'+(shortcut?' · 波浪线 · #翻译':'')));
    if(asset.quote) form.append(el('blockquote','',asset.quote));
    const details=shortcut?el('details','translation-settings'):el('div');
    if(shortcut) details.append(el('summary','','批注设置'));
    const tagInput=tagEditor(asset,doc.assets,{requiredTag:shortcut?'翻译':null});
    const makeDefault=el('input'), defaultLabel=el('label','annotation-default');
    makeDefault.type='checkbox';makeDefault.name='makeDefault';
    defaultLabel.append(makeDefault,'设为默认设置');
    const scopeHint=el('small','meta');
    let color, groupEdited=false;
    function selectedScope() {
      if(!annotating) return asset.noteKind || 'note';
      const style=form.elements.markStyle?.value;
      return shortcut || (editingTranslation && style==='wavy')?'translation':style;
    }
    function explainDefault() {
      const scope=selectedScope();
      makeDefault.disabled=!scope;
      if(!scope) makeDefault.checked=false;
      const name=scopeLabels[scope];
      scopeHint.textContent=name?'用于以后新建的'+name+'。':'选择标记样式后可设为默认。';
    }
    if(configurable) {
      const group=el('fieldset','mark-field group-pick');
      function paintGroupChoices(selected) {
        group.replaceChildren(el('legend','field-label','分类'));
        for(const {id,label} of groups) {
          const opt=el('label'), r=el('input');r.type='radio';r.name='group';r.value=id;r.checked=id===selected;
          opt.append(r,' '+label);group.append(opt);
        }
      }
      paintGroupChoices(asset.group || (type==='note'?'idea':'evidence'));
      group.onchange=()=>{groupEdited=true;color.refresh();};
      details.append(group);
      const manage=el('details','group-management');
      manage.append(el('summary','','管理分类'));
      manage.addEventListener('toggle',()=>{
        if(!manage.open || manage.childElementCount>1) return;
        manage.append(groupManager((id,created)=>{
          paintGroupChoices(created?id:group.querySelector(':checked').value);
          if(created) groupEdited=true;
          color.refresh();
        }));
      });
      details.append(manage);
      color=colorEditor(asset.color,()=>groupColors[group.querySelector(':checked').value]);
      if(annotating && !shortcut) {
        const styles=el('fieldset','mark-field mark-styles');
        styles.append(el('legend','field-label','标记样式'));
        const choices=Object.entries(markStyles);
        if (asset.id && !asset.style) choices.unshift(['','原有标记']);
        for(const [value,title] of choices) {
          const opt=el('label'), r=el('input'), sample=el('span','',title);
          r.type='radio';r.name='markStyle';r.value=value;r.checked=value===(asset.style || '');
          sample.dataset.sample=value;opt.append(r,sample);styles.append(opt);
        }
        styles.onchange=()=>{
          if(!asset.id) {
            const defaults=annotationDefaults(selectedScope());
            if(!groupFromAction && !groupEdited) form.elements.group.value=defaults.group;
            color.useDefault(defaults.color);tagInput.useDefaults(defaults.tags);
          }
          explainDefault();
        };
        details.append(styles);
      }
      details.append(color.field);
    }
    if (asset.noteKind==='textbox' || asset.noteKind==='ink') {
      const textBox=asset.noteKind==='textbox', name=textBox?'fontSize':'lineWidth';
      const field=el('label','',(textBox?'字号':'线宽')+'（pt）'), input=el('input');
      input.type='number';input.name=name;input.min=textBox?textboxFont.min:inkPen.min;input.max=textBox?textboxFont.max:inkPen.max;
      input.step=textBox?textboxFont.step:'any';input.required=true;input.value=asset[name] ?? (textBox?textboxFont.defaultSize:inkPen.defaultWidth);
      if(textBox) {
        const preview=()=>{if(input.validity.valid) area.style.fontSize=input.valueAsNumber+'pt';};
        input.oninput=preview;preview();area.classList.add('textbox-editor');
      }
      const row=el('div','textbox-fields');field.append(input);row.append(label,field);form.append(row);
    } else form.append(label);
    form.append(area);
    if (asset.id) {
      const remove=action(annotating?'删除标注':'删除记录',()=>{
        const title=$('dialog-title').textContent;
        deleteAsset(asset,()=>{modal(title,form);remove.focus();});
      });
      remove.style.marginRight='auto';ops.append(remove);
      if (annotating && asset.text) form.append(action('清空批注文字',()=>{area.value='';area.focus();}));
    }
    details.append(tagInput.field);form.append(details);
    if(configurable) {
      const prefs=el('div','annotation-default-row');prefs.append(defaultLabel,scopeHint);form.append(prefs);
      explainDefault();
    }
    ops.append(action('取消',closeModal),save);form.append(ops,feedback);
    form.onsubmit=async e=>{
      e.preventDefault();if(save.disabled) return;save.disabled=true;
      try {
        if(type==='note' && asset.noteKind!=='ink' && !area.value.trim()) throw new Error('请先写下要保存的内容。');
        const tags=tagInput.read();if(!tags) return;
        const updated={type,page,quote:asset.quote || '',text:area.value.trim(),group:form.elements.group?.value || asset.group || 'evidence',tags};
        if(configurable) updated.color=color.read();
        if(form.elements.fontSize) updated.fontSize=form.elements.fontSize.valueAsNumber;
        if(form.elements.lineWidth) updated.lineWidth=form.elements.lineWidth.valueAsNumber;
        if(asset.noteKind && !asset.id) {updated.noteKind=asset.noteKind;updated.placement=asset.placement;}
        if(annotating) {
          const style=shortcut?'wavy':form.elements.markStyle.value;
          if(style) updated.style=style;
        }
        if(asset.id || createId) updated.id=asset.id || createId;
        if(asset.anchor) updated.anchor=asset.anchor;
        const scope=makeDefault.checked?selectedScope():null;
        await saveAnnotation(doc.id,updated,Boolean(asset.id),scope,asset.updatedAt);
        closeModal();await refreshDoc(doc.id);
        toast(scope?'已保存批注和默认设置。':'已保存到本篇阅读笔记。');
      } catch(err) {feedback.textContent=errorMessage(err);} finally {save.disabled=false;}
    };
    const title=shortcut?'翻译批注':asset.noteKind?noteKinds[asset.noteKind]:asset.id?'编辑'+assetLabel(asset):annotating?'标记原文':'写笔记';
    modal(title,form);area.focus();
  }
  function deleteAsset(a,cancel=closeModal) {
    const doc=state.doc, name=a.type==='annotation'?'标注':'记录';
    const dialog=$('sheet-modal'), ops=el('div','dialog-actions'), feedback=el('p','feedback');
    const back=action('取消',()=>{cleanup();cancel();});
    function onCancel(event) {event.preventDefault();if (!back.disabled) back.click();}
    function cleanup() {
      dialog.removeEventListener('cancel',onCancel);
      dialog.removeEventListener('close',cleanup);
    }
    const del=action('确认删除',async()=>{
      back.disabled=del.disabled=true;
      try {
        await assetHistory.remove(doc.id,a);
        if (await refreshDoc(doc.id)) {
          if (ops.isConnected) closeModal();
          toast('已删除这条'+name+'。');
          assetHistory.offerUndo();
        }
      } catch(error) { feedback.textContent=errorMessage(error); }
      finally { back.disabled=del.disabled=false; }
    },'primary');
    ops.append(back,del);
    modal('删除这条'+name+'？',
      el('p','meta','第 '+a.page+' 页 · '+assetLabel(a)),
      el('blockquote','',(a.text||a.quote||a.question||'').slice(0,240)),ops,feedback);
    dialog.addEventListener('cancel',onCancel);
    dialog.addEventListener('close',cleanup);
    back.focus();
  }
  async function saveBookmark(page) {
    const doc=state.doc; if(!state.ready) throw new Error('请等待正文载入。');
    if(doc.assets.some(a=>a.type==='bookmark'&&a.page===page)) {toast('本页已有书签。');return;}
    await assetHistory.save({id:doc.id,asset:{type:'bookmark',page,text:'第 '+page+' 页',group:'evidence'}});
    if(await refreshDoc(doc.id)) toast('已保存第 '+page+' 页书签。');
  }
  function draftKey() { return state.doc ? state.doc.id+'/'+(state.thread||'new') : ''; }
  function rememberDraft() {
    const key=draftKey(); if(!key) return;
    if($('ask-text').value || state.selection || state.captures.length || state.imageModel)
      state.drafts.set(key,{text:$('ask-text').value,selection:state.selection,captures:state.captures,imageModel:state.imageModel});
    else state.drafts.delete(key);
  }
  function restoreDraft() {
    const d=state.drafts.get(draftKey());
    $('ask-text').value=d?.text||''; state.selection=d?.selection||null;
    state.captures=d?.captures||[];state.imageModel=d?.imageModel||null;renderSelection();
  }
  const captureIds=new WeakMap();
  const captureImages=new WeakMap();
  const screenshotQuestion='请解释所附论文截图，并标明对应页码。';
  function captureId(c) {
    if(c.ref) return c.ref+'#'+c.page;
    if(!captureIds.has(c)) captureIds.set(c,uniqueId());
    return captureIds.get(c);
  }
  function addCapture(docId,c) {
    if(!state.doc || state.doc.id!==docId) throw new Error('论文已切换，请在当前论文中重新框选。');
    if(state.pending.has(docId)) throw new Error('请等当前回答完成后再附图。');
    if(state.captures.length>=3) throw new Error('每次最多附 3 张截图。请先移除一张或分次提问。');
    if(c.ref && state.captures.some(item=>captureId(item)===captureId(c))) throw new Error('这张截图已在本次提问中。');
    state.captures=[...state.captures,c];
    setPane('chat');renderSelection();rememberDraft();focusChat();
    $(state.askMode==='agent'?'agent-status':'ask-status').textContent='截图已加入本次提问。';
  }
  function imageUrl(c,data) {
    if(!['image/png','image/jpeg'].includes(c.mimeType) || !data) throw new Error('截图格式无效。');
    return 'data:'+c.mimeType+';base64,'+data;
  }
  async function loadCapture(id,c) {
    if(c.data) return imageUrl(c,c.data);
    if(!c.ref || !Number.isSafeInteger(c.size) || c.size<1 || c.size>1024*1024) throw new Error('无法读取此截图。');
    if(!captureImages.has(c)) {
      const reading=(async()=>{
        const parts=[];
        for(let offset=0;offset<c.size;offset+=chunkSize) {
          const r=await rpc('readImage',{id,ref:c.ref,offset,length:Math.min(chunkSize,c.size-offset)});
          if(!r.base64 || r.digest!==c.digest) throw new Error('截图内容已变化，请重新打开论文。');
          parts.push(r.base64);
        }
        return imageUrl(c,parts.join(''));
      })();
      captureImages.set(c,reading);
      reading.catch(()=>captureImages.delete(c));
    }
    return captureImages.get(c);
  }
  function captureImg(src,name,cls='') {
    const im=el('img',cls);im.src=src;im.alt=name;im.decoding='async';return im;
  }
  async function viewCapture(id,c,n,canReuse=false) {
    const src=await loadCapture(id,c);
    if(state.doc?.id!==id) return;
    const name='截图 '+n+' · 第 '+c.page+' 页';
    const nodes=[el('p','meta',c.width+' × '+c.height+' 像素'),captureImg(src,name,'capture-preview')];
    if(canReuse) nodes.push(action('用于本次提问',()=>{addCapture(id,c);closeModal();focusChat();},'primary'));
    modal(name,...nodes);
  }
  function historicalCaptures(id,items) {
    const box=el('div','capture-tools');
    items.forEach((c,i)=>box.append(action('查看截图 '+(i+1)+' · 第 '+c.page+' 页',()=>viewCapture(id,c,i+1,true),'capture-history')));
    return box;
  }
  function renderCaptureModel() {
    const agent=state.askMode==='agent';
    $('choose-image-model').hidden=agent;
    $('capture-model').textContent=agent?'使用 DSH 智能体的当前模型':
      state.imageModel?'图片模型 · '+state.imageModel.model:'使用 DSH 当前模型';
  }
  function renderCaptures() {
    const items=state.captures; $('captures-box').hidden=!items.length;
    const list=$('capture-list');list.replaceChildren(); if(!items.length) return;
    $('capture-count').textContent='('+items.length+'/3)';
    renderCaptureModel();
    items.forEach((c,i)=>{
      const card=el('div','capture-card'), name='截图 '+(i+1)+' · 第 '+c.page+' 页';
      const open=action('',()=>viewCapture(state.doc.id,c,i+1),'shot');open.setAttribute('aria-label','查看'+name);
      if(c.data) open.append(captureImg(imageUrl(c,c.data),name));
      else loadCapture(state.doc.id,c).then(src=>{if(open.isConnected) open.prepend(captureImg(src,name));}).catch(()=>{open.title='点击重新读取截图';});
      open.append(el('span','',name));
      const remove=action('移除',()=>{
        state.captures=state.captures.filter(item=>item!==c);renderSelection();rememberDraft();
      });remove.setAttribute('aria-label','移除截图 '+(i+1));remove.disabled=state.pending.has(state.doc.id);
      card.append(open,remove);list.append(card);
    });
  }
  async function chooseImageModel() {
    const key=draftKey(), loading=el('p','feedback','正在读取 DSH 的图片模型…');modal('选择图片模型',loading);
    let result;
    try {result=await rpc('imageModels');} catch(err) {loading.textContent=errorMessage(err);return;}
    if(key!==draftKey() || !loading.isConnected || !$('sheet-modal').open) return;
    const box=el('div','model-choices'), current=result.current;
    const select=route=>{state.imageModel=route;rememberDraft();renderCaptures();closeModal();focusChat();
      $('ask-status').textContent=route?'本次使用 '+route.model+'。':'本次跟随 DSH 当前模型。';};
    box.append(action('跟随 DSH 当前模型'+(current?' · '+current.model:'')+(result.currentSupportsImages===false?'（仅文字）':''),
      ()=>select(null),'secondary'+(!state.imageModel?' is-current':'')));
    for(const m of result.models||[]) box.append(action((m.label||m.model)+' · '+m.provider,
      ()=>select({provider:m.provider,model:m.model}),'secondary'+(state.imageModel?.provider===m.provider && state.imageModel?.model===m.model?' is-current':'')));
    if(!result.models?.length) box.append(el('p','meta','如当前模型不支持图片，请在 DSH 的模型设置中配置支持图像输入的模型。'));
    if(result.unavailable?.length) box.append(el('p','meta','部分提供方的模型列表暂时未能读取。'));
    modal('选择图片模型',box);
  }
  function renderSelection() {
    if(state.doc) showAgentPage(state.viewer?.context().page || state.doc.progress?.page || 1);
    $('agent-question').required=!state.captures.length;
    renderCaptures();
    $('selection-box').hidden=!state.selection?.quote;
    $('selection-text').textContent=state.selection ? '第 '+state.selection.page+' 页 · '+state.selection.quote : '';
    noteLinks.showRelated(state.selection);
    const subject=state.captures.length?'所附截图':state.selection?.quote?'所选段落':'当前页';
    $('prompts').replaceChildren(...[
      ['解释原文','请用通俗的话解释'+subject+'，再说明它在作者论证中起什么作用。'],
      ['核对证据','请区分'+subject+'中的主张、支撑它的证据和仍未回答的问题。'],
      ['翻译','请将'+subject+'译成中文，保留重要术语和公式，并在术语后附原文。']
    ].map(([label,msg])=>action(label,()=>{
      const field=$('ask-text');
      field.value=field.value.trim()?field.value.trimEnd()+'\n'+msg:msg;focusChat();
    })));
  }
  function focusChat() {
    if (!layout.sidebar) {layout.sidebar=true;updateReadingLayout();}
    if(matchMedia('(max-width:720px)').matches) $('reader-notebook').scrollTop=0;
    $(state.askMode==='agent'?'agent-question':'ask-text').focus();
  }
  function chatProse(text,cls) {
    const body=el('div','chat-prose '+cls);
    if(window.paperProse) body.innerHTML=window.paperProse.render(text); else body.textContent=text;
    return body;
  }
  function answerBody(text,origin) {
    const body=chatProse(text,'answer');
    let position=null;
    const back=action('返回提问页 · 第 '+origin+' 页',async()=>{
      await locate({page:origin},position); back.hidden=true;position=null;
    },'cite answer-back');
    back.hidden=true;
    const walker=document.createTreeWalker(body,NodeFilter.SHOW_TEXT), nodes=[];
    let previous='',block;
    while(walker.nextNode()) {
      const n=walker.currentNode;
      if(n.parentElement?.closest('code,pre,math')) {previous='';continue;}
      const parent=n.parentElement.closest('p,li,td,th,h1,h2,h3,h4,h5,h6');
      if (parent!==block) {previous='';block=parent;}
      if (/\[p\.\s*\d+\]/i.test(n.data)) nodes.push({n,previous});
      // Emphasis around the quoted words can split a citation across nodes.
      previous=(previous+n.data).slice(-260);
    }
    for(const {n,previous} of nodes) {
      const frag=document.createDocumentFragment(); let last=0;
      for(const {start,end,page,quote} of window.paperCitations.read(previous+n.data,false)) {
        if (start<previous.length) continue;
        const link=action('第 '+page+' 页',async()=>{
          if (!Number.isSafeInteger(page) || page<1 || page>state.viewer?.pageCount) throw new Error('这条引用超出了原文页码范围。');
          if (back.hidden && state.viewer?.context().page===origin) position=state.viewer.readingPosition();
          const matched=await locate({page,citation:quote});
          back.hidden=!origin || (page===origin && !matched);
          if (!back.hidden && !back.isConnected) body.append(back);
        },'cite');
        if (quote) link.title='在原文中定位「'+quote+'」';
        frag.append(n.data.slice(last,start-previous.length),link);
        last=end-previous.length;
      }
      frag.append(n.data.slice(last)); n.replaceWith(frag);
    }
    return body;
  }
  function currentThread() { return state.doc?.threads.find(t=>t.id===state.thread); }
  function renderChat() {
    const doc=state.doc; if(!doc) return;
    const select=$('threads'); select.replaceChildren();
    if(!state.thread) select.append(new Option('新会话',''));
    for(const t of [...doc.threads].reverse()) select.append(new Option(t.title,t.id));
    select.value=state.thread||'';
    const thread=currentThread(); $('turns').replaceChildren();
    if(!thread?.turns.length) $('turns').append(empty('可以就当前页直接提问，也可以先选一段原文。'));
    for(const t of thread?.turns||[]) {
      const card=el('article','turn'), head=el('div','line-head');
      head.append(el('strong','','我的问题'),action('第 '+t.page+' 页',()=>locate(t),'cite'));
      card.append(head,chatProse(t.question,'utterance'));
      if(t.quote) card.append(el('blockquote','',t.quote));
      if(t.captures?.length) card.append(historicalCaptures(doc.id,t.captures));
      card.append(el('strong','','AI 回答'),answerBody(t.answer,t.page));
      const kept=doc.assets.some(a=>a.type==='qa'&&a.question===t.question&&a.answer===t.answer&&a.page===t.page);
      const save=action(kept?'已收藏':'收藏到笔记',async()=>{
        save.disabled=true;
        try {
          await assetHistory.save({id:doc.id,createOnly:true,asset:{type:'qa',id:t.id,group:'evidence',page:t.page,quote:t.quote,question:t.question,answer:t.answer,captures:t.captures}});
          await refreshDoc(doc.id); toast('问答已收藏到阅读笔记。');
        } finally {save.disabled=kept;}
      }); save.disabled=kept; card.append(save); $('turns').append(card);
    }
    updateSendState(); renderSelection();
  }
  function updateSendState() {
    const waiting=state.pending.has(state.doc?.id);
    $('send-question').disabled=waiting; $('send-question').textContent=waiting?'正在回答…':'发送问题';
    $('threads').disabled=waiting; $('new-thread').disabled=waiting;
    $('choose-image-model').disabled=waiting;
    $('capture-list').querySelectorAll('[aria-label^="移除截图"]').forEach(b=>b.disabled=waiting);
  }
  function selectedOptions() {
    const obj={persona:$('persona').value.trim()};
    for(const [k] of options) obj[k]=$('opt-'+k).checked;
    return obj;
  }
  function paintOptions() {
    $('context-options').replaceChildren();
    for(const [key,title,def] of options) {
      const label=el('label'), box=el('input');
      box.type='checkbox'; box.id='opt-'+key; box.checked=state.prefs[key]??def;
      label.append(box,' '+title); $('context-options').append(label);
    }
    $('persona').value=state.prefs.persona||'';
  }
  async function questionParams() {
    if(!state.ready) throw new Error('请等待正文载入。');
    const captures=state.captures.slice(), imageModel=state.imageModel;
    const question=$('ask-text').value.trim() || (captures.length?screenshotQuestion:'');
    if(!question) throw new Error('请先输入问题或框选一张截图。');
    const viewer=state.viewer, doc=state.doc, selection=state.selection, thread=state.thread, opts=selectedOptions();
    const page=selection?.page || captures.at(-1)?.page || viewer.context().page;
    const pageText=opts.includePage ? (await viewer.pageText(page)).slice(0,120000) : '';
    if(doc.id!==state.doc?.id || thread!==state.thread) throw new Error('论文或会话已切换，请重新提问。');
    return {docId:doc.id,threadId:thread||undefined,question,page,pageText,selection:selection?.quote||'',options:opts,
      ...(captures.length?{captures,...(imageModel?{imageModel}:{})}:{})};
  }
  async function preview() {
    const params=await questionParams();
    const result=await rpc('preview',params);
    if(state.doc?.id!==params.docId || (state.thread||undefined)!==params.threadId) return;
    const body=el('pre','preview-text',result.text), ops=el('div','dialog-actions');
    const images=el('div','preview-images');
    for(const [i,c] of (params.captures||[]).entries()) {
      const name='截图 '+(i+1)+' · 第 '+c.page+' 页', f=el('figure');
      f.append(el('figcaption','',name),captureImg(await loadCapture(params.docId,c),name,'capture-preview'));images.append(f);
    }
    if(state.doc?.id!==params.docId || (state.thread||undefined)!==params.threadId) return;
    ops.append(action('返回编辑',closeModal),action('按此内容发送',async()=>{closeModal();await ask(params,result.signature);},'primary'));
    modal('本次将发送给模型的内容',el('p','meta',result.model||'DSH 当前模型'),images,body,ops);
  }
  function uniqueId() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
  }
  const retryTurns=new Map();
  async function ask(params,signature) {
    params=params||await questionParams();
    const id=params.docId; if(state.pending.has(id)) return;
    const key=draftKey(), fingerprint=JSON.stringify({...params,captures:(params.captures||[]).map(captureId)});
    const last=retryTurns.get(key);
    const turnId=last?.fingerprint===fingerprint?last.turnId:uniqueId();
    retryTurns.set(key,{fingerprint,turnId}); state.pending.add(id); updateSendState();
    $('ask-status').textContent='正在向 DSH 当前模型提问…';
    try {
      const result=await rpc('ask',{...params,signature,turnId});
      retryTurns.delete(key);
      const active=state.doc?.id===id && (state.thread||undefined)===params.threadId;
      const draft=state.drafts.get(key);
      const laterText=(active ? $('ask-text').value : draft?.text)?.trim();
      const sameText=laterText===params.question || (laterText==='' && params.question===screenshotQuestion);
      const sent=new Set((params.captures||[]).map(captureId));
      if(active) {
        state.drafts.delete(key);
        state.thread=result.threadId;
        if(sameText) $('ask-text').value='';
        if(state.selection?.quote===params.selection && state.selection?.page===params.page) state.selection=null;
        state.captures=state.captures.filter(c=>!sent.has(captureId(c)));
        rememberDraft();
        $('ask-status').textContent='问答已保存到本篇会话。';
      } else if(draft) {
        state.drafts.delete(key);
        const unsent={...draft,text:sameText?'':draft.text,captures:(draft.captures||[]).filter(c=>!sent.has(captureId(c)))};
        if(unsent.selection?.quote===params.selection && unsent.selection?.page===params.page) unsent.selection=null;
        if(unsent.text || unsent.selection || unsent.captures.length || unsent.imageModel) state.drafts.set(id+'/'+result.threadId,unsent);
      }
      if(await refreshDoc(id) && active && state.pane==='chat') $('turns').lastElementChild?.scrollIntoView({block:'nearest'});
    } catch(err) {
      if(state.doc?.id===id) $('ask-status').textContent=errorMessage(err); else toast(errorMessage(err));
    } finally { state.pending.delete(id); updateSendState(); }
  }
  async function exportNotes(threadId) {
    const result=await rpc('exportMarkdown',{id:state.doc.id,threadId});
    download(result.filename,new Blob([result.text],{type:'text/markdown;charset=utf-8'})); closeModal(); toast('已生成 Markdown 文件。');
  }
  async function exportAnnotatedPdf(button) {
    const id=state.doc.id;
    const detail=button.querySelector('small');
    const isOpen=() => button.isConnected && $('sheet-modal').open && state.doc?.id===id;
    const description=detail.textContent;
    detail.textContent='正在合并原件和已保存的笔记…';
    button.setAttribute('aria-busy','true');
    let token;
    try {
      const result=await rpc('beginPdfExport',{id});
      token=result.token;
      const chunks=[];
      for (let offset=0; offset<result.size; offset+=chunkSize) {
        if (!isOpen()) return;
        const length=Math.min(chunkSize,result.size-offset);
        const part=await rpc('readPdfExport',{token,offset,length});
        const bytes=fromBase64(part.base64);
        if (bytes.length!==length) throw new Error('导出数据不完整，请重试。');
        chunks.push(bytes);
        detail.textContent='正在准备下载 · '+Math.round((offset+length)*100/result.size)+'%';
      }
      if (!isOpen()) return;
      download(result.filename,new Blob(chunks,{type:'application/pdf'}));
      closeModal(); toast('已生成含笔记的 PDF。');
    } catch (error) {
      if (isOpen()) detail.textContent='导出失败，点击可重试。'+errorMessage(error);
    } finally {
      if (token) await rpc('finishPdfExport',{token}).catch(()=>{});
      button.removeAttribute('aria-busy');
      if (!isOpen()) detail.textContent=description;
    }
  }
  const jsonBackupOriginalLimit = 100 * 1024 * 1024;
  const backupSignature = 'PaperReaderDSH/2\n';

  async function originalBlob(doc, bytes) {
    const type = doc.kind === 'pdf' ? 'application/pdf' : 'text/plain;charset=utf-8';
    if (bytes) return new Blob([bytes], {type});
    let offset = 0;
    const stream = new ReadableStream({
      async pull(controller) {
        const end = Math.min(offset + chunkSize, doc.size);
        const chunk = await readOriginalRange(doc, offset, end);
        controller.enqueue(chunk);
        offset = end;
        if (offset === doc.size) controller.close();
      }
    });
    return new Response(stream, {headers:{'Content-Type':type}}).blob();
  }

  async function exportBackup() {
    const doc=state.doc, bytes=state.bytes;
    await flushProgress();
    const backup=await rpc('backup',{id:doc.id,includeFile:false,includePages:false,includeImages:false});
    await window.paperMarkdownFigures.completeBackup(backup,rpc);
    const original=await originalBlob(doc,bytes);
    delete backup.file;
    if (doc.size > jsonBackupOriginalLimit) {
      const manifest=new Blob([JSON.stringify(backup)]);
      const header=backupSignature+manifest.size.toString(16).padStart(16,'0')+'\n';
      download(doc.filename+'.reader.backup',new Blob([header,manifest,original],{type:'application/octet-stream'}));
    } else {
      const parts=[JSON.stringify(backup).slice(0,-1),',"file":{"base64":"'];
      for(let i=0;i<original.size;i+=chunkSize) {
        parts.push(asBase64(new Uint8Array(await original.slice(i,i+chunkSize).arrayBuffer())));
      }
      parts.push('"}}');
      download(doc.filename+'.reader.json',new Blob(parts,{type:'application/json'}));
    }
    closeModal(); toast('已生成包含原件的阅读备份。');
  }
  function exportsMenu() {
    const box=el('div');
    const records=state.doc.assets || [];
    const marks=records.filter(a=>a.type==='annotation');
    const writtenNotes=records.filter(a=>(a.type==='annotation' || a.type==='note') && a.text?.trim());
    const pdfDetail=records.some(a=>a.noteKind==='sticky')
      ? '页底可点「看全文」阅读便利贴，文末可跳回原文'
      : '文本框按所选字号打印，文末批注可点回原文';
    const pdfSummary=records.length
      ? marks.length+' 处选文标记，'+writtenNotes.length+' 条文字笔记 · '+pdfDetail
      : '本篇还没有保存的阅读记录，导出的 PDF 与原件相同';
    for(const [name,detail,fn] of [
      ...(state.doc.kind==='pdf'?[['导出含笔记的 PDF',pdfSummary,exportAnnotatedPdf]]:[]),
      ['导出全部阅读笔记','Markdown · 批注、书签和本篇全部会话',()=>exportNotes()],
      ...(state.thread?[['导出当前会话','Markdown · 本会话的提问、回答与页码',()=>exportNotes(state.thread)]]:[]),
      ['另存论文原件',formats[state.doc.kind]+' · 与导入文件完全相同，不含后来添加的阅读笔记',async()=>{
        const {doc,bytes}=state;
        download(doc.filename,await originalBlob(doc,bytes));
        closeModal();
      }],
      ['备份本篇论文','包含原件，可恢复批注、问答和进度',exportBackup]
    ]) {
      const b=action('',async()=>{b.disabled=true;try{await fn(b);}finally{b.disabled=false;}},
        fn===exportAnnotatedPdf?'primary export-option':'secondary export-option');
      b.append(el('strong','',name),el('small','',detail)); box.append(b);
    }
    modal('导出阅读资产',box);
  }
  async function restoreBackup(file) {
    if(!file) return;
    const headerSize=backupSignature.length+17;
    const header=await file.slice(0,headerSize).text();
    const binary=header.startsWith(backupSignature);
    let backup, payloadOffset;
    if (binary) {
      const lengthField=header.slice(backupSignature.length);
      const manifestSize=Number.parseInt(lengthField,16);
      payloadOffset=headerSize+manifestSize;
      if (!/^[0-9a-f]{16}\n$/.test(lengthField) || !Number.isSafeInteger(payloadOffset) || payloadOffset>=file.size)
        throw new Error('备份文件头无效或文件不完整。');
      backup=JSON.parse(await file.slice(headerSize,payloadOffset).text());
    } else {
      if(file.size>270*1024*1024) throw new Error('JSON 备份超过可恢复的大小。请选择原先导出的 .reader.backup 或 .reader.json 文件。');
      backup=JSON.parse(await file.text());
    }
    if(backup?.format!=='paper-reader-backup'||backup.version!==1||!backup.document?.id)
      throw new Error('请选择包含原件的阅读器备份。');
    const original=backup.document, b64=backup.file?.base64;
    if(!Number.isSafeInteger(original.size)||original.size<1 || (binary
      ? file.size-payloadOffset!==original.size
      : typeof b64!=='string'||b64.length!==4*Math.ceil(original.size/3)))
      throw new Error('备份原件长度无效。');
    const {token}=await rpc('beginImport',{filename:original.filename,title:original.title,size:original.size});
    let restored;
    try {
      for(let pos=0;pos<original.size;pos+=chunkSize) {
        const base64=binary
          ? asBase64(new Uint8Array(await file.slice(payloadOffset+pos,payloadOffset+Math.min(original.size,pos+chunkSize)).arrayBuffer()))
          : b64.slice(pos*4/3,(pos+chunkSize)*4/3);
        await rpc('importChunk',{token,offset:pos,base64});
      }
      delete backup.file;
      await window.paperMarkdownFigures.stageBackup(backup,rpc);
      restored=await rpc('finishImport',{token,expectedId:original.id,backup});
    } catch(error) {
      await rpc('abortImport',{token}).catch(()=>{});
      throw error;
    }
    await openDocument(restored); toast('已恢复论文和阅读记录。');
  }
  function manageDocument() {
    const doc=state.doc, box=el('form'), input=el('input'), label=el('label','field-label','在书库中显示的名称');
    input.id='new-title'; input.value=doc.title; input.required=true; input.maxLength=512; label.htmlFor=input.id;
    const save=el('button','primary small','保存名称'), line=el('div','row');
    line.append(input,save); box.append(label,line);
    box.onsubmit=async event=>{
      event.preventDefault(); save.disabled=true;
      try { await rpc('renameDoc',{id:doc.id,title:input.value.trim()}); await refreshDoc(doc.id); $('paper-title').textContent=$('paper-title').title=state.doc.title; closeModal(); }
      catch(err) {toast(errorMessage(err));} finally {save.disabled=false;}
    };
    const actions=el('div','dialog-actions');
    const thread=currentThread();
    if(thread) actions.append(action('删除当前会话',()=>{
      const confirm=el('div','dialog-actions');
      confirm.append(action('取消',closeModal),action('删除会话',async()=>{
        await rpc('deleteThread',{id:doc.id,threadId:thread.id}); state.drafts.delete(doc.id+'/'+thread.id);
        state.thread=null; restoreDraft(); await refreshDoc(doc.id); closeModal();
      },'primary'));
      modal('删除当前会话？',el('p','','将移除“'+thread.title+'”中的 '+thread.turns.length+' 轮对话。已收藏到笔记的问答会保留。'),confirm);
    }));
    actions.append(action('从书库移除论文',()=>{
      const confirm=el('div','dialog-actions');
      confirm.append(action('取消',closeModal),action('移除论文和阅读记录',async()=>{
        await flushProgress(); await rpc('deleteDoc',{id:doc.id});
        closeModal(); await showLibrary(); toast('已从书库移除。');
      },'primary'));
      modal('从书库移除这篇论文？',el('p','','将移除书库里的“'+doc.title+'”、本篇批注和会话。电脑上导入前的文件会保留。需要留存时可先导出备份。'),confirm);
    }));
    if(state.pending.has(doc.id)) for(const b of actions.children) b.disabled=true;
    box.append(actions); modal('管理论文',box);
  }
  function paintReadingMode() {
    const continuous=!!state.viewer?.continuous;
    pressed('mode-scroll',continuous);pressed('mode-single',!continuous);
  }
  async function chooseReadingMode(continuous) {
    const viewer=state.viewer;
    if(!state.ready||!viewer?.setContinuous)return;
    if(document.querySelector('.pr-ink-controls:not([hidden]),.pr-textbox-controls:not([hidden])')){
      toast('请先保存或取消正在编辑的批注。');return;
    }
    $('mode-scroll').disabled=$('mode-single').disabled=true;
    try {
      await viewer.setContinuous(continuous);
      if(viewer!==state.viewer)return;
      if(!!viewer.continuous!==continuous){toast('这篇文档目前只支持单页浏览。');return;}
      await rpc('setPrefs',{prefs:{continuous}});
      state.prefs.continuous=continuous;
    } finally {
      paintReadingMode();
      $('mode-scroll').disabled=$('mode-single').disabled=false;
    }
  }
  function bind() {
    lessons.init();
    click('lesson-launch',()=>lessons.ask());
    click('tab-lessons',showLessons);
    const showStorage=()=>window.paperStorage.open({$,el,rpc,modal,toast,flushProgress,state});
    click('library-storage',showStorage);click('reader-storage',showStorage);
    click('reading-summary',()=>window.paperSummary.open({doc:state.doc,$,el,action,rpc,modal,closeModal,
      download,toast,locate,currentId:()=>state.doc?.id,draft:text=>noteLinks.draft(text,'agent')}));
    click('ask-notes',noteLinks.choose);
    click('mode-scroll',()=>chooseReadingMode(true));
    click('mode-single',()=>chooseReadingMode(false));
    updateReadingLayout();
    click('toggle-tools',workspaceUI.toggleFocus);
    click('toggle-notebook',workspaceUI.toggleSidebar);
    click('toggle-fullscreen',toggleReadingFullscreen);
    for (const [id,step] of [['compact-prev',-1],['compact-next',1]]) {
      click(id,()=>state.viewer?.goTo(state.viewer.context().page+step));
    }
    window.addEventListener('paper-reader:fullscreen-ended',leaveReadingLayout);
    window.addEventListener('paper-reader:manual-translation',wrap(event=>editManualTranslation(event.detail)));
    window.addEventListener('paper-reader:translation-saved',({detail})=>{
      const {docId,asset}=detail;
      assetHistory.translation(detail);
      if (state.doc?.id!==docId || noteIndex(state.doc.assets).byId.has(asset.id)) return;
      state.doc.assets=[...state.doc.assets,asset];
      state.viewer?.setMarks(state.doc.assets);
      renderNotes();
      toast('翻译已保存到第 '+asset.page+' 页。');
    });
    window.addEventListener('keydown',event=>{
      if (event.key==='Escape' && layout.mode!=='normal' && !event.defaultPrevented && !document.querySelector('dialog[open]')) {
        event.preventDefault();
        void wrap(toggleReadingFullscreen)();
      }
    });
    click('back-dsh',async()=>{await flushProgress();await window.paperReader.back();});
    click('close-dialog',closeModal); click('to-library',showLibrary);
    click('hero-action',libraryView.resume);
    click('hero-extra',()=>state.docs.length?$('import-file').click():chooseImport(new File([example],'论文精读操作示例.md',{type:'text/markdown'}),true));
    $('import-file').onchange=wrap(e=>{const f=e.target.files[0];e.target.value='';return chooseImport(f);});
    $('restore-file').onchange=wrap(e=>{const f=e.target.files[0];e.target.value='';return restoreBackup(f);});
    click('restore',()=>$('restore-file').click());
    click('wordbook-settings',showWordbookSettings);
    click('shelf-docs',()=>changeShelf('docs')); click('shelf-assets',()=>changeShelf('assets'));
    click('shelf-words',()=>changeShelf('words'));
    $('library-query').oninput=()=>{state.shelfTicket++;state.assetPage=0;clearTimeout(state.searchTimer);state.searchTimer=setTimeout(wrap(renderShelf),150);};
    click('tab-notes',()=>setPane('notes')); click('tab-chat',()=>setPane('chat'));
    click('tab-words',()=>setPane('words'));
    click('words-settings',showWordbookSettings);
    click('asset-page-only',()=>{
      onlyThisPage=!onlyThisPage;
      pressed('asset-page-only',onlyThisPage);
      notesPage=0;renderNotes();
    });
    $('asset-query').oninput=()=>{
      clearTimeout(notesSearchTimer);
      notesSearchTimer=setTimeout(()=>{notesPage=0;renderNotes();},120);
    };
    click('mode-agent',()=>setAskMode('agent')); click('mode-quick',()=>setAskMode('quick'));
    $('agent-form').onsubmit=e=>{e.preventDefault();void askAgent();};
    $('agent-question').onkeydown=e=>{if(e.key==='Enter' && !e.isComposing && (e.ctrlKey||e.metaKey)) {e.preventDefault();$('agent-form').requestSubmit();}};
    click('new-note',()=>editAsset({type:'note',page:state.viewer?.context().page||1}));
    click('new-bookmark',()=>saveBookmark(state.viewer?.context().page||1));
    click('note-groups',openGroupManager);click('shelf-groups',openGroupManager);
    for (const [value,name] of Object.entries(markStyles)) $('asset-style-filter').append(new Option(name,value));
    $('asset-filter').onchange=$('asset-tag-filter').onchange=()=>{notesPage=0;renderNotes();}; click('export-menu',exportsMenu); click('manage-doc',manageDocument);
    click('new-thread',()=>{rememberDraft();state.thread=null;restoreDraft();$('ask-status').textContent='';renderChat();focusChat();});
    $('threads').onchange=()=>{rememberDraft();state.thread=$('threads').value||null;restoreDraft();$('ask-status').textContent='';renderChat();};
    click('clear-selection',()=>{state.selection=null;renderSelection();rememberDraft();});
    click('choose-image-model',chooseImageModel);
    click('preview',preview); click('save-prefs',async()=>{state.prefs=await rpc('setPrefs',{prefs:selectedOptions()}); toast('已保存为默认发送选项。');});
    $('ask-form').onsubmit=e=>{e.preventDefault();wrap(()=>ask())();};
    $('ask-text').onkeydown=e=>{if(e.key==='Enter' && !e.isComposing && (e.ctrlKey||e.metaKey)) {e.preventDefault();$('ask-form').requestSubmit();}};
    window.addEventListener('pagehide',()=>{void flushProgress();});
  }
  async function loadShelf() {
    const result=showLibrary(), ticket=state.epoch;
    try {await result;}
    catch(e) {
      if(state.epoch!==ticket) return;
      $('hero-title').textContent='书库暂时无法读取'; $('hero-detail').textContent=errorMessage(e);
      $('shelf-list').replaceChildren(action('重新加载书库',loadShelf,'secondary'));
    }
  }
  async function applyLaunch(ticket) {
    const initial=await window.paperReader.ready;
    // Earlier panel clients only passed a MessagePort. Their navigation method
    // is optional, including when an older desktop routes it to the host.
    const launch=initial ?? await rpc('launch').catch(()=>null);
    if(launch?.docId && state.epoch===ticket) {
      try {
        if (launch.annotation) await editManualTranslation(launch);
        else await openDocument(launch.docId,undefined,launch);
      }
      catch(e) {await loadShelf(); toast('未能打开这篇论文。'+errorMessage(e));}
    }
  }
  const prefsReady=rpc('getPrefs').then(prefs=>{
    state.prefs=prefs||{};libraryView.setView(state.prefs.shelfView);workspaceUI.restore(state.prefs);paintOptions();
  }).catch(()=>{});
  applyGroups(groups);
  const groupsReady=rpc('getGroups').then(applyGroups).catch(()=>{});
  bind(); paintOptions();
  void loadShelf();
  void applyLaunch(state.epoch).catch(()=>{});
})();
