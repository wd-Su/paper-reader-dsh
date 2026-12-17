(() => {
  'use strict';
  function pagesFrom(value,total) {
    if(!value.trim())return;
    const pages=new Set();
    for(const part of value.trim().replace(/\s*[-–—]\s*/g,'-').split(/[,，、\s]+/)) {
      const match=part.match(/^(\d+)(?:-(\d+))?$/);
      if(!match)throw new Error('页码示例为 3-5, 8，请检查分隔符。');
      const start=Number(match[1]),end=Number(match[2]||match[1]);
      if(start<1 || end<start || end>total)throw new Error('请填写第 1 至 '+total+' 页内的页码。');
      if(end-start>=8)throw new Error('最多可参考 8 页。');
      for(let page=start;page<=end;page++)pages.add(page);
      if(pages.size>8)throw new Error('最多可参考 8 页。');
    }
    return [...pages];
  }
  const route=cfg=>cfg.mode==='dsh'?cfg.provider+' / '+cfg.model:'跟随 DSH 当前模型';
  const permissions=new Map([
    ['read-only',['只读','可读取允许访问的文件，写入需要审批。讲解由阅读器保存。']],
    ['workspace-write',['工作区写入','可读取文件并写入工作区和临时目录，扩大权限需要审批。']],
    ['danger-full-access',['完全访问','智能体可在工作区外读写文件并运行命令，无需逐次审批。']],
    ['auto',['自动审查','允许自动审查工具操作，部分操作可能不会询问你。']]
  ]);
  const permissionName=(id,fallback)=>permissions.get(id)?.[0] || fallback || id;
  const levels=new Map([['minimal','最低'],['low','低'],['medium','中'],['high','高'],
    ['xhigh','极高'],['max','最高'],['none','关闭']]);
  const effortName=(id,name)=>levels.get(id) || name || id;

  window.createLessonDialogs=({el,rpc,toast,closeModal,state,sheet,live,feedback,button,icon,
      frameFor,readInfo,started,currentId})=>{
    const drafts=new Map();
    function row(...children) {
      const box=el('div','lesson-row');box.append(...children);return box;
    }
    function field(box,title,input) {
      const label=el('label','field-label',title);label.htmlFor=input.id;
      box.append(label,input);
    }
    function control(id,tag='input',value='') {
      const node=el(tag);node.id='lesson-'+id;
      if(tag==='input' || tag==='textarea')node.value=value||'';
      return node;
    }
    function check(id,text) {
      const input=control(id);input.type='checkbox';
      const label=el('label','lesson-check',text);label.prepend(input);
      return {input,label};
    }
    function actions(...nodes) {
      const box=el('div','dialog-actions');box.append(...nodes);return box;
    }
    function submitOnEnter(text,submit) {
      text.onkeydown=e=>{
        if(e.key==='Enter' && !e.isComposing && (e.ctrlKey||e.metaKey)) {
          e.preventDefault();submit.click();
        }
      };
    }
    function success(node,message) {
      node.classList.remove('is-error');node.textContent=message;
    }

    async function ask(selection,item) {
      const info=await readInfo(true),docId=currentId(),doc=state.doc;
      if(info.error || info.settings.needsSetup)return settings(()=>ask(selection,item));
      const key=docId+'/'+(item?.id||'new');
      const old=drafts.get(key);
      const selected=selection?.text || selection?.quote;
      const page=selection?.page || item?.page || state.viewer.context().page;
      const chosen=old?.template || item?.template || 'none';
      const data={template:chosen,question:old?.question || '',pages:old?.pages ?? item?.pages?.join(', ') ?? '',
        selection:String(selected||'').slice(0,8000),page,includeHtml:old?.includeHtml ?? false};
      drafts.set(key,data);
      const box=el('div','lesson-compose');
      const paper=el('div','lesson-source'),title=el('strong','',doc.title);
      paper.append(title,el('span','', '第 '+page+' 页'));
      box.append(paper);
      if(item)box.append(el('p','lesson-context','基于《'+item.title+'》的最新版本继续修改，旧版会保留。'));
      if(data.selection) {
        const excerpt=el('blockquote','lesson-excerpt',data.selection);
        excerpt.prepend(button('移除选文',()=>{data.selection='';excerpt.remove();},'quiet small'));
        box.append(excerpt);
        if(selected.length>8000)excerpt.append(el('small','','（选文最多取前 8000 字符）'));
      }
      const question=control('question','textarea',data.question);
      question.rows=4;question.maxLength=3200;
      question.placeholder=item?'想修改哪一步？例如增加实际输入样本，保留其余交互。':
        '例如，输入的张量形状如何变化？用一个小样本逐步演示，并给出最小代码。';
      field(box,item?'修改要求':'想看懂什么？',question);
      const template=control('template','select');
      const inspect=button('预览模板',()=>preview(template.value,back),'secondary small','lesson-template-preview');
      const newTemplate=button('新建模板',()=>saveTemplate(null,back),'quiet small');
      const tplRow=row(template,inspect,newTemplate);
      box.append(el('label','field-label','参考模板'),tplRow);tplRow.previousElementSibling.htmlFor=template.id;
      const include=check('include-html','附上 HTML 参考（最多 40,000 字符）');
      const hint=el('p','meta');
      box.append(include.label,hint);
      function paintTemplates(info) {
        template.replaceChildren(...info.templates.map(t=>new Option(t.name,t.id)));
        template.value=info.templates.some(t=>t.id===data.template)?data.template:'none';
        include.input.checked=data.includeHtml;
        function changed() {
          const t=info.templates.find(t=>t.id===template.value);
          data.template=t?.id || 'none';
          include.label.hidden=!t?.hasHtml;
          inspect.hidden=t?.id==='none';
          hint.textContent=t?.id==='none'?'由模型按问题自由设计页面。也可以选择「模型复现」等参考。':
            !t?.prompt && !include.input.checked?'该模板只有 HTML，需要勾选才会发送给模型。':
            '模板仅供参考，智能体可自行选择布局和交互。';
        }
        template.onchange=()=>{
          include.input.checked=data.includeHtml=template.value==='model';
          changed();
        };
        include.input.onchange=()=>{data.includeHtml=include.input.checked;changed();};
        changed();
      }
      paintTemplates(info);
      const scope=control('pages','input',data.pages);
      scope.placeholder='默认当前页及相邻页，也可填写 3-5, 8';
      field(box,'起始参考页（选填，最多 8 页）',scope);
      const model=button('',()=>settings(back),'quiet small','lesson-configure');
      model.prepend(icon('settings'));
      const name=el('span','',route(info.settings));model.append(name);
      model.title='配置后台智能体';model.setAttribute('aria-label',model.title);
      const summary=el('div','lesson-agent-summary'),workspace=el('p','meta'),access=el('strong');
      summary.append(access,workspace);
      function paintAgent(info) {
        const cfg=info.settings,mode=cfg.permissionMode || 'read-only';
        name.textContent=route(cfg);
        access.textContent='后台智能体 · '+permissionName(mode)+' · 思考'+(cfg.thinking?'等级「'+effortName(cfg.thinking)+'」':'跟随模型');
        access.classList.toggle('is-danger',mode==='danger-full-access' || mode==='auto');
        workspace.textContent='工作区　'+(cfg.workspaceDir || '本篇讲解目录');
        workspace.title=cfg.workspaceDir || info.directory;
      }
      paintAgent(info);
      const disclosure=el('p','meta','DSH 智能体会收到问题、题名、参考页文字、选文和模板'+
        (item?'，以及最新版讲解（v'+item.versions+'）':'')+'。它可以继续查阅论文，并按权限使用可用工具读取文件、搜索网页。需要你确认时，点「任务」处理。');
      box.append(summary,disclosure);
      question.oninput=()=>data.question=question.value;
      scope.oninput=()=>data.pages=scope.value;
      const start=button(item?'生成新版本':'后台生成',async()=>{
        if(currentId()!==docId || !state.ready)throw new Error('请返回原文后再提交。');
        const text=question.value.trim();
        if(!text){question.focus();throw new Error('请填写讲解问题。');}
        const pages=pagesFrom(scope.value,state.viewer.pageCount);
        const task=await rpc('lessonStart',{docId,page,question:text,selection:data.selection,
          template:template.value,includeHtml:!include.label.hidden && include.input.checked,
          ...(pages && {pages}),...(item && {fromId:item.id})});
        if(drafts.get(key)===data)drafts.delete(key);
        if(live(box))closeModal();
        started(task);
      },'primary small','lesson-start');
      const bar=actions(model,start);bar.classList.add('lesson-submit');
      box.append(bar);
      submitOnEnter(question,start);
      const heading=item?'继续修改讲解':'新建智能体讲解';
      function show(){sheet(heading,box);question.focus({preventScroll:true});}
      async function back(id) {
        if(currentId()!==docId)return;
        const fresh=await readInfo(true);
        if(id){data.template=id;data.includeHtml=false;}
        paintTemplates(fresh);
        paintAgent(fresh);
        show();
      }
      show();
    }

    async function settings(back) {
      const info=await readInfo(true),saved=info.settings,box=el('div','lesson-settings');
      const warning=el('p','lesson-error',info.error);
      if(info.error)box.append(warning);
      const setup=el('p','lesson-context','讲解已改用 DSH 后台智能体，原独立 API 已停用。请确认工作区、权限和 DSH 模型，保存设置后即可继续提问。');
      if(saved.needsSetup)box.append(setup);
      const pair=(a,first,b,second)=>{
        const line=row(el('div'),el('div'));
        field(line.firstChild,a,first);field(line.lastChild,b,second);box.append(line);
      };
      const workspace=control('workspace-dir','input',saved.workspaceDir);
      workspace.placeholder='留空使用本篇讲解目录';
      const paths=control('workspace-list','select');
      paths.hidden=true;paths.setAttribute('aria-label','从 DSH 工作区选择');
      const label=el('label','field-label','智能体工作区');label.htmlFor=workspace.id;
      box.append(label,row(workspace,paths),el('p','meta','可以直接填写已有目录的绝对路径。仅用于后续讲解，不会切换当前工作区。'));
      function listWorkspaces(workspaces) {
        paths.hidden=!workspaces.length;
        paths.replaceChildren(new Option('选择工作区',''),new Option('本篇讲解目录','paper'));
        for(const [i,w] of workspaces.entries()) {
          const entry=new Option(w.name || w.path,String(i));entry.title=w.path;paths.add(entry);
        }
        paths.onchange=()=>{
          if(paths.value==='paper')workspace.value='';
          else if(paths.value)workspace.value=workspaces[paths.value].path;
          else workspace.focus();
          workspace.title=workspace.value;
        };
        workspace.oninput=()=>{
          const n=workspaces.findIndex(w=>w.path===workspace.value.trim());
          paths.value=n<0?'':String(n);
          workspace.title=workspace.value;
        };
        workspace.oninput();
      }

      const permission=control('permission-mode','select'),hint=el('p','meta');
      const confirm=check('confirm-danger','我确认允许后台智能体使用上述访问权限');
      confirm.label.classList.add('is-danger');
      const savedPreset=saved.permissionMode || 'read-only';
      let presets=[];
      function showPermission() {
        const id=permission.value,entry=presets.find(p=>p.value===id);
        const risk=id==='danger-full-access' || id==='auto' || entry?.sandbox==='danger-full-access';
        hint.textContent=permissions.get(id)?.[1] || entry?.description ||
          (entry?entry.sandbox+' · '+entry.approval:'当前权限不可用，请选择 DSH 支持的权限。');
        hint.classList.toggle('is-danger',risk);
        confirm.label.hidden=!risk;confirm.input.checked=false;
      }
      permission.add(new Option('正在读取 DSH 权限…',savedPreset));
      permission.disabled=true;permission.onchange=showPermission;confirm.label.hidden=true;
      field(box,'工具权限',permission);
      box.append(hint,confirm.label);

      const mode=control('mode','select'),thinking=control('thinking','select');
      mode.add(new Option('跟随 DSH 当前模型','current'));mode.add(new Option('指定 DSH 模型','dsh'));
      mode.value=saved.mode==='dsh'?'dsh':'current';
      pair('智能体模型',mode,'思考等级',thinking);
      const note=el('p','meta','使用 DSH 当前会话或默认模型。'),dsh=el('div');
      const select=control('dsh-model','select'),effortHint=el('p','meta');
      const provider=control('provider','input',saved.provider),model=control('model','input',saved.model);
      provider.placeholder='提供商 ID';model.placeholder='模型 ID';
      for(const field of [provider,model])field.setAttribute('aria-label',field.placeholder);
      field(dsh,'可用模型',select);
      select.add(new Option('正在加载 DSH 模型…',''));
      dsh.append(row(provider,model));box.append(note,dsh,effortHint);
      const chosen=()=>mode.value==='dsh'?{provider:provider.value.trim(),model:model.value.trim()}:{};
      const savedRoute=()=>mode.value===saved.mode && (mode.value==='current' ||
        provider.value.trim()===saved.provider && model.value.trim()===saved.model);
      // Only the selected provider knows its supported reasoning levels. Ignore
      // older replies after a model switch, including changes made by typing.
      let revision=0,delay;
      function loadEfforts(manual=false) {
        clearTimeout(delay);
        const version=++revision,args=chosen(),preferred=savedRoute()?saved.thinking:'';
        thinking.replaceChildren(new Option('跟随模型',''));
        if(preferred)thinking.add(new Option(effortName(preferred),preferred,true,true));
        thinking.disabled=true;effortHint.textContent='';
        dsh.hidden=mode.value!=='dsh';note.hidden=!dsh.hidden;
        if(!dsh.hidden && !(args.provider && args.model))return;
        delay=setTimeout(async()=>{
          try {
            const {efforts,current}=await rpc('lessonEfforts',args);
            if(!live(box) || revision!==version)return;
            const selected=efforts.find(e=>e.id===current);
            thinking.replaceChildren(new Option(selected?'跟随模型（'+effortName(selected.id,selected.name)+'）':'跟随模型',''));
            for(const e of efforts) {
              const option=new Option(effortName(e.id,e.name),e.id);
              if(e.description)option.title=e.description;
              thinking.add(option);
            }
            if(preferred && efforts.some(e=>e.id===preferred))thinking.value=preferred;
            else if(preferred)effortHint.textContent='该模型已不支持上次的思考等级，已改为跟随模型。';
            else if(!efforts.length)effortHint.textContent='当前模型没有可选的思考等级。';
            thinking.disabled=!efforts.length;
          } catch {
            if(!live(box) || revision!==version)return;
            effortHint.textContent='未能读取思考等级，请检查模型或稍后重试。';
            thinking.disabled=!preferred;
          }
        },manual?400:0);
      }
      mode.onchange=()=>loadEfforts();
      provider.oninput=model.oninput=()=>{select.value='';loadEfforts(true);};
      const catalogHint=el('p','lesson-error');catalogHint.hidden=true;box.append(catalogHint);
      async function loadCatalog() {
        try {
          const catalog=await rpc('lessonModels');
          if(!live(box))return;
          const {models,current,workspaces=[]}=catalog;
          if(current)note.textContent='当前使用 '+current.provider+' / '+current.model;
          listWorkspaces(workspaces);
          select.replaceChildren(new Option('手动指定提供商和模型',''));
          for(const [i,t] of models.entries()) {
            select.add(new Option(t.provider+' / '+t.label,String(i)));
            if(t.provider===provider.value && t.model===model.value)select.value=String(i);
          }
          select.onchange=()=>{
            const entry=models[select.value];
            if(entry){provider.value=entry.provider;model.value=entry.model;loadEfforts();}
            else provider.focus();
          };
          presets=catalog.permissions || [];
          if(!presets.length)throw new Error();
          permission.replaceChildren(...presets.map(p=>new Option(permissionName(p.value,p.name),p.value)));
          if(!presets.some(p=>p.value===savedPreset))permission.add(new Option('原权限不可用，请重新选择',savedPreset));
          permission.value=savedPreset;permission.disabled=false;showPermission();
          save.disabled=testButton.disabled=false;
        } catch {
          if(!live(box))return;
          select.replaceChildren(new Option('未能获取列表，请手动填写',''));
          permission.replaceChildren(new Option('DSH 权限暂不可用',''));
          catalogHint.hidden=false;catalogHint.textContent='未取得 DSH 的权限列表，请检查智能体服务。';
          catalogHint.append(button('重新加载',async()=>{
            catalogHint.hidden=true;paths.replaceChildren();await loadCatalog();
          }));
        }
      }
      const root=control('root','input',saved.root),directory=el('p','meta','当前目录　'+info.root);
      root.placeholder='留空使用书库下的 explanations 目录';
      field(box,'讲解根目录',root);
      box.append(directory,el('p','meta','讲解按文献分别保存。切换根目录不会移动旧文件，切回原路径可以继续查看。'));
      const tokens=control('tokens','input',saved.maxTokens),concurrency=control('concurrency','select');
      tokens.type='number';tokens.min=1024;tokens.max=65536;tokens.required=true;
      for(let i=1;i<=3;i++)concurrency.add(new Option(i+' 个任务',i));
      concurrency.value=saved.concurrency;
      pair('每轮输出上限（Token）',tokens,'并发数',concurrency);
      const clear=check('clear-key','删除旧版本保存在本机的独立 API 密钥');
      if(saved.hasKey)box.append(clear.label);
      async function commit(test) {
        if(!tokens.reportValidity())return;
        if(!presets.some(p=>p.value===permission.value)) {
          permission.focus();throw new Error('请等待 DSH 权限加载完成并选择可用权限。');
        }
        if(!confirm.label.hidden && !confirm.input.checked) {
          confirm.input.focus();throw new Error('请先确认访问权限，或改为只读。');
        }
        const cfg={mode:mode.value,...chosen(),root:root.value.trim(),workspaceDir:workspace.value.trim(),
          permissionMode:permission.value,thinking:thinking.value,maxTokens:tokens.valueAsNumber,
          concurrency:Number(concurrency.value),...(clear.input.checked && {clearKey:true})};
        save.disabled=testButton.disabled=true;
        try {
          success(status,'正在保存…');
          await rpc('lessonSettings',cfg);
          const {settings,error,root:path}=await readInfo(true);
          if(!live(box))return;
          directory.textContent='当前目录　'+path;
          warning.remove();setup.remove();
          if(!settings.hasKey){clear.label.remove();clear.input.checked=false;}
          if(error)throw new Error(error);
          if(test) {
            success(status,'设置已保存，正在检查智能体配置…');
            await rpc('lessonTest');
            if(live(box))success(status,'智能体配置通过检查，未发送模型请求。');
          } else {
            if(back)await back();else closeModal();
            toast('讲解设置已保存。');
          }
        } finally {save.disabled=testButton.disabled=false;}
      }
      const save=button('保存设置',()=>commit(false),'primary small','lesson-save-settings');
      const testButton=button('保存并检查',()=>commit(true),'secondary small','lesson-test');
      const footer=actions(testButton,save);
      if(back && !info.error && !saved.needsSetup)footer.prepend(button('返回提问',()=>back()));
      box.append(footer);const status=sheet('讲解设置',box);
      save.disabled=testButton.disabled=true;
      loadEfforts();void loadCatalog();
    }

    async function templates() {
      const {templates}=await readInfo(true);
      const box=el('div','lesson-templates');
      box.append(button('新建模板',()=>saveTemplate(null,templatesView),'primary small','lesson-template-new'));
      function templatesView(){return forms.templates();}
      for(const t of templates.filter(t=>t.id!=='none')) {
        const line=row(el('strong','',t.name),el('span','meta',t.builtin?'内置':'我的模板'),
          button('预览',()=>preview(t.id,templatesView)));
        if(!t.builtin)line.append(button('删除',()=>{
          const confirm=el('div');
          confirm.append(el('p','','删除模板《'+t.name+'》？已生成的讲解会保留。'),
            actions(button('取消',templatesView),button('确认删除',async()=>{
              await rpc('lessonDeleteTemplate',{id:t.id});if(live(confirm))await templatesView();
            },'secondary small is-danger','lesson-template-delete')));
          sheet('删除模板',confirm);
        },'quiet small is-danger'));
        box.append(line);
      }
      sheet('讲解模板',box);
    }
    async function preview(id,back) {
      const info=await readInfo(),t=info.templates.find(t=>t.id===id);
      if(!t)throw new Error('模板已移除，请刷新列表。');
      const box=el('div','lesson-template-preview');
      if(t.hasHtml) {
        const loading=el('p','meta','正在读取模板…');
        box.append(loading);
        rpc('lessonTemplate',{id}).then(({html})=>{
          if(live(box))loading.replaceWith(frameFor(html,'lesson-example'));
        }).catch(e=>{if(live(box))feedback(e);});
      }
      if(t.prompt) {
        const prompt=el('details');prompt.open=!t.hasHtml;
        prompt.append(el('summary','','参考提示词'),el('p','',t.prompt));box.append(prompt);
      }
      if(back)box.append(actions(button('返回',()=>back(),'secondary small','lesson-template-back')));
      sheet(t.name+' · 模板预览',box);
    }
    function saveTemplate(item,back) {
      const docId=currentId(),box=el('div','lesson-save-template');
      const name=control('template-name','input',item?.title?.slice(0,80)),prompt=control('prompt','textarea');
      name.maxLength=80;prompt.maxLength=6000;prompt.rows=5;prompt.placeholder='描述偏好的结构、教学方式、交互和视觉风格。';
      field(box,'模板名称',name);field(box,'参考提示词',prompt);
      const file=control('template-file');file.type='file';file.accept='.htm,.html,text/html';
      if(item)box.append(el('p','meta','将使用这份讲解的最新版 HTML。使用时可自行决定是否把参考内容发送给模型。'));
      else {
        field(box,'导入 HTML 参考（可选，最大 512 KiB）',file);
        box.append(el('p','meta','支持 UTF-8 的独立 HTML。可只填写提示词，也可以只导入参考文件。'));
      }
      const save=button('保存模板',async()=>{
        if(!name.value.trim())throw new Error('请填写模板名称。');
        const payload={name:name.value.trim(),prompt:prompt.value.trim()};
        if(item)Object.assign(payload,{docId,id:item.id});
        else if(file.files.length) {
          const source=file.files[0];
          if(source.size>512*1024 || !/\.html?$/i.test(source.name))throw new Error('请选择不超过 512 KiB 的 HTML 文件。');
          payload.html=await source.text();
        } else if(!payload.prompt)throw new Error('请填写参考提示词或导入 HTML。');
        const result=await rpc('lessonSaveTemplate',payload);
        await readInfo(true);
        if(live(box)) {
          if(back)await back(result.id);else closeModal();
          toast('已保存到我的模板。');
        }
      },'primary small','lesson-save-template');
      const footer=actions(save);
      if(back)footer.prepend(button('返回',()=>back()));
      box.append(footer);sheet(item?'收藏为模板':'新建模板',box);name.focus();
    }
    const forms={ask,settings,templates,preview,saveTemplate};
    return forms;
  };
})();
