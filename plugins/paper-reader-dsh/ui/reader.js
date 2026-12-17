/* The viewer lives in the DSH panel's sandbox. All PDF resources come through
   the same local plugin bridge as the document, including fonts and CMaps. */
(() => {
  'use strict';
  const clamp = (n, min, max) => Math.max(min, Math.min(max,n));
  const markStyles = Object.freeze({highlight:'高亮',underline:'下划线',wavy:'波浪线',strikeout:'删除线'});
  function bytes(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    const binary = atob(typeof value === 'string' ? value : value.base64);
    return Uint8Array.from(binary, c => c.charCodeAt(0));
  }
  const svgPaths = {
    prev:'M14.5 5 7.5 12l7 7', next:'m9.5 5 7 7-7 7', linkBack:'m9 4-6 6 6 6M4 10h10a6 6 0 1 1 0 12',
    outline:'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
    figures:'M3 4h18v16H3zM3 16l5-5 4 4 3-4 6 6M8 8h.01',
    capture:'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M8 9h8v6H8z',
    search:'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13ZM16 16l5 5',
    bookmark:'M6 3h12v18l-6-4-6 4z', less:'M5 12h14', more:'M5 12h14M12 5v14',
    sticky:'M4 3h16v11l-6 7H4z M13 20v-7h7 M7 7h9', textbox:'M3 4h18v16H3z M7 8h10 M12 8v9 M9 17h6',
    fit:'M3 5v14M21 5v14M6 12h12M9 9l-3 3 3 3M15 9l3 3-3 3',
    evidence:'m5 15 10-10 4 4L9 19H5z', question:'M9 8a3.5 3.5 0 1 1 5.4 3c-1.5 1-2.4 1.7-2.4 3.5M12 18h.01',
    idea:'M9 18h6m-5 3h4M9 15c0-2-4-3-4-7a7 7 0 1 1 14 0c0 4-4 5-4 7z',
    translate:'M3 5h12M9 3v2m4 0c-1 5-4 8-9 10m2-7c1 3 4 5 7 7m1 6 4-11 4 11m-6.5-4h5',
    ask:'M3 4h18v13H9l-6 4zM7 10h1M12 10h1M17 10h.1',
    lesson:'M3 4h18v16H3zM10 8l6 4-6 4z',
    selectionMore:'M4 12h.1M12 12h.1M20 12h.1',
    copyQuote:'M8 8h12v13H8zM4 16H3V3h12v1',
    clearQuote:'M6 6l12 12M6 18 18 6',
  };
  function icon(name) {
    return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="'+svgPaths[name]+'"/></svg>';
  }
  function button(key, title, visible = '', iconName = key) {
    return '<button type="button" data-r="'+key+'" title="'+title+'" aria-label="'+title+'">'+icon(iconName)+(visible ? '<span>'+visible+'</span>' : '')+'</button>';
  }
  function el(name, cls, text) {
    const element = document.createElement(name);
    if (cls) element.className = cls;
    if (text != null) element.textContent = text;
    return element;
  }
  const {textPages,plainContent}=window.paperPageText;
  // All content becomes text nodes. Even links and raw HTML in a document
  // stay inside this reading surface instead of triggering a navigation.
  function inline(element, value) {
    const pieces = value.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g);
    for (const piece of pieces) {
      if (piece.startsWith('**') && piece.endsWith('**')) element.append(el('strong','',piece.slice(2,-2)));
      else if (piece.startsWith('`') && piece.endsWith('`') && piece.length>1) element.append(el('code','',piece.slice(1,-1)));
      else element.append(document.createTextNode(piece));
    }
  }
  function markdownContent(node, text) {
    if (window.paperProse?.render) {
      node.innerHTML=window.paperProse.render(text);
      return;
    }
    const lines = text.split('\n');
    let block = null, inCode = false, list = null;
    for (const line of lines) {
      if (/^\s*```/.test(line)) {
        inCode = !inCode; list = null;
        block = inCode ? el('pre') : null;
        if (block) node.append(block);
        continue;
      }
      if (inCode) { block.append(document.createTextNode(line+'\n')); continue; }
      if (!line.trim()) { block = null; list = null; continue; }
      const heading = /^(#{1,6})\s+(.+)$/.exec(line);
      const item = /^\s*([-*+] |\d+[.)] )(.+)/.exec(line);
      if (heading) {
        block=null; list=null;
        const h=el('h'+heading[1].length); inline(h,heading[2]); node.append(h);
      } else if (item) {
        const tag=/^\d/.test(item[1]) ? 'OL' : 'UL';
        if (list?.tagName!==tag) {list=el(tag.toLowerCase());node.append(list);}
        block=null; const li=el('li'); inline(li,item[2]);list.append(li);
      } else if (line.startsWith('>')) {
        block=null; list=null; const q=el('blockquote'); inline(q,line.replace(/^>\s?/,'')); node.append(q);
      } else {
        list=null; if (!block) {block=el('p');node.append(block);} else block.append(document.createTextNode('\n'));
        inline(block,line);
      }
    }
  }
  function textNodes(node) {
    const walker=document.createTreeWalker(node,NodeFilter.SHOW_TEXT), nodes=[];
    for (let item=walker.nextNode(); item; item=walker.nextNode()) nodes.push(item);
    return nodes;
  }
  function safeWebUrl(value) {
    try {
      const url=new URL(value);
      return ['http:','https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
    } catch { return null; }
  }
  // Rejoin touching text runs (e.g. a font change inside a DOI), while preserving
  // gaps between columns, words and lines. Native PDF annotation targets take precedence.
  function printedPdfLinks(layer) {
    if (!/https?:\/\/|10\.\d{4,9}\//i.test(layer.textContent)) return [];
    const result=[], spans=[];
    let text='', previous;
    for (const node of textNodes(layer)) {
      if (!node.length) continue;
      const box=node.parentElement.getBoundingClientRect();
      if (previous && (Math.abs(previous.top-box.top)>2 || Math.abs(previous.right-box.left)>2)) text+='\n';
      spans.push({node,start:text.length});
      text+=node.data;previous=box;
    }
    const pattern=/\bhttps?:\/\/[^\s<>"'\u200b，。；、！？【】《》]+|(?<![\w.])10\.\d{4,9}\/[-._;()/:a-z0-9]+/gi;
    let index=0;
    for (const match of text.matchAll(pattern)) {
      // Drop surrounding prose punctuation, retaining matched parentheses in DOI suffixes.
      const token=match[0];
      let closing=0, length=token.length;
      for (const c of token) {
        if (c===')') closing++;
        else if (c==='(') closing--;
      }
      while (length) {
        const c=token[length-1];
        if (c===')' && closing>0) closing--;
        else if (!'.,:;!?'.includes(c)) break;
        length--;
      }
      const literal=token.slice(0,length);
      const url=safeWebUrl(/^10\./.test(literal)?'https://doi.org/'+literal:literal);
      if (!url) continue;
      const start=match.index, end=start+literal.length;
      while (index+1<spans.length && spans[index+1].start<=start) index++;
      const first=spans[index];
      while (index+1<spans.length && spans[index+1].start<end) index++;
      const last=spans[index],range=document.createRange();
      range.setStart(first.node,start-first.start);range.setEnd(last.node,end-last.start);
      result.push({url,box:range.getBoundingClientRect()});
    }
    return result;
  }
  function offsetsToRange(node, start, end) {
    if (!Number.isSafeInteger(start) || end<=start) return null;
    const nodes=textNodes(node), range=document.createRange(); let offset=0, begun=false;
    for (const part of nodes) {
      const next=offset+part.length;
      if (!begun && next>start) {range.setStart(part,start-offset);begun=true;}
      if (begun && next>=end) {range.setEnd(part,end-offset);return range;}
      offset=next;
    }
    return null;
  }
  function selectedPassage(layer, selection) {
    // Stored anchors count DOM text characters. Add the rendered line breaks while
    // mapping those offsets, so a repeated term gets the context of this occurrence.
    const walker=document.createTreeWalker(layer,NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    let content='', offset=0, start, end;
    for (let node=walker.nextNode();node;node=walker.nextNode()) {
      if (node.nodeType===Node.ELEMENT_NODE) {
        if (node.tagName==='BR' || (/^(?:P|LI|H[1-6]|TR|PRE|BLOCKQUOTE)$/.test(node.tagName) && content && !content.endsWith('\n')))
          content+='\n';
        continue;
      }
      const next=offset+node.length;
      if (start===undefined && next>selection.start) start=content.length+selection.start-offset;
      if (end===undefined && next>=selection.end) end=content.length+selection.end-offset;
      content+=node.data;
      offset=next;
    }
    if (start===undefined || end===undefined) return null;
    const text=layer.classList.contains('pr-pdf-text') ? content.slice(start,end).trim() : selection.quote;
    if (!text) return null;
    const budget=600;
    let context;
    if (end-start<=budget) {
      const windowStart=clamp(start-Math.floor((budget-(end-start))/2),0,Math.max(0,content.length-budget));
      context=content.slice(windowStart,windowStart+budget);
    } else {
      context=[content.slice(Math.max(0,start-298),start),content.slice(end,end+298)].filter(Boolean).join(' … ');
    }
    return {text,context:context.trim(),page:selection.page};
  }
  function selectionRects(range, box) {
    if (!range || !box.width || !box.height) return [];
    const rects=[];
    const root=range.commonAncestorContainer,part=document.createRange();
    // Whole-element ranges include ancestor boxes. Measure the selected text
    // nodes themselves, including only the selected slice of the end nodes.
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    for (let node=root.nodeType===Node.TEXT_NODE?root:walker.nextNode();node;node=walker.nextNode()) {
      if (!range.intersectsNode(node)) continue;
      const start=node===range.startContainer?range.startOffset:0;
      const end=node===range.endContainer?range.endOffset:node.length;
      if (!node.data.slice(start,end).trim()) continue;
      part.setStart(node,start);part.setEnd(node,end);
      for (const r of part.getClientRects()) {
        if (r.width<.5 || r.height<1) continue;
        rects.push({x:(r.left-box.left)/box.width,y:(r.top-box.top)/box.height,width:r.width/box.width,height:r.height/box.height});
      }
    }
    return window.paperMarkGeometry.mergeMarkRects(rects,box.height/box.width,{textOnly:true}).slice(0,3000);
  }
  let libraryPromise;
  function pdfLibrary(loadAsset) {
    if (!libraryPromise) libraryPromise=(async()=>{
      const [module, worker]=await Promise.all(['pdf.min.mjs','pdf.worker.min.mjs'].map(loadAsset));
      const url=asset=>URL.createObjectURL(new Blob([bytes(asset)],{type:'text/javascript'}));
      const source=url(module);
      try {
        const pdf=await import(source);
        pdf.GlobalWorkerOptions.workerSrc=url(worker);
        return pdf;
      } finally {URL.revokeObjectURL(source);}
    })().catch(error=>{libraryPromise=null;throw error;});
    return libraryPromise;
  }
  function binaryFactory(loadAsset) {
    const directories={cMapUrl:'cmaps',standardFontDataUrl:'standard_fonts',wasmUrl:'wasm'};
    return class {
      async fetch({kind,filename}) {
        if (!directories[kind] || !/^[\w.-]+$/.test(filename)) throw new Error('无效的 PDF 资源名称');
        return bytes(await loadAsset(directories[kind]+'/'+filename));
      }
    };
  }

  window.createPaperReader = function(container, callbacks={}) {
    container.classList.add('pr-viewer');
    container.innerHTML =
      '<div class="pr-toolbar" id="paper-reader-tools" role="toolbar" aria-label="阅读工具">'+
      '<div class="pr-tgroup">'+button('sticky','便利贴','便利贴')+button('textbox','文本框','文本框')+button('ink','自由画线','自由画线','evidence')+'</div>'+
      '<div class="pr-tgroup">'+button('capture','框选到对话','框选到对话')+button('outline','文档目录','目录')+button('figures','查看论文插图','插图')+button('search','在文档中查找','查找')+'</div>'+
      '<div class="pr-tgroup pr-navigation">'+button('linkBack','返回跳转前的位置','返回原处')+button('prev','上一页')+
      '<label class="pr-page-field"><span class="pr-sr">当前页码</span><input data-r="page" inputmode="numeric" type="text" value="1" aria-label="当前页码"></label><span class="pr-total">/ <span data-r="total">1</span></span>'+
      button('next','下一页')+'</div><div class="pr-tgroup">'+button('less','缩小')+button('fit','适合宽度','100%')+button('more','放大')+'</div>'+
      button('bookmark','添加本页书签','书签')+'</div>'+
      '<div class="pr-drawer" data-r="outlineBox" hidden><nav class="pr-outline" data-r="outlineList" aria-label="章节"></nav></div>'+
      '<div class="pr-search" data-r="searchBox" role="search" hidden><input data-r="query" placeholder="查找全文…" aria-label="全文检索关键词" type="search" maxlength="180"><button type="button" data-r="find">查找</button><button type="button" data-r="hitPrev" aria-label="上一个匹配">‹</button><button type="button" data-r="hitNext" aria-label="下一个匹配">›</button><span data-r="matches" role="status"></span></div>'+
      '<div class="pr-capture-bar" data-r="captureBar" hidden><span data-r="captureNotice" role="status"></span><button type="button">取消框选</button></div>'+
      '<div class="pr-capture-bar" data-r="placeBar" hidden><span data-r="placeNotice" role="status"></span><button type="button">取消放置</button></div>'+
      '<div class="pr-stage" data-r="stage" tabindex="0" aria-label="文档阅读区"><div data-r="sheet" class="pr-sheet"></div></div>'+
      window.paperSelection.markup(button,callbacks)+
      '<div class="pr-context-menu" role="menu" aria-label="原文操作" data-r="contextMenu" hidden></div>'+
      '<div class="pr-notice" role="status" data-r="status" hidden></div>';
    const ui=Object.fromEntries(Array.from(container.querySelectorAll('[data-r]'), node=>[node.dataset.r,node]));
    const quickGroups=['evidence','question','idea'];
    let groupById;
    function setGroups(list) {
      groupById=new Map(list.map(g=>[g.id,g]));
      for(const id of quickGroups) {
        const name=groupById.get(id).label,b=ui[id],title='将选文标记为'+name;
        b.querySelector('span').textContent=name;b.title=title;b.setAttribute('aria-label',title);
        b.style.setProperty('--pr-category',groupById.get(id).color);
      }
      ui.moreGroups.replaceChildren(new Option('其他分类',''),...list.filter(g=>!quickGroups.includes(g.id)).map(g=>new Option(g.label,g.id)));
      positionNotes?.setGroups(list);
      if(marksByPage.has(page)) marksByPage.set(page,[...marksByPage.get(page)]);
      paint();
    }
    const getGroupColor=id=>(groupById.get(id) || groupById.get('idea')).color;
    for (const [value,label] of Object.entries(markStyles)) ui.markStyle.add(new Option(label,value));
    function setDefaultMarkStyle(style) {
      ui.markStyle.value=Object.hasOwn(markStyles,style)?style:'highlight';
      const label=markStyles[ui.markStyle.value];
      ui.markChoice.querySelector('span').textContent=label;
      ui.markChoice.setAttribute('aria-label',label);
      ui.markChoice.title='添加批注 · '+label;
    }
    setDefaultMarkStyle(callbacks.defaultMarkStyle);
    let doc = null, pdf = null, lib = null, loading = null;
    let surface=null,flow=null,continuous=false,dragging=false;
    let page=1, count=0, zoom=1, pages=[], outlineReady=null, currentText='', layer=null, overlay=null;
    const marksByPage=new Map(), emptyMarks=[];
    function indexMarks(value) {
      marksByPage.clear();
      for (const mark of Array.isArray(value)?value:[]) {
        if (!marksByPage.has(mark.page)) marksByPage.set(mark.page,[]);
        marksByPage.get(mark.page).push(mark);
      }
    }
    let canvasZoom=1, wheelTimer=0;
    let version=0, renderVersion=0, searchVersion=0, resizeTimer=0, resizeWidth=0, pageReady=false;
    let hits=[], hitIndex=-1, needle='', selection=null, disposed=false;
    let pageCache=new Map(), activeContent=null, activePage=null, activeViewport=null;
    let figuresByPage=new Map(), visibleFigures=[], mdFigures=null, pointerStart=null, focusTimer;
    const linkHistory=[], legacyStickyLinks=new Map();
    let linkNavigation=0, arrivalTimer;
    let citation=null,citationTimer;
    const signal = new AbortController();
    const navigation=window.paperNavigation?.create({
      ui,signal:signal.signal,run,closePanels,goTo,
      page:()=>page,count:()=>count,marks:n=>marksByPage.get(n)||emptyMarks,
      group:key=>groupById?.get(key),preview:n=>callbacks.pagePreview?.(n),
      chapterPage:async item=>{
        if(item.page)return item.page;
        const dest=typeof item.dest==='string'?await pdf.getDestination(item.dest):item.dest;
        if(!Array.isArray(dest)||!dest.length)return null;
        return 1+(Number.isInteger(dest[0])?dest[0]:await pdf.getPageIndex(dest[0]));
      }
    });
    callbacks.mountToolbar?.(container.querySelector('.pr-toolbar'),ui,signal.signal);
    const listen = (node,event,fn) => node.addEventListener(event,fn,{signal:signal.signal});
    const listenSheet=(event,fn)=>listen(ui.stage,event,e=>{if (ui.sheet.contains(e.target)) fn(e);});
    const status = value => {ui.status.textContent=value || '';ui.status.hidden=!value;};
    function run(fn) {
      return (...args) => Promise.resolve().then(()=>fn(...args)).catch(error=>{
        if (!disposed && !['RenderingCancelledException','AbortError'].includes(error.name)) status('阅读操作未完成：'+error.message);
      });
    }
    function release(view) {
      if (!view || view.disposed) return;
      view.disposed=true;
      view.renderTask?.cancel();view.textTask?.cancel();
      if (view.canvas) view.canvas.width=view.canvas.height=1;
      view.pdfPage?.cleanup();
    }
    function cancelRender() {
      clearTimeout(wheelTimer);wheelTimer=0;
      closeContextMenu();
      positionNotes?.cancel();
      capture?.cancel();
      renderVersion++;pageReady=false;
      flow?.destroy();flow=null;release(surface);surface=null;
    }
    function clearSelection() {
      selection=null;floating.update(null);
      const s=window.getSelection();
      if (s?.anchorNode && ui.sheet.contains(s.anchorNode)) s.removeAllRanges();
    }
    function refreshControls() {
      ui.page.value=String(page);ui.page.size=String(count).length;ui.total.textContent=String(count);
      ui.outline.disabled=!count;
      navigation?.changedPage();
      ui.figures.hidden=doc?.kind==='text';ui.figures.disabled=!pageReady || !figureViewer;
      ui.capture.hidden=!capture;ui.capture.disabled=!pageReady;
      if (!callbacks.mountToolbar) ui.sticky.parentElement.hidden=!positionNotes && !inkNotes;
      ui.sticky.hidden=ui.textbox.hidden=!positionNotes;ui.ink.hidden=!inkNotes;
      ui.sticky.disabled=ui.textbox.disabled=ui.ink.disabled=!pageReady;
      ui.prev.disabled=page<=1;ui.next.disabled=page>=count;
      ui.linkBack.hidden=!linkHistory.length;
      ui.less.disabled=zoom<=0.5;ui.more.disabled=zoom>=3;
      const percentage=Math.round(zoom*100)+'%';
      ui.fit.querySelector('span').textContent=percentage;
      ui.fit.title='当前 '+percentage+' · 点击适宽 · Ctrl / ⌘ + 滚轮缩放';
      const bookmarked=marksByPage.get(page)?.some(m=>m.type==='bookmark') || false;
      ui.bookmark.setAttribute('aria-pressed',String(bookmarked));
      ui.bookmark.title=bookmarked?'本页已添加书签':'添加本页书签';
    }
    function readingOrigin() {
      const box=ui.stage.getBoundingClientRect(),style=getComputedStyle(ui.stage);
      return {x:box.left+parseFloat(style.paddingLeft),y:box.top+parseFloat(style.paddingTop)};
    }
    function readingPosition() {
      const sheet=ui.sheet.getBoundingClientRect(),origin=readingOrigin();
      if (!sheet.width || !sheet.height || !ui.stage.clientHeight) return null;
      const position={x:clamp((origin.x-sheet.left)/sheet.width,0,1),y:clamp((origin.y-sheet.top)/sheet.height,0,1)};
      if (sheet.top>origin.y+1) position.inset=clamp((sheet.top-origin.y)/ui.stage.clientHeight,0,1);
      // Text documents reflow. Prefer the character near the top of the
      // viewport, retaining normalized coordinates as a fallback.
      if (doc.kind!=='pdf' && position.y>0 && layer) {
        const content=layer.getBoundingClientRect();
        const at=document.caretRangeFromPoint?.(content.left+4,origin.y+8);
        if (at?.startContainer.nodeType===Node.TEXT_NODE && layer.contains(at.startContainer)) {
          const prefix=document.createRange();prefix.selectNodeContents(layer);
          prefix.setEnd(at.startContainer,at.startOffset);
          const char=prefix.toString().length;
          const rect=offsetsToRange(layer,char,char+1)?.getBoundingClientRect();
          if (rect?.height && Math.abs(rect.top-origin.y)<100) {
            position.char=char;position.lineOffset=rect.top-origin.y;
          }
        }
      }
      return position;
    }
    function restorePosition(position) {
      if (!position) return;
      const origin=readingOrigin(),sheet=ui.sheet.getBoundingClientRect();
      const text=Number.isInteger(position.char) && doc.kind!=='pdf'
        ? offsetsToRange(layer,position.char,position.char+1)?.getBoundingClientRect() : null;
      const y=text?.height ? text.top-(position.lineOffset || 0)
        : sheet.top+(position.y || 0)*sheet.height-(position.inset || 0)*ui.stage.clientHeight;
      ui.stage.scrollBy(sheet.left+(position.x || 0)*sheet.width-origin.x,y-origin.y);
    }
    function progress() {
      if (doc && !disposed && pageReady) callbacks.onProgress?.({page,pageCount:count,zoom,position:readingPosition()});
    }
    listen(ui.stage,'scroll',()=>{
      if (!pageReady || wheelTimer || dragging) return;
      flow?.scroll();progress();
    });
    function hitPage(event) {
      if (flow && !dragging) flow.interaction(event.target);
    }
    for (const name of ['pointerdown','contextmenu','focusin'])
      ui.stage.addEventListener(name,hitPage,{capture:true,signal:signal.signal});
    ui.stage.addEventListener('pointerdown',e=>{dragging=e.button===0;},{capture:true,signal:signal.signal});
    for (const name of ['pointerup','pointercancel','blur'])
      window.addEventListener(name,()=>{dragging=false;},{capture:name!=='blur',signal:signal.signal});
    listen(ui.stage,'pointermove',e=>{
      if (ui.sheet.querySelector('.pr-placement-target,.pr-capture-layer')) hitPage(e);
    });
    function selectedRange() {
      const s=window.getSelection();
      if (!pageReady || !layer || !s?.rangeCount || s.isCollapsed) return null;
      const r=s.getRangeAt(0);
      return layer.contains(r.startContainer) && layer.contains(r.endContainer) ? r : null;
    }
    function selectionFromRange(r) {
      const quote=window.getSelection().toString().trim();
      if (!quote) return null;
      const prefix=document.createRange();prefix.selectNodeContents(layer);
      prefix.setEnd(r.startContainer,r.startOffset);
      const start=prefix.toString().length, end=start+r.toString().length;
      const rects=selectionRects(r, ui.sheet.getBoundingClientRect());
      return {page,quote,start,end,rects,anchor:{start,end,rects}};
    }
    function selectionChanged() {
      if (ui.actions.contains(document.activeElement) || ui.contextMenu.contains(document.activeElement)) return;
      const selected=window.getSelection();
      if (flow && !selected?.isCollapsed) flow.interaction(selected?.anchorNode);
      const range=selectedRange();
      selection=range && selectionFromRange(range);
      floating.update(selection);
    }
    const floating=window.paperSelection.create({ui,callbacks,listen,signal:signal.signal,run,clearSelection,selectionChanged});
    listen(ui.actions,'mousedown',event=>{if (event.target.closest('button')) event.preventDefault();});
    async function translate(value) {
      const passage=value && layer && selectedPassage(layer,value);
      if (!passage) return;
      // Mouse double-clicks and drags can include a space around the same word.
      const raw=layer.textContent.slice(value.start,value.end);
      const anchor={...value.anchor,start:value.start+raw.length-raw.trimStart().length,
        end:value.start+raw.trimEnd().length};
      status('');
      const placement=floating.openCard(value);
      try {
        const result=await callbacks.onTranslate({...passage,...placement},{...value,anchor});
        if (!result?.accepted) floating.closeCard(placement.cardId);
        return result;
      } catch (error) {
        floating.closeCard(placement.cardId);
        throw error;
      }
    }
    if (ui.translate) listen(ui.translate,'click',run(()=>translate(selection)));
    function annotate(value,group) {
      if (!value) return;
      clearSelection();
      return callbacks.onAnnotate?.({...value,style:ui.markStyle.value,...(group?{group}:{})});
    }
    listen(ui.markStyle,'change',()=>setDefaultMarkStyle(ui.markStyle.value));
    listen(ui.markChoice,'click',run(()=>annotate(selection)));
    listen(ui.copyQuote,'click',run(async()=>{
      if (!selection) return;
      const current=selection;
      await window.paperSelection.copy(current.quote);
      if (selection===current) clearSelection();
    }));
    for (const group of quickGroups) listen(ui[group],'click',run(()=>annotate(selection,group)));
    listen(ui.moreGroups,'change',run(()=>{
      const id=ui.moreGroups.value;ui.moreGroups.value='';
      if(id) return annotate(selection,id);
    }));
    listen(ui.ask,'click',run(()=>{if (selection) {const value=selection;clearSelection();return callbacks.onAsk?.(value);}}));
    if(ui.lesson) listen(ui.lesson,'click',run(()=>{if (selection) {const value=selection;clearSelection();return callbacks.onLesson(value);}}));

    function guardRead(operation) {
      return loading?.guard ? loading.guard(operation) : operation;
    }
    function cacheText(cache,number,text) {
      if (cache.size>=120 && !cache.has(number)) cache.delete(cache.keys().next().value);
      cache.set(number,text);
    }
    async function pageText(number) {
      if (!Number.isInteger(number) || number<1 || number>count || !doc) return '';
      if (doc.kind!=='pdf') return pages[number-1];
      if (pageCache.has(number)) return pageCache.get(number);
      const source = pdf, cache=pageCache;
      const text = await guardRead((async()=>{
        const p=await source.getPage(number);
        const content=p===activePage && activeContent ? activeContent : await p.getTextContent();
        return plainContent(content);
      })());
      cacheText(cache,number,text);return text;
    }
    async function pagePreview(number) {
      if (!doc || !Number.isInteger(number) || number<1 || number>count) return null;
      if (doc.kind!=='pdf') return pages[number-1];
      const source=pdf,ticket=version;
      const p=await guardRead(source.getPage(number));
      if (ticket!==version) return null;
      const base=p.getViewport({scale:1}),viewport=p.getViewport({scale:Math.min(160/base.width,240/base.height)});
      const canvas=el('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
      await guardRead(p.render({canvas,viewport,background:'#fff'}).promise);
      return ticket===version?canvas:null;
    }
    function paintedRange(mark,pageBox,layer) {
      const a=mark.anchor || mark;
      if (doc.kind==='pdf' && a.rects?.length) return window.paperMarkGeometry.mergeMarkRects(a.rects,pageBox.height/pageBox.width);
      let range=offsetsToRange(layer,a.start,a.end);
      if (range && mark.quote && range.toString().trim()!==mark.quote.trim()) range=null;
      if (!range && mark.quote) {
        const index=layer.textContent.indexOf(mark.quote);
        if (index>=0) range=offsetsToRange(layer,index,index+mark.quote.length);
      }
      if (range) return selectionRects(range,pageBox);
      return window.paperMarkGeometry.mergeMarkRects(a.rects,pageBox.height/pageBox.width);
    }
    function drawBoxes(rects,cls,id,title,color,target=overlay) {
      for (const r of rects || []) {
        if (!(r.width>0 && r.height>0)) continue;
        const box=el('span',cls);
        box.style.cssText='left:'+r.x*100+'%;top:'+r.y*100+'%;width:'+r.width*100+'%;height:'+r.height*100+'%';
        if (id) {box.dataset.mark=id;box.title=title;}
        if (color) {
          box.style.setProperty('--mark-color',color);
          box.style.setProperty('--pr-custom-fill',color+'38');
        }
        target.append(box);
      }
    }
    function paint() {
      if (flow) for (const item of flow.all()) paintSheet(item);
      else paintSheet(surface);
    }
    function paintSheet(item) {
      if (!item?.ready || item.disposed) return;
      const {sheet,layer,overlay,number}=item;
      overlay.replaceChildren();
      const currentMarks=marksByPage.get(number) || emptyMarks;
      const pageBox=sheet.getBoundingClientRect();
      positionNotes?.render(currentMarks,sheet);
      inkNotes?.render(currentMarks,sheet);
      for (const m of currentMarks) if (!m.type || m.type==='annotation') {
        const group=groupById.get(m.group) || groupById.get('evidence');
        const style=Object.hasOwn(markStyles,m.style)?m.style:'legacy';
        drawBoxes(paintedRange(m,pageBox,layer),'pr-ink pr-'+style+' pr-'+group.id,
          m.id,[group.label,markStyles[style],m.text,...(m.tags || []).map(t=>'#'+t)].filter(Boolean).join(' · '),m.color || group.color,overlay);
      }
      if (needle && hits[hitIndex]?.page===number) {
        const match=resolvedSearchRange(hits[hitIndex],layer);
        if (match) drawBoxes(selectionRects(match,pageBox),'pr-hit',null,null,null,overlay);
      }
      if (citation?.page===number) {
        const range=offsetsToRange(layer,citation.start,citation.end);
        drawBoxes(selectionRects(range,pageBox),'pr-citation',null,null,null,overlay);
      }
    }
    function clearCitation() {
      if (!citation) return;
      clearTimeout(citationTimer);citation=null;
      overlay?.querySelectorAll('.pr-citation').forEach(box=>box.remove());
    }
    function locateQuote(n,quote) {
      if (disposed || !pageReady || page!==n || !layer) return;
      clearCitation();
      // PDF.js emits <br> separately. They delimit words, but don't count
      // towards the UTF-16 offsets used by the DOM or existing annotations.
      const breaks=new Set();
      if (doc.kind==='pdf') {
        let offset=0;
        const walker=document.createTreeWalker(layer,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT);
        for (let node=walker.nextNode();node;node=walker.nextNode()) {
          if (node.nodeType===Node.TEXT_NODE) offset+=node.length;
          else if (node.tagName==='BR') breaks.add(offset);
        }
      }
      const match=window.paperCitations.locate(layer.textContent,quote,breaks);
      if (match.reason) return match.reason;
      const sheet=ui.sheet.getBoundingClientRect();
      const rects=selectionRects(offsetsToRange(layer,match.start,match.end),sheet);
      if (!rects.length) return 'unreadable';
      citation={...match,page};
      drawBoxes(rects,'pr-citation');
      const first=overlay.querySelector('.pr-citation').getBoundingClientRect(),view=ui.stage.getBoundingClientRect();
      const dx=first.left<view.left || first.right>view.right ?
        first.left-view.left-Math.max(16,(ui.stage.clientWidth-first.width)/2) : 0;
      // Keep the beginning of a page in view for quotes near the top, even
      // when the preceding sheet is mounted in continuous mode.
      const dy=Math.max(sheet.top-readingOrigin().y,first.top-view.top-ui.stage.clientHeight*.3);
      ui.stage.scrollBy(dx,dy);flow?.retainPage();progress();
      citationTimer=setTimeout(clearCitation,5500);
      return 'located';
    }
    function resolvedSearchRange(hit,layer) {
      const normalized=normalizedText(layer.textContent), found=matchOffsets(normalized.clean,needle);
      // Text extraction can synthesize spaces across PDF spans. Match on the
      // same whitespace-neutral form in the visible layer as in the index.
      const start=found[hit.occurrence];
      if (start==null) return null;
      return offsetsToRange(layer,normalized.offsets[start],normalized.offsets[start+needle.length-1]+1);
    }
    function focusMark(id) {
      const box=Array.from(ui.sheet.querySelectorAll('[data-mark],[data-note-id]')).find(n=>n.dataset.mark===id || n.dataset.noteId===id);
      if (!box) return false;
      box.scrollIntoView({block:'nearest',inline:'nearest'});box.classList.remove('pr-pulse');
      void box.offsetWidth;box.classList.add('pr-pulse');return true;
    }
    function listFigures(n) {
      if(n<1 || n>count || !doc) return [];
      if(mdFigures) return mdFigures.list(n);
      if(!pdf) return [];
      const cache=figuresByPage;
      if(!cache.has(n)) {
        const pending=pdf.getPage(n).then(p=>window.paperPdfFigures.inspect(p,lib))
          .catch(error=>{cache.delete(n);throw error;});
        cache.set(n,pending);
      }
      return cache.get(n);
    }
    async function renderFigure(figure,options) {
      if(mdFigures) return mdFigures.render(figure,options);
      const src=pdf, pdfPage=await src.getPage(figure.page);
      if(src!==pdf || options?.signal?.aborted) throw new DOMException('已取消','AbortError');
      return window.paperPdfFigures.draw(pdfPage,figure.box||{x:0,y:0,width:1,height:1},options);
    }
    async function captureFigure(fig,signal) {
      let source;
      if(mdFigures) source=await mdFigures.render(fig,{signal});
      else {
        const pdfPage=await pdf.getPage(fig.page);signal.throwIfAborted();
        const vp=pdfPage.getViewport({scale:1}),box=fig.box||{x:0,y:0,width:1,height:1};
        const aspect=(vp.width*box.width)/(vp.height*box.height);
        source=await window.paperPdfFigures.draw(pdfPage,box,{width:Math.min(1,aspect)*window.paperCapture.maxEdge,signal});
      }
      try {return await window.paperCapture.encode(source,fig.page,signal);}
      finally {if(source instanceof HTMLCanvasElement) source.width=source.height=1;}
    }
    const capture=callbacks.onCapture && window.paperCapture?.controller({
      sheet:ui.sheet,stage:ui.stage,trigger:ui.capture,bar:ui.captureBar,notice:ui.captureNotice,
      render:async(box,signal)=>{
        const targetPage=page;
        if(doc.kind==='pdf') return captureFigure({page:targetPage,box},signal);
        const source=await window.paperCapture.renderHtml(ui.sheet,box,signal);
        try {return await window.paperCapture.encode(source,targetPage,signal);}
        finally {source.width=source.height=1;}
      },attach:callbacks.onCapture
    });
    ui.capture.hidden=!capture;ui.capture.setAttribute('aria-pressed','false');
    listen(ui.capture,'click',()=>{if(pageReady && capture) {positionNotes?.suspend();inkNotes?.suspend();closePanels();clearSelection();capture.toggle();}});
    const positionNotes=callbacks.onPlaceNote && window.paperPositionNotes?.create({
      sheet:ui.sheet,stage:ui.stage,buttons:{sticky:ui.sticky,textbox:ui.textbox},bar:ui.placeBar,notice:ui.placeNotice,signal:signal.signal,
      pageNumber:()=>page,getTextboxDefaults:callbacks.getTextboxDefaults,onSaveTextbox:callbacks.onSaveTextbox,getGroupColor,
      createTextboxTagEditor:callbacks.createTextboxTagEditor,
      onStart:()=>{inkNotes?.suspend();capture?.cancel();closePanels();closeContextMenu();clearSelection();},
      onPlace:(noteKind,placement)=>{clearSelection();return callbacks.onPlaceNote({page,noteKind,placement});},
      onMove:callbacks.onMoveNote,onOpen:id=>callbacks.onMarkClick?.(id),
      onError:err=>{if (!disposed) status('位置笔记操作未完成：'+err.message);}
    });
    const inkNotes=callbacks.onSaveInk && window.paperInkNotes?.create({
      sheet:ui.sheet,stage:ui.stage,button:ui.ink,bar:ui.placeBar,pageNumber:()=>page,
      getDefaults:callbacks.getInkDefaults,getGroupColor,onSave:callbacks.onSaveInk,onOpen:id=>callbacks.onMarkClick?.(id),
      onStart:()=>{positionNotes?.suspend();capture?.cancel();closePanels();closeContextMenu();clearSelection();},
      onError:err=>{if (!disposed) status(err.message);},signal:signal.signal
    });
    async function locateFigure(figure) {
      const ticket=version; await goTo(figure.page);
      if(ticket!==version || disposed) return;
      if(mdFigures) {mdFigures.locate(figure,layer);return;}
      if(!figure.box || !overlay) return;
      overlay.querySelector('.pr-figure-location')?.remove();
      drawBoxes([figure.box],'pr-figure-location pr-pulse');
      const indicator=overlay.lastElementChild;
      indicator?.scrollIntoView({block:'center',inline:'center'});
      clearTimeout(focusTimer);focusTimer=setTimeout(()=>indicator?.remove(),1400);
    }
    const figureViewer=window.createFigureViewer?.(container,{
      kind:()=>doc?.kind,page:()=>page,count:()=>count,listPage:listFigures,
      render:renderFigure,locate:locateFigure,resolveFigure:figure=>mdFigures?.resolve(figure),
      capture:capture?captureFigure:null,attach:callbacks.onCapture
    });
    ui.figures.setAttribute('aria-haspopup','dialog');
    listen(ui.figures,'click',run(()=>{
      if(!pageReady || !figureViewer) return;
      if(doc.kind==='markdown' && /(?:^|\n)检索结果摘要(?:\n|$)/.test(pages[0]) && /（摘要）$/.test(doc.title||'')) {
        status('当前打开的是检索摘要。要看论文插图，请从检索结果点「阅读全文」，或将全文 PDF 导入书库。'); return;
      }
      capture?.cancel(); return figureViewer.open(null,ui.figures);
    }));
    function hitFigure(event) {
      if(!visibleFigures.length || event.target.closest('.pr-pdf-text span,.pr-pdf-text br')) return;
      const r=ui.sheet.getBoundingClientRect();
      const x=(event.clientX-r.left)/r.width, y=(event.clientY-r.top)/r.height;
      return visibleFigures.find(f=>f.box && x>=f.box.x && x<=f.box.x+f.box.width && y>=f.box.y && y<=f.box.y+f.box.height);
    }
    function textCaretUnderLink(x,y) {
      const links=ui.sheet.querySelector('.pr-pdf-links');
      if(!links) return null;
      links.hidden=true;
      try {
        const caret=document.caretRangeFromPoint(x,y);
        return caret && layer?.contains(caret.startContainer) ? caret : null;
      } finally { links.hidden=false; }
    }
    listenSheet('pointerdown',event=>{
      pointerStart={x:event.clientX,y:event.clientY};
      // Chromium may change a selection as part of a right click. Keep only a selection
      // that already covered the pointer before the browser ran its default behavior.
      if (event.button===2) {
        const range=selectedRange();
        pointerStart.contextSelection=range && Array.from(range.getClientRects()).some(rect=>containsPoint(rect,event.clientX,event.clientY))
          ? selectionFromRange(range) : null;
      }
      if(event.pointerType==='mouse' && event.button===0 && event.target.closest('.pr-pdf-link'))
        pointerStart.caret=textCaretUnderLink(event.clientX,event.clientY);
    });
    listenSheet('pointermove',event=>{
      // A click follows the PDF link. A drag beginning on linked words still selects the paper text.
      if(pointerStart?.caret && (event.buttons & 1) && Math.hypot(event.clientX-pointerStart.x,event.clientY-pointerStart.y)>5) {
        const end=textCaretUnderLink(event.clientX,event.clientY), start=pointerStart.caret;
        if(end) {
          pointerStart.dragged=true;
          window.getSelection()?.setBaseAndExtent(start.startContainer,start.startOffset,end.startContainer,end.startOffset);
        }
      }
      if(doc?.kind==='pdf' && !event.buttons) ui.sheet.classList.toggle('pr-over-figure',!!hitFigure(event));
    });
    ui.stage.addEventListener('click',event=>{
      if(event.detail && pointerStart?.dragged) {event.preventDefault();event.stopPropagation();}
    },{capture:true,signal:signal.signal});
    listen(ui.stage,'pointerleave',()=>ui.sheet.classList.remove('pr-over-figure'));
    function containsPoint(rect,x,y) {
      return x>=rect.left && x<=rect.right && y>=rect.top && y<=rect.bottom;
    }
    function marksAt(x,y) {
      const ids=new Set();
      // Hit test the viewing rectangles without blocking text selection or dragging across a mark.
      for (const box of overlay?.querySelectorAll('[data-mark]') || [])
        if (containsPoint(box.getBoundingClientRect(),x,y)) ids.add(box.dataset.mark);
      return [...ids];
    }
    let wordSegmenter;
    function wordAt(x,y) {
      if (!layer) return null;
      const caret=document.caretRangeFromPoint?.(x,y);
      const pos=caret ? null : document.caretPositionFromPoint?.(x,y);
      const node=caret?.startContainer ?? pos?.offsetNode, offset=caret?.startOffset ?? pos?.offset;
      if (node?.nodeType!==Node.TEXT_NODE || !layer.contains(node)) return null;
      if (node.parentElement.closest('a,button,input,textarea,select,[contenteditable="true"]')) return null;
      const text=node.data;
      let parts;
      if (typeof Intl.Segmenter==='function') {
        wordSegmenter ??= new Intl.Segmenter('zh',{granularity:'word'});
        const segments=wordSegmenter.segment(text);
        parts=[segments.containing(offset),segments.containing(offset-1)].filter(s=>s?.isWordLike);
      } else {
        parts=Array.from(text.matchAll(/[\p{L}\p{M}\p{N}]+/gu),m=>({index:m.index,segment:m[0]}));
      }
      // The nearest caret may sit on the right half of a letter, or on a nearby line
      // when the user clicked a margin. A word must actually cover the pointer.
      for (const part of parts) {
        const r=document.createRange();
        r.setStart(node,part.index);r.setEnd(node,part.index+part.segment.length);
        if ([...r.getClientRects()].some(rect=>containsPoint(rect,x,y))) return r;
      }
      return null;
    }
    function closeContextMenu(focusStage=false) {
      if (ui.contextMenu.hidden) return;
      ui.contextMenu.hidden=true;ui.contextMenu.replaceChildren();
      floating.update(selection);
      if (focusStage) ui.stage.focus({preventScroll:true});
    }
    function showContextMenu(event,keyboard=false) {
      const note=event.target.closest('.pr-placed-note,.pr-ink-note');
      if (capture?.isActive() || (!note && event.target.closest('input,textarea,select,button,[contenteditable="true"]'))) return;
      const range=!note && selectedRange();
      const rects=range ? [...range.getClientRects()].filter(r=>r.width && r.height) : [];
      if (note) rects.push(note.getBoundingClientRect());
      if (keyboard && !rects.length) return;
      const x=keyboard?rects[0].left:event.clientX, y=keyboard?rects[0].bottom:event.clientY;
      let value;
      if (!note && !keyboard && pointerStart && 'contextSelection' in pointerStart &&
          Math.hypot(x-pointerStart.x,y-pointerStart.y)<5) {
        value=pointerStart.contextSelection;
        delete pointerStart.contextSelection;
      } else if (range && (keyboard || rects.some(r=>containsPoint(r,x,y)))) value=selectionFromRange(range);
      const ids=note ? [note.dataset.noteId] : callbacks.onMarkClick ? marksAt(x,keyboard?rects[0].top+rects[0].height/2:y) : [];
      if (!note && !keyboard && !value && !event.target.closest('a')) {
        const word=wordAt(x,y);
        if (word) {
          const s=window.getSelection();
          s.removeAllRanges();s.addRange(word);
          value=selectionFromRange(word);
          selection=value;
        }
      }
      const placement=positionNotes && !note && pageReady && (value || !event.target.closest('a')) && positionNotes.point(x,y);
      if (!value && !ids.length && !placement) return;
      const menu=ui.contextMenu;
      menu.replaceChildren();
      function item(label,invoke) {
        const b=el('button','',label);b.type='button';b.setAttribute('role','menuitem');
        b.onclick=run(()=>{closeContextMenu();return invoke();});menu.append(b);
      }
      if (value) {
        if (callbacks.onAnnotate) item('添加批注',()=>annotate(value));
        if (callbacks.onTranslate) item('翻译',()=>translate(value));
        if (callbacks.onAsk) item('问 AI',()=>{clearSelection();return callbacks.onAsk(value);});
        item('复制原文',()=>window.paperSelection.copy(value.quote));
      }
      if (ids.length) {
        item('编辑标注',()=>callbacks.onMarkClick(ids[0],ids,'edit'));
        item('删除标注',()=>callbacks.onMarkClick(ids[0],ids,'delete'));
      }
      if (placement) {
        item('在此贴便利贴',()=>positionNotes.place('sticky',placement));
        item('在此写文本框',()=>positionNotes.place('textbox',placement));
      }
      event.preventDefault();
      menu.hidden=false;
      floating.update(selection);
      const viewer=container.getBoundingClientRect();
      const left=Math.max(4,viewer.left+4), top=Math.max(4,viewer.top+4);
      menu.style.left=clamp(x+2,left,Math.max(left,Math.min(innerWidth,viewer.right)-menu.offsetWidth-4))+'px';
      menu.style.top=clamp(y+2,top,Math.max(top,Math.min(innerHeight,viewer.bottom)-menu.offsetHeight-4))+'px';
      if (keyboard) menu.firstElementChild.focus({preventScroll:true});
    }
    listenSheet('contextmenu',event=>showContextMenu(event));
    listen(document,'pointerdown',event=>{if (!ui.contextMenu.contains(event.target)) closeContextMenu();});
    listen(document,'keydown',event=>{
      if ((event.key==='ContextMenu' || (event.shiftKey && event.key==='F10')) &&
          !document.querySelector('dialog[open]') && !ui.actions.contains(event.target) &&
          (ui.stage.contains(event.target) || (event.target===document.body && selectedRange()))) {
        showContextMenu(event,true);return;
      }
      if (ui.contextMenu.hidden) return;
      if (event.key==='Escape') {event.preventDefault();closeContextMenu(true);return;}
      if (event.key==='Tab') {closeContextMenu();return;}
      const options=Array.from(ui.contextMenu.children), current=options.indexOf(document.activeElement);
      if (['ArrowDown','ArrowUp','Home','End'].includes(event.key)) {
        event.preventDefault();
        let index;
        if (event.key==='Home') index=0;
        else if (event.key==='End') index=options.length-1;
        else if (event.key==='ArrowUp') index=current>0?current-1:options.length-1;
        else index=(current+1)%options.length;
        options[index].focus({preventScroll:true});
      }
    });
    listen(ui.contextMenu,'mousedown',event=>event.preventDefault());
    listen(ui.stage,'scroll',()=>closeContextMenu());
    listen(window,'resize',()=>closeContextMenu());
    listen(window,'blur',()=>closeContextMenu());
    listenSheet('click',run(event=>{
      if(event.target.closest('.pr-pdf-link,.pr-pdf-note,.pr-placed-note,.pr-ink-note,.pr-placement-target')) return;
      if (window.getSelection()?.toString().trim()) return;
      const ids=marksAt(event.clientX,event.clientY);
      if (ids.length && callbacks.onMarkClick) return callbacks.onMarkClick(ids[0],ids,'edit');
      if(doc?.kind==='pdf' && pointerStart && Math.hypot(event.clientX-pointerStart.x,event.clientY-pointerStart.y)<6) {
        const figure=hitFigure(event);
        if(figure) return figureViewer?.open(figure,ui.figures);
      }
    }));
    async function legacyStickyDestination(book,source,annotations,note,text,current) {
      // 0.10 exports have appendix-to-source links only. Match the precise
      // destination, source page and the entry's opening text before jumping.
      if (legacyStickyLinks.has(note.id)) return legacyStickyLinks.get(note.id);
      const compact=value=>value.replace(/\s/g,'');
      const opening=compact(text).slice(0,12);
      const ambiguous=annotations.some(other=>{
        if (other===note || other.subtype!=='Text' || !other.rect) return false;
        const otherOpening=compact(other.contentsObj?.str || '').slice(0,12);
        return Math.abs(other.rect[0]-note.rect[0])<=.05 && Math.abs(other.rect[3]-note.rect[3])<=.05 &&
          (otherOpening.startsWith(opening) || opening.startsWith(otherOpening));
      });
      if (ambiguous) return null;
      for (let n=book.numPages;n>source.pageNumber && current();n--) {
        const candidate=await book.getPage(n);
        const items=await candidate.getAnnotations({intent:'display'});
        const returns=items.filter(item=>item.subtype==='Link' &&
          ['回到论文原页','定位原文标注'].includes(item.contentsObj?.str));
        if (!returns.length) break;
        for (const link of returns) {
          const [ref,mode,x,y]=Array.isArray(link.dest) ? link.dest : [];
          const label=compact(link.overlaidText || '');
          if (mode?.name!=='XYZ' || !Number.isFinite(x) || !Number.isFinite(y) ||
            ref?.num!==source.ref?.num || ref?.gen!==source.ref?.gen ||
            Math.abs(x-note.rect[0])>.05 || Math.abs(y-note.rect[3])>.05 ||
            !label.startsWith('便利贴·') || !label.includes('定位原文'+opening)) continue;
          const dest=[candidate.ref,{name:'XYZ'},link.rect[0],link.rect[3]+4,null];
          if (book===pdf) legacyStickyLinks.set(note.id,dest);
          return dest;
        }
      }
      if (current() && book===pdf) legacyStickyLinks.set(note.id,null);
      return null;
    }
    function addPdfLinks(sheet, annotations, viewport, annotationCanvases, source, layer) {
      const links=el('div','pr-pdf-links'), reserved=[];
      const stickyDestinations=new Map(), byId=new Map(annotations.map(item=>[item.id,item]));
      // PDF.js does not expose annotation /NM. The exporter keeps each Text,
      // its Popup, and its outbound Link together in the page annotation array.
      for (let i=0;i<annotations.length;i++) {
        const note=annotations[i];
        if (note.subtype!=='Text') continue;
        let link=annotations[i+1];
        if (link?.id===note.popupRef) link=annotations[i+2];
        if (link?.subtype==='Link' && link.contentsObj?.str==='查看便利贴全文' && link.dest) {
          stickyDestinations.set(note.id,link.dest);
        }
      }
      function addEmbedded(item) {
        const sticky=item.subtype==='Text', text=item.contentsObj?.str || byId.get(item.popupRef)?.contentsObj?.str;
        const readable=callbacks.onEmbeddedNote && (sticky || item.subtype==='FreeText') && typeof text==='string' && text.trim();
        const canvas=annotationCanvases?.get(item.id);
        if (!readable && !canvas) return;
        const [x1,y1,x2,y2]=viewport.convertToViewportRectangle(item.rect);
        let left=Math.min(x1,x2),top=Math.min(y1,y2),width=Math.abs(x2-x1),height=Math.abs(y2-y1);
        if (item.noRotate && (annotationCanvases || !item.hasAppearance)) {
          // The separate PDF.js appearance canvas stays upright, hinged at the
          // unrotated annotation rectangle's upper-left point.
          [left,top]=viewport.convertToViewportPoint(item.rect[0],item.rect[3]);
          const scale=Math.hypot(viewport.transform[0],viewport.transform[1]);
          width=(item.rect[2]-item.rect[0])*scale;height=(item.rect[3]-item.rect[1])*scale;
        }
        if (!(width>0 && height>0)) return;
        const node=readable ? el('button','pr-pdf-note') : canvas;
        if (!readable) node.className='pr-pdf-appearance';
        node.style.cssText='left:'+left+'px;top:'+top+'px;width:'+width+'px;height:'+height+'px';
        if (readable) {
          node.type='button';
          node.dataset.kind=sticky?'sticky':'textbox';
          node.title=sticky?'打开 PDF 中的便利贴':'阅读 PDF 文本框全文';
          node.setAttribute('aria-label',node.title);
          if (canvas) node.append(canvas);
          else if (!item.hasAppearance || (sticky && item.titleObj?.str==='便利贴')) {
            if (sticky) node.classList.add('pr-note-icon');
            else {node.classList.add('pr-pdf-note-preview');node.textContent=text;}
          }
          const sourceNumber=source.pageNumber, book=pdf;
          const outbound=stickyDestinations.get(item.id);
          const jumpToAppendix=sticky && (outbound || item.titleObj?.str==='便利贴') ? async current=>{
            const dest=outbound || await legacyStickyDestination(book,source,annotations,item,text,current);
            if (!dest || !current() || book!==pdf) return false;
            await navigateSection({dest});
            return true;
          } : undefined;
          node.onclick=run(()=>callbacks.onEmbeddedNote({kind:node.dataset.kind,text,page:sourceNumber,jumpToAppendix}));
          reserved.push({left,top,right:left+width,bottom:top+height});
        }
        links.append(node);
      }
      function add(box,url,item) {
        const a=el('a','pr-pdf-link');
        a.style.cssText='left:'+box.left+'px;top:'+box.top+'px;width:'+(box.right-box.left)+'px;height:'+(box.bottom-box.top)+'px';
        a.draggable=false;
        a.title=url || item.contentsObj?.str || '跳转到文内引用';
        a.setAttribute('aria-label',a.title);
        if (url) {
          a.href=url;a.target='_blank';a.rel='noopener noreferrer';
        } else {
          a.href='#pdf-destination';
          a.onclick=event=>{
            event.preventDefault();
            run(()=>navigateSection({dest:item.dest,locateNote:item.contentsObj?.str==='定位原文标注'}))();
          };
        }
        links.append(a);
      }
      for (const item of annotations) {
        // Invisible, Hidden and NoView annotations have no on-screen hit target.
        if (!item.rect || (item.annotationFlags & (1|2|32))) continue;
        if (item.subtype!=='Link') {addEmbedded(item);continue;}
        if (item.noHTML) continue;
        const url=item.url && safeWebUrl(item.url);
        const rects=[];
        if (item.quadPoints?.length) {
          for (let i=0;i+7<item.quadPoints.length;i+=8) {
            const points=item.quadPoints;
            rects.push([points[i],points[i+1],points[i+6],points[i+7]]);
          }
        } else rects.push(item.rect);
        for (const rect of rects) {
          const [x1,y1,x2,y2]=viewport.convertToViewportRectangle(rect);
          const left=Math.max(0,Math.min(x1,x2)), top=Math.max(0,Math.min(y1,y2));
          const box={left,top,right:Math.min(viewport.width,Math.max(x1,x2)),bottom:Math.min(viewport.height,Math.max(y1,y2))};
          if (box.left>=box.right || box.top>=box.bottom) continue;
          reserved.push(box);
          if (url || item.dest) add(box,url,item);
        }
      }
      const pageBox=sheet.getBoundingClientRect();
      if (pageBox.width && pageBox.height) for (const item of printedPdfLinks(layer)) {
        const x=viewport.width/pageBox.width, y=viewport.height/pageBox.height;
        const box={left:(item.box.left-pageBox.left)*x, top:(item.box.top-pageBox.top)*y,
          right:(item.box.right-pageBox.left)*x, bottom:(item.box.bottom-pageBox.top)*y};
        if (box.left>=box.right || box.top>=box.bottom) continue;
        if (reserved.some(r=>r.left<box.right && r.right>box.left && r.top<box.bottom && r.bottom>box.top)) continue;
        add(box,item.url);
      }
      if (links.childElementCount) sheet.append(links);
    }
    function zoomAnchor(clientX,clientY) {
      const bounds=ui.sheet.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return null;
      const x=clamp(clientX,bounds.left,bounds.right), y=clamp(clientY,bounds.top,bounds.bottom);
      return {x,y,u:(x-bounds.left)/bounds.width,v:(y-bounds.top)/bounds.height};
    }
    function restoreAnchor(anchor) {
      if (!anchor) return;
      const bounds=ui.sheet.getBoundingClientRect();
      ui.stage.scrollBy(bounds.left+bounds.width*anchor.u-anchor.x,bounds.top+bounds.height*anchor.v-anchor.y);
    }
    // All pages use the same renderer. Only the active page owns the keyboard,
    // selection and editing controllers. Neighboring pages stay directly selectable.
    async function renderSurface(item) {
      const {sheet,number}=item;
      const stale=()=>item.disposed || disposed;
      const width=Math.max(120,ui.stage.clientWidth-parseFloat(getComputedStyle(ui.stage).paddingLeft)*2);
      sheet.dataset.page=number;
      const overlay=item.overlay=el('div','pr-overlay');
      overlay.setAttribute('aria-hidden','true');
      if (doc.kind==='pdf') {
        const pdfPage=await pdf.getPage(number);
        if (stale()) return;
        item.pdfPage=pdfPage;
        const base=pdfPage.getViewport({scale:1});
        const viewport=item.viewport=pdfPage.getViewport({scale:(width/base.width)*zoom});
        sheet.style.width=viewport.width+'px';sheet.style.height=viewport.height+'px';
        sheet.style.setProperty('--pr-point-size',viewport.scale+'px');
        const canvas=item.canvas=el('canvas','pr-canvas');canvas.setAttribute('aria-label','原文第 '+number+' 页');
        const budget=continuous?4_000_000:7_000_000;
        const ratio=Math.min(window.devicePixelRatio||1,2,Math.sqrt(budget/(viewport.width*viewport.height)),
          16384/viewport.width,16384/viewport.height);
        canvas.width=Math.max(1,Math.floor(viewport.width*ratio));canvas.height=Math.max(1,Math.floor(viewport.height*ratio));
        const layer=item.layer=el('div','pr-pdf-text');
        sheet.append(canvas,layer,overlay);
        layer.style.setProperty('--total-scale-factor',String(viewport.scale*(pdfPage.userUnit || 1)));
        const annotationData=pdfPage.getAnnotations({intent:'display'}).catch(()=>[]);
        const lettering=(async()=>{
          try {
            const content=await pdfPage.getTextContent();
            if (stale()) return;
            item.content=content;item.text=plainContent(content);cacheText(pageCache,number,item.text);
            callbacks.onPageText?.(number,item.text);
            if (item.text) {
              item.textTask=new lib.TextLayer({textContentSource:content,container:layer,viewport});
              await item.textTask.render();
            } else item.notice='此页没有可选文字。点「插图 → 框选看图」可放大局部，也可以添加书签或写笔记。';
          } catch {
            if (!stale()) item.notice='此页的文字层无法读取。你仍可以查看原页、添加书签或写笔记。';
          }
        })();
        const annotations=await annotationData;
        if (stale()) return;
        // Keep very large or malformed annotation rectangles on the page canvas.
        const own=annotations.filter(a=>a.hasOwnCanvas && a.rect);
        const scale=Math.hypot(viewport.transform[0],viewport.transform[1])*ratio;
        const area=own.reduce((sum,a)=>{
          const w=Math.ceil(Math.abs(a.rect[2]-a.rect[0])*scale),h=Math.ceil(Math.abs(a.rect[3]-a.rect[1])*scale);
          return w>16384 || h>16384 ? Infinity : sum+w*h;
        },0);
        const annotationCanvases=callbacks.onEmbeddedNote && own.length && area<=budget ? new Map() : undefined;
        item.renderTask=pdfPage.render({canvasContext:canvas.getContext('2d',{alpha:false}),viewport,background:'#ffffff',annotationCanvasMap:annotationCanvases,
          transform:[canvas.width/viewport.width,0,0,canvas.height/viewport.height,0,0]});
        await Promise.all([item.renderTask.promise,lettering]);
        if (stale()) return;
        addPdfLinks(sheet,annotations,viewport,annotationCanvases,pdfPage,layer);
        item.renderTask=item.textTask=null;
      } else {
        sheet.classList.add('pr-typeset');sheet.style.height='';sheet.style.fontSize=(16*zoom)+'px';
        const layer=item.layer=el('article','pr-prose');
        item.text=pages[number-1];
        if (mdFigures) mdFigures.mount(layer,item.text,number);
        else if (doc.kind==='markdown') markdownContent(layer,item.text);
        else layer.append(el('div','pr-plain',item.text));
        sheet.append(layer,overlay);
      }
      item.ready=true;
      paintSheet(item);
    }
    function activate(item) {
      if (item.disposed || !item.ready || disposed) return;
      const changing=ui.sheet!==item.sheet;
      if (changing) {
        clearCitation();
        closeContextMenu();clearSelection();ui.sheet.classList.remove('pr-over-figure');
        delete ui.sheet.dataset.r;ui.sheet=item.sheet;ui.sheet.dataset.r='sheet';
        positionNotes?.setSheet(ui.sheet);inkNotes?.setSheet(ui.sheet);capture?.setSheet(ui.sheet);
      }
      surface=item;page=item.number;
      layer=item.layer;overlay=item.overlay;currentText=item.text || '';
      activePage=item.pdfPage;activeContent=item.content;activeViewport=item.viewport;
      pageReady=true;visibleFigures=[];pointerStart=null;refreshControls();
      status(item.notice);
      if (changing) {
        const marks=marksByPage.get(page) || emptyMarks;
        positionNotes?.render(marks);inkNotes?.render(marks);
        progress();
      }
      if (doc.kind==='pdf' && figureViewer) {
        Promise.resolve(listFigures(page)).then(items=>{
          if (surface===item && !item.disposed)
            visibleFigures=items.filter(f=>!f.galleryOnly).sort((a,b)=>a.box.width*a.box.height-b.box.width*b.box.height);
        }).catch(()=>{});
      }
    }
    function render(resetScroll=true,anchor=null,position=null) {
      return guardRead(renderPage(resetScroll,anchor,position));
    }
    async function renderPage(resetScroll,anchor,position) {
      cancelRender();clearSelection();
      refreshControls();status('');activePage=activeContent=activeViewport=layer=overlay=null;visibleFigures=[];pointerStart=null;
      if (resetScroll) ui.stage.scrollTo(0,0);
      const sheet=ui.sheet;sheet.replaceChildren();sheet.className='pr-sheet';sheet.style.cssText='';
      canvasZoom=zoom;
      const first=surface={number:page,sheet};
      await renderSurface(first);
      if (first.disposed || disposed) return;
      activate(first);
      if (continuous && count>1) {
        flow=window.paperContinuous.create({stage:ui.stage,count,first,activate,dispose:release,
          load:item=>guardRead(renderSurface(item)),seek:run((n,position)=>goTo(n,position))});
      }
      if (anchor) restoreAnchor(anchor);
      else if (position) restorePosition(position);
      flow?.retainPage();
    }
    async function goTo(n,position=null) {
      if (!count) return;
      clearCitation();
      const target=clamp(Math.round(Number(n)||1),1,count);
      if (target===page && pageReady && !position) return;
      page=target;currentText='';await render(true,null,position);progress();
    }
    async function setContinuous(enabled) {
      if (continuous===!!enabled) return continuous;
      continuous=!!enabled;
      if (count && pageReady) {
        const position=readingPosition();
        await render(true,null,position);progress();
      }
      return continuous;
    }
    async function setZoom(value) {
      if (!count) return;
      const stage=ui.stage.getBoundingClientRect();
      const anchor=zoomAnchor(stage.left+stage.width/2,stage.top+stage.height/2);
      zoom=clamp(Math.round(value*100)/100,.5,3);
      await render(false,anchor);progress();
    }
    ui.stage.addEventListener('wheel',event=>{
      if (!event.ctrlKey && !event.metaKey) return;
      // This must run synchronously before Chromium zooms the surrounding DSH window.
      event.preventDefault();
      if (!count || !layer || !event.deltaY) return;
      if (!wheelTimer) flow?.interaction(event.target);
      const unit=event.deltaMode===1 ? 16 : event.deltaMode===2 ? ui.stage.clientHeight : 1;
      const next=clamp(zoom*Math.pow(1.15,-event.deltaY*unit/100),.5,3);
      if (next===zoom) return;
      const {clientX,clientY}=event;
      const anchor=zoomAnchor(clientX,clientY);
      clearSelection();capture?.cancel();
      zoom=next;
      if (doc.kind==='pdf') {
        // Scale the existing bitmap and its text/annotation layers together during a gesture.
        // Repaint the PDF at the final resolution once the wheel settles.
        ui.sheet.style.zoom=String(zoom/canvasZoom);
        clearTimeout(wheelTimer);
        wheelTimer=setTimeout(run(async()=>{await render(false,zoomAnchor(clientX,clientY));progress();}),120);
      } else {
        if (flow) for (const item of flow.all()) item.sheet.style.fontSize=(16*zoom)+'px';
        else ui.sheet.style.fontSize=(16*zoom)+'px';
        paint();
      }
      restoreAnchor(anchor);refreshControls();progress();
    },{passive:false,signal:signal.signal});
    listen(ui.prev,'click',run(()=>goTo(page-1)));listen(ui.next,'click',run(()=>goTo(page+1)));
    listen(ui.page,'change',run(()=>goTo(ui.page.value).finally(refreshControls)));
    listen(ui.page,'keydown',e=>{if (e.key==='Enter') {e.preventDefault();ui.page.blur();}});
    listen(ui.less,'click',run(()=>setZoom(zoom-.25)));listen(ui.more,'click',run(()=>setZoom(zoom+.25)));
    listen(ui.fit,'click',run(()=>setZoom(1)));listen(ui.bookmark,'click',run(()=>callbacks.onBookmark?.({page})));
    listen(ui.stage,'keydown',run(event=>{
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key==='ArrowLeft' && page>1) {event.preventDefault();return goTo(page-1);}
      if (event.key==='ArrowRight' && page<count) {event.preventDefault();return goTo(page+1);}
    }));
    async function getOutline() {
      if (doc.kind==='pdf') return await pdf.getOutline() || [];
      const roots=[], ancestors=[];
      if (doc.kind==='markdown') pages.forEach((text,index)=>{
        const headings=window.paperProse?.headings ? window.paperProse.headings(text) : fallbackHeadings(text);
        for (const [headingIndex,{level,title}] of headings.entries()) {
          while (ancestors.length && ancestors.at(-1).level>=level) ancestors.pop();
          const entry={title,level,page:index+1,headingIndex,items:[]};
          (ancestors.at(-1)?.items ?? roots).push(entry);
          ancestors.push(entry);
        }
      });
      return roots;
    }
    function fallbackHeadings(text) {
      const headings=[];
      let code=false;
      for (const line of text.split('\n')) {
        if (/^\s*```/.test(line)) {code=!code;continue;}
        const match=!code && /^(#{1,6})\s+(.+)/.exec(line);
        if (match) headings.push({level:match[1].length,title:match[2]});
      }
      return headings;
    }
    function appendOutlineItems(list,items) {
      for (const item of items) {
        const title=item.title?.trim() || '未命名章节';
        const canJump=Boolean(item.page || item.dest);
        const li=el('li'), row=el('div','pr-outline-row');
        li.append(row);list.append(li);
        if (item.items?.length) {
          const children=el('ul'), toggle=el('button','pr-outline-toggle');
          toggle.type='button';
          children.hidden=true;
          row.append(toggle);li.append(children);
          if (!canJump) toggle.append(document.createTextNode(title));
          const setLabel=()=>{
            toggle.setAttribute('aria-expanded',String(!children.hidden));
            toggle.title=(children.hidden?'展开':'折叠')+'「'+title+'」';
            toggle.setAttribute('aria-label',toggle.title);
          };
          setLabel();
          toggle.onclick=()=>{
            if (!children.hasChildNodes()) appendOutlineItems(children,item.items);
            children.hidden=!children.hidden;
            setLabel();
          };
        }
        if (canJump) {
          const jump=el('button','pr-outline-title',title);
          jump.type='button';jump.onclick=run(()=>navigateSection(item));row.append(jump);
          navigation?.watchChapter(jump,item);
        } else if (!item.items?.length) {
          row.append(el('span','pr-outline-title',title));
        }
      }
    }
    async function navigateSection(item) {
      const ticket=version, nav=++linkNavigation, sourceRender=renderVersion;
      const previous={page,zoom,left:ui.stage.scrollLeft,top:ui.stage.scrollTop,position:readingPosition()};
      let target=item.page, destination;
      if (!target) {
        destination=typeof item.dest==='string'?await pdf.getDestination(item.dest):item.dest;
        if (!Array.isArray(destination) || !destination.length) throw new Error('此链接的目标在文档中找不到。');
        target=Number.isInteger(destination[0])?destination[0]+1:(await pdf.getPageIndex(destination[0]))+1;
        if (!Number.isInteger(target) || target<1 || target>count) throw new Error('此链接的目标页码无效。');
      }
      if (ticket!==version || nav!==linkNavigation || sourceRender!==renderVersion) return;
      ui.outlineBox.hidden=true;ui.outline.setAttribute('aria-expanded','false');
      await goTo(target);
      if (ticket!==version || nav!==linkNavigation || page!==target || !pageReady) return;
      if (item.page && doc.kind==='markdown') {
        const h=layer.querySelectorAll('h1,h2,h3,h4,h5,h6')[item.headingIndex];
        h?.scrollIntoView({block:'nearest'});
      } else if (activeViewport && destination) {
        const [,mode,a,b,c,d]=destination;
        const [left,bottom,right,top]=activePage.view;
        const fallback=(value,otherwise)=>Number.isFinite(value)?value:otherwise;
        let rect;
        switch (mode?.name) {
          case 'XYZ': rect=[fallback(a,left),fallback(b,top),fallback(a,left),fallback(b,top)];break;
          case 'FitH': case 'FitBH': rect=[left,fallback(a,top),right,fallback(a,top)];break;
          case 'FitV': case 'FitBV': rect=[fallback(a,left),bottom,fallback(a,left),top];break;
          case 'FitR': if ([a,b,c,d].every(Number.isFinite)) rect=[a,b,c,d];break;
        }
        if (rect) {
          const [x1,y1,x2,y2]=activeViewport.convertToViewportRectangle(rect);
          const sheet=ui.sheet.getBoundingClientRect(), stage=ui.stage.getBoundingClientRect();
          const x=Math.min(x1,x2), y=Math.min(y1,y2);
          const inset=item.locateNote ? 32 : 6;
          ui.stage.scrollBy(sheet.left-stage.left+x-inset,sheet.top-stage.top+y-inset);
          if (item.locateNote && mode?.name==='XYZ') {
            ui.sheet.querySelector('.pr-note-arrival')?.remove();
            const marker=el('span','pr-note-arrival');
            marker.setAttribute('aria-hidden','true');
            marker.style.left=x+'px'; marker.style.top=y+'px';
            ui.sheet.append(marker);
            clearTimeout(arrivalTimer);
            arrivalTimer=setTimeout(()=>marker.remove(),2300);
          }
        } else restorePosition({x:0,y:0});
        if (previous.page!==page || previous.left!==ui.stage.scrollLeft || previous.top!==ui.stage.scrollTop) {
          linkHistory.push(previous);
          if(linkHistory.length>100) linkHistory.shift();
          refreshControls();
        }
      }
    }
    listen(ui.linkBack,'click',run(async()=>{
      const saved=linkHistory.pop();
      if(!saved) return;
      clearCitation();
      const ticket=version, nav=++linkNavigation;
      if (page!==saved.page || zoom!==saved.zoom || !pageReady) {
        page=saved.page;zoom=saved.zoom;await render();progress();
      }
      if(ticket!==version || nav!==linkNavigation || page!==saved.page) return;
      if (saved.position || continuous) restorePosition(saved.position || {x:0,y:0});
      else ui.stage.scrollTo(saved.left,saved.top);
      flow?.retainPage();progress();
      refreshControls();ui.stage.focus({preventScroll:true});
    }));
    function closePanels() {
      ui.outlineBox.hidden=ui.searchBox.hidden=true;
      ui.outline.setAttribute('aria-expanded','false');ui.search.setAttribute('aria-expanded','false');
    }
    listen(ui.outline,'click',run(async()=>{
      if (!doc) return;
      const open=ui.outlineBox.hidden;closePanels();if (!open) return;
      ui.outlineBox.hidden=false;ui.outline.setAttribute('aria-expanded','true');
      navigation?.opened();
      if (outlineReady) return;
      ui.outlineList.textContent='正在读取目录…';
      const ticket=version;
      outlineReady=getOutline();
      try {
        const entries=await outlineReady;
        if (ticket!==version) return;
        if (!entries.length) {ui.outlineList.textContent='此文档没有内置目录。可以输入页码或查找全文。';return;}
        const list=el('ul');appendOutlineItems(list,entries);ui.outlineList.replaceChildren(list);
      } catch (error) {
        if (ticket!==version) return;
        outlineReady=null;ui.outlineList.textContent='目录未能加载，请重新打开目录重试。';throw error;
      }
    }));
    function normalizedText(raw) {
      let clean='';const offsets=[];
      for (let i=0;i<raw.length;i++) if (!/\s/.test(raw[i])) {
        const lower=raw[i].toLowerCase();clean+=lower;
        for (let j=0;j<lower.length;j++) offsets.push(i);
      }
      return {clean,offsets};
    }
    function matchOffsets(text, query) {
      const found=[];if (!query) return found;
      for (let i=text.indexOf(query);i>=0 && found.length<1000;i=text.indexOf(query,i+query.length)) found.push(i);
      return found;
    }
    async function jumpHit(i) {
      if (!hits.length) return;
      hitIndex=(i+hits.length)%hits.length;
      const target=hits[hitIndex];await goTo(target.page);paint();
      overlay?.querySelector('.pr-hit')?.scrollIntoView({block:'nearest'});
      ui.matches.textContent=(hitIndex+1)+' / '+hits.length+' 处'+(hits.length===1000?'以上':'');
      ui.hitPrev.disabled=ui.hitNext.disabled=hits.length<2;
    }
    async function search() {
      const query=ui.query.value.trim(), localNeedle=normalizedText(query).clean;
      const ticket=++searchVersion;
      hits=[];hitIndex=-1;needle=localNeedle;paint();ui.hitPrev.disabled=ui.hitNext.disabled=true;
      if (!localNeedle) {ui.matches.textContent='';return;}
      ui.matches.textContent='正在查找…';
      const result=[];
      for (let n=1;n<=count && result.length<1000;n++) {
        const original=await pageText(n);
        if (ticket!==searchVersion) return;
        let visible=original;
        if (doc.kind==='markdown') {
          const extracted=el('article');markdownContent(extracted,original);visible=extracted.textContent;
        }
        const text=normalizedText(visible).clean;
        const locations=matchOffsets(text,localNeedle);
        for (let j=0;j<locations.length && result.length<1000;j++) result.push({page:n,occurrence:j});
        if (n%8===0) {ui.matches.textContent='正在查找，第 '+n+' / '+count+' 页';await new Promise(r=>setTimeout(r,0));}
      }
      if (ticket!==searchVersion) return;
      hits=result;
      if (hits.length) await jumpHit(0); else ui.matches.textContent='没有找到匹配文字';
    }
    listen(ui.search,'click',()=>{
      const open=ui.searchBox.hidden;closePanels();if (!open) return;
      ui.searchBox.hidden=false;ui.search.setAttribute('aria-expanded','true');ui.query.focus();
    });
    listen(ui.find,'click',run(search));
    listen(ui.query,'keydown',e=>{if (e.key==='Enter' && !e.isComposing) {e.preventDefault();run(search)();}});
    listen(ui.hitPrev,'click',run(()=>jumpHit(hitIndex-1)));listen(ui.hitNext,'click',run(()=>jumpHit(hitIndex+1)));
    const observer=new ResizeObserver(()=>{
      const w=ui.stage.clientWidth;
      if (!w || w===resizeWidth) return;
      resizeWidth=w;clearTimeout(resizeTimer);
      if (doc && pageReady) resizeTimer=setTimeout(run(()=>{
        const box=ui.stage.getBoundingClientRect();
        const anchor=ui.stage.scrollTop || ui.stage.scrollLeft ? zoomAnchor(box.left+12,box.top+12) : null;
        return render(false,anchor);
      }),110);
    });
    observer.observe(ui.stage);
    async function open(input) {
      clearCitation();
      const ticket=++version;++searchVersion;++linkNavigation;linkHistory.length=0;legacyStickyLinks.clear();cancelRender();
      figureViewer?.reset(); mdFigures?.destroy();mdFigures=null;figuresByPage=new Map();visibleFigures=[];
      const previous=loading;loading=null;pdf=null;doc=null;
      await previous?.destroy().catch(()=>{});
      if (disposed || ticket!==version) return;
      doc=input;count=0;page=1;indexMarks(input.marks);outlineReady=null;ui.outlineList.replaceChildren();pageCache=new Map();currentText='';refreshControls();
      pages=[];needle='';hits=[];hitIndex=-1;closePanels();ui.query.value=ui.matches.textContent='';
      ui.hitPrev.disabled=ui.hitNext.disabled=true;clearSelection();status('正在排版原文…');
      if (doc.kind==='pdf') {
        if (!callbacks.loadPdfAsset) throw new Error('未连接本机 PDF 组件。');
        lib=await pdfLibrary(callbacks.loadPdfAsset);
        if (ticket!==version) return;
        const options={useWorkerFetch:false,cMapPacked:true,
          BinaryDataFactory:binaryFactory(callbacks.loadPdfAsset),useSystemFonts:true,isEvalSupported:false,enableXfa:false};
        loading=input.readRange
          ? window.paperPdfRange.openRangePdf(lib,input.size,input.readRange,options)
          : lib.getDocument({...options,data:bytes(input.data)});
        let nextDocument;
        try {nextDocument=await loading.promise;}
        catch(error) {
          if (ticket!==version) return;
          if (error.name==='PasswordException') throw new Error('这是需要密码的 PDF。请导入已解锁的本地副本。');
          if (/array buffer allocation|invalid typed array length|out of memory/i.test(error.message))
            throw new Error('当前 PDF 引擎无法为这份文件分配足够的连续内存。可以关闭其他文档后重试，或将 PDF 按章节拆分。');
          throw new Error('无法打开 PDF：'+error.message);
        }
        if (ticket!==version) return;
        pdf=nextDocument;
        count=pdf.numPages;
      } else {
        const decoded=typeof input.data==='string'?input.data:new TextDecoder().decode(bytes(input.data));
        if(doc.kind==='markdown' && window.paperMarkdownFigures) {
          mdFigures=window.paperMarkdownFigures.create(decoded,{id:input.id,images:input.images||[],call:callbacks.figureCall,
            open:(fig,trigger)=>figureViewer?.open(fig,trigger||ui.figures),onLayout:()=>{if(ticket===version) paint();}});
        }
        pages=mdFigures?mdFigures.paginate(textPages,input.pageCount):textPages(decoded);
        count=pages.length;mdFigures?.setPages(pages);
      }
      page=clamp(parseInt(input.page,10)||1,1,count);zoom=clamp(Number(input.zoom)||1,.5,3);
      continuous=!!input.continuous;
      let position=input.readingPosition;
      if (Number.isSafeInteger(input.launchPage) && input.launchPage>=1 && input.launchPage<=count) {
        page=input.launchPage;
        if (Number.isSafeInteger(input.returnPage) && input.returnPage>=1 && input.returnPage<=count && (input.returnPage!==page || input.citation))
          linkHistory.push({page:input.returnPage,zoom,left:0,top:0,position:input.returnPage===input.page?position:null});
        if (page!==input.page || input.returnPage) position=null;
      }
      resizeWidth=ui.stage.clientWidth;
      await render(true,null,position);if (ticket===version) progress();
    }
    function destroy() {
      clearCitation();
      disposed=true;++version;++searchVersion;cancelRender();signal.abort();observer.disconnect();
      figureViewer?.destroy();mdFigures?.destroy();figuresByPage.clear();clearTimeout(focusTimer);
      clearTimeout(resizeTimer);clearTimeout(arrivalTimer);loading?.destroy().catch(()=>{});doc=null;
      container.replaceChildren();container.classList.remove('pr-viewer');
    }
    refreshControls();
    setGroups(callbacks.groups || window.paperAssetTags.builtinGroups);
    return {open,goTo,focusMark,setDefaultMarkStyle,setGroups,setMarks(value){indexMarks(value);refreshControls();paint();},
      setContinuous,get continuous(){return continuous;},pagePreview,locateQuote,readingPosition,
      pageText,getPageText:pageText,getPageCount:()=>count,get pageCount(){return count;},
      get hasEmbeddedFigures(){return !!mdFigures?.hasEmbedded;},
      context:()=>({page,text:currentText,selection}),destroy};
  };
  window.createPaperReader.markStyles=markStyles;
  window.createPaperReader.pdfLibrary=pdfLibrary;
  window.createPaperReader.binaryFactory=binaryFactory;
})();
