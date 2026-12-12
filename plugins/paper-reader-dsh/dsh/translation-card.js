// The shell owns the floating card so it stays visible over the full-screen reader.
const paperLocation = /^paper-reader:\/\/document\/[a-f0-9]{64}#page=([1-9]\d*)$/;
const labels = {
  zh: {
    title:'划词翻译', translate:'翻译', loading:'翻译中…', close:'关闭', retry:'重试', again:'重新翻译',
    copy:'复制译文', copied:'已复制', speak:'朗读', stop:'停止', background:'语境说明', saved:'已记录',
    annotate:'翻译并批注', saving:'正在保存批注…', annotated:'已加入批注', manual:'手写翻译批注',
    word:'单词', phrase:'短语', sentence:'句子', paragraph:'段落', more:'更多操作',
  },
  en: {
    title:'Selection translation', translate:'Translate', loading:'Translating…', close:'Close', retry:'Retry', again:'Translate again',
    copy:'Copy', copied:'Copied', speak:'Play', stop:'Stop', background:'Context', saved:'Saved',
    annotate:'Translate and annotate', saving:'Saving note…', annotated:'Annotation saved', manual:'Write a translation note',
    word:'Word', phrase:'Phrase', sentence:'Sentence', paragraph:'Paragraph', more:'More actions',
  },
};

const cardCss = `
.pr-wordbook,.pr-wordbook-menu,.pr-wordbook-action {
  --wb-bg:var(--dsw-alias-bg-overlay,#fff);--wb-text:var(--dsw-alias-label-primary,#292c41);
  --wb-muted:var(--dsw-alias-label-secondary,#625e72);--wb-line:var(--dsw-alias-border-l1,#d4d0dc);
  --wb-accent:var(--dsw-alias-brand-primary,#67509d);--wb-layer:var(--dsw-alias-bg-layer-2,#f4f2f7);
  color:var(--wb-text);background:var(--wb-bg);border:1px solid var(--wb-line);pointer-events:auto;
  box-shadow:0 10px 28px #1c172731;font:inherit;font-size:13px;
}
.pr-wordbook {position:fixed;box-sizing:border-box;width:348px;max-width:calc(100vw - 20px);
  max-height:calc(100vh - 20px);border-radius:12px;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;
  box-shadow:0 3px 9px #16152d12,0 12px 36px #16152d20;z-index:2147483000;line-height:1.55}
.pr-wordbook[data-theme=light] {--wb-bg:#fff;--wb-text:#21242b;--wb-muted:#656a75;--wb-line:#e1e3e8;--wb-layer:#f3f3f7;--wb-accent:#6551a7}
.pr-wordbook[data-theme=warm] {--wb-bg:#fffdf8;--wb-text:#292823;--wb-muted:#6d6b5f;--wb-line:#e2dfd4;--wb-layer:#f0eee6;--wb-accent:#397062}
.pr-wordbook[data-theme=dark] {--wb-bg:#27282d;--wb-text:#f1f0f2;--wb-muted:#b4b5be;--wb-line:#484950;--wb-layer:#393a40;--wb-accent:#735cb9}
.pr-wordbook header,.pr-wordbook footer,.pr-wordbook .wb-tools {display:flex;align-items:center;gap:6px;padding:8px 14px}
.pr-wordbook header {position:sticky;top:0;background:var(--wb-bg);padding-bottom:2px}
.pr-wordbook header,.pr-wordbook .wb-saved {color:var(--wb-muted);font-size:12px}
.pr-wordbook .wb-source {max-height:124px;overflow:auto;padding:0 15px;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}
.pr-wordbook .wb-term {font:600 19px/1.4 Georgia,"Microsoft YaHei UI",serif}
.pr-wordbook .wb-location {overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pr-wordbook [data-wordbook-phonetic] {font:14px/1.6 Georgia,serif;color:var(--wb-muted)}
.pr-wordbook .wb-result,.pr-wordbook .wb-background {padding:9px 15px;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}
.pr-wordbook .wb-result {font-size:15px;font-weight:500}
.pr-wordbook .wb-background {color:var(--wb-muted);padding-top:0}
.pr-wordbook .wb-error {color:var(--dsw-alias-state-error-primary,#b43343)}
.pr-wordbook[data-theme=dark] .wb-error {color:#ffacb6}
.pr-wordbook footer,.pr-wordbook .wb-tools {border-top:1px solid var(--wb-line);flex-wrap:wrap}
.pr-wordbook footer {position:sticky;bottom:0;background:var(--wb-bg)}
.pr-wordbook button,.pr-wordbook-menu button {border:1px solid var(--wb-line);color:var(--wb-text);background:transparent;
  cursor:pointer;font:inherit;border-radius:6px;padding:4px 8px;line-height:1.4}
.pr-wordbook button:hover:enabled,.pr-wordbook-menu button:hover {background:var(--wb-layer)}
.pr-wordbook button:disabled {opacity:.65;cursor:default}
.pr-wordbook button.wb-primary:enabled {background:var(--wb-accent);color:#fff;border-color:transparent}
.pr-wordbook button.wb-close,.pr-wordbook button.wb-more {padding:3px 7px;border:0}
.pr-wordbook .wb-close {margin-left:auto;font-size:18px}
.pr-wordbook .wb-more {font-weight:600;letter-spacing:1px}
.pr-wordbook .wb-more[aria-expanded=true] {background:var(--wb-layer)}
.pr-wordbook .wb-saved {margin-right:auto}
.pr-wordbook-menu {position:fixed;z-index:2147483001;border-radius:8px;padding:4px}
.pr-wordbook-menu button {border:0}.pr-wordbook-action {cursor:pointer;border-radius:999px;padding:5px 10px}
`;

