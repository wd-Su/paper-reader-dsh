// The shell owns the floating card so it stays visible over the full-screen reader.
const paperLocation = /^paper-reader:\/\/document\/[a-f0-9]{64}#page=([1-9]\d*)$/;
const labels = {
  zh: {
    title:'划词翻译', translate:'翻译', loading:'翻译中…', close:'关闭', retry:'重试', again:'重新翻译',
    copy:'复制译文', copied:'已复制', speak:'朗读', stop:'停止', background:'语境说明', saved:'已记录',
    annotate:'翻译并批注', saving:'正在保存批注…', annotated:'已加入批注', manual:'手写翻译批注',
    word:'单词', phrase:'短语', sentence:'句子', paragraph:'段落',
  },
  en: {
    title:'Selection translation', translate:'Translate', loading:'Translating…', close:'Close', retry:'Retry', again:'Translate again',
    copy:'Copy', copied:'Copied', speak:'Play', stop:'Stop', background:'Context', saved:'Saved',
    annotate:'Translate and annotate', saving:'Saving note…', annotated:'Annotation saved', manual:'Write a translation note',
    word:'Word', phrase:'Phrase', sentence:'Sentence', paragraph:'Paragraph',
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
.pr-wordbook {position:absolute;top:64px;right:16px;width:384px;max-width:calc(100vw - 32px);
  max-height:calc(100vh - 82px);border-radius:12px;overflow:auto;z-index:2147483000;line-height:1.55}
.pr-wordbook header,.pr-wordbook footer {display:flex;align-items:center;gap:6px;padding:8px 12px}
.pr-wordbook header,.pr-wordbook .wb-source {border-bottom:1px solid var(--wb-line)}
.pr-wordbook header small,.pr-wordbook .wb-source,.pr-wordbook .wb-saved {color:var(--wb-muted)}
.pr-wordbook .wb-source {max-height:140px;overflow:auto;padding:8px 12px;white-space:pre-wrap;overflow-wrap:anywhere}
.pr-wordbook .wb-location {font-size:12px;margin-bottom:3px}
.pr-wordbook [data-wordbook-phonetic] {font:12px/1.6 ui-monospace,Consolas,monospace}
.pr-wordbook .wb-result,.pr-wordbook .wb-background {padding:9px 12px;white-space:pre-wrap;overflow-wrap:anywhere}
.pr-wordbook .wb-background {background:var(--wb-layer);font-size:12px}
.pr-wordbook .wb-error {color:var(--dsw-alias-state-error-primary,#a3343f)}
.pr-wordbook footer {border-top:1px solid var(--wb-line);flex-wrap:wrap}
.pr-wordbook button,.pr-wordbook-menu button {border:1px solid var(--wb-line);color:var(--wb-text);background:transparent;
  cursor:pointer;font:inherit;border-radius:6px;padding:4px 8px;line-height:1.4}
.pr-wordbook button:hover:enabled,.pr-wordbook-menu button:hover {background:var(--wb-layer)}
.pr-wordbook button:disabled {opacity:.65;cursor:default}
.pr-wordbook button.wb-primary:enabled {background:var(--wb-accent);color:#fff;border-color:transparent}
.pr-wordbook .wb-close {margin-left:auto;border:0;font-size:18px}
.pr-wordbook .wb-saved {margin-left:auto;font-size:11px}
.pr-wordbook-menu {position:fixed;z-index:2147483001;border-radius:8px;padding:4px}
.pr-wordbook-menu button {border:0}.pr-wordbook-action {cursor:pointer;border-radius:999px;padding:5px 10px}
`;

const clean = value => String(value || '').replace(/\s+/g,' ').trim();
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
  return {text,context:context.slice(start,start+600)};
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
    if (readerFrame?.isConnected && document.activeElement?.closest('[data-wordbook-root]')) readerFrame.focus({preventScroll:true});
    readerFrame=null;
    update(idle);
  }
  async function show(request,force=false) {
    controller?.abort();
    const pending=new AbortController();
    controller=pending;
    update({...idle,request});
    try {
      const {text,context='',pageTitle=document.title,pagePath=window.location.pathname}=request;
      const {entry,file}=await translate({text,context,pageTitle,pagePath,includePronunciation:true},{signal:pending.signal,force});
      if (!entry?.translation) throw new Error('翻译服务未返回译文。');
      if (controller===pending) update({entry,file});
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
    const card=React.useRef(null), speech=React.useRef(0);
    React.useEffect(()=>{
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
    const button=(label,action,attrs={})=>h('button',{type:'button',onClick:action,...attrs},label);
    return h('section',{className:'pr-wordbook','data-wordbook-root':true,ref:card,tabIndex:-1,
        'aria-label':t.title,onMouseDown:event=>event.stopPropagation()},
      h('header',null,h('strong',null,t.title),meta && h('small',null,meta),
        button('×',close,{className:'wb-close',title:t.close,'aria-label':t.close})),
      h('div',{className:'wb-source'},sourceTitle && h('div',{className:'wb-location','data-wordbook-source':true},sourceTitle),
        request.text,entry?.phonetic && h('div',{'data-wordbook-phonetic':true},entry.phonetic)),
      h('div',{className:'wb-result'+(error?' wb-error':''),'aria-live':'polite'},error || entry?.translation || t.loading),
      entry?.background && h('div',{className:'wb-background'},h('strong',null,t.background+' '),entry.background),
      annotationError && h('div',{role:'alert',className:'wb-result wb-error'},annotationError),
      h('footer',null,
        entry && request.onAnnotate && button(request.annotationSaved?t.annotated:annotationBusy?t.saving:t.annotate,
          ()=>saveAnnotation(request,entry),{className:'wb-primary',disabled:Boolean(annotationBusy || request.annotationSaved)}),
        request.onManual && button(t.manual,()=>openManual(request),{disabled:annotationBusy}),
        entry && button(copied?t.copied:t.copy,copy),
        entry && window.speechSynthesis && window.SpeechSynthesisUtterance && button(speaking?t.stop:t.speak,speak),
        (error || entry) && button(error?t.retry:t.again,()=>show(request,!error),{disabled:annotationBusy}),
        file && h('span',{className:'wb-saved',title:file},t.saved)));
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
  return {apply,openPaper(request) {
    readerFrame=document.activeElement?.tagName==='IFRAME'?document.activeElement:null;
    void show({...request});
  }};
}
