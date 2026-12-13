(() => {
  'use strict';
  const leaf=path=>path.slice(path.lastIndexOf('/')+1);
  const parent=path=>path.substring(0,path.lastIndexOf('/'));
  const join=(root,name)=>root?root+'/'+name:name;
  const depth=path=>path?path.split('/').length:0;
  const display=path=>path?path.replaceAll('/',' / '):'书库顶层';
  const icons={
    folder:'M3 7V5a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm0 2h18',
    add:'M4 8V5h5l2 2h9v12H4V8Zm5 5h6m-3-3v6',
    edit:'m5 15 11-11 4 4-11 11-5 1 1-5Zm9-9 4 4',
    move:'M12 4H4v16h8M9 12h12m-5-5 5 5-5 5',
    remove:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
    check:'m4 12 5 5L20 6',
    inbox:'M3 14 6 5h12l3 9v5H3v-5Zm0 0h5l2 2h4l2-2h5'
  };
  function icon(kind) {
    const ns='http://www.w3.org/2000/svg';
    const svg=document.createElementNS(ns,'svg'),p=document.createElementNS(ns,'path');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    p.setAttribute('d',icons[kind]);svg.append(p);
    return svg;
  }
  window.createFolderDialogs=function({el,action,modal,closeModal,rpc,toast,paths,documents,changed}) {
    function location(path) {
      const row=el('div','folder-location');
      row.append(icon('folder'),el('span','',display(path)));
      return row;
    }

    // Keep RPC errors inside the dialog. Once a mutation succeeds, never
    // repeat it if the subsequent library refresh fails.
    function confirm(box,label,request,danger=false) {
      const message=el('p','feedback'),ops=el('div','dialog-actions');
      message.setAttribute('role','alert');
      const submit=action(label,async()=>{
        if(box.inert || submit.disabled)return;
        let update;
        try {
          box.inert=true;message.textContent='';
          update=request();
          await rpc(update.method,update.params);
        } catch(e) {
          box.inert=false;
          message.textContent=e.message;
          if (box.isConnected && box.closest('dialog[open]')) box.querySelector('#folder-name')?.focus();
          else toast(e.message);
          return;
        }
        if(box.isConnected)closeModal();
        try {await changed(update);}
        catch(e){toast('文件夹变更已保存，请重新打开书库。'+e.message);}
      },danger?'primary folder-danger':'primary');
      ops.append(action('取消',closeModal),submit);box.append(message,ops);
      return submit;
    }

    function nameDialog(root,source) {
      const box=el('div','folder-dialog'),input=el('input');
      const label=el('label','field-label','文件夹名称');
      input.id='folder-name';input.maxLength=64;input.autocomplete='off';
      input.placeholder='例如 机器学习';input.value=source?leaf(source):'';
      label.append(input);box.append(location(root),label);
      const submit=confirm(box,source?'保存':'创建',()=>{
        const name=input.value.normalize('NFKC').trim();
        if(!name || name==='.' || name==='..' || /[\/\u0000-\u001f\u007f]/u.test(name))
          throw new Error('请输入有效名称，不含斜杠。每次新建一级文件夹。');
        if(name.length>64)throw new Error('名称不能超过 64 个字符。');
        if(depth(root)>=32)throw new Error('最多支持 32 级文件夹。');
        const path=join(root,name);
        if(path!==source && paths().includes(path))throw new Error('此位置已有同名文件夹，请换一个名称。');
        return source?{method:'moveFolder',params:{path:source,to:path}}:{method:'createFolder',params:{path}};
      });
      input.onkeydown=e=>{
        if(e.key==='Enter' && !e.isComposing){e.preventDefault();submit.click();}
      };
      modal(source?'重命名文件夹':'新建文件夹',box);input.select();
    }
    const create=(root='')=>nameDialog(root);

    // Reuse the same hierarchy in the move dialog and the inline organizer.
    // Search the whole path so that identical leaf names remain distinguishable.
    function targets({allowed,selected,onChoose,rootLabel='未分组'}) {
      const box=el('div','folder-targets'),search=el('input'),list=el('div','folder-destinations');
      const collator=new Intl.Collator('zh-CN',{numeric:true});
      const records=['',...paths()].filter(allowed).map(path=>({path,parts:path?path.split('/'):[]}));
      records.sort((a,b)=>{
        for(let i=0;i<Math.min(a.parts.length,b.parts.length);i++) {
          if(a.parts[i]!==b.parts[i])return collator.compare(a.parts[i],b.parts[i]) || (a.parts[i]<b.parts[i]?-1:1);
        }
        return a.parts.length-b.parts.length;
      });
      search.type='search';search.placeholder='搜索文件夹';search.setAttribute('aria-label','搜索目标文件夹');
      search.onkeydown=e=>{if(e.key==='Enter')e.preventDefault()};
      search.hidden=records.length<2;
      function render() {
        const query=search.value.normalize('NFKC').toLowerCase().trim();
        const rows=document.createDocumentFragment();
        for(const {path,parts} of records) {
          if(query && !(path||rootLabel).toLowerCase().includes(query))continue;
          const row=action('',()=>{
            list.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false');
            selected=path;row.setAttribute('aria-pressed','true');onChoose(path);
          },'quiet folder-target');
          row.dataset.path=path;row.title=path||rootLabel;
          row.setAttribute('aria-label',row.title);
          row.setAttribute('aria-pressed',String(path===selected));
          const name=el('span','',leaf(path)||rootLabel);
          if(parts.length>1 && (query || parts.length>5))
            name.append(el('small','meta',display(parent(path))));
          row.style.setProperty('--indent',query?0:Math.max(0,Math.min(parts.length-1,4)));
          row.append(icon(path?'folder':'inbox'),name,icon('check'));rows.append(row);
        }
        if(!rows.childElementCount)rows.append(el('p','empty',query?'没有匹配的文件夹。':'暂无其他可用位置。'));
        list.replaceChildren(rows);
      }
      search.oninput=render;box.append(search,list);render();return box;
    }
    function pick(current,onChoose) {
      const box=el('details','folder-pick'),toggle=el('summary','','从书库中选择');
      box.append(toggle);
      box.ontoggle=()=>{
        if(!box.open){box.querySelector('.folder-targets')?.remove();return;}
        box.append(targets({allowed:()=>true,selected:typeof current==='function'?current():current,
          onChoose:path=>{onChoose(path);box.open=false;toggle.focus();}}));
        const active=box.querySelector('[aria-pressed=true]');
        active?.scrollIntoView({block:'nearest'});
      };
      return box;
    }

    function move(path,ids) {
      const box=el('div','folder-dialog'),caption=el('p','meta','请选择目标位置');
      const selectedIds=new Set(ids), all=paths(),known=new Set(all);
      const sources=path?[]:documents().filter(doc=>selectedIds.has(doc.id));
      const height=path?all.reduce((max,p)=>p.startsWith(path+'/')?Math.max(max,depth(p)-depth(path)+1):max,1):0;
      const rootLabel=path?'书库顶层':'未分组';
      if(path)box.append(location(path));
      else if(sources.length===1)box.append(el('p','folder-doc-title',sources[0].title));
      let destination;
      box.append(targets({rootLabel,allowed:target=>{
        if(!path)return !sources.every(doc=>(doc.shelfInfo?.folder||'')===target);
        return target!==path && !target.startsWith(path+'/') && target!==parent(path) &&
          !known.has(join(target,leaf(path))) && depth(target)+height<=32;
      },onChoose:target=>{
        destination=target;submit.disabled=false;
        caption.textContent='移至 '+(target?display(target):rootLabel);
      }}),caption);
      const submit=confirm(box,'移动到这里',()=>path?
        {method:'moveFolder',params:{path,to:join(destination,leaf(path))}}:
        {method:'moveDocuments',params:{ids,folder:destination}});
      submit.disabled=true;
      modal(path?'移动文件夹':'移动 '+ids.length+' 篇文献',box);
    }
    function remove(path) {
      const box=el('div','folder-dialog'),root=parent(path);
      const children=paths().filter(p=>parent(p)===path).length;
      const count=documents().filter(doc=>doc.shelfInfo?.folder===path).length;
      box.append(location(path),el('p','','只删除这一层文件夹。所有文献、批注和子文件夹都会保留。'));
      if(count)box.append(el('p','',count+' 篇直属文献将移到'+(root?'「'+display(root)+'」':'「未分组」')+'。'));
      if(children)box.append(el('p','',children+' 个子文件夹将移到「'+display(root)+'」，内部结构不变。'));
      confirm(box,'确认删除',()=>({method:'removeFolder',params:{path}}),true);
      modal('删除文件夹？',box);
    }
    function manage(path) {
      const box=el('div','folder-dialog'),commands=el('div','folder-commands');
      for(const [kind,label,fn] of [
        ['add','新建子文件夹',()=>create(path)],
        ['edit','重命名',()=>nameDialog(parent(path),path)],
        ['move','移动文件夹',()=>move(path)],
        ['remove','删除文件夹',()=>remove(path)]
      ]){
        const b=action(label,fn,'quiet');b.prepend(icon(kind));commands.append(b);
      }
      box.append(location(path),commands);modal('文件夹操作',box);
    }
    return {create,manage,moveDocs:ids=>move('',Array.from(ids)),pick};
  };
})();
