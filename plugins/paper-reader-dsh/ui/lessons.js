(() => {
  'use strict';
  const date=value=>new Date(value).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
  const busy=task=>task.state==='queued' || task.state==='running';
  const labels={queued:'等待生成',running:'正在生成',done:'生成完成',failed:'生成失败',cancelled:'已取消'};
  const paths={
    edit:'m15 5 4 4M4 20l5-1L21 7l-4-4L5 15z',back:'m15 6-6 6 6 6',
    more:'M5 12h.1m6.9 0h.1M19 12h.1',
    folder:'M2 6a2 2 0 0 1 2-2h6l2 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6M2 10h20',
    globe:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M3 12h18M12 3q-8 9 0 18 8-9 0-18',
    settings:'M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
    jobs:'M3 5h18M3 12h9M3 19h6m12-3a4 4 0 1 1-8 0 4 4 0 1 1 8 0m-4-2v2l1 1',
    expand:'M9 4H4v5m11-5h5v5M9 20H4v-5m11 5h5v-5',
    shrink:'M4 9h5V4m11 5h-5V4M4 15h5v5m11-5h-5v5',
    spark:'m10 4 2.5 6L19 13l-6.5 2.5L10 22l-2.5-6.5L1 13l6.5-3ZM19 2v6m-3-3h6',
    star:'m12 2.5 3 6 6.5.8-4.8 4.8 1.2 6.7-5.9-3.1-5.9 3.1 1.2-6.7-4.8-4.8L9 8.5Z'
  };
  window.createLessons=({$,el,rpc,toast,modal,closeModal,state,goPage,showLessons,openDocument})=>{
    const pane=$('lessons-pane'),notebook=$('reader-notebook'),dialog=$('sheet-modal');
    let current=null,preview=null,viewId=0,jobs=[],timer,jobTicket=0,taskList;
    const positions=new Map(),home=el('div','lesson-home'),queue=el('div','lesson-queue'),list=el('div','lesson-list');
    const active=()=>current && current.id===state.doc?.id;
    const live=box=>dialog.open && box?.isConnected;
    const layout=()=>window.dispatchEvent(new Event('paper-reader:lesson-layout'));
    function icon(key) {
      const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
      svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
      const path=document.createElementNS(svg.namespaceURI,'path');
      path.setAttribute('d',paths[key]);svg.append(path);return svg;
    }
    function feedback(error) {
      const text=error?.message || String(error);
      const n=dialog.open && dialog.querySelector('.lesson-feedback');
      if(!n)return toast(text);
      n.textContent=text;n.classList.add('is-error');
      n.scrollIntoView({block:'nearest'});
    }
    function button(label,fn,cls='quiet small',id) {
      const b=el('button',cls,label);
      b.type='button';
      if(id)b.id=id;
      b.onclick=async()=>{
        b.disabled=true;
        try {await fn();}
        catch(e){feedback(e);}
        finally {b.disabled=false;}
      };
      return b;
    }
    function iconButton(key,label,fn,id) {
      const b=button('',fn,'quiet lesson-icon',id);
      b.title=label;b.setAttribute('aria-label',label);b.append(icon(key));
      return b;
    }
    function sheet(title,content) {
      const box=el('div','lesson-sheet'),status=el('p','lesson-feedback');
      status.setAttribute('role','status');
      box.append(content,status);
      modal(title,box);dialog.scrollTop=0;
      return status;
    }
    function frameFor(html,id) {
      const frame=el('iframe','lesson-frame');
      frame.id=id;
      frame.title=id==='lesson-preview'?'交互式 HTML 讲解':'模板参考预览';
      frame.setAttribute('sandbox','allow-scripts');
      frame.referrerPolicy='no-referrer';
      let loaded=false;
      frame.addEventListener('load',()=>{
        if(!frame.isConnected)return;
        // Never follow a navigation requested by generated or imported content.
        if(loaded) {
          if(frame===preview?.frame)closePreview();
          frame.remove();feedback('已阻止讲解预览导航到其他页面。');
          return;
        }
        loaded=true;
        if(preview?.frame===frame && positions.has(preview.key))
          frame.contentWindow.postMessage({type:'lesson-restore',y:positions.get(preview.key)},'*');
      });
      frame.srcdoc=html;
      return frame;
    }
    const forms=window.createLessonDialogs({el,rpc,toast,closeModal,state,sheet,live,feedback,button,icon,
      frameFor,readInfo,started,currentId:()=>state.doc?.id});
    const homeJobs=iconButton('jobs','讲解任务',showTasks,'library-lesson-jobs');
    const headerJobs=iconButton('jobs','讲解任务',showTasks,'reader-lesson-jobs');
    const sidebarJobs=button('任务',showTasks,'quiet small','lesson-jobs');
    const trash=button('回收站',toggleTrash,'quiet small','lesson-trash');
    const add=button('新建讲解',()=>ask(),'primary small','lesson-new');
    const settings=iconButton('settings','讲解设置',()=>forms.settings(),'lesson-settings');
    const folder=iconButton('folder','打开本篇讲解目录',()=>rpc('lessonOpen',{docId:current.id}),'lesson-open-folder');
    function init() {
      const commands=el('div','lesson-row lesson-tools'),footer=el('div','lesson-row lesson-footer');
      add.prepend(icon('spark'));
      commands.append(add,sidebarJobs,settings);
      footer.append(folder,button('模板',()=>forms.templates(),'quiet small','lesson-templates'),trash);
      home.append(commands,queue,list,footer);pane.append(home);
      homeJobs.hidden=headerJobs.hidden=true;
      $('library-controls').prepend(homeJobs);
      $('lesson-launch').after(headerJobs);
      window.addEventListener('message',onMessage);
      dialog.addEventListener('close',()=>{
        // Closing a native dialog hides its children but does not stop scripts.
        if(!dialog.open)dialog.querySelector('.lesson-sheet')?.remove();
      });
      window.addEventListener('keydown',e=>{
        if(e.key==='Escape' && pane.classList.contains('lesson-full') && !dialog.open && !pane.hidden) {
          e.preventDefault();e.stopPropagation();toggleFull(false);
        }
      },true);
      window.addEventListener('focus',()=>{if(!timer)void poll();});
      window.addEventListener('pagehide',()=>clearTimeout(timer));
      void poll();
    }
    function leave() {
      closePreview();
      current=null;queue.replaceChildren();list.replaceChildren();
      add.hidden=false;folder.parentElement.hidden=true;
    }
    function refresh() {
      if(active())return;
      leave();
      if(state.doc)current={id:state.doc.id,trash:false};
    }
    async function readInfo(force=false) {
      if(!active())refresh();
      if(!current)throw new Error('请先打开文献。');
      const doc=current;
      if(!force && doc.info)return doc.info;
      const request=doc.request??=rpc('lessonInfo',{docId:doc.id}).finally(()=>{doc.request=null;});
      const data=await request;
      if(doc!==current || !active())throw new Error('文献已切换，请重新打开讲解。');
      doc.info=data;
      if(preview?.doc===doc) {
        const fresh=data.items.find(i=>i.id===preview.item.id && !i.trashed);
        if(!fresh)closePreview();
        else {
          preview.item=fresh;
          preview.heading.textContent=preview.heading.title=fresh.title;
          preview.badge.hidden=fresh.versions<2;
        }
      }
      renderList();return data;
    }
    async function activate() {
      if(!active())refresh();
      if(!current)return;
      const doc=current;
      renderQueue();
      if(!doc.info)list.replaceChildren(el('p','empty','正在读取讲解…'));
      try {await readInfo(true);}
      catch(e){if(doc===current)list.replaceChildren(el('p','empty',e.message),button('重试',activate));}
    }
    async function ask(selection) {
      if(!state.ready || !state.doc)return toast('请等待原文载入。');
      if(!active())refresh();
      await forms.ask(selection);
    }

    // Poll while there is work. Retain the reader's current document and scroll
    // position on completion, including when a task finishes for another paper.
    async function poll() {
      clearTimeout(timer);timer=null;
      const ticket=++jobTicket;
      try {
        const data=await rpc('lessonJobs');
        if(ticket!==jobTicket)return;
        const before=new Set(jobs.filter(busy).map(job=>job.id));
        if(data.length===jobs.length && data.every((t,i)=>t.id===jobs[i].id &&
          t.state===jobs[i].state && t.stage===jobs[i].stage))return;
        jobs=data;renderTasks();
        for(const task of data.filter(t=>before.has(t.id) && !busy(t))) {
          if(task.state==='done' && active() && current.id===task.docId)
            readInfo(true).catch(error=>toast(error.message));
          if(['done','failed'].includes(task.state)) {
            toast('《'+task.docTitle.slice(0,40)+'》讲解'+labels[task.state]);
            $('toast').append(button(task.state==='done'?'查看':'任务',()=>task.state==='done'?openTask(task):showTasks()));
          }
        }
      } catch(error) {
        if(live(taskList))feedback(error);
      } finally {
        if(ticket===jobTicket && (jobs.some(busy)||live(taskList)))timer=setTimeout(poll,1300);
      }
    }
    function started(task) {
      if(task?.id)jobs=[task,...jobs.filter(t=>t.id!==task.id)];
      renderTasks();void poll();
      toast('已加入讲解任务，可以继续阅读。');
      $('toast').append(button('查看任务',showTasks));
    }
    async function openTask(task) {
      if(dialog.open)closeModal();
      if(task.docId!==state.doc?.id)await openDocument(task.docId);
      if(task.docId!==state.doc?.id)return;
      const data=await readInfo(true),item=data.items.find(row=>row.id===task.itemId&&!row.trashed);
      if(!item)throw new Error(data.error || '找不到这份讲解，请检查回收站和讲解目录。');
      await view(item);
    }
    function jobRow(task,compact=false) {
      const row=el('div','lesson-job'),title=el('strong','',compact?task.question:task.docTitle);
      const meta=el('div','lesson-row lesson-meta'),text=task.error || task.stage || labels[task.state];
      const status=el('span',task.state==='failed'?'is-error':'',text);
      if(busy(task))status.prepend(el('span','lesson-spinner'));
      row.append(title);
      if(!compact)row.append(el('p','',task.question));
      meta.append(status);
      if(busy(task))meta.append(button('取消',async()=>{await rpc('lessonCancel',{id:task.id});await poll();}));
      else if(task.state==='done')meta.append(button('打开',()=>openTask(task)));
      else meta.append(button('重试',async()=>started(await rpc('lessonRetry',{id:task.id}))));
      row.append(meta);return row;
    }
    function renderQueue() {
      queue.replaceChildren(...jobs.filter(t=>busy(t)&&t.docId===current?.id).map(t=>jobRow(t,true)));
    }
    function renderTasks() {
      const n=jobs.filter(busy).length;
      const resized=headerJobs.hidden===Boolean(n);
      for(const b of [homeJobs,headerJobs]) {
        b.hidden=b===headerJobs?!n:!jobs.length;
        b.title=n?'讲解任务 · '+n+' 项处理中':'讲解任务';
        b.replaceChildren(n?el('span','lesson-spinner'):icon('jobs'));
        if(n)b.append(el('span','',n));
      }
      $('lesson-launch').classList.toggle('lesson-busy',n>0);
      sidebarJobs.textContent=n?'任务 '+n:'任务';
      renderQueue();
      if(live(taskList))taskList.replaceChildren(...(jobs.length?jobs.map(t=>jobRow(t)):[el('p','empty','暂时没有讲解任务。')]));
      if(resized)layout();
    }
    function showTasks() {
      taskList=el('div','lesson-tasks');sheet('讲解任务',taskList);
      renderTasks();void poll();
    }
    function toggleTrash() {
      current.trash=!current.trash;
      renderList();
    }
    function renderList() {
      const info=current.info,inTrash=current.trash;
      add.hidden=inTrash || Boolean(info.error);trash.textContent=inTrash?'返回讲解':'回收站';
      folder.parentElement.hidden=Boolean(info.error);
      if(info.error) {
        list.replaceChildren(el('p','lesson-error',info.error),button('更改讲解目录',()=>forms.settings(),'secondary small'));
        return;
      }
      const items=info.items.filter(entry=>Boolean(entry.trashed)===inTrash);
      folder.title='打开本篇讲解目录\n'+info.directory;
      list.replaceChildren();
      if(inTrash)list.append(el('h3','','回收站'));
      if(!items.length) {
        const empty=el('section','lesson-empty');
        empty.append(icon(inTrash?'folder':'spark'),el('strong','',inTrash?'回收站是空的':'把难点变成互动讲解'),
          el('p','meta',inTrash?'这里收纳本篇移除的讲解。':'选中原文或从当前页提问，生成可交互的 HTML。每篇文献的讲解单独保存。'));
        if(!inTrash)empty.append(button('预览模型复现示例',()=>forms.preview('model'),'quiet small','lesson-demo'));
        list.append(empty);return;
      }
      for(const item of items) {
        const template=info.templates.find(t=>t.id===item.template)?.name;
        const row=el('article','lesson-item'),line=el('div','lesson-row');
        const title=button(item.title,()=>view(item),'lesson-open');
        if(item.favorite)title.prepend(icon('star'));
        if(inTrash)line.append(el('strong','',item.title),button('恢复',()=>edit(item,'restore')),
          button('彻底删除',()=>confirmPurge(item),'quiet small is-danger'));
        else {
          line.append(title,iconButton('more','管理讲解',()=>manage(item)));
          line.lastElementChild.classList.add('lesson-more');
        }
        row.append(line,el('p','lesson-description',item.question),
          el('p','meta',['第 '+item.page+' 页',template,item.versions>1?'v'+item.versions:'',date(item.createdAt)].filter(Boolean).join(' · ')));
        list.append(row);
      }
    }
    function confirmPurge(item) {
      const box=el('div'),footer=el('div','dialog-actions');
      footer.append(button('取消',closeModal),button('确认彻底删除',()=>edit(item,'purge'),'secondary small is-danger','lesson-purge'));
      box.append(el('p','','《'+item.title+'》的 HTML 文件和全部历史版本都将被永久删除。此操作无法撤销。'),footer);
      sheet('彻底删除讲解',box);
    }
    async function edit(item,action,title) {
      const doc=current;
      await rpc('lessonEdit',{docId:doc.id,id:item.id,action,title});
      if(doc!==current)return;
      if(dialog.open)closeModal();
      if(action==='trash' && preview?.item.id===item.id)closePreview();
      await readInfo(true);
      if(action==='trash')toast('已移入本篇讲解回收站。');
      if(action==='restore')toast('讲解已恢复。');
      if(action==='purge')toast('讲解已彻底删除。');
    }
    function manage(item) {
      const box=el('div','lesson-manage');
      const name=el('input');name.id='lesson-name';name.maxLength=160;name.value=item.title;
      name.setAttribute('aria-label','讲解标题');
      const editLine=el('div','lesson-row');
      editLine.append(name,button('重命名',()=>edit(item,'rename',name.value.trim()),'secondary small'));
      box.append(editLine,el('p','meta',['第 '+item.page+' 页',item.model,date(item.createdAt)].filter(Boolean).join(' · ')),
        el('blockquote','',item.question));
      if(item.versions>1) {
        const line=el('div','lesson-row'),select=el('select');
        select.setAttribute('aria-label','历史版本');
        for(let version=item.versions;version>0;version--)
          select.add(new Option('版本 '+version+(version===item.versions?'（当前）':''),version));
        line.append(select,button('查看版本',()=>view(item,Number(select.value)),'secondary small'));
        box.append(line);
      }
      const actions=el('div','lesson-row lesson-manage-actions');
      actions.append(button(item.favorite?'取消收藏':'收藏讲解',()=>edit(item,'favorite')),
        button('收藏为模板',()=>forms.saveTemplate(item)),button('浏览器打开',()=>external(item)),
        button('继续修改',()=>forms.ask(null,item)),button('移到回收站',()=>edit(item,'trash'),'quiet small is-danger','lesson-remove'));
      box.append(actions);sheet('管理讲解',box);
    }
    function external(item,version) {
      const docId=current.id,box=el('div','lesson-external');
      box.append(el('strong','',item.title),el('p','','浏览器将打开本地 HTML。页面包含可执行脚本，离开阅读器后不再受内嵌沙箱保护。请只打开你信任的内容。'),
        button('确认在浏览器打开',async()=>{
          await rpc('lessonOpen',{docId,id:item.id,version});
          if(live(box))closeModal();
        },'primary small','lesson-confirm-open'));
      sheet('在浏览器打开讲解',box);
    }

    function closePreview() {
      ++viewId;
      if(!preview)return;
      preview=null;
      pane.classList.remove('lesson-viewing','lesson-full');
      pane.replaceChildren(home);layout();
    }
    function toggleFull(yes) {
      if(!preview)return;
      pane.classList.toggle('lesson-full',yes);
      const b=preview.expand;
      b.replaceChildren(icon(yes?'shrink':'expand'));
      b.title=yes?'退出讲解全屏':'全屏讲解';
      b.setAttribute('aria-label',b.title);b.setAttribute('aria-pressed',String(yes));
    }
    async function view(item,version) {
      const ticket=++viewId,doc=current;
      const result=await rpc('lessonRead',{docId:doc.id,id:item.id,version});
      if(ticket!==viewId || doc!==current)return;
      if(dialog.open)closeModal();
      const frame=frameFor(result.html,'lesson-preview'),header=el('div','lesson-bar');
      const expand=iconButton('expand','全屏讲解',()=>toggleFull(!pane.classList.contains('lesson-full')),'lesson-fullscreen');
      const jumpBack=button('',async()=>{
        await goPage(preview.returnPage);
        jumpBack.hidden=true;
      },'quiet small','lesson-return');
      jumpBack.hidden=true;
      const heading=el('strong','',item.title);
      heading.title=item.title;
      const back=iconButton('back','返回讲解列表',closePreview,'lesson-back');
      const badge=el('span','meta','v'+(version||item.versions));
      badge.hidden=item.versions<2;
      header.append(back,heading,badge);
      header.append(iconButton('edit','继续修改',()=>forms.ask(null,preview.item),'lesson-refine'),
        iconButton('globe','浏览器打开',()=>external(item,version||item.versions),'lesson-external'),
        expand,iconButton('more','管理讲解',()=>manage(preview.item)));
      preview={item,heading,badge,expand,jumpBack,frame,doc,key:doc.id+'/'+item.id+'/'+(version||item.versions)};
      pane.classList.add('lesson-viewing');
      pane.replaceChildren(header,jumpBack,frame);
      showLessons();layout();notebook.scrollTop=0;back.focus({preventScroll:true});
    }
    function onMessage(event) {
      const here=preview;
      if(!here || event.source!==here.frame.contentWindow || !event.data || here.doc!==current)return;
      const {type,page,y}=event.data;
      if(type==='lesson-position' && Number.isFinite(y) && y>=0 && y<1e8) {
        positions.set(here.key,y);return;
      }
      if(dialog.open || pane.hidden || notebook.hidden || !state.ready)return;
      if(type==='lesson-escape'){toggleFull(false);return;}
      if(type!=='lesson-page' || !Number.isSafeInteger(page) || page<1 || page>state.viewer.pageCount)return;
      const origin=state.viewer.context().page;
      toggleFull(false);
      if(page!==origin) {
        if(here.jumpBack.hidden)here.returnPage=origin;
        here.jumpBack.textContent='返回原阅读页 · 第 '+here.returnPage+' 页';
        here.jumpBack.hidden=here.returnPage===page;
      } else if(!matchMedia('(max-width:720px)').matches)return;
      Promise.resolve(goPage(page)).catch(feedback);
    }
    return {init,activate,refresh,leave,ask};
  };
})();
