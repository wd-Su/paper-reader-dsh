(() => {
  'use strict';
  // PDF.js requests [begin, end) and expects exactly one response for each range.
  function openRangePdf(lib, size, readRange, options = {}) {
    const chunkSize = 384 * 1024;
    const controller = new AbortController();
    const {signal} = controller;
    const range = new lib.PDFDataRangeTransport(size, null);
    range.requestDataRange = async (begin, end) => {
      try {
        signal.throwIfAborted();
        const joined = end - begin > chunkSize ? new Uint8Array(end - begin) : null;
        for (let offset = begin; offset < end; offset += chunkSize) {
          const next = Math.min(end, offset + chunkSize);
          const bytes = await readRange(offset, next, signal);
          if (signal.aborted) return;
          if (!(bytes instanceof Uint8Array) || bytes.byteLength !== next - offset)
            throw new Error('PDF 原件的分段长度与记录不一致。');
          if (!joined) { range.onDataRange(begin, bytes); return; }
          joined.set(bytes, offset - begin);
        }
        range.onDataRange(begin, joined);
      } catch (error) {
        if (signal.aborted) return;
        controller.abort(error);
        await task.destroy().catch(() => {});
      }
    };
    const task = lib.getDocument({...options, range, rangeChunkSize:chunkSize, disableStream:true, disableAutoFetch:true});
    // The transport API has no failure callback. Reject outstanding operations
    // on I/O errors or close, including reads waiting for a worker response.
    async function guard(operation) {
      let abort;
      const stopped = new Promise((_, reject) => {
        abort = () => reject(signal.reason);
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, {once:true});
      });
      try { return await Promise.race([operation, stopped]); }
      finally { signal.removeEventListener('abort', abort); }
    }
    return {promise:guard(task.promise), guard, signal, destroy() {
      controller.abort();
      return task.destroy();
    }};
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = {openRangePdf};
  else window.paperPdfRange = {openRangePdf};
})();
