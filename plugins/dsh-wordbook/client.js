/**
 * Client half of the wordbook bundle.
 *
 * Adds one right-click action for selected chat text, next to the built-in
 * text interactions: right-clicking a selection offers "翻译". Choosing it
 * sends the fragment plus a small context window to the Host route
 * `POST /api/wordbook` and renders the result in a floating card at the
 * top-right corner of the frame.
 *
 * Plain browser bundle: no JSX, no imports beyond the platform `react` seed.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-wordbook',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const paperPagePath = /^paper-reader:\/\/document\/[a-f0-9]{64}#page=([1-9]\d*)$/

    const EN = {
      title: 'Selection translate',
      action: 'Translate',
      loading: 'Translating…',
      retry: 'Retry',
      retranslate: 'Translate again',
      copy: 'Copy',
      copied: 'Copied',
      speak: 'Play',
      stop: 'Stop',
      close: 'Close',
      saved: 'Saved',
      background: 'Background',
      failed: 'Translation failed',
    }
    const ZH = {
      title: '划词翻译',
      action: '翻译',
      loading: '翻译中…',
      retry: '重试',
      retranslate: '重新翻译',
      copy: '复制译文',
      copied: '已复制',
      speak: '朗读',
      stop: '停止',
      close: '关闭',
      saved: '已记录',
      background: '背景',
      failed: '翻译失败',
    }
    const KIND_LABELS = {
      zh: { word: '单词', phrase: '短语', sentence: '句子', paragraph: '段落' },
      en: { word: 'word', phrase: 'phrase', sentence: 'sentence', paragraph: 'paragraph' },
    }

    const INITIAL = {
      status: 'idle',
      text: '',
      request: null,
      menu: null,
      kind: '',
      language: '',
      phonetic: '',
      targetLanguage: '',
      translation: '',
      background: '',
      entry: null,
      file: '',
      error: '',
      copied: false,
    }

    const store = { state: INITIAL, listeners: new Set() }
    function setState(patch) {
      store.state = { ...store.state, ...patch }
      for (const listener of [...store.listeners]) listener()
    }
    function resetState() {
      stopSpeech()
      activeController?.abort()
      activeController = null
      if (readerFrame?.isConnected && document.activeElement?.closest('[data-wordbook-root]')) {
        readerFrame.focus({ preventScroll: true })
      }
      readerFrame = null
      setState({ ...INITIAL })
    }

    function speechEngine() {
      try {
        return typeof window !== 'undefined' ? window.speechSynthesis : undefined
      } catch {
        return undefined
      }
    }

    function stopSpeech() {
      const synth = speechEngine()
      try {
        if (synth) synth.cancel()
      } catch {
        /* ignore */
      }
    }

    function speechLang(language) {
      const tag = String(language || '').toLowerCase()
      if (tag.startsWith('zh')) return 'zh-CN'
      if (tag.startsWith('ja')) return 'ja-JP'
      if (tag.startsWith('ko')) return 'ko-KR'
      if (tag.startsWith('ru')) return 'ru-RU'
      if (tag.startsWith('de')) return 'de-DE'
      if (tag.startsWith('fr')) return 'fr-FR'
      if (tag.startsWith('es')) return 'es-ES'
      if (tag.startsWith('en')) return 'en-US'
      return language || 'en-US'
    }
    function useStore() {
      const [snapshot, setSnapshot] = React.useState(store.state)
      React.useEffect(() => {
        const listener = () => setSnapshot(store.state)
        store.listeners.add(listener)
        listener()
        return () => store.listeners.delete(listener)
      }, [])
      return snapshot
    }

    let clientCtx = null

    function detectUiLocale(locale) {
      let id = ''
      try {
        const snapshot = locale && typeof locale.getLocale === 'function' ? locale.getLocale() : undefined
        if (snapshot) id = snapshot.id || snapshot.locale || snapshot.tag || ''
      } catch {
        /* ignore */
      }
      if (!id) id = document.documentElement.getAttribute('lang') || navigator.language || 'en'
      return /^zh/i.test(String(id)) ? 'zh' : 'en'
    }

    function makeTranslator(ctx) {
      const locale = ctx ? ctx.get('locale') : undefined
      if (!locale) return (key) => (detectUiLocale(null) === 'zh' ? ZH : EN)[key] || EN[key] || key
      try {
        locale.register('wordbook', 'en', EN)
        locale.register('wordbook', 'zh', ZH)
      } catch {
        /* a re-registration on hot reload is harmless */
      }
      let bound = null
      try {
        bound = typeof locale.bind === 'function' ? locale.bind('wordbook') : null
      } catch {
        bound = null
      }
      return (key) => {
        try {
          const value = bound ? bound(key) : undefined
          if (typeof value === 'string' && value !== '' && value !== key) return value
        } catch {
          /* fall through to the local dictionary */
        }
        const dict = detectUiLocale(locale) === 'zh' ? ZH : EN
        return dict[key] || EN[key] || key
      }
    }

    function useTranslate() {
      const ctx = clientCtx
      const locale = ctx && typeof ctx.get === 'function' ? ctx.get('locale') : undefined
      const [version, setVersion] = React.useState(0)
      React.useEffect(() => {
        if (!locale || typeof locale.subscribe !== 'function') return undefined
        try {
          return locale.subscribe(() => setVersion((value) => value + 1))
        } catch {
          return undefined
        }
      }, [locale])
      void version
      return React.useMemo(() => makeTranslator(ctx), [locale, version])
    }

    function normalize(text) {
      return String(text || '').replace(/\s+/g, ' ').trim()
    }

    function localeIsZh() {
      const locale = clientCtx && typeof clientCtx.get === 'function' ? clientCtx.get('locale') : undefined
      return detectUiLocale(locale) === 'zh'
    }

    function closestBlock(element) {
      let node = element
      let depth = 0
      while (node && node !== document.body && depth < 6) {
        const text = node.textContent || ''
        if (text.length > 0 && text.length <= 4000) return node
        node = node.parentElement
        depth += 1
      }
      return element
    }

    function buildSnippet(element, selected) {
      const block = closestBlock(element)
      const text = normalize(block ? block.textContent : '')
      if (!text) return ''
      if (text.length <= 600) return text
      const needle = normalize(selected).slice(0, 80)
      let at = needle ? text.indexOf(needle) : -1
      if (at < 0) at = 0
      const start = Math.max(0, at - 250)
      const end = Math.min(text.length, start + 600)
      return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
    }

    /** Read the current document selection plus its surrounding context. */
    function readSelection() {
      const selection = document.getSelection()
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null
      const raw = selection.toString()
      const text = normalize(raw)
      if (!text) return null
      const range = selection.getRangeAt(0)
      const anchor = range.commonAncestorContainer
      const element = anchor && anchor.nodeType === 1 ? anchor : anchor && anchor.parentElement
      if (!element || typeof element.closest !== 'function') return null
      if (element.closest('[data-wordbook-root]')) return null
      return { text, textRaw: raw.trim(), context: buildSnippet(element, text) }
    }

    let activeController = null
    let readerFrame = null

    async function requestTranslation(request, { force = false, signal } = {}) {
      const desktop = window.__DSH_TRANSPORT__
      const send = desktop?.fetch ? desktop.fetch.bind(desktop) : window.fetch.bind(window)
      const response = await send(desktop?.fetch ? 'api/wordbook' : '/api/wordbook', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...request, force }),
        signal,
      })
      const data = await response.json().catch(() => null)
      if (!response.ok || !data?.ok || !data.entry?.translation) {
        throw new Error(data?.error?.message || `翻译服务未返回译文（HTTP ${response.status}）。`)
      }
      return data
    }

    async function translate(payload, options) {
      stopSpeech()
      activeController?.abort()
      if (!paperPagePath.test(payload.pagePath)) readerFrame = null
      const controller = new AbortController()
      activeController = controller
      const request = {
        text: payload.text,
        context: payload.context || '',
        pageTitle: payload.pageTitle ?? document.title,
        pagePath: payload.pagePath ?? window.location.pathname,
      }
      setState({
        status: 'loading',
        text: payload.text,
        request,
        translation: '',
        background: '',
        kind: '',
        language: '',
        phonetic: '',
        targetLanguage: '',
        entry: null,
        file: '',
        error: '',
        copied: false,
      })
      try {
        const data = await requestTranslation(request, { force: Boolean(options?.force), signal: controller.signal })
        if (activeController !== controller) return
        const entry = data.entry
        setState({
          status: 'done',
          text: entry.text || payload.text,
          kind: entry.kind || '',
          language: entry.language || '',
          phonetic: entry.phonetic || '',
          targetLanguage: entry.targetLanguage || '',
          translation: entry.translation || '',
          background: entry.background || '',
          entry,
          file: data.file || '',
        })
      } catch (error) {
        if (activeController !== controller || controller.signal.aborted) return
        setState({ status: 'error', error: String((error && error.message) || error) })
      } finally {
        if (activeController === controller) activeController = null
      }
    }

    const COLORS = {
      overlay: 'var(--dsw-alias-bg-overlay, #ffffff)',
      primary: 'var(--dsw-alias-label-primary, #1b1b1f)',
      secondary: 'var(--dsw-alias-label-secondary, #6b6b74)',
      border: 'var(--dsw-alias-border-l1, rgba(0,0,0,0.12))',
      brand: 'var(--dsw-alias-brand-primary, #4d6bfe)',
      danger: 'var(--dsw-alias-state-error-primary, #d14343)',
      layer: 'var(--dsw-alias-bg-layer-2, rgba(0,0,0,0.04))',
    }

    function buttonStyle(primary) {
      return {
        appearance: 'none',
        border: primary ? 'none' : `1px solid ${COLORS.border}`,
        background: primary ? COLORS.brand : 'transparent',
        color: primary ? '#ffffff' : COLORS.primary,
        borderRadius: '7px',
        padding: '4px 10px',
        fontSize: '12px',
        lineHeight: '20px',
        cursor: 'pointer',
        font: 'inherit',
      }
    }

    function Card() {
      const t = useTranslate()
      const state = useStore()
      const [hover, setHover] = React.useState(false)
      const [speaking, setSpeaking] = React.useState(false)
      const speakSeq = React.useRef(0)
      const canSpeak = Boolean(
        speechEngine() && typeof window !== 'undefined' && typeof window.SpeechSynthesisUtterance === 'function',
      )
      const card = React.useRef(null)
      React.useEffect(() => {
        if (paperPagePath.test(state.request?.pagePath)) card.current?.focus({ preventScroll: true })
      }, [state.request])

      React.useEffect(() => {
        if (state.status === 'idle') return undefined
        const onKey = (event) => {
          if (event.key === 'Escape') resetState()
        }
        document.addEventListener('keydown', onKey, true)
        return () => document.removeEventListener('keydown', onKey, true)
      }, [state.status])

      React.useEffect(() => () => stopSpeech(), [])

      React.useEffect(() => {
        if (!state.menu) return undefined
        const close = () => setState({ menu: null })
        const onPointerDown = (event) => {
          const target = event.target instanceof Element ? event.target : null
          if (target && target.closest('[data-wordbook-root], [data-wordbook-menu]')) return
          close()
        }
        const onKey = (event) => {
          if (event.key !== 'Escape') return
          event.stopPropagation()
          close()
        }
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKey, true)
        window.addEventListener('scroll', close, true)
        window.addEventListener('resize', close)
        window.addEventListener('blur', close)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('keydown', onKey, true)
          window.removeEventListener('scroll', close, true)
          window.removeEventListener('resize', close)
          window.removeEventListener('blur', close)
        }
      }, [state.menu])

      const closeMenu = () => setState({ menu: null })
      const startMenuTranslation = () => {
        const menu = state.menu
        closeMenu()
        if (!menu) return
        translate({
          text: menu.text,
          textRaw: menu.textRaw,
          context: menu.context,
          pageTitle: menu.pageTitle,
          pagePath: menu.pagePath,
        }).catch(() => undefined)
      }

      const menuNode = state.menu
        ? h(
            'div',
            {
              'data-wordbook-menu': 'true',
              role: 'menu',
              style: {
                position: 'fixed',
                left: `${Math.max(8, Math.min(state.menu.x, window.innerWidth - 208))}px`,
                top: `${Math.max(8, Math.min(state.menu.y, window.innerHeight - 96))}px`,
                width: '200px',
                zIndex: 2147483001,
                display: 'flex',
                flexDirection: 'column',
                gap: '2px',
                padding: '4px',
                background: COLORS.overlay,
                border: `1px solid ${COLORS.border}`,
                borderRadius: '10px',
                boxShadow: '0 12px 28px rgba(0, 0, 0, 0.18)',
                font: 'inherit',
                fontSize: '13px',
                pointerEvents: 'auto',
              },
              onMouseDown: (event) => event.stopPropagation(),
            },
            h(
              'div',
              {
                style: {
                  padding: '2px 8px 4px',
                  color: COLORS.secondary,
                  fontSize: '11px',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                },
              },
              state.menu.text.slice(0, 40),
            ),
            h(
              'button',
              {
                type: 'button',
                role: 'menuitem',
                onClick: startMenuTranslation,
                onMouseDown: (event) => event.preventDefault(),
                style: {
                  appearance: 'none',
                  border: 'none',
                  background: 'transparent',
                  color: COLORS.primary,
                  font: 'inherit',
                  textAlign: 'left',
                  padding: '5px 8px',
                  borderRadius: '6px',
                  cursor: 'pointer',
                },
                onMouseEnter: (event) => {
                  event.currentTarget.style.background = COLORS.layer
                },
                onMouseLeave: (event) => {
                  event.currentTarget.style.background = 'transparent'
                },
              },
              t('action'),
            ),
          )
        : null

      if (state.status === 'idle') return menuNode

      const zh = localeIsZh()
      const paperPage = paperPagePath.exec(state.request?.pagePath)?.[1]
      const pageLabel = paperPage && (zh ? `第 ${paperPage} 页` : `Page ${paperPage}`)
      const kindLabel = state.kind ? (KIND_LABELS[zh ? 'zh' : 'en'][state.kind] || '') : ''
      const meta = [kindLabel, state.language && state.targetLanguage ? `${state.language} → ${state.targetLanguage}` : '']
        .filter(Boolean)
        .join(' · ')

      const copy = async () => {
        const text = state.translation
        if (!text) return
        try {
          await navigator.clipboard.writeText(text)
          setState({ copied: true })
          window.setTimeout(() => setState({ copied: false }), 1600)
        } catch {
          const area = document.createElement('textarea')
          area.value = text
          area.style.position = 'fixed'
          area.style.opacity = '0'
          document.body.appendChild(area)
          area.select()
          try {
            document.execCommand('copy')
            setState({ copied: true })
            window.setTimeout(() => setState({ copied: false }), 1600)
          } catch {
            /* ignore */
          }
          area.remove()
        }
      }

      const retranslate = () => {
        if (state.request) translate(state.request, { force: true })
      }

      const speak = () => {
        const synth = speechEngine()
        if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') return
        if (speaking) {
          speakSeq.current += 1
          stopSpeech()
          setSpeaking(false)
          return
        }
        try {
          synth.cancel()
          const seq = ++speakSeq.current
          const utterance = new window.SpeechSynthesisUtterance(state.text)
          utterance.lang = speechLang(state.language)
          utterance.rate = 0.95
          utterance.onend = () => setSpeaking(false)
          utterance.onerror = () => setSpeaking(false)
          const prefix = utterance.lang.slice(0, 2).toLowerCase()
          const voices = typeof synth.getVoices === 'function' ? synth.getVoices() : []
          const voice = voices.find((item) => item && item.lang && item.lang.toLowerCase().startsWith(prefix))
          if (voice) utterance.voice = voice
          setSpeaking(true)
          synth.speak(utterance)
          // Safety net: some engines never fire onend (no installed voice, or a
          // hidden document), and the button must not stay stuck on "停止".
          window.setTimeout(() => {
            if (seq === speakSeq.current) setSpeaking(false)
          }, Math.min(90000, 4000 + state.text.length * 130))
        } catch {
          setSpeaking(false)
        }
      }

      const cardNode = h(
        'div',
        {
          'data-wordbook-root': 'true',
          ref: card,
          tabIndex: -1,
          role: 'region',
          'aria-label': t('title'),
          style: {
            position: 'absolute',
            top: '64px',
            right: '16px',
            width: '384px',
            maxWidth: 'calc(100vw - 32px)',
            maxHeight: 'calc(100vh - 96px)',
            zIndex: 2147483000,
            display: 'flex',
            flexDirection: 'column',
            pointerEvents: 'auto',
            background: COLORS.overlay,
            color: COLORS.primary,
            border: `1px solid ${COLORS.border}`,
            borderRadius: '12px',
            boxShadow: '0 14px 36px rgba(0, 0, 0, 0.18)',
            font: 'inherit',
            fontSize: '13px',
            lineHeight: 1.55,
            overflow: 'hidden',
          },
          onMouseDown: (event) => event.stopPropagation(),
        },
        h(
          'div',
          {
            style: {
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '9px 12px',
              borderBottom: `1px solid ${COLORS.border}`,
            },
          },
          h('span', { style: { fontWeight: 600, fontSize: '13px' } }, t('title')),
          meta ? h('span', { style: { color: COLORS.secondary, fontSize: '11px', whiteSpace: 'nowrap' } }, meta) : null,
          h(
            'button',
            {
              type: 'button',
              title: t('close'),
              'aria-label': t('close'),
              onClick: resetState,
              style: {
                marginLeft: 'auto',
                appearance: 'none',
                border: 'none',
                background: 'transparent',
                color: COLORS.secondary,
                fontSize: '18px',
                lineHeight: '18px',
                cursor: 'pointer',
                padding: '0 2px',
                font: 'inherit',
              },
            },
            '×',
          ),
        ),
        h(
          'div',
          {
            style: {
              padding: '9px 12px',
              color: COLORS.secondary,
              fontSize: '12px',
              maxHeight: state.status === 'done' ? '96px' : '160px',
              overflow: 'auto',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              borderBottom: `1px solid ${COLORS.border}`,
            },
          },
          paperPage ? h('div', {
            'data-wordbook-source': 'true',
            title: [state.request.pageTitle, pageLabel].filter(Boolean).join(' · '),
            style: { display: 'flex', gap: '5px', marginBottom: '4px', alignItems: 'baseline' },
          },
            state.request.pageTitle ? h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, state.request.pageTitle) : null,
            h('span', { style: { whiteSpace: 'nowrap', flexShrink: 0 } }, (state.request.pageTitle ? '· ' : '') + pageLabel),
          ) : null,
          state.text,
          state.phonetic
            ? h(
                'div',
                {
                  'data-wordbook-phonetic': 'true',
                  style: {
                    marginTop: '4px',
                    fontFamily: 'ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace',
                    fontSize: '12px',
                    letterSpacing: '0.2px',
                    color: COLORS.primary,
                    opacity: 0.72,
                  },
                },
                state.phonetic,
              )
            : null,
        ),
        h(
          'div',
          {
            style: {
              padding: '11px 12px',
              fontSize: '14px',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              overflow: 'auto',
              minHeight: '44px',
              flex: '1 1 auto',
            },
          },
          state.status === 'loading'
            ? h(
                'span',
                { style: { display: 'inline-flex', alignItems: 'center', gap: '8px', color: COLORS.secondary } },
                h('span', {
                  style: {
                    width: '12px',
                    height: '12px',
                    borderRadius: '50%',
                    border: `2px solid ${COLORS.border}`,
                    borderTopColor: COLORS.brand,
                    animation: 'dsh-wordbook-spin 0.8s linear infinite',
                    display: 'inline-block',
                  },
                }),
                h('style', null, '@keyframes dsh-wordbook-spin { to { transform: rotate(360deg) } }'),
                t('loading'),
              )
            : state.status === 'error'
              ? h(
                  'div',
                  { style: { color: COLORS.danger, fontSize: '13px' } },
                  h('div', { style: { fontWeight: 600, marginBottom: '2px' } }, t('failed')),
                  h('div', { style: { wordBreak: 'break-word' } }, state.error),
                  h('button', { type: 'button', onClick: retranslate, style: { ...buttonStyle(false), marginTop: '8px' } }, t('retry')),
                )
              : h('div', null, state.translation),
        ),
        state.status === 'done' && state.background
          ? h(
              'div',
              {
                style: {
                  padding: '8px 12px',
                  borderTop: `1px solid ${COLORS.border}`,
                  background: COLORS.layer,
                  color: COLORS.secondary,
                  fontSize: '12px',
                },
              },
              h('span', { style: { fontWeight: 600, marginRight: '6px' } }, t('background')),
              h('span', null, state.background),
            )
          : null,
        h(
          'div',
          {
            style: {
              display: 'flex',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '8px',
              padding: '8px 12px',
              borderTop: `1px solid ${COLORS.border}`,
            },
          },
          state.status === 'done'
            ? h('button', { type: 'button', onClick: copy, style: buttonStyle(false) }, state.copied ? t('copied') : t('copy'))
            : null,
          canSpeak && state.status === 'done'
            ? h(
                'button',
                { type: 'button', onClick: speak, style: buttonStyle(false), title: state.text },
                speaking ? t('stop') : t('speak'),
              )
            : null,
          h(
            'button',
            {
              type: 'button',
              onClick: retranslate,
              disabled: state.status === 'loading',
              style: { ...buttonStyle(false), opacity: state.status === 'loading' ? 0.5 : 1 },
            },
            t('retranslate'),
          ),
          state.status === 'done' && state.entry
            ? h(
                'span',
                {
                  title: state.file || '',
                  style: { marginLeft: 'auto', color: COLORS.secondary, fontSize: '11px', whiteSpace: 'nowrap' },
                  onMouseEnter: () => setHover(true),
                  onMouseLeave: () => setHover(false),
                },
                `${t('saved')}${hover && state.file ? ` · ${state.file}` : ''}`,
              )
            : h('span', { style: { marginLeft: 'auto' } }),
        ),
      )
      return h(React.Fragment, null, menuNode, cardNode)
    }

    /** The action button the ChatView renders at the pointer after a right-click. */
    function TranslateAction(props) {
      const t = useTranslate()
      const [busy, setBusy] = React.useState(false)
      return h(
        'button',
        {
          type: 'button',
          'data-wordbook-action': 'true',
          disabled: busy,
          onPointerDown: (event) => event.preventDefault(),
          onClick: () => {
            const payload = readSelection()
            const fallback = props && typeof props.readText === 'function' ? props.readText() : null
            const text = (payload && payload.text) || normalize(fallback)
            if (!text) {
              if (props && props.dismiss) props.dismiss()
              return
            }
            setBusy(true)
            if (props && props.dismiss) props.dismiss()
            if (props && props.clearSelection) props.clearSelection()
            translate(payload && payload.text === text ? payload : { text, textRaw: text, context: (payload && payload.context) || '' })
              .catch(() => undefined)
              .finally(() => setBusy(false))
          },
          style: {
            appearance: 'none',
            border: 'none',
            background: 'var(--dsw-alias-button-floating-fill, rgba(255,255,255,0.98))',
            color: 'var(--dsw-alias-label-primary, #1b1b1f)',
            font: 'var(--dsw-font-xs-13, inherit)',
            borderRadius: '999px',
            padding: '5px 10px',
            cursor: busy ? 'default' : 'pointer',
            opacity: busy ? 0.6 : 1,
            boxShadow: 'var(--dsw-elevation-panel, 0 6px 20px rgba(0,0,0,0.16))',
            whiteSpace: 'nowrap',
          },
        },
        t('action'),
      )
    }

    return {
      inject: ['slots', 'locale', 'uiConversation'],
      apply(ctx) {
        clientCtx = ctx
        try {
          ctx.locale.register('wordbook', 'en', EN)
          ctx.locale.register('wordbook', 'zh', ZH)
        } catch {
          /* dictionaries may already exist after a hot reload */
        }

        // 右键选中文字 → 声明一个文本交互，让 ChatView 在点击处渲染「翻译」按钮。
        ctx.effect(
          () =>
            ctx.uiConversation.interactions.register({
              id: 'translate',
              onInteraction(request) {
                if (request.trigger !== 'contextmenu') return
                const text = normalize(request.readText())
                if (!text) return
                if (typeof request.preventDefault === 'function') request.preventDefault()
                request.open()
              },
            }),
          'wordbook: context-menu interaction',
        )

        ctx.effect(
          () =>
            ctx.slots.inject('conversation.chat.text-interaction', () =>
              ctx.slots.register(
                { name: 'conversation.chat.text-interaction', key: 'translate' },
                TranslateAction,
              ),
            ),
          'wordbook: translate action',
        )

        ctx.effect(
          () =>
            ctx.slots.inject('shell.overlay', () =>
              ctx.slots.register({ name: 'shell.overlay', id: 'wordbook.translate', order: 90 }, Card),
            ),
          'wordbook: translate card',
        )

        ctx.effect(
          () => {
            const onSelection = (event) => {
              const payload = event.detail
              if (!event.cancelable || event.defaultPrevented || !payload || typeof payload.text !== 'string' ||
                !payload.text.trim() || typeof payload.pageTitle !== 'string' || typeof payload.context !== 'string' ||
                typeof payload.pagePath !== 'string' || !paperPagePath.test(payload.pagePath)) return
              if (event.type === 'dsh-wordbook:translate-for-note') {
                if (typeof payload.respondWith !== 'function') return
                event.preventDefault()
                const { text, context, pageTitle, pagePath } = payload
                payload.respondWith(requestTranslation({ text, context, pageTitle, pagePath, includePronunciation:true }).then(({ entry }) => ({
                  translation: entry.translation, phonetic: entry.phonetic,
                })))
                return
              }
              event.preventDefault()
              if (document.activeElement?.tagName === 'IFRAME') readerFrame = document.activeElement
              void translate(payload)
            }
            window.addEventListener('dsh-wordbook:translate-selection', onSelection)
            window.addEventListener('dsh-wordbook:translate-for-note', onSelection)
            return () => {
              window.removeEventListener('dsh-wordbook:translate-selection', onSelection)
              window.removeEventListener('dsh-wordbook:translate-for-note', onSelection)
              resetState()
            }
          },
          'wordbook: paper reader selection',
        )

        // 聊天区以外（侧栏文档预览、设置页等）没有原生划词交互，用自绘菜单兜底。
        ctx.effect(
          () => {
            const onContextMenu = (event) => {
              if (event.defaultPrevented) return
              const target = event.target instanceof Element ? event.target : null
              if (!target) return
              if (target.closest('[data-wordbook-root], [data-wordbook-menu]')) return
              if (target.closest('[data-text-interaction-source]')) return
              if (target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return
              const payload = readSelection()
              if (!payload) return
              const selection = document.getSelection()
              const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null
              if (!range) return
              const keyboard = event.clientX === 0 && event.clientY === 0
              if (!keyboard) {
                const inside = Array.from(range.getClientRects()).some(
                  (rect) =>
                    event.clientX >= rect.left - 2 &&
                    event.clientX <= rect.right + 2 &&
                    event.clientY >= rect.top - 2 &&
                    event.clientY <= rect.bottom + 2,
                )
                if (!inside) return
              }
              event.preventDefault()
              setState({
                menu: {
                  x: keyboard ? 24 : event.clientX,
                  y: keyboard ? 120 : event.clientY,
                  text: payload.text,
                  textRaw: payload.textRaw,
                  context: payload.context,
                  pageTitle: document.title,
                  pagePath: window.location && window.location.pathname,
                },
              })
            }
            document.addEventListener('contextmenu', onContextMenu, true)
            return () => document.removeEventListener('contextmenu', onContextMenu, true)
          },
          'wordbook: document context menu',
        )
      },
    }
  },
})
