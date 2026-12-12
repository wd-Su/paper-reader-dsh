(() => {
  'use strict';
  const {inkPen}=window.paperAssetTags;
  function svg(tag) {return document.createElementNS('http://www.w3.org/2000/svg',tag);}
  function surface(className) {
    const node=svg('svg');
    node.classList.add(className);node.setAttribute('viewBox','0 0 1 1');node.setAttribute('preserveAspectRatio','none');
    return node;
  }
  function line(points) {
    const node=svg('polyline');
    // A repeated vertex gives a tapped dot its round end cap.
    node.setAttribute('points',(points.length===1?[points[0],points[0]]:points).join(' '));
    node.setAttribute('vector-effect','non-scaling-stroke');
    return node;
  }
  function create({sheet,button,bar,pageNumber,getDefaults,getGroupColor,onSave,onOpen,onStart,onError,signal}) {
    function appearance(node,note) {
      node.style.setProperty('--pr-ink-color',note.color || getGroupColor(note.group || 'idea'));
      node.style.setProperty('--pr-ink-width',note.lineWidth ?? inkPen.defaultWidth);
    }
    const drafts=new Map();
    const drawings=new WeakMap();
    let pad,draft,pen;
    const controls=document.createElement('form');
    controls.className='pr-ink-controls';controls.hidden=true;controls.setAttribute('aria-label','自由画线');
    controls.innerHTML='<label>线宽（pt）<input name="width" type="number" step="any" required></label>'+
      '<label class="custom-color">自定义<input name="color" type="color" aria-label="自定义颜色"></label><button type="button" name="auto">跟随分类</button>'+
      '<label><input name="remember" type="checkbox">设为默认设置</label>'+
      '<button type="button" name="undo" title="撤销上一笔（Ctrl+Z）">撤销上一笔</button>'+
      '<button type="submit" title="保存（Ctrl+Enter）">保存</button><button name="cancel" type="button" title="取消（Esc）">取消</button>';
    bar.after(controls);
    const {width,color,auto,undo,remember,cancel}=controls.elements;
    const palette=window.paperPalette.attach(color);
    const save=controls.querySelector('[type="submit"]');
    width.min=inkPen.min;width.max=inkPen.max;
    function update() {
      if (!draft) return;
      appearance(pad,draft);
      color.value=draft.color || getGroupColor(draft.group || 'idea');
      auto.setAttribute('aria-pressed',String(!draft.color));
      palette.select(draft.color);
      undo.disabled=save.disabled=draft.busy || !draft.strokes.length || !!pen;
    }
    function cancelStroke() {
      if (pen) {pen.line.remove();pen=null;update();}
    }
    function suspend() {
      if (!draft) return;
      cancelStroke();pad.remove();pad=null;draft=null;
      controls.hidden=true;button.setAttribute('aria-pressed','false');
    }
    function discard() {
      if (!draft || draft.busy) return;
      drafts.delete(draft.page);suspend();button.focus({preventScroll:true});
    }
    cancel.onclick=discard;
    width.oninput=()=>{if (width.validity.valid) {draft.lineWidth=width.valueAsNumber;update();}};
    color.oninput=()=>{draft.color=color.value;update();};
    auto.onclick=()=>{draft.color=null;update();};
    remember.onchange=()=>{draft.remember=remember.checked;};
    undo.onclick=()=>{
      if (!draft || !draft.strokes.length || pen) return;
      draft.count-=draft.strokes.pop().length;pad.lastElementChild.remove();update();
    };
    async function submit(e) {
      e.preventDefault();
      if (!draft || draft.busy || !draft.strokes.length || pen) return;
      const current=draft;
      current.busy=true;
      for (const control of controls.elements) control.disabled=true;
      try {
        // Preserve the drawing's aspect ratio and physical stroke width in exports.
        const pixelsPerPoint=parseFloat(getComputedStyle(pad).strokeWidth)/current.lineWidth;
        const inkPageSize={width:pad.clientWidth/pixelsPerPoint,height:pad.clientHeight/pixelsPerPoint};
        await onSave({page:current.page,strokes:current.strokes,color:current.color,lineWidth:current.lineWidth,inkPageSize},current.remember);
        drafts.delete(current.page);
        if (draft===current) {suspend();button.focus({preventScroll:true});}
      } catch(error) {
        if (!signal.aborted) onError(error);
      } finally {
        current.busy=false;
        if (draft===current) {
          for (const control of controls.elements) control.disabled=false;
          update();
        }
      }
    }
    controls.onsubmit=submit;
    function shortcuts(e) {
      if (!draft || e.isComposing || e.defaultPrevented) return;
      if (e.key==='Escape') {e.preventDefault();discard();}
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key==='Enter') {e.preventDefault();controls.requestSubmit();}
      if (e.key.toLowerCase()==='z' && !e.shiftKey && e.target.tagName!=='INPUT') {e.preventDefault();undo.click();}
    }
    controls.onkeydown=shortcuts;
    function sample(e) {
      const {left,top,width:w,height:h}=pad.getBoundingClientRect();
      if (!w || !h) return;
      const normalized=value=>Math.round(Math.max(0,Math.min(1,value))*1e6)/1e6;
      const points=pen.points;
      for (const event of [...(e.getCoalescedEvents?.() || []),e]) {
        const x=normalized((event.clientX-left)/w), y=normalized((event.clientY-top)/h);
        const last=points.at(-1);
        if (last && (last[0]===x && last[1]===y || (e.type==='pointermove' && Math.hypot((x-last[0])*w,(y-last[1])*h)<.75))) continue;
        if (draft.count+points.length>=inkPen.maxPoints) {
          if (!pen.limited) {pen.limited=true;onError(new Error('本条画线已达到点数上限，请保存后继续。'));}
          break;
        }
        points.push([x,y]);
        const vertex=pad.createSVGPoint();vertex.x=x;vertex.y=y;
        pen.line.points.appendItem(vertex);
      }
    }
    function makePad() {
      const node=surface('pr-ink-pad');
      node.setAttribute('tabindex','0');node.setAttribute('role','group');node.setAttribute('aria-label','页内画布');
      for (const stroke of draft.strokes) node.append(line(stroke));
      node.onpointerdown=e=>{
        if (e.button!==0 || !e.isPrimary || pen || draft.busy) return;
        e.preventDefault();e.stopPropagation();node.focus({preventScroll:true});
        pen={id:e.pointerId,points:[],line:line([])};
        node.append(pen.line);node.setPointerCapture(e.pointerId);sample(e);update();
      };
      node.onpointermove=e=>{if (pen?.id===e.pointerId) {e.stopPropagation();sample(e);}};
      node.onpointerup=e=>{
        if (pen?.id!==e.pointerId) return;
        e.stopPropagation();sample(e);
        const points=pen.points;
        if (points.length) {
          if (points.length===1) pen.line.setAttribute('points',[points[0],points[0]].join(' '));
          draft.strokes.push(points);draft.count+=points.length;
        } else pen.line.remove();
        pen=null;update();
      };
      node.onpointercancel=node.onlostpointercapture=e=>{if (pen?.id===e.pointerId) cancelStroke();};
      node.onclick=node.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();};
      node.onkeydown=e=>{e.stopPropagation();shortcuts(e);};
      return node;
    }
    function start() {
      if (draft) {suspend();return;}
      onStart();
      const page=pageNumber();
      if (!drafts.has(page)) {
        const settings=getDefaults?.() || {};
        drafts.set(page,{page,group:settings.group,color:settings.color || null,lineWidth:settings.lineWidth ?? inkPen.defaultWidth,
          strokes:[],count:0,busy:false,remember:false});
      }
      draft=drafts.get(page);pad=makePad();sheet.append(pad);
      button.setAttribute('aria-pressed','true');controls.hidden=false;
      for (const control of controls.elements) control.disabled=draft.busy;
      width.value=draft.lineWidth;remember.checked=draft.remember;update();pad.focus({preventScroll:true});
    }
    button.setAttribute('aria-pressed','false');
    button.addEventListener('click',start,{signal});
    function render(marks,destination=sheet) {
      if (destination===sheet && draft && draft.page!==pageNumber()) suspend();
      let drawing=drawings.get(destination);
      if (drawing?.layer.parentNode!==destination) {
        const layer=surface('pr-ink-layer');destination.append(layer);
        drawing={layer};drawings.set(destination,drawing);
        if (destination===sheet && draft) {cancelStroke();sheet.append(pad);}
      }
      if (drawing.marks===marks) return;
      drawing.marks=marks;
      const nodes=[];
      for (const note of marks) {
        if (note.noteKind!=='ink' || !note.strokes?.length) continue;
        const group=svg('g');group.classList.add('pr-ink-note');group.dataset.noteId=note.id;
        group.setAttribute('role','button');group.setAttribute('tabindex','0');group.setAttribute('aria-label','编辑自由画线');
        appearance(group,note);
        for (const stroke of note.strokes) {
          const visible=line(stroke), hit=visible.cloneNode(false);
          hit.classList.add('pr-ink-hit');group.append(hit,visible);
        }
        group.onclick=e=>{e.stopPropagation();Promise.resolve().then(()=>onOpen(note.id)).catch(onError);};
        group.onkeydown=e=>{
          if (e.key==='Enter' || e.key===' ') {e.preventDefault();e.stopPropagation();group.dispatchEvent(new MouseEvent('click'));}
        };
        nodes.push(group);
      }
      drawing.layer.replaceChildren(...nodes);
    }
    return {render,suspend,setSheet(next){sheet=next;}};
  }
  window.paperInkNotes={create};
})();
