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
  const route=cfg=>cfg.mode==='api'?'独立 API · '+cfg.apiModel:cfg.mode==='dsh'?cfg.provider+' / '+cfg.model:'跟随 DSH 当前模型';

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
      if(info.error)return settings(()=>ask(selection,item));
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
            '模板仅供参考，模型可自行选择布局和交互。';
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
      field(box,'参考页码（选填，最多 8 页）',scope);
      const model=button('',()=>settings(back),'quiet small','lesson-configure');
      model.prepend(icon('settings'));
      const name=el('span','',route(info.settings));model.append(name);
      const disclosure=el('p','meta','将发送问题、题名、参考页文字、选文与所选模板内容'+
        (item?'，以及最新版讲解（v'+item.versions+'）':'')+'到所选模型。生成期间可以继续阅读。');
      box.append(disclosure);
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
      const heading=item?'继续修改讲解':'新建 AI 讲解';
      function show(){sheet(heading,box);question.focus({preventScroll:true});}
      async function back(id) {
        if(currentId()!==docId)return;
        const fresh=await readInfo(true);
        if(id){data.template=id;data.includeHtml=false;}
        paintTemplates(fresh);
        name.textContent=route(fresh.settings);
        show();
      }
      show();
    }

    async function settings(back) {
      const info=await readInfo(true),saved=info.settings;
      const box=el('div','lesson-settings');
      const warning=el('p','lesson-error',info.error),directory=el('p','meta','当前目录　'+info.root);
      if(info.error)box.append(warning);
      const root=control('root','input',saved.root);
      root.placeholder='留空使用书库下的 explanations 目录';
      field(box,'讲解根目录',root);
      box.append(directory,el('p','meta','使用本机绝对路径。切换目录不会移动或删除旧讲解，切回原路径可以继续查看。'));
      const mode=control('mode','select');
      mode.add(new Option('跟随 DSH 当前模型','current'));mode.add(new Option('指定 DSH 模型','dsh'));
      mode.add(new Option('独立 API（OpenAI 兼容）','api'));
      mode.value=saved.mode;field(box,'生成模型',mode);
      const note=el('p','meta','使用 DSH 当前会话或默认模型。');
      const dsh=el('div'),select=control('dsh-model','select'),api=el('div');
      field(dsh,'可用模型',select);
      const provider=control('provider','input',saved.provider),model=control('model','input',saved.model);
      provider.placeholder='提供商 ID';model.placeholder='模型 ID';
      for(const field of [provider,model])field.setAttribute('aria-label',field.placeholder);
      dsh.append(row(provider,model));
      let catalog;
      function listModels() {
        catalog??=rpc('lessonModels').then(({models,current})=>{
          select.replaceChildren(new Option('手动指定提供商和模型',''));
          for(const [i,t] of models.entries()) {
            select.add(new Option(t.provider+' / '+t.label,String(i)));
            if(t.provider===provider.value && t.model===model.value)select.value=String(i);
          }
          if(current)note.textContent='当前使用 '+current.provider+' / '+current.model;
          select.onchange=()=>{
            const entry=models[select.value];
            if(entry){provider.value=entry.provider;model.value=entry.model;}
          };
          provider.oninput=model.oninput=()=>select.value='';
        }).catch(()=>select.replaceChildren(new Option('未能获取列表，请手动填写','')));
      }
      const baseURL=control('base-url','input',saved.baseURL),key=control('key'),apiModel=control('api-model','input',saved.apiModel);
      baseURL.placeholder='https://example.com/v1';key.type='password';key.autocomplete='new-password';
      key.placeholder=saved.hasKey?'留空保留现有密钥':'可选，本机模型可留空';
      field(api,'Base URL',baseURL);field(api,'模型名称',apiModel);field(api,'API Key',key);
      const clear=check('clear-key','移除已保存的密钥');clear.label.hidden=!saved.hasKey;
      clear.input.onchange=()=>{key.disabled=clear.input.checked;if(key.disabled)key.value='';};
      api.append(clear.label,el('p','meta','密钥以明文保存在本机限制访问权限的独立文件中。更换地址会清除旧密钥。仅支持 HTTPS 或本机 HTTP。'));
      function change() {
        dsh.hidden=mode.value!=='dsh';api.hidden=mode.value!=='api';note.hidden=mode.value!=='current';
        if(!dsh.hidden)listModels();
      }
      mode.onchange=change;change();box.append(note,dsh,api);
      const tokens=control('tokens','input',saved.maxTokens),concurrency=control('concurrency','select');
      tokens.type='number';tokens.min=1024;tokens.max=65536;tokens.required=true;
      for(let i=1;i<=3;i++)concurrency.add(new Option(i+' 个任务',i));
      concurrency.value=saved.concurrency;
      const pair=row(el('div'),el('div'));
      field(pair.firstChild,'最多输出 Token',tokens);field(pair.lastChild,'并发数',concurrency);
      box.append(pair);
      async function commit(test) {
        if(!tokens.reportValidity())return;
        const cfg={mode:mode.value,root:root.value.trim(),maxTokens:tokens.valueAsNumber,concurrency:Number(concurrency.value)};
        if(cfg.mode==='dsh')Object.assign(cfg,{provider:provider.value.trim(),model:model.value.trim()});
        if(cfg.mode==='api')Object.assign(cfg,{baseURL:baseURL.value.trim(),apiModel:apiModel.value.trim(),
          ...(key.value.trim() && {apiKey:key.value.trim()}),clearKey:clear.input.checked});
        save.disabled=testButton.disabled=true;
        try {
          success(status,'正在保存…');
          await rpc('lessonSettings',cfg);
          key.value='';
          const {settings,error,root:path}=await readInfo(true);
          if(!live(box))return;
          directory.textContent='当前目录　'+path;
          warning.remove();
          clear.input.checked=false;clear.label.hidden=!settings.hasKey;key.disabled=false;
          key.placeholder=settings.hasKey?'留空保留现有密钥':'可选，本机模型可留空';
          if(error)throw new Error(error);
          if(test) {
            success(status,'设置已保存，正在测试连接…');
            await rpc('lessonTest');
            if(live(box))success(status,'设置已保存，模型连接成功。');
          } else {
            if(back)await back();else closeModal();
            toast('讲解设置已保存。');
          }
        } finally {save.disabled=testButton.disabled=false;}
      }
      const save=button('保存设置',()=>commit(false),'primary small','lesson-save-settings');
      const testButton=button('保存并测试',()=>commit(true),'secondary small','lesson-test');
      const footer=actions(testButton,save);
      if(back && !info.error)footer.prepend(button('返回提问',()=>back()));
      box.append(footer);const status=sheet('讲解设置',box);
      box.closest('dialog').addEventListener('close',()=>{key.value='';},{once:true});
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
