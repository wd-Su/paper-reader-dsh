// These functions define page numbering and PDF text offsets for both the viewer and agent tools.
(() => {
  'use strict';
  function textPages(raw) {
    // Never divide a surrogate pair; preserve explicit form-feed page breaks.
    const pages = [];
    for (const section of raw.replace(/\r\n?/g,'\n').split('\f')) {
      let remaining = section;
      while (remaining.length > 6500) {
        let split = remaining.lastIndexOf('\n',5800);
        if (split < 2500) split = remaining.lastIndexOf(' ',5800);
        if (split < 2500) split = 5800;
        if (/[\uD800-\uDBFF]/.test(remaining[split-1])) split--;
        pages.push(remaining.slice(0,split));
        remaining = remaining.slice(split);
      }
      pages.push(remaining);
    }
    return pages;
  }
  function plainContent(content) {
    let result='';
    for (const item of content.items) if (typeof item.str === 'string') {
      if (result && !/\s$/.test(result) && /^\p{Script=Latin}/u.test(item.str) && /\p{Script=Latin}$/u.test(result))
        result+=' ';
      result+=item.str+(item.hasEOL?'\n':'');
    }
    return result.trim();
  }
  function markdownSource(raw) {
    const embedded=new Map();
    const original=String(raw).replace(/\r\n?/g,'\n'), compressed=[];
    let removed=0;
    const source=original.replace(/(!\[(?:\\.|[^\]\n])*\]\(\s*<?|^ {0,3}\[(?:\\.|[^\]\n])+\]:[ \t]*<?|<img\b[^<>\n]*?\bsrc\s*=\s*["']?)(data:image\/(?:png|jpe?g|gif|webp|avif);base64,[a-z0-9+/=]+)/gim,
      (all,prefix,data,offset)=>{
        const key='paper-image:embedded-'+(embedded.size+1);
        const tail=original.slice(offset+all.length,offset+all.length+4096);
        const closing=prefix.startsWith('!') ? /^>?(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/.exec(tail) :
          /^<img/i.test(prefix) ? /^[^<>\n]*>/.exec(tail) : /^[^\n\f]*/.exec(tail);
        const end=offset+all.length+(closing?.[0].length||0);
        removed+=data.length-key.length;
        compressed.push({start:offset,end,removed});
        embedded.set(key,data);return prefix+key;
      });
    // Existing bookmarks, notes and AI citations use the legacy Markdown page
    // numbers. Put a complete image on its first former page without moving
    // material that followed it on later pages.
    function paginate(split,previousCount) {
      const normal=split(source);
      if(!compressed.length || !previousCount || previousCount===normal.length) return normal;
      const old=split(original);
      if(old.length!==previousCount) return normal;
      let span=0,removedBefore=0;
      function project(pos) {
        while(span<compressed.length && pos>=compressed[span].end) removedBefore=compressed[span++].removed;
        const image=compressed[span];
        return image && pos>image.start ? image.end-image.removed : pos-removedBefore;
      }
      let pos=0;
      return old.map(text=>{
        const start=project(pos);pos+=text.length;const end=project(pos);
        if(original[pos]==='\f') pos++;
        const projected=source.slice(start,end);
        return !projected.trim() && text.trim() ? '旧版图片续页，请点「插图」查看完整图片。' : projected;
      });
    }
    return {source,embedded,paginate};
  }
  const api={textPages,plainContent,markdownSource};
  if (typeof module === 'object' && module.exports) module.exports=api;
  else window.paperPageText=api;
})();
