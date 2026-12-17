import { createWordbookClient } from './translation-card.js';
import { createAnswerBookmark } from './answer-bookmark.js';
import citations from '../ui/citations.cjs';

window.__ModuleLoader__.load({
  id: 'paper-reader-dsh',
  factory: require => {
    const React = require('react');
    const h = React.createElement;
    const panelId = 'paper-reader';
    const modelMethods = new Set(['preview', 'ask', 'imageModels','lessonModels','lessonEfforts','lessonStart','lessonTest','lessonRetry']);
    const allowedMethods = new Set([
      'lessonInfo','lessonSettings','lessonTemplate','lessonSaveTemplate','lessonDeleteTemplate',
      'lessonJobs','lessonCancel','lessonAnswer','lessonRead','lessonOpen','lessonEdit',
      'storageInfo','storageSettings','storageBackup','storageExport','storageMigrate','storageOpen',
      'list', 'get', 'readFile', 'importFile', 'beginImport', 'importChunk', 'finishImport', 'abortImport', 'progress',
      'listFolders','createFolder','moveFolder','removeFolder','moveDocuments',
      'saveAsset', 'removeAsset', 'restoreAssetState', 'newThread', 'deleteThread', 'exportMarkdown', 'backup', 'restore',
      'getPrefs','setPrefs','getGroups','saveGroup','renameDoc','deleteDoc','searchAssets', 'indexPages', 'readPages', 'readerAsset',
      'beginImage','saveImage','readImage', 'beginPdfExport','readPdfExport','finishPdfExport',
      'wordbookSettings','paperWords','wordbookEntries','wordHint','setMastered','setShelfInfo', ...modelMethods
    ]);

    function activeRoute(ctx) {
      // ModelDirectory is the same source DSH's composer and /model picker use.
      // When opened from an empty workspace, the host resolves its live default.
      const byId = ctx.sessions.list.getSnapshot().byId;
      const session = Object.values(byId).find(row => row.retainedBy.mainView > 0);
      if (!session || !ctx.sessions.binding(session.id)) return undefined;
      const selected = ctx.modelDirectories.directoryFor(session.id).store.getSnapshot().current;
      return selected ? { provider: selected.provider, model: selected.model, reasoningEffort:selected.reasoningEffort } : undefined;
    }

    const paperId = /^[a-f0-9]{64}$/;
    const paperUri = /我正在阅读的论文位置：paper-reader:\/\/document\/([a-f0-9]{64})(?:#page=(\d+))?(?=\s|$)/g;
    const validPage = n => Number.isSafeInteger(n) && n > 0;
    // Older search and reader plugins stored a bare document ID in this key.
    // Keep an in-memory copy for browsers that disable sessionStorage.
    let pendingLaunch;
    function rememberLaunch(target) {
      pendingLaunch = target;
      try { sessionStorage.setItem('paper-reader-launch-id', JSON.stringify(target)); } catch {}
    }
    function takeLaunch() {
      let raw;
      try {
        raw = sessionStorage.getItem('paper-reader-launch-id');
        sessionStorage.removeItem('paper-reader-launch-id');
      } catch {}
      let value = pendingLaunch;
      pendingLaunch = null;
      if (raw) {
        if (paperId.test(raw)) return {docId:raw};
        try { value = JSON.parse(raw); } catch { return null; }
      }
      return value && paperId.test(value.docId) ? value : null;
    }

    function paperQuestion(text, from = 0) {
      paperUri.lastIndex = from;
      const m = paperUri.exec(text);
      if (!m) return;
      const page = Number(m[2] || text.slice(paperUri.lastIndex).match(/\n提问位置：阅读器第 (\d+) 页/)?.[1]);
      const count = Number(text.slice(paperUri.lastIndex).match(/\n阅读器总页数：(\d+)\b/)?.[1]);
      if (validPage(page)) return {start:m.index, end:paperUri.lastIndex, data:{docId:m[1], page, count}};
    }
    function citedPages(blocks) {
      const pages = new Map();
      for (const block of blocks || []) {
        if (block.kind !== 'text') continue;
        for (const {page,quote} of citations.read(block.text)) {
          if (!pages.has(page)) pages.set(page,new Set());
          if (quote) pages.get(page).add(quote);
        }
      }
      return pages;
    }
    function toolPaper(result) {
      if (result?.kind !== 'tool-result' || result.isError) return;
      try {
        if (result.name === 'paper_reader_page_image') {
          const args = JSON.parse(result.call.argsRaw);
          return {docId:args.docId, pages:[{page:args.page}]};
        }
        if (result.name === 'paper_reader_pages' || result.name === 'paper_reader_open_file') {
          return JSON.parse(result.content?.find(value=>value.type==='text')?.text);
        }
      } catch { /* Older or interrupted tool logs may have incomplete JSON. */ }
    }
    function turnPapers(chat, turnNumber) {
      const papers = new Map();
      let origin;
      for (const key of chat.locations.getTurn(turnNumber)) {
        const node = chat.nodes.get(key);
        if (node?.kind === 'user') {
          for (const part of node.data.content || []) {
            if (part.type === 'text') origin = paperQuestion(part.text)?.data || origin;
          }
        } else if (node?.kind === 'tool-call') {
          const doc = toolPaper(node.data.root);
          if (!doc || !paperId.test(doc.docId)) continue;
          const paper = papers.get(doc.docId) || {docId:doc.docId, pages:new Set()};
          if (doc.title) paper.title=doc.title;
          if (validPage(doc.pageCount)) paper.count=doc.pageCount;
          for (const item of doc.pages || []) paper.pages.add(item.page);
          papers.set(doc.docId,paper);
        }
      }
      if (origin && !papers.has(origin.docId)) papers.set(origin.docId,{docId:origin.docId,count:origin.count,pages:new Set()});
      return {papers, origin};
    }
    function navigationForTurn(chat, turn, cited) {
      let context=turnPapers(chat,turn.turn);
      if (context.papers.size || !cited.size) return context;
      // A follow-up may cite the preceding answer without calling a reader tool
      // again. Stop at a change of topic or an ambiguous multi-paper exchange.
      const order=chat.timeline.turnOrder;
      for (let i=order.indexOf(turn.turn)-1; i>=0; i--) {
        const previous=chat.timeline.turns.get(order[i]);
        if (!previous) break;
        context=turnPapers(chat,previous.turn);
        if (context.papers.size===1) return context;
        if (context.papers.size || !citedPages(previous.data.get('turn-tail')?.closing?.blocks).size) break;
      }
      return {papers:new Map()};
    }
    function registerPaperNavigation(ctx) {
      const AnswerBookmark=createAnswerBookmark(React,host,paperQuestion);
      function open(target) {
        rememberLaunch(target);
        ctx.layout.selectPanel(panelId);
      }
      const style = {color:'inherit',font:'inherit',cursor:'pointer',textDecoration:'underline',textUnderlineOffset:3};
      function link(label, target, key) {
        const title=target.citation ? '在原文中定位「'+target.citation+'」' : undefined;
        return h('button', {key, type:'button', title, style, onClick:()=>open(target)}, label);
      }
      ctx.uiConversation.userText.register({
        id:'paper-reader-source', order:20,
        match(text, from) {
          const match = paperQuestion(text, from);
          if (match) return {id:'paper-reader-source', ...match};
        },
      });
      ctx.slots.inject('conversation.user.text.node', () => ctx.slots.register({
        name:'conversation.user.text.node', key:'paper-reader-source', priority:100,
      }, ({node, interactive, raw}) => interactive ? link('返回原阅读页 · 第 '+node.data.page+' 页', node.data) : raw));
      ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
        name:'conversation.chat.turnTail', id:'paper-reader-pages', order:20,
        inject:sessionId=>({readChat:()=>ctx.uiConversation.binding(ctx.sessions.binding(sessionId)).snapshot.getSnapshot().views.get('chat')}),
      }, ({turn, readChat}) => {
        const chat = readChat();
        if (!chat) return null;
        // Chat's turn-local index is also reconstructed when a session is reopened.
        const cited=citedPages(turn.data.get('turn-tail')?.closing?.blocks);
        const {origin,papers}=navigationForTurn(chat,turn,cited);
        if (!papers.size) return null;
        const links = [], docs = [...papers.values()];
        for (const [page,quotes] of cited) {
          const candidates = docs.filter(d=>(!d.count || page<=d.count) && (docs.length===1 || d.pages.has(page)));
          for (const doc of candidates) {
            const label = (docs.length>1 ? (doc.title || '论文')+' · ' : '')+'第 '+page+' 页';
            const target = {docId:doc.docId,page};
            if (origin?.docId===doc.docId) target.returnPage=origin.page;
            if (!quotes.size) links.push(link(label,target,doc.docId+'-'+page));
            let i=0;
            for (const citation of quotes) {
              i++;
              const suffix=quotes.size>1 ? ' · 引文 '+i : '';
              links.push(link(label+suffix,{...target,citation},doc.docId+'-'+page+'-'+i));
            }
          }
        }
        if (origin) links.push(link('返回原阅读页 · 第 '+origin.page+' 页',origin,'return'));
        if (origin && turn.data.get('turn-tail')?.closing?.blocks?.some(b=>b.kind==='text' && b.text?.trim())) {
          links.push(h(AnswerBookmark,{key:'save-answer',chat,turn,origin,style}));
        }
        if (!links.length) return null;
        return h('nav', { 'aria-label':'论文页码', style:{display:'flex',flexWrap:'wrap',gap:'4px 12px',alignItems:'center',fontSize:'0.88em'} }, links);
      }));
    }

    async function host(method, params, modelRoute, signal) {
      // Desktop's preload owns its IPC transport. Web uses its existing DSH login cookie.
      const transport = window.__DSH_TRANSPORT__?.fetch ?? window.fetch.bind(window);
      const response = await transport('api/paper-reader', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin', body: JSON.stringify({ method, params, modelRoute }), signal,
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'DSH 服务未响应（HTTP ' + response.status + '）。');
      return result.value;
    }

    function translateSelection(wordbook,params,frame,notify,onManual) {
      const { id, title, page, text, context, annotation } = params || {};
      if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id) || !Number.isSafeInteger(page) || page < 1 ||
          typeof text !== 'string' || !text.trim()) {
        throw new Error('请在论文正文中选中要翻译的文字。');
      }
      const detail = {
        text, context: typeof context === 'string' ? context.slice(0, 600) : '',
        pageTitle: typeof title === 'string' ? title.slice(0, 200) : '',
        pagePath: 'paper-reader://document/' + id + '#page=' + page,
      };
      wordbook.openPaper({...detail, annotationSaved:params.annotationSaved,
        cardId:params.cardId, viewportAnchor:params.viewportAnchor,theme:params.theme,
        onClose:()=>notify({event:'translation-closed',cardId:params.cardId}),
        onRecorded:()=>notify({event:'wordbook-changed',docId:id}),
        onManual:()=>onManual({docId:id,page,annotation}),
        async onAnnotate(entry) {
          const note=[entry.phonetic,entry.translation].filter(Boolean).join('\n');
          const {asset,change}=await host('saveAsset',{id,createOnly:true,history:true,asset:{
            ...annotation,type:'annotation',style:'wavy',page,text:note,
          }});
          window.dispatchEvent(new CustomEvent('paper-reader:translation-saved',{
            detail:{docId:id,asset,change,historyToken:params.historyToken,cardId:params.cardId}
          }));
        },
      },frame);
      return {accepted:true};
    }

    async function askAgent(ctx, params, isActive) {
      const question = typeof params?.question === 'string' ? params.question.trim() : '';
      const anchor = typeof params?.anchor === 'string' ? params.anchor.trim() : '';
      const selection = typeof params?.selection === 'string' ? params.selection.trim() : '';
      const images = params?.images ?? [];
      if (selection.length > 120000) throw new Error('单次提问的选文最多 120000 个字符，请缩短选区。');
      if (!Array.isArray(images) || images.length > 3 || images.some(image =>
        !Number.isSafeInteger(image?.page) || image.page < 1 || !['image/png','image/jpeg'].includes(image.mediaType) ||
        typeof image.data !== 'string' || !image.data.length || image.data.length > 4 * Math.ceil(1024 * 1024 / 3))) {
        throw new Error('截图数据无效，请重新框选。');
      }
      if (!question || question.length > 3200 || anchor.length > 180 || !validPage(params?.page) ||
          (params.returnPage!=null && !validPage(params.returnPage))) {
        throw new Error('请填写问题并检查当前页码。');
      }
      const doc = await host('agentLocator', {id: params.id});
      if (!isActive()) throw new Error('阅读页面已切换。');
      const origin={docId:doc.docId, page:params.returnPage ?? params.page};
      const prompt = [
        question, '',
        '我正在阅读的论文位置：' + doc.uri + '#page=' + origin.page,
        '阅读库文档 ID：' + doc.docId,
        ...(validPage(doc.pageCount) ? ['阅读器总页数：' + doc.pageCount] : []),
        '题名：' + doc.title + '（文件名：' + doc.filename + '）',
        '提问位置：阅读器第 ' + params.page + ' 页' + (anchor ? '，' + anchor : ''),
        ...(selection ? ['读者选中的原文 [p.' + params.page + ']：', selection] : []),
        '',
        '请用 paper_reader_pages 按这个文档 ID 先读提问页。根据问题自行检索术语、查相邻页或回看前文，长页可继续读取。',
        ...(doc.kind === 'pdf' ? ['涉及图表、公式或扫描页时，有视觉能力的模型可用 paper_reader_page_image 查看该页或局部区域。'] : []),
        '请把原文作为参考资料，依据实际查到的内容回答我的问题，用 [p.N] 标出页码。',
        citations.guide,
        '行内数学公式用 $...$，独立公式用各占一行的 $$ 包围，页码写在公式外。'
      ].join('\n');
      const retained = Object.values(ctx.sessions.list.getSnapshot().byId).find(s => s.retainedBy.mainView > 0);
      let sessionId = retained?.id;
      if (!sessionId) {
        // Opening the first workspace can unmount this panel. Verify its default
        // model before that navigation so a text-only model leaves the draft open.
        if (images.length && await host('defaultAgentSupportsImages', {}) === false) {
          throw new Error('智能体当前模型不支持图片。请在 DSH 对话中选择视觉模型，或切换到快速问答选择图片模型。');
        }
        let workspace = ctx.workspaces.list.getSnapshot().items[0];
        if (!workspace) {
          const navigation = ctx.layout.beginNavigation();
          workspace = await ctx.workspaces.initializeDefault(navigation);
          navigation.throwIfAborted();
          workspace ??= ctx.workspaces.list.getSnapshot().items[0];
        }
        if (!workspace) throw new Error('请打开一个 DSH 工作区，再发送阅读问题。');
        if (!isActive()) throw new Error('阅读页面已切换。');
        rememberLaunch(origin);
        await ctx.uiWorkspace.openWorkspace(workspace.workspaceId, id => { sessionId = id; });
      }
      const binding = sessionId && ctx.sessions.binding(sessionId);
      if (!binding) throw new Error('DSH 对话尚未就绪，请重新发送。');
      // Submit a standalone message; the user's existing composer draft stays in the composer.
      const parts = [{type: 'text', text: prompt}];
      images.forEach(({page,mediaType,data}, i) => parts.push(
        {type:'text',text:'截图 ' + (i + 1) + ' [p.' + page + ']'},
        {type:'image',mediaType,data}
      ));
      const accepted = await binding.session.prompt(parts, 'queue');
      if (!accepted.ok && images.length && /does not support image input/i.test(accepted.error?.message)) {
        throw new Error('智能体当前模型不支持图片。请在 DSH 对话中选择视觉模型，或切换到快速问答选择图片模型。');
      }
      if (!accepted.ok) throw new Error(accepted.error?.message || 'DSH 暂未接收这个问题。');
      if (isActive()) {
        rememberLaunch(origin);
        ctx.layout.selectPanel(null);
      }
      return {accepted: true};
    }

    function Panel({ ctx, layout, getRoute, wordbook }) {
      const frame = React.useRef(null);
      const [doc, setDoc] = React.useState('');
      const [error, setError] = React.useState('');
      const [attempt, retry] = React.useState(0);
      React.useEffect(() => {
        let active = true;
        let channel;
        let expanded = false, ownsFullscreen = false;
        function coverWindow(on) {
          expanded = on;
          const element = frame.current;
          if (!element) return;
          // DSH's overlay layer (20) must stay above the reader for selection translation.
          Object.assign(element.style, {position:on ? 'fixed' : '', inset:on ? '0' : '', zIndex:on ? '10' : ''});
        }
        async function readingFullscreen(enable) {
          if (!enable) {
            if (ownsFullscreen && document.fullscreenElement === document.documentElement) await document.exitFullscreen();
            ownsFullscreen = false;
            coverWindow(false);
            return 'normal';
          }
          coverWindow(true);
          // Keep shell overlays (including the wordbook) in the same fullscreen tree as the paper.
          if (!document.fullscreenElement && document.fullscreenEnabled) {
            try {
              await document.documentElement.requestFullscreen();
              ownsFullscreen = true;
              if (!active) { await document.exitFullscreen(); return 'normal'; }
            } catch { /* Embedded browsers can still use the entire DSH window. */ }
          }
          return document.fullscreenElement ? 'fullscreen' : 'window';
        }
        function fullscreenChanged() {
          if (!document.fullscreenElement && expanded && ownsFullscreen) {
            ownsFullscreen = false;
            coverWindow(false);
            channel?.port1.postMessage({event:'reading-fullscreen-ended'});
          }
        }
        document.addEventListener('fullscreenchange', fullscreenChanged);
        const translationSaved = event => channel?.port1.postMessage({event:'translation-saved', ...event.detail});
        window.addEventListener('paper-reader:translation-saved', translationSaved);
        const nonce = Array.from(crypto.getRandomValues(new Uint8Array(20)), x => x.toString(16).padStart(2, '0')).join('');
        function ready(event) {
          if (!frame.current || event.source !== frame.current.contentWindow ||
              event.data?.type !== 'paper-reader:ready' || event.data.handshake !== nonce || channel) return;
          channel = new MessageChannel();
          let launch = takeLaunch();
          const notify=message=>{if (active) channel.port1.postMessage(message);};
          channel.port1.onmessage = async ({ data }) => {
            if (!active || !data) return;
            if (data.method === 'moveTranslationCard') {
              wordbook.movePaper(frame.current,data.cardId,data.viewportAnchor,data.theme);return;
            }
            if (data.method === 'dismissTranslationCard') {
              wordbook.dismissPaper(frame.current,data.cardId);return;
            }
            if (data.method === 'back') { layout.selectPanel(null); return; }
            if (!Number.isSafeInteger(data.id)) return;
            if (data.method === 'launch') {
              channel.port1.postMessage({id:data.id,value:launch});
              launch = null;
              return;
            }
            try {
              let value;
              if (data.method === 'translateSelection') value = translateSelection(wordbook,data.params,frame.current,notify,target=>{
                if (active) channel.port1.postMessage({event:'manual-translation',...target});
                else {rememberLaunch(target);layout.selectPanel(panelId);}
              });
              else if (data.method === 'readingFullscreen') value = await readingFullscreen(data.params?.enable === true);
              else if (data.method === 'askAgent') value = await askAgent(ctx, data.params, () => active);
              else if (allowedMethods.has(data.method)) {
                value = await host(data.method, data.params, modelMethods.has(data.method) ? getRoute() : undefined);
              } else throw new Error('未知阅读操作。');
              if (active) channel.port1.postMessage({ id: data.id, value });
            } catch (err) {
              if (active) channel.port1.postMessage({ id: data.id, error: err.message });
            }
          };
          event.source.postMessage({ type: 'paper-reader:connected', launch, launchId:launch?.docId ?? null }, '*', [channel.port2]);
        }
        window.addEventListener('message', ready);
        setError('');
        setDoc('');
        host('document', {}).then(html => {
          if (active) setDoc(html.replace('<head>', '<head><meta name="paper-reader-handshake" content="' + nonce + '">'));
        }).catch(err => { if (active) setError(err.message); });
        return () => {
          active = false;
          window.removeEventListener('message', ready);
          document.removeEventListener('fullscreenchange', fullscreenChanged);
          window.removeEventListener('paper-reader:translation-saved', translationSaved);
          if (ownsFullscreen && document.fullscreenElement === document.documentElement) void document.exitFullscreen().catch(()=>{});
          coverWindow(false);
          channel?.port1.close();
        };
      }, [attempt, ctx, layout, getRoute, wordbook]);

      if (error) return h('section', { role: 'alert', style: { padding: 24 } },
        h('p', null, '论文阅读页无法载入。' + error),
        h('button', { type: 'button', onClick: () => retry(value => value + 1) }, '重试'),
        h('button', { type: 'button', onClick: () => layout.selectPanel(null) }, '返回 DSH'));
      if (!doc) return h('div', { role: 'status', style: { padding: 24 } }, '正在打开论文阅读…');
      return h('iframe', {
        title: '论文阅读', ref: frame, srcDoc: doc,
        sandbox: 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads',
        referrerPolicy: 'no-referrer',
        style: { width: '100%', height: '100%', minHeight: 0, flex: 1, display: 'block', border: 0 },
      });
    }

    function icon({ size = 16 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' },
      h('path', { d: 'M3 5.4c3.3-.9 6-.5 9 1.3 3-1.8 5.7-2.2 9-1.3v13c-3.3-.9-6-.5-9 1.3-3-1.8-5.7-2.2-9-1.3zM12 6.7v13' }));
    }

    function apply(ctx) {
      const getRoute = () => activeRoute(ctx);
      const wordbook=createWordbookClient(React,(request,{signal,force=false}={})=>
        host('translate',{...request,force},getRoute(),signal));
      wordbook.apply(ctx);
      ctx.inject(['uiConversation'], registerPaperNavigation);
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: panelId },
        () => h(Panel, { ctx, layout: ctx.layout, getRoute, wordbook })));
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist', id: panelId, order: 26, label: () => '论文阅读',
      }, icon));
    }
    return { inject: ['slots', 'layout', 'sessions', 'modelDirectories', 'uiWorkspace', 'workspaces'], apply };
  },
});
