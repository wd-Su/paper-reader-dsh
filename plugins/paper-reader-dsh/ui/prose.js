(() => {
  'use strict';
  const md = window.markdownit?.({html:false,linkify:false,typographer:false,breaks:false});
  if (!md) return;
  // Paper images are inert placeholders. The reader handles explicit file/network
  // actions. The model answer renderer never receives the paper image callback.
  md.renderer.rules.image = (tokens,i,options,env) => {
    const token=tokens[i], alt=token.content || '图片';
    return env?.paperImage ? env.paperImage(token.attrGet('src'),alt,token.attrGet('title')||'') : md.utils.escapeHtml(alt);
  };
  md.renderer.rules.link_open = () => '';
  md.renderer.rules.link_close = () => '';
  // Scientific Markdown exports also use a standalone <img> for layout. Parse
  // only its three image fields; event handlers and surrounding HTML stay inert.
  md.inline.ruler.before('html_inline','paper_img',(state,silent)=>{
    if(!state.env?.paperImage || state.src[state.pos]!=='<') return false;
    const tag=/^<img\b((?:[^"'<>]|"[^"]*"|'[^']*')*)\/?>/i.exec(state.src.slice(state.pos));
    if(!tag) return false;
    const attrs={};
    for(const attr of tag[1].matchAll(/([^\s=/'"<>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+))/g)) {
      const name=attr[1].toLowerCase();
      if(['src','alt','title'].includes(name)) attrs[name]=md.utils.unescapeAll(attr[2]??attr[3]??attr[4]);
    }
    if(!attrs.src) return false;
    if(!silent) {
      const token=state.push('image','img',0);token.attrSet('src',attrs.src);token.content=attrs.alt||'';
      if(attrs.title) token.attrSet('title',attrs.title);
    }
    state.pos+=tag[0].length;return true;
  });
  if (window.katex && typeof texmath === 'function') {
    const katexOptions={output:'mathml',trust:false,strict:'ignore',throwOnError:false,maxExpand:600,maxSize:10};
    md.use(texmath,{engine:window.katex,delimiters:['dollars','brackets'],
      katexOptions});
    const codeFence=md.renderer.rules.fence;
    md.renderer.rules.fence=(tokens,i,options,env,renderer)=>{
      const token=tokens[i];
      if(token.info.trim().toLowerCase()!=='math') return codeFence(tokens,i,options,env,renderer);
      return '<div class="math-display">'+texmath.render(token.content,true,katexOptions)+'</div>\n';
    };
  }
  window.paperProse = {
    render(source) { return md.render(String(source)); },
    renderPaper(source,paperImage,references) { return md.render(String(source),{paperImage,references}); },
    headings(source) {
      const tokens=[], headings=[];
      md.block.parse(source,md,{},tokens);
      for (let i=0;i<tokens.length;i++) {
        if (tokens[i].type==='heading_open')
          headings.push({level:Number(tokens[i].tag.slice(1)),title:tokens[i+1].content});
      }
      return headings;
    },
    references(source) {
      const env={};
      if (/^ {0,3}\[[^\n\]]+\]:/m.test(source)) md.block.parse(source,md,env,[]);
      return env.references;
    }
  };
})();