const clean = value => String(value || '').replace(/\s+/g,' ').trim();
function viewportRect(rect) {
  const {left,right,top,bottom}=rect || {};
  if (![left,right,top,bottom].every(Number.isFinite) || right<=left || bottom<=top) return null;
  return {left,right,top,bottom};
}
function positionCard(node,frame,viewportAnchor) {
  const gap=8, margin=10;
  const origin=frame?.isConnected && frame.getBoundingClientRect();
  const anchor=(!frame || origin) && viewportRect(viewportAnchor);
  const x=origin?.left || 0,y=origin?.top || 0;
  const w=node.offsetWidth,h=node.scrollHeight+2;
  let left=innerWidth-w-16,top=64,space=innerHeight-top-margin;
  if (anchor) {
    const above=anchor.top+y-gap-margin,below=innerHeight-anchor.bottom-y-gap-margin;
    const down=below>=h || below>=above;
    left=(anchor.left+anchor.right-w)/2+x;
    space=down?below:above;
    top=down?anchor.bottom+y+gap:anchor.top+y-gap-h;
    if (space<h && (anchor.left+x>=w+gap+margin || innerWidth-anchor.right-x>=w+gap+margin)) {
      // Keep source text readable when a paragraph spans most of the viewport.
      left=innerWidth-anchor.right-x>=w+gap+margin?anchor.right+x+gap:anchor.left+x-w-gap;
      top=(anchor.top+anchor.bottom-h)/2+y;
      space=innerHeight-2*margin;
    }
  }
  node.style.maxHeight=Math.min(innerHeight-2*margin,Math.max(170,space))+'px';
  node.style.left=Math.max(margin,Math.min(innerWidth-margin-w,left))+'px';
  node.style.top=Math.max(margin,Math.min(innerHeight-margin-node.offsetHeight,top))+'px';
}
function selectedText() {
  const selection=document.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range=selection.getRangeAt(0), anchor=range.commonAncestorContainer;
  const element=anchor.nodeType===1 ? anchor : anchor.parentElement;
  const text=clean(selection.toString());
  if (!text || !element || element.closest('[data-wordbook-root], [data-wordbook-menu]')) return null;
  const block=element.closest('p,li,blockquote,pre,td,h1,h2,h3,h4,h5,h6') || element;
  const context=clean(block.textContent), index=context.indexOf(text.slice(0,80));
  const start=Math.max(0,index-250);
  return {text,context:context.slice(start,start+600),viewportAnchor:viewportRect(range.getBoundingClientRect())};
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const area=document.createElement('textarea');
    area.value=text; area.style.cssText='position:fixed;opacity:0';
    document.body.append(area);
    try { area.select(); return document.execCommand('copy'); }
    finally { area.remove(); }
  }
  return true;
}

