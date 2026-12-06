window.__ModuleLoader__.load({
  id: 'paper-reader-dsh',
  factory: require => {
    const React = require('react');
    const h = React.createElement;
    const panelId = 'paper-reader';
    const modelMethods = new Set(['preview', 'ask', 'imageModels']);
    const allowedMethods = new Set([
      'list', 'get', 'readFile', 'importFile', 'beginImport', 'importChunk', 'finishImport', 'progress',
      'saveAsset', 'removeAsset', 'newThread', 'deleteThread', 'exportMarkdown', 'backup', 'restore',
      'getPrefs','setPrefs','getGroups','saveGroup','renameDoc','deleteDoc','searchAssets', 'indexPages', 'readPages', 'readerAsset',
      'beginImage','saveImage','readImage', 'beginPdfExport','readPdfExport','finishPdfExport', ...modelMethods
    ]);

    function activeRoute(ctx) {
      // ModelDirectory is the same source DSH's composer and /model picker use.
      // When opened from an empty workspace, the host resolves its live default.
      const byId = ctx.sessions.list.getSnapshot().byId;
      const session = Object.values(byId).find(row => row.retainedBy.mainView > 0);
      if (!session || !ctx.sessions.binding(session.id)) return undefined;
      const selected = ctx.modelDirectories.directoryFor(session.id).store.getSnapshot().current;
      return selected ? { provider: selected.provider, model: selected.model } : undefined;
    }

    async function host(method, params, modelRoute) {
      // Desktop's preload owns its IPC transport. Web uses its existing DSH login cookie.
      const transport = window.__DSH_TRANSPORT__?.fetch ?? window.fetch.bind(window);
      const response = await transport('api/paper-reader', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin', body: JSON.stringify({ method, params, modelRoute }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'DSH 服务未响应（HTTP ' + response.status + '）。');
      return result.value;
    }

    function translateSelection(params) {
      const { id, title, page, text, context } = params || {};
      if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id) || !Number.isSafeInteger(page) || page < 1 ||
          typeof text !== 'string' || !text.trim()) {
        throw new Error('请在论文正文中选中要翻译的文字。');
      }
      // The wordbook owns the translation card, model settings and vocabulary file.
      const request = new CustomEvent('dsh-wordbook:translate-selection', {
        cancelable: true,
        detail: {
          text,
          context: typeof context === 'string' ? context.slice(0, 600) : '',
          pageTitle: typeof title === 'string' ? title.slice(0, 200) : '',
          pagePath: 'paper-reader://document/' + id + '#page=' + page,
        },
      });
      if (window.dispatchEvent(request)) throw new Error('使用选词翻译需要在 DSH 插件管理中安装并启用「划词翻译词库」，然后重新打开 DSH。');
      return { accepted: true };
    }

    async function askAgent(ctx, params, isActive) {
      const question = typeof params?.question === 'string' ? params.question.trim() : '';
      const anchor = typeof params?.anchor === 'string' ? params.anchor.trim() : '';
      if (!question || question.length > 3200 || anchor.length > 180 || !Number.isInteger(params?.page) || params.page < 1) {
        throw new Error('请填写问题并检查当前页码。');
      }
      const doc = await host('agentLocator', {id: params.id});
      if (!isActive()) throw new Error('阅读页面已切换。');
      const prompt = [
        question, '',
        '我正在阅读的论文位置：' + doc.uri,
        '阅读库文档 ID：' + doc.docId,
        '题名：' + doc.title + '（文件名：' + doc.filename + '）',
        '提问位置：阅读器第 ' + params.page + ' 页' + (anchor ? '，' + anchor : ''),
        '',
        '请用 paper_reader_pages 按这个文档 ID 先读提问页。根据问题自行检索术语、查相邻页或回看前文，长页可继续读取。',
        ...(doc.kind === 'pdf' ? ['涉及图表、公式或扫描页时，有视觉能力的模型可用 paper_reader_page_image 查看该页或局部区域。'] : []),
        '请把原文作为参考资料，依据实际查到的内容回答我的问题，用 [p.N] 标出页码。',
        '行内数学公式用 $...$，独立公式用各占一行的 $$ 包围，页码写在公式外。'
      ].join('\n');
      const retained = Object.values(ctx.sessions.list.getSnapshot().byId).find(s => s.retainedBy.mainView > 0);
      let sessionId = retained?.id;
      // Remember the paper before switching away. Its page and zoom are saved by the reader.
      try { sessionStorage.setItem('paper-reader-launch-id', doc.docId); } catch {}
      if (!sessionId) {
        let workspace = ctx.workspaces.list.getSnapshot().items[0];
        if (!workspace) {
          const navigation = ctx.layout.beginNavigation();
          workspace = await ctx.workspaces.initializeDefault(navigation);
          navigation.throwIfAborted();
          workspace ??= ctx.workspaces.list.getSnapshot().items[0];
        }
        if (!workspace) throw new Error('请打开一个 DSH 工作区，再发送阅读问题。');
        if (!isActive()) throw new Error('阅读页面已切换。');
        await ctx.uiWorkspace.openWorkspace(workspace.workspaceId, id => { sessionId = id; });
      }
      const binding = sessionId && ctx.sessions.binding(sessionId);
      if (!binding) throw new Error('DSH 对话尚未就绪，请重新发送。');
      // Submit a standalone message; the user's existing composer draft stays in the composer.
      const accepted = await binding.session.prompt([{type: 'text', text: prompt}], 'queue');
      if (!accepted.ok) throw new Error(accepted.error?.message || 'DSH 暂未接收这个问题。');
      if (isActive()) ctx.layout.selectPanel(null);
      return {accepted: true};
    }

    function Panel({ ctx, layout, getRoute }) {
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
        const nonce = Array.from(crypto.getRandomValues(new Uint8Array(20)), x => x.toString(16).padStart(2, '0')).join('');
        function ready(event) {
          if (!frame.current || event.source !== frame.current.contentWindow ||
              event.data?.type !== 'paper-reader:ready' || event.data.handshake !== nonce || channel) return;
          channel = new MessageChannel();
          let launchId = null;
          try {
            launchId = sessionStorage.getItem('paper-reader-launch-id');
            sessionStorage.removeItem('paper-reader-launch-id');
          } catch {}
          channel.port1.onmessage = async ({ data }) => {
            if (!active || !data) return;
            if (data.method === 'back') { layout.selectPanel(null); return; }
            if (!Number.isSafeInteger(data.id)) return;
            if (data.method === 'launch') {
              channel.port1.postMessage({id:data.id,value:{docId:launchId}});
              launchId = null;
              return;
            }
            try {
              let value;
              if (data.method === 'translateSelection') value = translateSelection(data.params);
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
          event.source.postMessage({ type: 'paper-reader:connected', launchId }, '*', [channel.port2]);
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
          if (ownsFullscreen && document.fullscreenElement === document.documentElement) void document.exitFullscreen().catch(()=>{});
          coverWindow(false);
          channel?.port1.close();
        };
      }, [attempt, ctx, layout, getRoute]);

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
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: panelId },
        () => h(Panel, { ctx, layout: ctx.layout, getRoute })));
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist', id: panelId, order: 26, label: () => '论文阅读',
      }, icon));
    }
    return { inject: ['slots', 'layout', 'sessions', 'modelDirectories', 'uiWorkspace', 'workspaces'], apply };
  },
});
