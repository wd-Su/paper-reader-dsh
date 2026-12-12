// Shared by the DSH conversation, the reader iframe and the quick-answer prompt.
// Only explicit page tokens are destinations. A quote is an optional hint and
// must be verified against the visible text of that particular page on click.
(() => {
  'use strict';
  const guide='引用关键证据时，能逐字核对的短句请按「原文短句」[p.N] 标注，保留原文语言，选择页内可区分的连续文字（建议 8 至 80 字），不要在引文内加省略号或 Markdown 格式。无法逐字引用时只写 [p.N]。';
  const quoted=/「([^「」]{1,240})」|“([^“”]{1,240})”|"([^"]{1,240})"|『([^『』]{1,240})』/u;
  const preceding=new RegExp('(?:'+quoted.source+String.raw`)\s*(?:\*\*|__)?[.。,:：，;；]?\s*(?:\*\*|__)?$`, 'u');
  const following=new RegExp(String.raw`^\s*(?:\*\*|__)?[:：]?\s*(?:\*\*|__)?(?:`+quoted.source+String.raw`)(?!\s*\[p\.)`,'iu');
  function read(text,markdown=true) {
    if (markdown) {
      // Never interpret a sample in a code block as instructions to navigate.
      text=text.replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^\s*\1[ \t]*$|(?![\s\S]))/gm,'\n')
        .replace(/(`+)[\s\S]*?\1/g,'\n');
    }
    const result=[];
    for (const m of text.matchAll(/(?<!\\)\[p\.\s*(\d+)\]/gi)) {
      const page=Number(m[1]),start=m.index,end=start+m[0].length;
      if (!Number.isSafeInteger(page) || page<1) continue;
      const match=preceding.exec(text.slice(Math.max(0,start-260),start)) || following.exec(text.slice(end,end+260));
      const quote=match?.slice(1).find(Boolean)?.trim() || '';
      result.push({start,end,page,quote});
    }
    return result;
  }

  const word=c=>/[\p{Script=Latin}0-9_]/u.test(c || '');
  function normalized(raw,pdf) {
    const offsets=[];
    let text='',space=-1;
    for (let i=0;i<raw.length;i++) {
      let c=raw[i];
      if (/[\u00ad\u200b\ufeff]/.test(c)) continue;
      if (/\s/.test(c)) {space=i;continue;}
      // Fold common print variants without changing mathematical symbols,
      // superscripts, signs, punctuation or the capitalization of identifiers.
      if (/[ﬀ-ﬆＡ-Ｚａ-ｚ０-９]/.test(c)) c=c.normalize('NFKC');
      else if (/[‘’]/.test(c)) c="'";
      else if (/[“”]/.test(c)) c='"';
      else if (/[‐‑]/.test(c)) c='-';
      // PDF.js may omit the gaps between text runs. Markdown and plain text
      // have reliable word boundaries: "not able" must not match "notable".
      if (!pdf && space>=0 && word(text.at(-1)) && word(c)) {
        text+=' ';offsets.push(space);
      }
      space=-1;
      text+=c;
      for(let j=0;j<c.length;j++) offsets.push(i);
    }
    return {text,offsets};
  }
  function locate(raw,quote,breaks) {
    if (!raw?.trim()) return {reason:'unreadable'};
    if (typeof quote!=='string' || quote.length>240) return {reason:'missing'};
    const needle=normalized(quote,!!breaks).text;
    if ((needle.match(/[\p{L}\p{N}]/gu)?.length || 0)<4) return {reason:'short'};
    const {text,offsets}=normalized(raw,!!breaks);
    const joined=i=>!breaks?.has(i) && word(raw[i-1]) && word(raw[i]);
    let hit;
    for(let i=text.indexOf(needle);i>=0;i=text.indexOf(needle,i+1)) {
      const start=offsets[i],end=offsets[i+needle.length-1]+1;
      if (joined(start) || joined(end)) continue;
      if (hit) return {reason:'ambiguous'};
      hit={start,end};
    }
    return hit || {reason:'missing'};
  }
  const api={guide,read,locate};
  if (typeof module==='object' && module.exports) module.exports=api;
  else window.paperCitations=api;
})();
