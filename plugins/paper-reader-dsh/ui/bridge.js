(() => {
  'use strict';
  if (window.paperReader) return;
  const handshake = document.querySelector('meta[name="paper-reader-handshake"]')?.content;
  let channel;
  let sequence = 0;
  const waiting = new Map();
  let connected;
  const ready = new Promise(resolve => { connected = resolve; });
  function receivePort(event) {
    if (event.source !== parent || event.data?.type !== 'paper-reader:connected' || !event.ports[0] || channel) return;
    window.removeEventListener('message', receivePort);
    channel = event.ports[0];
    channel.onmessage = ({ data }) => {
      if (data?.event === 'reading-fullscreen-ended') {
        window.dispatchEvent(new Event('paper-reader:fullscreen-ended'));
        return;
      }
      if (['translation-saved','manual-translation','wordbook-changed','translation-closed'].includes(data?.event)) {
        window.dispatchEvent(new CustomEvent('paper-reader:'+data.event,{detail:data}));
        return;
      }
      const pending = waiting.get(data?.id);
      if (!pending) return;
      waiting.delete(data.id);
      if (Object.hasOwn(data, 'error')) pending.reject(new Error(data.error));
      else pending.resolve(data.value);
    };
    connected(event.data.launch ?? (Object.hasOwn(event.data,'launchId') ? {docId:event.data.launchId} : null));
  }
  window.addEventListener('message', receivePort);
  if (handshake && parent !== window) parent.postMessage({ type: 'paper-reader:ready', handshake }, '*');
  window.paperReader = {
    ready,
    moveTranslationCard(cardId,viewportAnchor,theme) {
      channel?.postMessage({method:'moveTranslationCard',cardId,viewportAnchor,theme});
    },
    dismissTranslationCard(cardId) {
      channel?.postMessage({method:'dismissTranslationCard',cardId});
    },
    async call(method, params = {}) {
      if (!handshake) throw new Error('请从 DSH 首页的「论文阅读」打开此页面。');
      await ready;
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject });
        channel.postMessage({ id, method, params });
      });
    },
    async back() {
      if (!handshake) return;
      await ready;
      channel.postMessage({ method: 'back' });
    },
  };
})();
