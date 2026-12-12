(() => {
  'use strict';
  const labels={sticky:'便利贴',textbox:'文本框'};
  const paths={
    sticky:'M4 3h16v11l-6 7H4z M13 20v-7h7 M7 7h9 M7 10h6',
    move:'M12 2v20M2 12h20M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4m12-8 4 4-4 4',
    resize:'M6 19 19 6M12 19l7-7M9 19h10V9',
  };
  const clamp=(value,low,high)=>Math.max(low,Math.min(value,high));
  function makeButton(action,title) {
    const button=document.createElement('button');
    button.type='button';button.dataset.noteAction=action;
    button.title=title;button.setAttribute('aria-label',title);
    return button;
  }
  function symbol(name) {
    return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[name]+'"/></svg>';
  }
  function create({sheet,stage,buttons,bar,notice,onStart,onPlace,onOpen,onMove,onError,signal,
    pageNumber=()=>1,getTextboxDefaults,createTextboxTagEditor,onSaveTextbox,getGroupColor}) {
    let layer, target, kind, cursor, cross, shownEditor;
    const drawings=new WeakMap();
    let groups=window.paperAssetTags.builtinGroups;
    const editors=new Map();
    const saving=new Set();
    function point(x,y) {
      const bounds=sheet.getBoundingClientRect();
      return {x:clamp((x-bounds.left)/bounds.width,0,1),y:clamp((y-bounds.top)/bounds.height,0,1)};
    }
    function bounded(pos) {
      return {...pos,x:clamp(pos.x,0,1-(pos.width || 0)),y:clamp(pos.y,0,1-(pos.height || 0))};
    }
    function setPosition(node,pos) {
      node.style.left=pos.x*100+'%';node.style.top=pos.y*100+'%';
      if (pos.width) {
        node.style.width=pos.width*100+'%';node.style.height=pos.height*100+'%';
      } else {
        node.style.left='min('+pos.x*100+'%, calc(100% - var(--pin-size)))';
        node.style.top='min('+pos.y*100+'%, calc(100% - var(--pin-size)))';
      }
    }
    function cancel(restoreFocus=false) {
      if (shownEditor) shownEditor.refocus=shownEditor.area===document.activeElement;
      if (!target) return;
      target.remove();target=null;bar.hidden=true;
      const activeButton=buttons[kind];
      activeButton.setAttribute('aria-pressed','false');kind=null;
      if (restoreFocus) activeButton.focus({preventScroll:true});
    }
    function place(which,at) {
      cancel();
      const placement=bounded(which==='textbox'?{...at,width:.30,height:.12}:at);
      if (which==='textbox' && onSaveTextbox) {
        return editTextbox({...getTextboxDefaults?.(),page:pageNumber(),placement});
      }
      return onPlace(which,placement);
    }
    function start(which) {
      const previous=kind;
      cancel();
      if (previous===which) return;
      onStart();
      if (which==='textbox' && editors.has(pageNumber())) {
        const current=editors.get(pageNumber());
        current.suspended=false;showEditor();current.area.focus();return;
      }
      kind=which;buttons[kind].setAttribute('aria-pressed','true');
      notice.textContent='点击页面放置'+labels[kind]+'。也可用方向键定位，按 Enter 放置。';
      bar.hidden=false;
      target=document.createElement('div');target.className='pr-placement-target';target.tabIndex=0;
      target.setAttribute('role','group');target.setAttribute('aria-label','选择'+labels[kind]+'位置');
      cross=document.createElement('span');cross.className='pr-placement-cross';target.append(cross);sheet.append(target);
      const s=stage.getBoundingClientRect(),p=sheet.getBoundingClientRect();
      function aim(at) {cursor=at;cross.style.left=cursor.x*100+'%';cross.style.top=cursor.y*100+'%';}
      aim(point((Math.max(s.left,p.left)+Math.min(s.right,p.right))/2,(Math.max(s.top,p.top)+Math.min(s.bottom,p.bottom))/2));
      target.onpointermove=e=>{if(e.pointerType==='mouse') aim(point(e.clientX,e.clientY));};
      target.onclick=e=>{e.preventDefault();e.stopPropagation();Promise.resolve(place(which,point(e.clientX,e.clientY))).catch(onError);};
      target.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();};
      target.onkeydown=e=>{
        if (e.key==='Enter' || e.key===' ') {
          e.preventDefault();e.stopPropagation();Promise.resolve(place(which,cursor)).catch(onError);return;
        }
        if (!e.key.startsWith('Arrow')) return;
        e.preventDefault();e.stopPropagation();
        const r=sheet.getBoundingClientRect(),step=e.shiftKey?24:6;
        aim({x:clamp(cursor.x+step*((e.key==='ArrowRight')-(e.key==='ArrowLeft'))/r.width,0,1),
          y:clamp(cursor.y+step*((e.key==='ArrowDown')-(e.key==='ArrowUp'))/r.height,0,1)});
        cross.scrollIntoView({block:'nearest',inline:'nearest'});
      };
      target.focus({preventScroll:true});
    }
    for (const [k,b] of Object.entries(buttons)) {
      b.setAttribute('aria-pressed','false');b.addEventListener('click',()=>start(k),{signal});
    }
    bar.querySelector('button').addEventListener('click',()=>cancel(true),{signal});
    document.addEventListener('keydown',e=>{if(target && e.key==='Escape'){e.preventDefault();cancel(true);}},{signal});

    function noteColor(asset) {
      return asset.color || getGroupColor(asset.group || 'idea');
    }
    function savedBox(id) {
      return id && layer?.querySelector('[data-note-id="'+CSS.escape(id)+'"]');
    }
    // The page canvas and notes layer may be replaced on zoom or on a sidebar
    // refresh. Keep the original textarea (including its draft and selection).
    function showEditor() {
      const pending=editors.get(pageNumber()), editor=pending?.suspended?null:pending;
      if (shownEditor && shownEditor!==editor) {
        shownEditor.area.remove();shownEditor.form.remove();
        const previous=savedBox(shownEditor.id);
        if (previous) previous.hidden=false;
      }
      shownEditor=editor;
      if (!editor) return;
      const original=savedBox(editor.id);
      if (original) original.hidden=true;
      if (editor.area.parentNode!==sheet) {
        sheet.append(editor.area);
        if (editor.refocus && document.activeElement===document.body) editor.area.focus({preventScroll:true});
        editor.refocus=false;
      }
      if (!editor.form.isConnected) bar.after(editor.form);
    }
    function editTextbox(asset) {
      onStart();
      const page=asset.page;
      const current=editors.get(page);
      if (current) {current.suspended=false;showEditor();current.area.focus();return;}
      const {defaultSize,min,max,step}=window.paperAssetTags.textboxFont;
      const area=document.createElement('textarea');
      area.className='pr-textbox-input';area.maxLength=120000;area.required=true;
      area.setAttribute('aria-label','文本框内容');area.placeholder='输入文本框内容';
      area.setAttribute('aria-keyshortcuts','Control+Enter Meta+Enter Escape');
      area.value=asset.text || '';setPosition(area,asset.placement);
      const form=document.createElement('form');
      form.className='pr-textbox-controls';form.setAttribute('aria-label','编辑页内文本框');
      form.innerHTML='<div class="pr-textbox-metadata"><label>分类<select name="group"></select></label></div>'+
        '<label>字号（pt）<input name="size" type="number" required></label>'+
        '<label class="custom-color">自定义<input name="color" type="color" aria-label="自定义颜色"></label><button type="button" name="auto">跟随分类</button>'+
        '<label><input name="remember" type="checkbox">设为默认设置</label>'+
        '<button type="submit" title="保存（Ctrl+Enter）">保存</button><button type="button" name="cancel" title="取消（Esc）">取消</button>';
      const {group,size,color,auto,remember,cancel:cancelButton}=form.elements;
      const tagInput=createTextboxTagEditor?.(asset);
      if (tagInput) form.firstElementChild.append(tagInput.field);
      const palette=window.paperPalette.attach(color);
      size.min=min;size.max=max;size.step=step;size.value=asset.fontSize ?? defaultSize;
      let customColor=asset.color || null, busy=false;
      function preview() {
        if (size.validity.valid) area.style.setProperty('--pr-note-size',size.value);
        const effective=customColor || getGroupColor(group.value);
        area.style.setProperty('--pr-note-color',effective);
        color.value=effective;auto.setAttribute('aria-pressed',String(!customColor));
        palette.select(customColor);
      }
      size.oninput=preview;
      color.oninput=()=>{customColor=color.value;preview();};
      auto.onclick=()=>{customColor=null;preview();};
      group.onchange=preview;
      function refreshGroups() {
        const selected=group.value || asset.group || 'idea';
        group.replaceChildren(...groups.map(({id,label})=>new Option(label,id)));
        group.value=selected;preview();
      }
      refreshGroups();
      function finish(id) {
        editors.delete(page);
        const original=savedBox(asset.id);
        if (original) original.hidden=false;
        showEditor();
        if (!signal.aborted && pageNumber()===page) {
          (savedBox(id)?.querySelector('[data-note-action="open"]') || buttons.textbox).focus({preventScroll:true});
        }
      }
      cancelButton.onclick=()=>{if (!busy) finish(asset.id);};
      form.onsubmit=async event=>{
        event.preventDefault();
        if (busy) return;
        area.setCustomValidity(area.value.trim()?'':'请先写下要保存的内容。');
        if (!area.reportValidity()) return;
        const tags=tagInput?tagInput.read():asset.tags || [];
        if (!tags) return;
        busy=true;area.readOnly=true;
        const changes={id:asset.id,page,placement:asset.placement,text:area.value.trim(),fontSize:size.valueAsNumber,
          color:customColor,group:group.value,tags};
        for (const control of form.elements) control.disabled=true;
        try {
          const saved=await onSaveTextbox(changes,remember.checked);
          finish(saved?.id || asset.id);
        } catch(error) {
          if (!signal.aborted) onError(error);
        } finally {
          busy=false;area.readOnly=false;
          for (const control of form.elements) control.disabled=false;
        }
      };
      function shortcut(e) {
        if (e.isComposing) return;
        if (e.key==='Escape') {e.preventDefault();cancelButton.click();}
        if (e.key==='Enter' && (e.ctrlKey || e.metaKey)) {e.preventDefault();form.requestSubmit();}
      }
      form.onkeydown=shortcut;
      area.onkeydown=e=>{
        e.stopPropagation();shortcut(e);
        if (e.key==='Tab' && !e.shiftKey) {e.preventDefault();group.focus();}
      };
      area.oninput=()=>area.setCustomValidity('');
      area.onclick=area.onpointerdown=area.oncontextmenu=e=>e.stopPropagation();
      editors.set(page,{id:asset.id,area,form,refreshGroups});
      showEditor();area.focus({preventScroll:true});
    }

    function noteNode(asset) {
      const box=document.createElement('div');
      box.className='pr-placed-note';box.dataset.noteId=asset.id;box.dataset.noteKind=asset.noteKind;
      const sticky=asset.noteKind==='sticky';
      let position=bounded(sticky ? {x:asset.placement.x,y:asset.placement.y} : {width:.30,height:.12,...asset.placement});
      setPosition(box,position);
      box.style.setProperty('--pr-note-color',noteColor(asset));
      let ignoreClick=false;
      const open=makeButton('open','打开'+labels[asset.noteKind]);
      if (sticky) {
        open.innerHTML=symbol('sticky');
        open.title='打开便利贴；可拖动或用方向键移动';
      } else {
        box.style.setProperty('--pr-note-size',asset.fontSize ?? window.paperAssetTags.textboxFont.defaultSize);
        open.textContent=asset.text;
      }
      open.onclick=e=>{
        e.stopPropagation();
        if (!ignoreClick || e.detail===0) {
          if (!sticky && onSaveTextbox) return editTextbox({...asset,placement:position});
          return Promise.resolve().then(()=>onOpen(asset.id)).catch(onError);
        }
        ignoreClick=false;
      };
      box.append(open);
      async function commit(next) {
        if (saving.has(asset.id)) return;
        saving.add(asset.id);
        try {await onMove(asset.id,next);position=next;}
        catch (err) {setPosition(box,position);onError(err);}
        finally {saving.delete(asset.id);}
      }
      function bindDrag(handle,resize) {
        let drag;
        function adjusted(dx,dy) {
          if (!resize) return bounded({...position,x:position.x+dx,y:position.y+dy});
          const r=sheet.getBoundingClientRect();
          return {...position,width:clamp(position.width+dx,Math.min(position.width,Math.max(.05,60/r.width)),1-position.x),
            height:clamp(position.height+dy,Math.min(position.height,Math.max(.025,32/r.height)),1-position.y)};
        }
        handle.onpointerdown=e=>{
          if (e.button!==0 || !e.isPrimary) return;
          e.stopPropagation();ignoreClick=false;
          if (saving.has(asset.id)) return;
          const r=sheet.getBoundingClientRect();
          drag={id:e.pointerId,x:e.clientX,y:e.clientY,w:r.width,h:r.height};
          handle.setPointerCapture(e.pointerId);
        };
        handle.onpointermove=e=>{
          if (e.pointerId!==drag?.id) return;
          e.stopPropagation();
          const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
          if (!drag.next && Math.hypot(dx,dy)<4) return;
          drag.next=adjusted(dx/drag.w,dy/drag.h);
          box.classList.add('pr-note-dragging');setPosition(box,drag.next);
        };
        handle.onpointerup=e=>{
          if (e.pointerId!==drag?.id) return;
          const next=drag.next;drag=null;box.classList.remove('pr-note-dragging');
          if (next) {ignoreClick=true;void commit(next);}
        };
        handle.onlostpointercapture=()=>{
          if (drag) {drag=null;box.classList.remove('pr-note-dragging');setPosition(box,position);}
        };
        handle.onkeydown=e=>{
          if (!e.key.startsWith('Arrow') || saving.has(asset.id)) return;
          e.preventDefault();e.stopPropagation();
          const r=sheet.getBoundingClientRect(),step=e.shiftKey?20:4;
          const next=adjusted(step*((e.key==='ArrowRight')-(e.key==='ArrowLeft'))/r.width,
            step*((e.key==='ArrowDown')-(e.key==='ArrowUp'))/r.height);
          setPosition(box,next);void commit(next);
        };
      }
      if (onMove) {
        if (sticky) bindDrag(open,false);
        else for (const [name,title] of [['move','移动文本框'],['resize','调整文本框大小']]) {
          const handle=makeButton(name,title);handle.innerHTML=symbol(name);
          handle.title=title+'；拖动或使用方向键';
          handle.onclick=e=>e.stopPropagation();bindDrag(handle,name==='resize');box.append(handle);
        }
      }
      return box;
    }
    function render(marks,destination=sheet) {
      let drawing=drawings.get(destination);
      if (!drawing || drawing.layer.parentNode!==destination) {
        const node=document.createElement('div');node.className='pr-position-notes';destination.append(node);
        drawing={layer:node};drawings.set(destination,drawing);
      }
      const current=destination===sheet;
      if (current) layer=drawing.layer;
      if (marks===drawing.marks) {if (current) showEditor();return;}
      drawing.marks=marks;
      const focus=document.activeElement, restore=drawing.layer.contains(focus)?focus.closest('[data-note-id]')?.dataset.noteId:null;
      const nodes=marks.filter(a=>a.type==='note' && a.placement && Object.hasOwn(labels,a.noteKind)).map(noteNode);
      drawing.layer.replaceChildren(...nodes);
      if (current) showEditor();
      if (restore) {
        const card=nodes.find(n=>n.dataset.noteId===restore);
        Array.from(card?.children || []).find(n=>n.dataset.noteAction===focus.dataset.noteAction)?.focus({preventScroll:true});
      }
    }
    function suspend() {
      cancel();
      if (shownEditor) {shownEditor.suspended=true;showEditor();}
    }
    function setGroups(list) {
      groups=list;
      for (const editor of editors.values()) editor.refreshGroups();
    }
    function setSheet(next) {
      if (sheet===next) return;
      if (shownEditor) {
        const original=savedBox(shownEditor.id);
        if (original) original.hidden=false;
      }
      sheet=next;layer=drawings.get(sheet)?.layer;
      if (target) sheet.append(target);
    }
    return {render,cancel,suspend,place,point,setGroups,setSheet};
  }
  window.paperPositionNotes={create};
})();
