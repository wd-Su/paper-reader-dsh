(() => {
  var __create = Object.create;
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __getProtoOf = Object.getPrototypeOf;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __commonJS = (cb, mod) => function __require() {
    try {
      return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
    } catch (e) {
      throw mod = 0, e;
    }
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
    // If the importer is in node compatibility mode or this is not an ESM
    // file that has been converted to a CommonJS file using a Babel-
    // compatible transform (i.e. "__esModule" has not been set), then set
    // "default" to the CommonJS "module.exports" for node compatibility.
    isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
    mod
  ));

  // ui/citations.cjs
  var require_citations = __commonJS({
    "ui/citations.cjs"(exports, module) {
      (() => {
        "use strict";
        const guide = "引用关键证据时，能逐字核对的短句请按「原文短句」[p.N] 标注，保留原文语言，选择页内可区分的连续文字（建议 8 至 80 字），不要在引文内加省略号或 Markdown 格式。无法逐字引用时只写 [p.N]。";
        const quoted = /「([^「」]{1,240})」|“([^“”]{1,240})”|"([^"]{1,240})"|『([^『』]{1,240})』/u;
        const preceding = new RegExp("(?:" + quoted.source + String.raw`)\s*(?:\*\*|__)?[.。,:：，;；]?\s*(?:\*\*|__)?$`, "u");
        const following = new RegExp(String.raw`^\s*(?:\*\*|__)?[:：]?\s*(?:\*\*|__)?(?:` + quoted.source + String.raw`)(?!\s*\[p\.)`, "iu");
        function read(text, markdown = true) {
          if (markdown) {
            text = text.replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^\s*\1[ \t]*$|(?![\s\S]))/gm, "\n").replace(/(`+)[\s\S]*?\1/g, "\n");
          }
          const result = [];
          for (const m of text.matchAll(/(?<!\\)\[p\.\s*(\d+)\]/gi)) {
            const page = Number(m[1]), start = m.index, end = start + m[0].length;
            if (!Number.isSafeInteger(page) || page < 1) continue;
            const match = preceding.exec(text.slice(Math.max(0, start - 260), start)) || following.exec(text.slice(end, end + 260));
            const quote = match?.slice(1).find(Boolean)?.trim() || "";
            result.push({ start, end, page, quote });
          }
          return result;
        }
        const word = (c) => /[\p{Script=Latin}0-9_]/u.test(c || "");
        function normalized(raw, pdf) {
          const offsets = [];
          let text = "", space = -1;
          for (let i = 0; i < raw.length; i++) {
            let c = raw[i];
            if (/[\u00ad\u200b\ufeff]/.test(c)) continue;
            if (/\s/.test(c)) {
              space = i;
              continue;
            }
            if (/[ﬀ-ﬆＡ-Ｚａ-ｚ０-９]/.test(c)) c = c.normalize("NFKC");
            else if (/[‘’]/.test(c)) c = "'";
            else if (/[“”]/.test(c)) c = '"';
            else if (/[‐‑]/.test(c)) c = "-";
            if (!pdf && space >= 0 && word(text.at(-1)) && word(c)) {
              text += " ";
              offsets.push(space);
            }
            space = -1;
            text += c;
            for (let j = 0; j < c.length; j++) offsets.push(i);
          }
          return { text, offsets };
        }
        function locate(raw, quote, breaks) {
          if (!raw?.trim()) return { reason: "unreadable" };
          if (typeof quote !== "string" || quote.length > 240) return { reason: "missing" };
          const needle = normalized(quote, !!breaks).text;
          if ((needle.match(/[\p{L}\p{N}]/gu)?.length || 0) < 4) return { reason: "short" };
          const { text, offsets } = normalized(raw, !!breaks);
          const joined = (i) => !breaks?.has(i) && word(raw[i - 1]) && word(raw[i]);
          let hit;
          for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + 1)) {
            const start = offsets[i], end = offsets[i + needle.length - 1] + 1;
            if (joined(start) || joined(end)) continue;
            if (hit) return { reason: "ambiguous" };
            hit = { start, end };
          }
          return hit || { reason: "missing" };
        }
        const api = { guide, read, locate };
        if (typeof module === "object" && module.exports) module.exports = api;
        else window.paperCitations = api;
      })();
    }
  });

  // dsh/translation-card.js
  var paperLocation = /^paper-reader:\/\/document\/[a-f0-9]{64}#page=([1-9]\d*)$/;
  var labels = {
    zh: {
      title: "划词翻译",
      translate: "翻译",
      loading: "翻译中…",
      close: "关闭",
      retry: "重试",
      again: "重新翻译",
      copy: "复制译文",
      copied: "已复制",
      speak: "朗读",
      stop: "停止",
      background: "语境说明",
      saved: "已记录",
      annotate: "翻译并批注",
      saving: "正在保存批注…",
      annotated: "已加入批注",
      manual: "手写翻译批注",
      word: "单词",
      phrase: "短语",
      sentence: "句子",
      paragraph: "段落",
      more: "更多操作"
    },
    en: {
      title: "Selection translation",
      translate: "Translate",
      loading: "Translating…",
      close: "Close",
      retry: "Retry",
      again: "Translate again",
      copy: "Copy",
      copied: "Copied",
      speak: "Play",
      stop: "Stop",
      background: "Context",
      saved: "Saved",
      annotate: "Translate and annotate",
      saving: "Saving note…",
      annotated: "Annotation saved",
      manual: "Write a translation note",
      word: "Word",
      phrase: "Phrase",
      sentence: "Sentence",
      paragraph: "Paragraph",
      more: "More actions"
    }
  };
  var cardCss = `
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
  var clean = (value) => String(value || "").replace(/\s+/g, " ").trim();
  function viewportRect(rect) {
    const { left, right, top, bottom } = rect || {};
    if (![left, right, top, bottom].every(Number.isFinite) || right <= left || bottom <= top) return null;
    return { left, right, top, bottom };
  }
  function positionCard(node, frame, viewportAnchor) {
    const gap = 8, margin = 10;
    const origin = frame?.isConnected && frame.getBoundingClientRect();
    const anchor = (!frame || origin) && viewportRect(viewportAnchor);
    const x = origin?.left || 0, y = origin?.top || 0;
    const w = node.offsetWidth, h = node.scrollHeight + 2;
    let left = innerWidth - w - 16, top = 64, space = innerHeight - top - margin;
    if (anchor) {
      const above = anchor.top + y - gap - margin, below = innerHeight - anchor.bottom - y - gap - margin;
      const down = below >= h || below >= above;
      left = (anchor.left + anchor.right - w) / 2 + x;
      space = down ? below : above;
      top = down ? anchor.bottom + y + gap : anchor.top + y - gap - h;
      if (space < h && (anchor.left + x >= w + gap + margin || innerWidth - anchor.right - x >= w + gap + margin)) {
        left = innerWidth - anchor.right - x >= w + gap + margin ? anchor.right + x + gap : anchor.left + x - w - gap;
        top = (anchor.top + anchor.bottom - h) / 2 + y;
        space = innerHeight - 2 * margin;
      }
    }
    node.style.maxHeight = Math.min(innerHeight - 2 * margin, Math.max(170, space)) + "px";
    node.style.left = Math.max(margin, Math.min(innerWidth - margin - w, left)) + "px";
    node.style.top = Math.max(margin, Math.min(innerHeight - margin - node.offsetHeight, top)) + "px";
  }
  function selectedText() {
    const selection = document.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return null;
    const range = selection.getRangeAt(0), anchor = range.commonAncestorContainer;
    const element = anchor.nodeType === 1 ? anchor : anchor.parentElement;
    const text = clean(selection.toString());
    if (!text || !element || element.closest("[data-wordbook-root], [data-wordbook-menu]")) return null;
    const block = element.closest("p,li,blockquote,pre,td,h1,h2,h3,h4,h5,h6") || element;
    const context = clean(block.textContent), index = context.indexOf(text.slice(0, 80));
    const start = Math.max(0, index - 250);
    return { text, context: context.slice(start, start + 600), viewportAnchor: viewportRect(range.getBoundingClientRect()) };
  }
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.cssText = "position:fixed;opacity:0";
      document.body.append(area);
      try {
        area.select();
        return document.execCommand("copy");
      } finally {
        area.remove();
      }
    }
    return true;
  }
  function speakText(text, language, done) {
    const synth = window.speechSynthesis;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = language || "en-US";
    const prefix = utterance.lang.split("-")[0].toLowerCase();
    const voice = synth.getVoices().find((v) => v.lang.toLowerCase().split("-")[0] === prefix);
    if (voice) utterance.voice = voice;
    utterance.rate = 0.95;
    utterance.onend = utterance.onerror = done;
    synth.speak(utterance);
  }
  function createWordbookClient(React, translate) {
    const h = React.createElement;
    const listeners = /* @__PURE__ */ new Set();
    const subscribe = (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const idle = { request: null, entry: null, menu: null, annotationBusy: false, annotationError: "", error: "", file: "" };
    let state = { ...idle }, controller = null, readerFrame = null, locale, interactions;
    const standaloneHandlesChat = () => interactions?.getSnapshot().includes("translate");
    function update(patch) {
      state = { ...state, ...patch };
      for (const listener of listeners) listener();
    }
    function close() {
      controller?.abort();
      controller = null;
      state.request?.onClose?.();
      if (readerFrame?.isConnected && document.activeElement?.closest("[data-wordbook-root]")) readerFrame.focus({ preventScroll: true });
      readerFrame = null;
      update(idle);
    }
    async function show(request, force = false) {
      controller?.abort();
      if (state.request !== request) state.request?.onClose?.();
      const pending = new AbortController();
      controller = pending;
      update({ ...idle, request });
      try {
        const { text, context = "", pageTitle = document.title, pagePath = window.location.pathname } = request;
        const { entry, file } = await translate({ text, context, pageTitle, pagePath, includePronunciation: true }, { signal: pending.signal, force });
        if (!entry?.translation) throw new Error("翻译服务未返回译文。");
        if (controller === pending) {
          update({ entry, file });
          request.onRecorded?.();
        }
      } catch (error) {
        if (controller === pending && !pending.signal.aborted) update({ error: error.message || String(error) });
      } finally {
        if (controller === pending) controller = null;
      }
    }
    async function saveAnnotation(request, entry) {
      if (state.request !== request || state.entry !== entry || !entry || request.annotationSaved || state.annotationBusy) return;
      update({ annotationBusy: true, annotationError: "" });
      try {
        await request.onAnnotate(entry);
        request.annotationSaved = true;
      } catch (error) {
        if (state.request === request) update({ annotationError: error.message || String(error) });
      } finally {
        if (state.request === request) update({ annotationBusy: false });
      }
    }
    async function openManual(request) {
      if (state.request !== request || state.annotationBusy) return;
      update({ annotationBusy: true, annotationError: "" });
      try {
        await request.onManual();
        if (state.request === request) close();
      } catch (error) {
        if (state.request === request) update({ annotationBusy: false, annotationError: error.message || String(error) });
      }
    }
    function useLabels() {
      const get = () => {
        const current = locale?.getLocale?.();
        const lang = current?.id || current?.locale || current?.tag || document.documentElement.lang || navigator.language;
        return /^zh/i.test(lang) ? labels.zh : labels.en;
      };
      const [dictionary, setDictionary] = React.useState(get);
      React.useEffect(() => locale?.subscribe?.(() => setDictionary(get())), []);
      return dictionary;
    }
    function WordCard({ snapshot, t }) {
      const { entry, request, file, error, annotationBusy, annotationError } = snapshot;
      const [copied, setCopied] = React.useState(false), [speaking, setSpeaking] = React.useState(false);
      const [tools, setTools] = React.useState(false);
      const card = React.useRef(null), speech = React.useRef(0);
      React.useLayoutEffect(() => {
        const node = card.current;
        const position = () => positionCard(node, readerFrame, request.viewportAnchor);
        const observer = new ResizeObserver(position);
        observer.observe(node);
        if (readerFrame) observer.observe(readerFrame);
        request.reposition = position;
        window.addEventListener("resize", position);
        position();
        return () => {
          observer.disconnect();
          window.removeEventListener("resize", position);
          delete request.reposition;
        };
      }, [request, entry, error, tools, annotationError, annotationBusy]);
      React.useEffect(() => {
        setTools(false);
        if (paperLocation.test(request.pagePath)) card.current?.focus({ preventScroll: true });
        const handleKey = (e) => {
          if (e.key === "Escape") close();
        };
        document.addEventListener("keydown", handleKey, true);
        return () => document.removeEventListener("keydown", handleKey, true);
      }, [request]);
      React.useEffect(() => {
        setCopied(false);
        setSpeaking(false);
        return () => {
          if (speech.current) {
            ++speech.current;
            window.speechSynthesis?.cancel();
          }
        };
      }, [entry, request]);
      function speak() {
        if (speaking) {
          ++speech.current;
          window.speechSynthesis.cancel();
          setSpeaking(false);
          return;
        }
        const sequence = ++speech.current;
        const done = () => {
          if (sequence === speech.current) setSpeaking(false);
        };
        try {
          setSpeaking(true);
          speakText(entry.text || request.text, entry.language, done);
          window.setTimeout(done, Math.min(9e4, 4e3 + request.text.length * 130));
        } catch {
          done();
        }
      }
      async function copy() {
        if (!await copyText(entry.translation) || state.entry !== entry) return;
        setCopied(true);
        window.setTimeout(() => {
          if (state.entry === entry) setCopied(false);
        }, 1600);
      }
      const source = paperLocation.exec(request.pagePath)?.[1];
      const sourceTitle = source && [request.pageTitle, t === labels.zh ? "第 " + source + " 页" : "Page " + source].filter(Boolean).join(" · ");
      const meta = entry && [t[entry.kind], entry.language && entry.targetLanguage && entry.language + " → " + entry.targetLanguage].filter(Boolean).join(" · ");
      const theme = ["light", "warm", "dark"].includes(request.theme) ? request.theme : void 0;
      const button = (label, action, attrs = {}) => h("button", { type: "button", onClick: action, ...attrs }, label);
      return h(
        "section",
        {
          className: "pr-wordbook",
          "data-wordbook-root": true,
          "data-theme": theme,
          ref: card,
          tabIndex: -1,
          "aria-label": t.title,
          onMouseDown: (event) => event.stopPropagation()
        },
        h(
          "header",
          null,
          h("span", { className: "wb-location", "data-wordbook-source": true, title: sourceTitle || meta }, sourceTitle || meta || t.title),
          button("×", close, { className: "wb-close", title: t.close, "aria-label": t.close })
        ),
        h(
          "div",
          { className: "wb-source" + (request.text.length <= 48 ? " wb-term" : ""), title: meta },
          request.text,
          entry?.phonetic && h("div", { "data-wordbook-phonetic": true }, entry.phonetic)
        ),
        h("div", { className: "wb-result" + (error ? " wb-error" : ""), "aria-live": "polite" }, error || entry?.translation || t.loading),
        entry?.background && h("div", { className: "wb-background", "aria-label": t.background }, entry.background),
        annotationError && h("div", { role: "alert", className: "wb-result wb-error" }, annotationError),
        tools && h(
          "div",
          { className: "wb-tools" },
          request.onManual && button(t.manual, () => openManual(request), { disabled: annotationBusy }),
          entry && request.onAnnotate && button(copied ? t.copied : t.copy, copy),
          entry && button(t.again, () => {
            setTools(false);
            void show(request, true);
          }, { disabled: annotationBusy })
        ),
        (request.onManual || entry || error) && h(
          "footer",
          null,
          file && h("span", { className: "wb-saved", title: file }, "✓ " + t.saved),
          entry && window.speechSynthesis && window.SpeechSynthesisUtterance && button(speaking ? t.stop : t.speak, speak),
          entry && !request.onAnnotate && button(copied ? t.copied : t.copy, copy),
          error && button(t.retry, () => {
            setTools(false);
            void show(request);
          }, { disabled: annotationBusy }),
          entry && request.onAnnotate && button(
            request.annotationSaved ? t.annotated : annotationBusy ? t.saving : t.annotate,
            () => saveAnnotation(request, entry),
            { className: "wb-primary", disabled: Boolean(annotationBusy || request.annotationSaved) }
          ),
          (request.onManual || entry) && button("···", () => setTools(!tools), {
            className: "wb-more",
            title: t.more,
            "aria-label": t.more,
            "aria-expanded": tools
          })
        )
      );
    }
    function TranslateAction(props) {
      const t = useLabels();
      return h("button", {
        type: "button",
        className: "pr-wordbook-action",
        "data-wordbook-action": true,
        onPointerDown: (event) => event.preventDefault(),
        onClick: () => {
          const selected = selectedText() || { text: clean(props?.readText?.()) };
          props?.dismiss?.();
          if (!selected.text) return;
          props?.clearSelection?.();
          readerFrame = null;
          void show(selected);
        }
      }, t.translate);
    }
    function Overlay() {
      const snapshot = React.useSyncExternalStore(subscribe, () => state);
      const t = useLabels(), menu = snapshot.menu;
      React.useEffect(() => {
        if (!menu) return;
        const dismiss = () => update({ menu: null });
        const pointer = (e) => {
          if (!e.target?.closest?.("[data-wordbook-menu]")) dismiss();
        };
        const key = (e) => {
          if (e.key === "Escape") dismiss();
        };
        document.addEventListener("pointerdown", pointer, true);
        document.addEventListener("keydown", key, true);
        window.addEventListener("scroll", dismiss, true);
        window.addEventListener("resize", dismiss);
        window.addEventListener("blur", dismiss);
        return () => {
          document.removeEventListener("pointerdown", pointer, true);
          document.removeEventListener("keydown", key, true);
          window.removeEventListener("scroll", dismiss, true);
          window.removeEventListener("resize", dismiss);
          window.removeEventListener("blur", dismiss);
        };
      }, [menu]);
      return h(
        React.Fragment,
        null,
        h("style", null, cardCss),
        snapshot.request && h(WordCard, { snapshot, t }),
        menu && h(
          "div",
          {
            className: "pr-wordbook-menu",
            "data-wordbook-menu": true,
            role: "menu",
            style: { left: Math.max(8, Math.min(menu.x, window.innerWidth - 100)), top: Math.max(8, Math.min(menu.y, window.innerHeight - 48)) }
          },
          h("button", {
            type: "button",
            role: "menuitem",
            onMouseDown: (event) => event.preventDefault(),
            onClick: () => {
              readerFrame = null;
              void show(menu.selection);
            }
          }, t.translate)
        )
      );
    }
    function documentMenu(event) {
      const target = event.target;
      if (standaloneHandlesChat() || event.defaultPrevented || !(target instanceof Element) || target.closest('[data-wordbook-root],[data-wordbook-menu],[data-text-interaction-source],input,textarea,select,[contenteditable=""],[contenteditable="true"]')) return;
      const selection = selectedText();
      if (!selection) return;
      const r = document.getSelection().getRangeAt(0), rects = Array.from(r.getClientRects());
      const keyboard = event.clientX === 0 && event.clientY === 0;
      if (!keyboard && !rects.some((box) => event.clientX >= box.left - 2 && event.clientX <= box.right + 2 && event.clientY >= box.top - 2 && event.clientY <= box.bottom + 2)) return;
      event.preventDefault();
      update({ menu: { selection, x: keyboard ? rects[0]?.left || 24 : event.clientX, y: keyboard ? rects[0]?.bottom || 120 : event.clientY } });
    }
    function apply(ctx) {
      locale = ctx.get("locale");
      ctx.slots.inject("shell.overlay", () => ctx.slots.register({ name: "shell.overlay", id: "paper-reader.wordbook", order: 90 }, Overlay));
      ctx.effect(() => () => close(), "paper-reader: close translation card");
      ctx.inject(["uiConversation"], (scope) => {
        interactions = scope.uiConversation.interactions;
        scope.effect(() => () => {
          interactions = null;
        }, "paper-reader: conversation interactions");
        interactions.register({ id: "paper-reader.translate", onInteraction(request) {
          if (standaloneHandlesChat() || request.trigger !== "contextmenu" || !clean(request.readText())) return;
          request.preventDefault?.();
          request.open();
        } });
        scope.slots.inject("conversation.chat.text-interaction", () => scope.slots.register(
          { name: "conversation.chat.text-interaction", key: "paper-reader.translate" },
          TranslateAction
        ));
      });
      ctx.effect(() => {
        document.addEventListener("contextmenu", documentMenu, true);
        return () => document.removeEventListener("contextmenu", documentMenu, true);
      }, "paper-reader: selection translation");
    }
    return { apply, openPaper(request, frame) {
      readerFrame = frame;
      void show({ ...request });
    }, dismissPaper(frame, id) {
      if (frame === readerFrame && id && state.request?.cardId === id && !state.annotationBusy) close();
    }, movePaper(frame, id, anchor, theme) {
      if (frame !== readerFrame || !id || state.request?.cardId !== id) return;
      state.request.viewportAnchor = anchor;
      state.request.reposition?.();
      if (theme !== state.request.theme) {
        state.request.theme = theme;
        update({});
      }
    } };
  }

  // dsh/answer-bookmark.js
  function createAnswerBookmark(React, host, paperQuestion) {
    const h = React.createElement;
    function userText(chat, turn, docId) {
      for (const key of chat.locations.getTurn(turn.turn)) {
        const node = chat.nodes.get(key);
        if (node?.kind !== "user") continue;
        for (const part of node.data.content || []) {
          if (part.type !== "text") continue;
          const location = paperQuestion(part.text);
          if (!location || location.data.docId !== docId) continue;
          const prompt = part.text.slice(0, location.start).trim();
          if (prompt) {
            const selection = part.text.slice(location.end).match(/\n读者选中的原文 \[p\.(\d+)\]：\n([\s\S]+)\n\n请用 paper_reader_pages /);
            return { question: prompt, quote: selection?.[2] || "", page: Number(selection?.[1]) };
          }
        }
      }
      return { question: "论文追问" };
    }
    return function AnswerBookmark({ chat, turn, origin, style }) {
      const [status, setStatus] = React.useState("");
      const [error, setError] = React.useState("");
      async function save() {
        if (status) return;
        setStatus("正在收藏…");
        setError("");
        try {
          const answer = turn.data.get("turn-tail").closing.blocks.filter((b) => b.kind === "text").map((b) => b.text).join("\n\n").trim();
          const source = userText(chat, turn, origin.docId), { question, quote } = source, page = source.page || origin.page;
          const content = new TextEncoder().encode(JSON.stringify([origin.docId, page, quote, question, answer]));
          const hash = await crypto.subtle.digest("SHA-256", content);
          const id = "agent-" + Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, "0")).join("");
          await host("saveAsset", { id: origin.docId, createOnly: true, asset: {
            id,
            type: "qa",
            page,
            group: "evidence",
            quote,
            question,
            answer,
            tags: ["智能体"]
          } });
          setStatus("已收藏到笔记");
        } catch (e) {
          setStatus("");
          setError(e.message || "无法保存，请重试。");
        }
      }
      return h(
        React.Fragment,
        null,
        h("button", {
          type: "button",
          style,
          onClick: save,
          disabled: Boolean(status),
          title: "将本轮问题和回答文字保存到提问时的论文笔记"
        }, status || "收藏到笔记"),
        error && h("span", { role: "alert" }, error)
      );
    };
  }

  // dsh/client.js
  var import_citations = __toESM(require_citations(), 1);
  window.__ModuleLoader__.load({
    id: "paper-reader-dsh",
    factory: (require2) => {
      const React = require2("react");
      const h = React.createElement;
      const panelId = "paper-reader";
      const modelMethods = /* @__PURE__ */ new Set(["preview", "ask", "imageModels", "lessonModels", "lessonEfforts", "lessonStart", "lessonTest", "lessonRetry"]);
      const allowedMethods = /* @__PURE__ */ new Set([
        "lessonInfo",
        "lessonSettings",
        "lessonTemplate",
        "lessonSaveTemplate",
        "lessonDeleteTemplate",
        "lessonJobs",
        "lessonCancel",
        "lessonAnswer",
        "lessonRead",
        "lessonOpen",
        "lessonEdit",
        "storageInfo",
        "storageSettings",
        "storageBackup",
        "storageExport",
        "storageMigrate",
        "storageOpen",
        "list",
        "get",
        "readFile",
        "importFile",
        "beginImport",
        "importChunk",
        "finishImport",
        "abortImport",
        "progress",
        "listFolders",
        "createFolder",
        "moveFolder",
        "removeFolder",
        "moveDocuments",
        "saveAsset",
        "removeAsset",
        "restoreAssetState",
        "newThread",
        "deleteThread",
        "exportMarkdown",
        "backup",
        "restore",
        "getPrefs",
        "setPrefs",
        "getGroups",
        "saveGroup",
        "renameDoc",
        "deleteDoc",
        "searchAssets",
        "indexPages",
        "readPages",
        "readerAsset",
        "beginImage",
        "saveImage",
        "readImage",
        "beginPdfExport",
        "readPdfExport",
        "finishPdfExport",
        "wordbookSettings",
        "paperWords",
        "wordbookEntries",
        "wordHint",
        "setMastered",
        "setShelfInfo",
        ...modelMethods
      ]);
      function activeRoute(ctx) {
        const byId = ctx.sessions.list.getSnapshot().byId;
        const session = Object.values(byId).find((row) => row.retainedBy.mainView > 0);
        if (!session || !ctx.sessions.binding(session.id)) return void 0;
        const selected = ctx.modelDirectories.directoryFor(session.id).store.getSnapshot().current;
        return selected ? { provider: selected.provider, model: selected.model, reasoningEffort: selected.reasoningEffort } : void 0;
      }
      const paperId = /^[a-f0-9]{64}$/;
      const paperUri = /我正在阅读的论文位置：paper-reader:\/\/document\/([a-f0-9]{64})(?:#page=(\d+))?(?=\s|$)/g;
      const validPage = (n) => Number.isSafeInteger(n) && n > 0;
      let pendingLaunch;
      function rememberLaunch(target) {
        pendingLaunch = target;
        try {
          sessionStorage.setItem("paper-reader-launch-id", JSON.stringify(target));
        } catch {
        }
      }
      function takeLaunch() {
        let raw;
        try {
          raw = sessionStorage.getItem("paper-reader-launch-id");
          sessionStorage.removeItem("paper-reader-launch-id");
        } catch {
        }
        let value = pendingLaunch;
        pendingLaunch = null;
        if (raw) {
          if (paperId.test(raw)) return { docId: raw };
          try {
            value = JSON.parse(raw);
          } catch {
            return null;
          }
        }
        return value && paperId.test(value.docId) ? value : null;
      }
      function paperQuestion(text, from = 0) {
        paperUri.lastIndex = from;
        const m = paperUri.exec(text);
        if (!m) return;
        const page = Number(m[2] || text.slice(paperUri.lastIndex).match(/\n提问位置：阅读器第 (\d+) 页/)?.[1]);
        const count = Number(text.slice(paperUri.lastIndex).match(/\n阅读器总页数：(\d+)\b/)?.[1]);
        if (validPage(page)) return { start: m.index, end: paperUri.lastIndex, data: { docId: m[1], page, count } };
      }
      function citedPages(blocks) {
        const pages = /* @__PURE__ */ new Map();
        for (const block of blocks || []) {
          if (block.kind !== "text") continue;
          for (const { page, quote } of import_citations.default.read(block.text)) {
            if (!pages.has(page)) pages.set(page, /* @__PURE__ */ new Set());
            if (quote) pages.get(page).add(quote);
          }
        }
        return pages;
      }
      function toolPaper(result) {
        if (result?.kind !== "tool-result" || result.isError) return;
        try {
          if (result.name === "paper_reader_page_image") {
            const args = JSON.parse(result.call.argsRaw);
            return { docId: args.docId, pages: [{ page: args.page }] };
          }
          if (result.name === "paper_reader_pages" || result.name === "paper_reader_open_file") {
            return JSON.parse(result.content?.find((value) => value.type === "text")?.text);
          }
        } catch {
        }
      }
      function turnPapers(chat, turnNumber) {
        const papers = /* @__PURE__ */ new Map();
        let origin;
        for (const key of chat.locations.getTurn(turnNumber)) {
          const node = chat.nodes.get(key);
          if (node?.kind === "user") {
            for (const part of node.data.content || []) {
              if (part.type === "text") origin = paperQuestion(part.text)?.data || origin;
            }
          } else if (node?.kind === "tool-call") {
            const doc = toolPaper(node.data.root);
            if (!doc || !paperId.test(doc.docId)) continue;
            const paper = papers.get(doc.docId) || { docId: doc.docId, pages: /* @__PURE__ */ new Set() };
            if (doc.title) paper.title = doc.title;
            if (validPage(doc.pageCount)) paper.count = doc.pageCount;
            for (const item of doc.pages || []) paper.pages.add(item.page);
            papers.set(doc.docId, paper);
          }
        }
        if (origin && !papers.has(origin.docId)) papers.set(origin.docId, { docId: origin.docId, count: origin.count, pages: /* @__PURE__ */ new Set() });
        return { papers, origin };
      }
      function navigationForTurn(chat, turn, cited) {
        let context = turnPapers(chat, turn.turn);
        if (context.papers.size || !cited.size) return context;
        const order = chat.timeline.turnOrder;
        for (let i = order.indexOf(turn.turn) - 1; i >= 0; i--) {
          const previous = chat.timeline.turns.get(order[i]);
          if (!previous) break;
          context = turnPapers(chat, previous.turn);
          if (context.papers.size === 1) return context;
          if (context.papers.size || !citedPages(previous.data.get("turn-tail")?.closing?.blocks).size) break;
        }
        return { papers: /* @__PURE__ */ new Map() };
      }
      function registerPaperNavigation(ctx) {
        const AnswerBookmark = createAnswerBookmark(React, host, paperQuestion);
        function open(target) {
          rememberLaunch(target);
          ctx.layout.selectPanel(panelId);
        }
        const style = { color: "inherit", font: "inherit", cursor: "pointer", textDecoration: "underline", textUnderlineOffset: 3 };
        function link(label, target, key) {
          const title = target.citation ? "在原文中定位「" + target.citation + "」" : void 0;
          return h("button", { key, type: "button", title, style, onClick: () => open(target) }, label);
        }
        ctx.uiConversation.userText.register({
          id: "paper-reader-source",
          order: 20,
          match(text, from) {
            const match = paperQuestion(text, from);
            if (match) return { id: "paper-reader-source", ...match };
          }
        });
        ctx.slots.inject("conversation.user.text.node", () => ctx.slots.register({
          name: "conversation.user.text.node",
          key: "paper-reader-source",
          priority: 100
        }, ({ node, interactive, raw }) => interactive ? link("返回原阅读页 · 第 " + node.data.page + " 页", node.data) : raw));
        ctx.slots.inject("conversation.chat.turnTail", () => ctx.slots.register({
          name: "conversation.chat.turnTail",
          id: "paper-reader-pages",
          order: 20,
          inject: (sessionId) => ({ readChat: () => ctx.uiConversation.binding(ctx.sessions.binding(sessionId)).snapshot.getSnapshot().views.get("chat") })
        }, ({ turn, readChat }) => {
          const chat = readChat();
          if (!chat) return null;
          const cited = citedPages(turn.data.get("turn-tail")?.closing?.blocks);
          const { origin, papers } = navigationForTurn(chat, turn, cited);
          if (!papers.size) return null;
          const links = [], docs = [...papers.values()];
          for (const [page, quotes] of cited) {
            const candidates = docs.filter((d) => (!d.count || page <= d.count) && (docs.length === 1 || d.pages.has(page)));
            for (const doc of candidates) {
              const label = (docs.length > 1 ? (doc.title || "论文") + " · " : "") + "第 " + page + " 页";
              const target = { docId: doc.docId, page };
              if (origin?.docId === doc.docId) target.returnPage = origin.page;
              if (!quotes.size) links.push(link(label, target, doc.docId + "-" + page));
              let i = 0;
              for (const citation of quotes) {
                i++;
                const suffix = quotes.size > 1 ? " · 引文 " + i : "";
                links.push(link(label + suffix, { ...target, citation }, doc.docId + "-" + page + "-" + i));
              }
            }
          }
          if (origin) links.push(link("返回原阅读页 · 第 " + origin.page + " 页", origin, "return"));
          if (origin && turn.data.get("turn-tail")?.closing?.blocks?.some((b) => b.kind === "text" && b.text?.trim())) {
            links.push(h(AnswerBookmark, { key: "save-answer", chat, turn, origin, style }));
          }
          if (!links.length) return null;
          return h("nav", { "aria-label": "论文页码", style: { display: "flex", flexWrap: "wrap", gap: "4px 12px", alignItems: "center", fontSize: "0.88em" } }, links);
        }));
      }
      async function host(method, params, modelRoute, signal) {
        const transport = window.__DSH_TRANSPORT__?.fetch ?? window.fetch.bind(window);
        const response = await transport("api/paper-reader", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ method, params, modelRoute }),
          signal
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "DSH 服务未响应（HTTP " + response.status + "）。");
        return result.value;
      }
      function translateSelection(wordbook, params, frame, notify, onManual) {
        const { id, title, page, text, context, annotation } = params || {};
        if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id) || !Number.isSafeInteger(page) || page < 1 || typeof text !== "string" || !text.trim()) {
          throw new Error("请在论文正文中选中要翻译的文字。");
        }
        const detail = {
          text,
          context: typeof context === "string" ? context.slice(0, 600) : "",
          pageTitle: typeof title === "string" ? title.slice(0, 200) : "",
          pagePath: "paper-reader://document/" + id + "#page=" + page
        };
        wordbook.openPaper({
          ...detail,
          annotationSaved: params.annotationSaved,
          cardId: params.cardId,
          viewportAnchor: params.viewportAnchor,
          theme: params.theme,
          onClose: () => notify({ event: "translation-closed", cardId: params.cardId }),
          onRecorded: () => notify({ event: "wordbook-changed", docId: id }),
          onManual: () => onManual({ docId: id, page, annotation }),
          async onAnnotate(entry) {
            const note = [entry.phonetic, entry.translation].filter(Boolean).join("\n");
            const { asset, change } = await host("saveAsset", { id, createOnly: true, history: true, asset: {
              ...annotation,
              type: "annotation",
              style: "wavy",
              page,
              text: note
            } });
            window.dispatchEvent(new CustomEvent("paper-reader:translation-saved", {
              detail: { docId: id, asset, change, historyToken: params.historyToken, cardId: params.cardId }
            }));
          }
        }, frame);
        return { accepted: true };
      }
      async function askAgent(ctx, params, isActive) {
        const question = typeof params?.question === "string" ? params.question.trim() : "";
        const anchor = typeof params?.anchor === "string" ? params.anchor.trim() : "";
        const selection = typeof params?.selection === "string" ? params.selection.trim() : "";
        const images = params?.images ?? [];
        if (selection.length > 12e4) throw new Error("单次提问的选文最多 120000 个字符，请缩短选区。");
        if (!Array.isArray(images) || images.length > 3 || images.some((image) => !Number.isSafeInteger(image?.page) || image.page < 1 || !["image/png", "image/jpeg"].includes(image.mediaType) || typeof image.data !== "string" || !image.data.length || image.data.length > 4 * Math.ceil(1024 * 1024 / 3))) {
          throw new Error("截图数据无效，请重新框选。");
        }
        if (!question || question.length > 3200 || anchor.length > 180 || !validPage(params?.page) || params.returnPage != null && !validPage(params.returnPage)) {
          throw new Error("请填写问题并检查当前页码。");
        }
        const doc = await host("agentLocator", { id: params.id });
        if (!isActive()) throw new Error("阅读页面已切换。");
        const origin = { docId: doc.docId, page: params.returnPage ?? params.page };
        const prompt = [
          question,
          "",
          "我正在阅读的论文位置：" + doc.uri + "#page=" + origin.page,
          "阅读库文档 ID：" + doc.docId,
          ...validPage(doc.pageCount) ? ["阅读器总页数：" + doc.pageCount] : [],
          "题名：" + doc.title + "（文件名：" + doc.filename + "）",
          "提问位置：阅读器第 " + params.page + " 页" + (anchor ? "，" + anchor : ""),
          ...selection ? ["读者选中的原文 [p." + params.page + "]：", selection] : [],
          "",
          "请用 paper_reader_pages 按这个文档 ID 先读提问页。根据问题自行检索术语、查相邻页或回看前文，长页可继续读取。",
          ...doc.kind === "pdf" ? ["涉及图表、公式或扫描页时，有视觉能力的模型可用 paper_reader_page_image 查看该页或局部区域。"] : [],
          "请把原文作为参考资料，依据实际查到的内容回答我的问题，用 [p.N] 标出页码。",
          import_citations.default.guide,
          "行内数学公式用 $...$，独立公式用各占一行的 $$ 包围，页码写在公式外。"
        ].join("\n");
        const retained = Object.values(ctx.sessions.list.getSnapshot().byId).find((s) => s.retainedBy.mainView > 0);
        let sessionId = retained?.id;
        if (!sessionId) {
          if (images.length && await host("defaultAgentSupportsImages", {}) === false) {
            throw new Error("智能体当前模型不支持图片。请在 DSH 对话中选择视觉模型，或切换到快速问答选择图片模型。");
          }
          let workspace = ctx.workspaces.list.getSnapshot().items[0];
          if (!workspace) {
            const navigation = ctx.layout.beginNavigation();
            workspace = await ctx.workspaces.initializeDefault(navigation);
            navigation.throwIfAborted();
            workspace ??= ctx.workspaces.list.getSnapshot().items[0];
          }
          if (!workspace) throw new Error("请打开一个 DSH 工作区，再发送阅读问题。");
          if (!isActive()) throw new Error("阅读页面已切换。");
          rememberLaunch(origin);
          await ctx.uiWorkspace.openWorkspace(workspace.workspaceId, (id) => {
            sessionId = id;
          });
        }
        const binding = sessionId && ctx.sessions.binding(sessionId);
        if (!binding) throw new Error("DSH 对话尚未就绪，请重新发送。");
        const parts = [{ type: "text", text: prompt }];
        images.forEach(({ page, mediaType, data }, i) => parts.push(
          { type: "text", text: "截图 " + (i + 1) + " [p." + page + "]" },
          { type: "image", mediaType, data }
        ));
        const accepted = await binding.session.prompt(parts, "queue");
        if (!accepted.ok && images.length && /does not support image input/i.test(accepted.error?.message)) {
          throw new Error("智能体当前模型不支持图片。请在 DSH 对话中选择视觉模型，或切换到快速问答选择图片模型。");
        }
        if (!accepted.ok) throw new Error(accepted.error?.message || "DSH 暂未接收这个问题。");
        if (isActive()) {
          rememberLaunch(origin);
          ctx.layout.selectPanel(null);
        }
        return { accepted: true };
      }
      function Panel({ ctx, layout, getRoute, wordbook }) {
        const frame = React.useRef(null);
        const [doc, setDoc] = React.useState("");
        const [error, setError] = React.useState("");
        const [attempt, retry] = React.useState(0);
        React.useEffect(() => {
          let active = true;
          let channel;
          let expanded = false, ownsFullscreen = false;
          function coverWindow(on) {
            expanded = on;
            const element = frame.current;
            if (!element) return;
            Object.assign(element.style, { position: on ? "fixed" : "", inset: on ? "0" : "", zIndex: on ? "10" : "" });
          }
          async function readingFullscreen(enable) {
            if (!enable) {
              if (ownsFullscreen && document.fullscreenElement === document.documentElement) await document.exitFullscreen();
              ownsFullscreen = false;
              coverWindow(false);
              return "normal";
            }
            coverWindow(true);
            if (!document.fullscreenElement && document.fullscreenEnabled) {
              try {
                await document.documentElement.requestFullscreen();
                ownsFullscreen = true;
                if (!active) {
                  await document.exitFullscreen();
                  return "normal";
                }
              } catch {
              }
            }
            return document.fullscreenElement ? "fullscreen" : "window";
          }
          function fullscreenChanged() {
            if (!document.fullscreenElement && expanded && ownsFullscreen) {
              ownsFullscreen = false;
              coverWindow(false);
              channel?.port1.postMessage({ event: "reading-fullscreen-ended" });
            }
          }
          document.addEventListener("fullscreenchange", fullscreenChanged);
          const translationSaved = (event) => channel?.port1.postMessage({ event: "translation-saved", ...event.detail });
          window.addEventListener("paper-reader:translation-saved", translationSaved);
          const nonce = Array.from(crypto.getRandomValues(new Uint8Array(20)), (x) => x.toString(16).padStart(2, "0")).join("");
          function ready(event) {
            if (!frame.current || event.source !== frame.current.contentWindow || event.data?.type !== "paper-reader:ready" || event.data.handshake !== nonce || channel) return;
            channel = new MessageChannel();
            let launch = takeLaunch();
            const notify = (message) => {
              if (active) channel.port1.postMessage(message);
            };
            channel.port1.onmessage = async ({ data }) => {
              if (!active || !data) return;
              if (data.method === "moveTranslationCard") {
                wordbook.movePaper(frame.current, data.cardId, data.viewportAnchor, data.theme);
                return;
              }
              if (data.method === "dismissTranslationCard") {
                wordbook.dismissPaper(frame.current, data.cardId);
                return;
              }
              if (data.method === "back") {
                layout.selectPanel(null);
                return;
              }
              if (!Number.isSafeInteger(data.id)) return;
              if (data.method === "launch") {
                channel.port1.postMessage({ id: data.id, value: launch });
                launch = null;
                return;
              }
              try {
                let value;
                if (data.method === "translateSelection") value = translateSelection(wordbook, data.params, frame.current, notify, (target) => {
                  if (active) channel.port1.postMessage({ event: "manual-translation", ...target });
                  else {
                    rememberLaunch(target);
                    layout.selectPanel(panelId);
                  }
                });
                else if (data.method === "readingFullscreen") value = await readingFullscreen(data.params?.enable === true);
                else if (data.method === "askAgent") value = await askAgent(ctx, data.params, () => active);
                else if (allowedMethods.has(data.method)) {
                  value = await host(data.method, data.params, modelMethods.has(data.method) ? getRoute() : void 0);
                } else throw new Error("未知阅读操作。");
                if (active) channel.port1.postMessage({ id: data.id, value });
              } catch (err) {
                if (active) channel.port1.postMessage({ id: data.id, error: err.message });
              }
            };
            event.source.postMessage({ type: "paper-reader:connected", launch, launchId: launch?.docId ?? null }, "*", [channel.port2]);
          }
          window.addEventListener("message", ready);
          setError("");
          setDoc("");
          host("document", {}).then((html) => {
            if (active) setDoc(html.replace("<head>", '<head><meta name="paper-reader-handshake" content="' + nonce + '">'));
          }).catch((err) => {
            if (active) setError(err.message);
          });
          return () => {
            active = false;
            window.removeEventListener("message", ready);
            document.removeEventListener("fullscreenchange", fullscreenChanged);
            window.removeEventListener("paper-reader:translation-saved", translationSaved);
            if (ownsFullscreen && document.fullscreenElement === document.documentElement) void document.exitFullscreen().catch(() => {
            });
            coverWindow(false);
            channel?.port1.close();
          };
        }, [attempt, ctx, layout, getRoute, wordbook]);
        if (error) return h(
          "section",
          { role: "alert", style: { padding: 24 } },
          h("p", null, "论文阅读页无法载入。" + error),
          h("button", { type: "button", onClick: () => retry((value) => value + 1) }, "重试"),
          h("button", { type: "button", onClick: () => layout.selectPanel(null) }, "返回 DSH")
        );
        if (!doc) return h("div", { role: "status", style: { padding: 24 } }, "正在打开论文阅读…");
        return h("iframe", {
          title: "论文阅读",
          ref: frame,
          srcDoc: doc,
          sandbox: "allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads",
          referrerPolicy: "no-referrer",
          style: { width: "100%", height: "100%", minHeight: 0, flex: 1, display: "block", border: 0 }
        });
      }
      function icon({ size = 16 }) {
        return h(
          "svg",
          {
            width: size,
            height: size,
            viewBox: "0 0 24 24",
            fill: "none",
            stroke: "currentColor",
            strokeWidth: 1.7,
            strokeLinecap: "round",
            strokeLinejoin: "round"
          },
          h("path", { d: "M3 5.4c3.3-.9 6-.5 9 1.3 3-1.8 5.7-2.2 9-1.3v13c-3.3-.9-6-.5-9 1.3-3-1.8-5.7-2.2-9-1.3zM12 6.7v13" })
        );
      }
      function apply(ctx) {
        const getRoute = () => activeRoute(ctx);
        const wordbook = createWordbookClient(React, (request, { signal, force = false } = {}) => host("translate", { ...request, force }, getRoute(), signal));
        wordbook.apply(ctx);
        ctx.inject(["uiConversation"], registerPaperNavigation);
        ctx.slots.inject("main", () => ctx.slots.register(
          { name: "main", key: panelId },
          () => h(Panel, { ctx, layout: ctx.layout, getRoute, wordbook })
        ));
        ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({
          name: "sidebar.panellist",
          id: panelId,
          order: 26,
          label: () => "论文阅读"
        }, icon));
      }
      return { inject: ["slots", "layout", "sessions", "modelDirectories", "uiWorkspace", "workspaces"], apply };
    }
  });
})();