function speakText(text,language,done) {
  const synth=window.speechSynthesis;
  const utterance=new SpeechSynthesisUtterance(text);
  utterance.lang=language || 'en-US';
  const prefix=utterance.lang.split('-')[0].toLowerCase();
  const voice=synth.getVoices().find(v=>v.lang.toLowerCase().split('-')[0]===prefix);
  if (voice) utterance.voice=voice;
  utterance.rate=.95;
  utterance.onend=utterance.onerror=done;
  synth.speak(utterance);
}

export function createWordbookClient(React, translate) {
  const h=React.createElement;
  const listeners=new Set();
  const subscribe=listener=>{listeners.add(listener);return ()=>listeners.delete(listener);};
  const idle={request:null,entry:null,menu:null,annotationBusy:false,annotationError:'',error:'',file:''};
  let state={...idle}, controller=null, readerFrame=null, locale, interactions;
  // The standalone wordbook registers "translate". Check the live registry so
  // either installation order works and disabling it hands chat back to the reader.
  const standaloneHandlesChat=()=>interactions?.getSnapshot().includes('translate');
  function update(patch) {
    state={...state,...patch};
    for (const listener of listeners) listener();
  }
  function close() {
    controller?.abort();
    controller=null;
    state.request?.onClose?.();
    if (readerFrame?.isConnected && document.activeElement?.closest('[data-wordbook-root]')) readerFrame.focus({preventScroll:true});
    readerFrame=null;
    update(idle);
  }
  async function show(request,force=false) {
    controller?.abort();
    if (state.request!==request) state.request?.onClose?.();
    const pending=new AbortController();
    controller=pending;
    update({...idle,request});
    try {
      const {text,context='',pageTitle=document.title,pagePath=window.location.pathname}=request;
      const {entry,file}=await translate({text,context,pageTitle,pagePath,includePronunciation:true},{signal:pending.signal,force});
      if (!entry?.translation) throw new Error('翻译服务未返回译文。');
      if (controller===pending) {update({entry,file});request.onRecorded?.();}
    } catch (error) {
      if (controller===pending && !pending.signal.aborted) update({error:error.message || String(error)});
    } finally {
      if (controller===pending) controller=null;
    }
  }
  async function saveAnnotation(request,entry) {
    if (state.request!==request || state.entry!==entry || !entry || request.annotationSaved || state.annotationBusy) return;
    update({annotationBusy:true,annotationError:''});
    try {
      await request.onAnnotate(entry);
      request.annotationSaved=true;
    } catch (error) {
      if (state.request===request) update({annotationError:error.message || String(error)});
    } finally {
      if (state.request===request) update({annotationBusy:false});
    }
  }
  async function openManual(request) {
    if (state.request!==request || state.annotationBusy) return;
    update({annotationBusy:true,annotationError:''});
    try {
      await request.onManual();
      if (state.request===request) close();
    } catch (error) {
      if (state.request===request) update({annotationBusy:false,annotationError:error.message || String(error)});
    }
  }
  function useLabels() {
    const get=()=>{
      const current=locale?.getLocale?.();
      const lang=current?.id || current?.locale || current?.tag || document.documentElement.lang || navigator.language;
      return /^zh/i.test(lang)?labels.zh:labels.en;
    };
    const [dictionary,setDictionary]=React.useState(get);
    React.useEffect(()=>locale?.subscribe?.(()=>setDictionary(get())),[]);
    return dictionary;
  }
  function WordCard({snapshot,t}) {
    const {entry,request,file,error,annotationBusy,annotationError}=snapshot;
    const [copied,setCopied]=React.useState(false), [speaking,setSpeaking]=React.useState(false);
    const [tools,setTools]=React.useState(false);
    const card=React.useRef(null), speech=React.useRef(0);
    React.useLayoutEffect(()=>{
      const node=card.current;
      const position=()=>positionCard(node,readerFrame,request.viewportAnchor);
      const observer=new ResizeObserver(position);
      observer.observe(node);
      if (readerFrame) observer.observe(readerFrame);
      request.reposition=position;
      window.addEventListener('resize',position);
      position();
      return ()=>{
        observer.disconnect();
        window.removeEventListener('resize',position);
        delete request.reposition;
      };
    },[request,entry,error,tools,annotationError,annotationBusy]);
    React.useEffect(()=>{
      setTools(false);
      if (paperLocation.test(request.pagePath)) card.current?.focus({preventScroll:true});
      const handleKey=e=>{if(e.key==='Escape') close();};
      document.addEventListener('keydown',handleKey,true);
      return ()=>document.removeEventListener('keydown',handleKey,true);
    },[request]);
    React.useEffect(()=>{
      setCopied(false);setSpeaking(false);
      return ()=>{
        if (speech.current) {++speech.current;window.speechSynthesis?.cancel();}
      };
    },[entry,request]);
    function speak() {
      if (speaking) {++speech.current;window.speechSynthesis.cancel();setSpeaking(false);return;}
      const sequence=++speech.current;
      const done=()=>{if (sequence===speech.current) setSpeaking(false);};
      try {
        setSpeaking(true);
        speakText(entry.text || request.text,entry.language,done);
        window.setTimeout(done,Math.min(90000,4000+request.text.length*130));
      } catch {done();}
    }
    async function copy() {
      if (!await copyText(entry.translation) || state.entry!==entry) return;
      setCopied(true);
      window.setTimeout(()=>{if(state.entry===entry)setCopied(false);},1600);
    }
    const source=paperLocation.exec(request.pagePath)?.[1];
    const sourceTitle=source && [request.pageTitle,t===labels.zh?'第 '+source+' 页':'Page '+source].filter(Boolean).join(' · ');
    const meta=entry && [t[entry.kind],entry.language && entry.targetLanguage && entry.language+' → '+entry.targetLanguage].filter(Boolean).join(' · ');
    const theme=['light','warm','dark'].includes(request.theme)?request.theme:undefined;
    const button=(label,action,attrs={})=>h('button',{type:'button',onClick:action,...attrs},label);
    return h('section',{className:'pr-wordbook','data-wordbook-root':true,'data-theme':theme,ref:card,tabIndex:-1,
        'aria-label':t.title,onMouseDown:event=>event.stopPropagation()},
      h('header',null,h('span',{className:'wb-location','data-wordbook-source':true,title:sourceTitle || meta},sourceTitle || meta || t.title),
        button('×',close,{className:'wb-close',title:t.close,'aria-label':t.close})),
      h('div',{className:'wb-source'+(request.text.length<=48?' wb-term':''),title:meta},
        request.text,entry?.phonetic && h('div',{'data-wordbook-phonetic':true},entry.phonetic)),
      h('div',{className:'wb-result'+(error?' wb-error':''),'aria-live':'polite'},error || entry?.translation || t.loading),
      entry?.background && h('div',{className:'wb-background','aria-label':t.background},entry.background),
      annotationError && h('div',{role:'alert',className:'wb-result wb-error'},annotationError),
      tools && h('div',{className:'wb-tools'},
        request.onManual && button(t.manual,()=>openManual(request),{disabled:annotationBusy}),
        entry && request.onAnnotate && button(copied?t.copied:t.copy,copy),
        entry && button(t.again,()=>{setTools(false);void show(request,true);},{disabled:annotationBusy})),
      (request.onManual || entry || error) && h('footer',null,
        file && h('span',{className:'wb-saved',title:file},'✓ '+t.saved),
        entry && window.speechSynthesis && window.SpeechSynthesisUtterance && button(speaking?t.stop:t.speak,speak),
        entry && !request.onAnnotate && button(copied?t.copied:t.copy,copy),
        error && button(t.retry,()=>{setTools(false);void show(request);},{disabled:annotationBusy}),
        entry && request.onAnnotate && button(request.annotationSaved?t.annotated:annotationBusy?t.saving:t.annotate,
          ()=>saveAnnotation(request,entry),{className:'wb-primary',disabled:Boolean(annotationBusy || request.annotationSaved)}),
        (request.onManual || entry) && button('···',()=>setTools(!tools),{
          className:'wb-more',title:t.more,'aria-label':t.more,'aria-expanded':tools})));
  }
  function TranslateAction(props) {
    const t=useLabels();
    return h('button',{type:'button',className:'pr-wordbook-action','data-wordbook-action':true,
      onPointerDown:event=>event.preventDefault(),
      onClick:()=>{
        const selected=selectedText() || {text:clean(props?.readText?.())};
        props?.dismiss?.();
        if (!selected.text) return;
        props?.clearSelection?.();
        readerFrame=null;
        void show(selected);
      }},t.translate);
  }
  function Overlay() {
    const snapshot=React.useSyncExternalStore(subscribe,()=>state);
    const t=useLabels(), menu=snapshot.menu;
    React.useEffect(()=>{
      if (!menu) return;
      const dismiss=()=>update({menu:null});
      const pointer=e=>{if(!e.target?.closest?.('[data-wordbook-menu]'))dismiss();};
      const key=e=>{if(e.key==='Escape')dismiss();};
      document.addEventListener('pointerdown',pointer,true);
      document.addEventListener('keydown',key,true);
      window.addEventListener('scroll',dismiss,true);
      window.addEventListener('resize',dismiss);window.addEventListener('blur',dismiss);
      return ()=>{
        document.removeEventListener('pointerdown',pointer,true);document.removeEventListener('keydown',key,true);
        window.removeEventListener('scroll',dismiss,true);window.removeEventListener('resize',dismiss);window.removeEventListener('blur',dismiss);
      };
    },[menu]);
    return h(React.Fragment,null,h('style',null,cardCss),
      snapshot.request && h(WordCard,{snapshot,t}),
      menu && h('div',{className:'pr-wordbook-menu','data-wordbook-menu':true,role:'menu',
        style:{left:Math.max(8,Math.min(menu.x,window.innerWidth-100)),top:Math.max(8,Math.min(menu.y,window.innerHeight-48))}},
        h('button',{type:'button',role:'menuitem',onMouseDown:event=>event.preventDefault(),
          onClick:()=>{readerFrame=null;void show(menu.selection);}},t.translate)));
  }
  function documentMenu(event) {
    const target=event.target;
    if (standaloneHandlesChat() || event.defaultPrevented || !(target instanceof Element) ||
      target.closest('[data-wordbook-root],[data-wordbook-menu],[data-text-interaction-source],input,textarea,select,[contenteditable=""],[contenteditable="true"]')) return;
    const selection=selectedText();
    if (!selection) return;
    const r=document.getSelection().getRangeAt(0), rects=Array.from(r.getClientRects());
    const keyboard=event.clientX===0 && event.clientY===0;
    if (!keyboard && !rects.some(box=>event.clientX>=box.left-2 && event.clientX<=box.right+2 &&
      event.clientY>=box.top-2 && event.clientY<=box.bottom+2)) return;
    event.preventDefault();
    update({menu:{selection,x:keyboard?rects[0]?.left || 24:event.clientX,y:keyboard?rects[0]?.bottom || 120:event.clientY}});
  }
  function apply(ctx) {
    locale=ctx.get('locale');
    ctx.slots.inject('shell.overlay',()=>ctx.slots.register({name:'shell.overlay',id:'paper-reader.wordbook',order:90},Overlay));
    ctx.effect(()=>()=>close(),'paper-reader: close translation card');
    ctx.inject(['uiConversation'],scope=>{
      interactions=scope.uiConversation.interactions;
      scope.effect(()=>()=>{interactions=null;},'paper-reader: conversation interactions');
      interactions.register({id:'paper-reader.translate',onInteraction(request) {
        if (standaloneHandlesChat() || request.trigger!=='contextmenu' || !clean(request.readText())) return;
        request.preventDefault?.();request.open();
      }});
      scope.slots.inject('conversation.chat.text-interaction',()=>scope.slots.register(
        {name:'conversation.chat.text-interaction',key:'paper-reader.translate'},TranslateAction));
    });
    ctx.effect(()=>{
      document.addEventListener('contextmenu',documentMenu,true);
      return ()=>document.removeEventListener('contextmenu',documentMenu,true);
    },'paper-reader: selection translation');
  }
  return {apply,openPaper(request,frame) {
    readerFrame=frame;
    void show({...request});
  },dismissPaper(frame,id) {
    // A new drag should not leave the previous word covering the next toolbar.
    // Page navigation and an in-progress save still keep the original target.
    if (frame===readerFrame && id && state.request?.cardId===id && !state.annotationBusy) close();
  },movePaper(frame,id,anchor,theme) {
    if (frame!==readerFrame || !id || state.request?.cardId!==id) return;
    state.request.viewportAnchor=anchor;
    state.request.reposition?.();
    if (theme!==state.request.theme) {state.request.theme=theme;update({});}
  }};
}
