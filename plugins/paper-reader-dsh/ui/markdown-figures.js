(() => {
  'use strict';
  const blockSize=384*1024, attachmentLimit=12*1024*1024;
  const accepts='image/png,image/jpeg,image/webp,image/gif,image/avif';
  const embeddedLimit=48*1024*1024;
  const extensions=/\.(?:png|jpe?g|webp|gif|avif)$/i;
  const escape=value=>String(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));

  function toBase64(bytes) {
    const segments=[];
    for(let k=0;k<bytes.length;k+=16384) segments.push(String.fromCharCode(...bytes.subarray(k,k+16384)));
    return btoa(segments.join(''));
  }
  function decoded(s) {return Uint8Array.from(atob(s),c=>c.charCodeAt(0));}
  function rasterType(prefix) {
    const text=String.fromCharCode(...prefix.slice(0,12));
    if(text.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
    if(prefix[0]===255 && prefix[1]===216 && prefix[2]===255) return 'image/jpeg';
    if(/^GIF8[79]a/.test(text)) return 'image/gif';
    if(text.startsWith('RIFF') && text.slice(8)==='WEBP') return 'image/webp';
    if(text.slice(4,8)==='ftyp' && ['avif','avis'].includes(text.slice(8))) return 'image/avif';
    throw new Error('请选择 PNG、JPEG、GIF、WebP 或 AVIF 格式的图片。');
  }
  async function raster(blob,limit) {
    if(!blob.size || blob.size>limit) throw new Error('图片超过 '+(limit/(1024*1024))+' MiB，或文件为空。');
    const mime=rasterType(new Uint8Array(await blob.slice(0,16).arrayBuffer()));
    return blob.slice(0,blob.size,mime);
  }
  async function upload(call,blob) {
    const {token}=await call('beginImage',{size:blob.size});
    for(let offset=0;offset<blob.size;offset+=blockSize) {
      const piece=new Uint8Array(await blob.slice(offset,offset+blockSize).arrayBuffer());
      await call('importChunk',{token,offset,base64:toBase64(piece)});
    }
    return token;
  }
  async function getParts(call,id,image) {
    const chunks=[];
    for(let offset=0;offset<image.size;offset+=blockSize) {
      const data=await call('readImage',{id,ref:image.ref,offset,length:blockSize});
      if(data.digest!==image.digest || data.size!==image.size) throw new Error('配图已变更，请重新打开论文。');
      chunks.push(data.base64);
    }
    return chunks;
  }
  async function completeBackup(backup,call) {
    for(const image of backup.images||[]) image.base64=(await getParts(call,backup.document.id,image)).join('');
  }
  async function stageBackup(backup,call) {
    if(backup.images==null) return;
    if(!Array.isArray(backup.images) || backup.images.length>2000) throw new Error('备份配图清单无效。');
    let total=0;
    for(const item of backup.images) {
      if(!item || !Number.isSafeInteger(item.size) || item.size<1 || item.size>attachmentLimit ||
        typeof item.base64!=='string' || item.base64.length!==4*Math.ceil(item.size/3) || !/^[a-f0-9]{64}$/.test(item.digest))
        throw new Error('备份配图数据无效。');
      total+=item.size; if(total>48*1024*1024) throw new Error('本篇备份配图超过 48 MiB。');
    }
    for(const image of backup.images) {
      const {token}=await call('beginImage',{size:image.size});
      for(let offset=0;offset<image.size;offset+=blockSize)
        await call('importChunk',{token,offset,base64:image.base64.slice(offset*4/3,(offset+blockSize)*4/3)});
      image.token=token; delete image.base64;
    }
  }
  function pick(directory) {
    return new Promise(resolve=>{
      const input=document.createElement('input');
      input.type='file'; input.hidden=true;
      if(directory) {input.webkitdirectory=true; input.multiple=true;} else input.accept=accepts;
      const done=()=>{const files=Array.from(input.files||[]); input.remove();resolve(files);};
      input.addEventListener('change',done,{once:true});input.addEventListener('cancel',done,{once:true});
      document.body.append(input);input.click();
    });
  }
  function localRef(src) {
    if(!src || /^[/\\#]|^[a-z][\w+.-]*:/i.test(src)) return '';
    let value;
    try { value=decodeURIComponent(src.split(/[?#]/,1)[0]).replace(/\\/g,'/'); } catch { return ''; }
    if(!value || /^\/|^[a-z][\w+.-]*:/i.test(value) || /[\x00-\x1f]/.test(value)) return '';
    const parts=[];
    for(const name of value.split('/')) {
      if(!name || name==='.') continue;
      if(name==='..' && parts.length && parts.at(-1)!=='..') parts.pop();
      else parts.push(name);
    }
    return parts.join('/');
  }
  function imageElement(src,alt) {
    const image=new Image();
    image.alt=alt; image.referrerPolicy='no-referrer'; image.decoding='async'; image.src=src;
    return image;
  }
  function style() {
    if(document.getElementById('pr-markdown-image-style')) return;
    const sheet=document.createElement('style');sheet.id='pr-markdown-image-style';
    sheet.textContent=
      '.pr-md-figure{display:block;margin:.65em 0;max-width:100%;color:#292c41;overflow-wrap:anywhere}' +
      '.pr-md-caption{display:block;font-size:.86em;font-weight:600;margin:.26em 0}.pr-md-figure img{display:block;max-width:100%;max-height:58vh;object-fit:contain;cursor:zoom-in;border-radius:3px}' +
      '.pr-md-figure [data-label]::after{content:attr(data-label)}.pr-md-controls{display:flex;align-items:center;gap:.45rem;flex-wrap:wrap}' +
      '.pr-md-figure .pr-md-action{padding:3px 9px;font:500 12px/1.6 sans-serif;min-height:28px;color:#67509d;background:#f0f1f5;border:1px solid #b7b1c7;border-radius:5px;cursor:pointer}' +
      '.pr-md-message{display:block;font:12px/1.55 sans-serif;color:#515469}.pr-md-figure:focus-visible{outline:2px solid #67509d;outline-offset:4px}';
    document.head.append(sheet);
  }
  function create(raw,options={}) {
    style();
    const saved=new Map((options.images||[]).map(r=>[r.ref,r]));
    const cache=new Map(), activeLoads=new Map(), urls=new Set(), byPage=new Map(), visible=new Map(), errors=new Map();
    const lifetime=new AbortController();
    let pages=[],disposed=false;
    const {source,embedded,paginate}=window.paperPageText.markdownSource(raw);
    const references=window.paperProse.references(source.replace(/\f/g,'\n\n'));
    function classify(src) {
      if(embedded.has(src)) return {mode:'embedded',ref:src};
      if(/^https:\/\//i.test(src)) {
        try {const url=new URL(src); if(!url.username && !url.password) return {mode:'remote',ref:url.href};} catch {}
      }
      const ref=localRef(src);return ref ? {mode:'local',ref} : {mode:'unsupported',ref:src};
    }
    function update(fig) {
      const resolved=fig.mode==='embedded' || saved.has(fig.ref) || cache.has(fig.ref);
      fig.actionLabel=resolved?'':fig.mode==='local'?'选择配图':fig.mode==='remote'?'加载外链图片':'';
    }
    function parse(page,needMarkup=false) {
      const known=byPage.get(page);
      if(known && !needMarkup) return {figures:known};
      const figures=[];
      const html=window.paperProse.renderPaper(pages[page-1]||'',(src,alt,title)=>{
        const id='md-'+page+'-'+(figures.length+1);
        const caption=alt==='图片' && title ? title : alt;
        const figure=known?.[figures.length] || {id,page,kind:'markdown',...classify(src),caption,title};
        update(figure);figures.push(figure);
        return '<span class="pr-md-figure" data-md-id="'+id+'" tabindex="-1"><span class="pr-md-caption">'+escape(alt)+'</span></span>';
      },references);
      if(!known && figures.some(f=>f.caption==='图片')) {
        const template=document.createElement('template');template.innerHTML=html;
        for(const slot of template.content.querySelectorAll('.pr-md-figure')) {
          const fig=figures.find(f=>f.id===slot.dataset.mdId);if(fig.caption!=='图片') continue;
          const paragraph=slot.closest('p')||slot;
          const sibling=paragraph.nextElementSibling;
          const trailing=document.createRange();trailing.selectNodeContents(paragraph);trailing.setStartAfter(slot);
          const candidates=[trailing.toString(),sibling?.textContent||''];
          const caption=candidates.map(s=>s.trim()).find(s=>/^(?:图\s*(?:\d|[一二三四五六七八九十])|(?:Fig(?:ure)?\.?\s*)\d)/i.test(s));
          if(caption) fig.caption=caption.slice(0,500);
        }
      }
      if(!known) byPage.set(page,figures);
      return {figures,html};
    }
    function objectUrl(blob) {
      if(disposed) throw new Error('原文已关闭。');
      const url=URL.createObjectURL(blob);urls.add(url);return url;
    }
    async function readSource(fig) {
      if(fig.mode==='embedded') {
        const raw=embedded.get(fig.ref), encoded=raw.slice(raw.indexOf(',')+1);
        if(encoded.length>4*Math.ceil(embeddedLimit/3)) throw new Error('内嵌图片超过 48 MiB。');
        return objectUrl(await raster(new Blob([decoded(encoded)]),embeddedLimit));
      }
      const meta=saved.get(fig.ref);
      if(meta) {
        const parts=await getParts(options.call,options.id,meta);
        return objectUrl(await raster(new Blob(parts.map(decoded)),attachmentLimit));
      }
      throw new Error(fig.mode==='remote'?'点击“加载外链图片”后查看。':fig.mode==='local'?
        '请选择文档引用的本地图片：'+fig.ref:'此图片引用无法打开；支持相对路径、内嵌图片和 HTTPS 链接。');
    }
    function sourceFor(fig) {
      if(cache.has(fig.ref)) return Promise.resolve(cache.get(fig.ref));
      if(activeLoads.has(fig.ref)) return activeLoads.get(fig.ref);
      const job=readSource(fig).then(url=>{cache.set(fig.ref,url);return url;}).finally(()=>activeLoads.delete(fig.ref));
      activeLoads.set(fig.ref,job);return job;
    }
    async function render(fig,{signal}={}) {
      if(signal?.aborted) throw signal.reason;
      const url=await sourceFor(fig);
      const img=imageElement(url,fig.caption);
      await img.decode();
      if(signal?.aborted) throw signal.reason;
      if(disposed) throw new Error('原文已关闭。');
      return img;
    }
    function notify(ref) {
      for(const figures of byPage.values()) for(const figure of figures) if(figure.ref===ref) {
        update(figure);const slot=visible.get(figure.id);if(slot) display(figure,slot);
      }
    }
    async function save(fig,file) {
      if(!options.call || !options.id) throw new Error('未连接本机书库，无法保存配图。');
      const blob=await raster(file,attachmentLimit);
      const url=objectUrl(blob);
      const img=imageElement(url,fig.caption);
      try {
        await img.decode();
        const token=await upload(options.call,blob);
        const meta=await options.call('saveImage',{id:options.id,ref:fig.ref,token});
        if(disposed) return;
        saved.set(fig.ref,meta);
        if(urls.delete(cache.get(fig.ref))) URL.revokeObjectURL(cache.get(fig.ref));
        cache.set(fig.ref,url);errors.delete(fig.ref);notify(fig.ref);
      } catch(err) {URL.revokeObjectURL(url);urls.delete(url);throw err;}
    }
    async function linkFolder() {
      const files=await pick(true);
      if(!files.length || disposed) return;
      const unique=new Map();
      for(let p=1;p<=pages.length;p++) for(const f of parse(p).figures)
        if(f.mode==='local' && !saved.has(f.ref)) unique.set(f.ref,f);
      let linked=0;
      for(const [ref,f] of unique) {
        const suffix=ref.replace(/^(\.\.\/)+/,'');
        const direct=files.filter(file=>file.webkitRelativePath===suffix || file.webkitRelativePath.split('/').slice(1).join('/')===suffix);
        const matches=direct.length?direct:files.filter(file=>file.webkitRelativePath.endsWith('/'+suffix));
        if(matches.length===1) {await save(f,matches[0]);linked++;}
        if(disposed) return;
      }
      if(!linked) throw new Error('该目录没有唯一匹配的文件。请检查相对路径，或用“选择配图”指定单张图片。');
    }
    async function external(fig) {
      const url=new URL(fig.ref);
      let response;
      try {response=await fetch(url.href,{mode:'cors',credentials:'omit',referrerPolicy:'no-referrer',
        signal:AbortSignal.any([lifetime.signal,AbortSignal.timeout(12000)])});}
      catch {
        if(disposed) throw new Error('原文已关闭。');
        // Some public image hosts support <img> display but omit CORS headers.
        // Only show common raster URLs directly after the reader's explicit click.
        if(!extensions.test(url.pathname)) throw new Error('图片站点未允许读取这张外链。可下载图片后点击“选择本地副本”。');
        const img=imageElement(url.href,fig.caption);
        try {await img.decode();} catch {throw new Error('外链图片无法打开。可下载图片后点击“选择本地副本”。');}
        return url.href;
      }
      if(!response.ok) throw new Error('外链返回 HTTP '+response.status+'。可点击“选择本地副本”。');
      const reader=response.body?.getReader();
      if(!reader) throw new Error('外链没有返回图片数据。');
      const pieces=[];let size=0;
      while(true) {
        const step=await reader.read();if(step.done) break;
        size+=step.value.length;
        if(size>embeddedLimit) {await reader.cancel();throw new Error('外链图片超过 48 MiB。');}
        pieces.push(step.value);
      }
      const object=objectUrl(await raster(new Blob(pieces),embeddedLimit));
      try {await imageElement(object,fig.caption).decode();} catch(err) {URL.revokeObjectURL(object);urls.delete(object);throw err;}
      return object;
    }
    async function resolve(fig) {
      if(!fig?.actionLabel) return;
      if(fig.mode==='local') {
        const [file]=await pick(false);if(file && !disposed) await save(fig,file);
      } else if(fig.mode==='remote') {
        const url=await external(fig);
        if(!disposed) { cache.set(fig.ref,url);errors.delete(fig.ref);notify(fig.ref); }
      }
    }
    function command(label,fn,slot,f) {
      const b=document.createElement('button');
      b.type='button';b.className='pr-md-action';b.dataset.label=label;b.setAttribute('aria-label',label);
      b.onclick=async e=>{
        e.stopPropagation();b.disabled=true;
        try {await fn();}
        catch(err) {
          errors.set(f.ref,err.message||String(err));
          if(!disposed && visible.get(f.id)===slot) display(f,slot);
        } finally {b.disabled=false;}
      };
      return b;
    }
    function display(f,slot) {
      const caption=slot.querySelector('.pr-md-caption');
      const controls=document.createElement('span');controls.className='pr-md-controls';
      slot.replaceChildren(caption,controls);
      const status=(message)=>{
        const node=document.createElement('span');node.className='pr-md-message';node.dataset.label=message;
        node.setAttribute('aria-label',message);slot.append(node);
      };
      const chooseCopy=()=>command('选择本地副本',async()=>{const [file]=await pick(false);if(file) await save(f,file);},slot,f);
      if(f.actionLabel) {
        controls.append(command(f.actionLabel,()=>resolve(f),slot,f));
        if(f.mode==='local') controls.append(command('关联图片目录',linkFolder,slot,f));
        if(f.mode==='remote') controls.append(chooseCopy());
        status(errors.get(f.ref) || (f.mode==='local'?f.ref:new URL(f.ref).host));
      } else if(f.mode==='unsupported') status('无法打开此图片引用。');
      else {
        const open=()=>options.open?.(f,slot);
        controls.append(command('放大查看',open,slot,f));
        if(f.mode==='remote' && !saved.has(f.ref)) controls.append(chooseCopy());
        render(f).then(img=>{
          if(disposed || visible.get(f.id)!==slot || !slot.contains(controls)) return;
          img.alt=f.caption; img.title='放大查看'; img.onclick=event=>{
            if(!window.getSelection()?.toString()) {event.preventDefault();open();}
          };
          slot.prepend(img);options.onLayout?.();
        }).catch(err=>{if(visible.get(f.id)===slot && slot.contains(controls)) status(err.message||'图片无法解码。');});
      }
    }
    return {
      source,hasEmbedded:embedded.size>0,paginate,
      setPages(p){pages=p;byPage.clear();},
      list:page=>parse(page).figures,
      mount(layer,_text,page) {
        const result=parse(page,true);layer.innerHTML=result.html;
        for (const [key,slot] of visible) if (!slot.isConnected) visible.delete(key);
        for(const slot of layer.querySelectorAll('.pr-md-figure')) {
          const f=result.figures.find(item=>item.id===slot.dataset.mdId);
          visible.set(f.id,slot);display(f,slot);
        }
      },
      resolve,render,
      locate(fig,layer) {
        const slot=layer?.querySelector('[data-md-id="'+CSS.escape(fig.id)+'"]');
        if(!slot) return false;
        slot.focus({preventScroll:true});slot.scrollIntoView({block:'center',inline:'nearest'});return true;
      },
      destroy(){disposed=true;lifetime.abort();for(const url of urls) URL.revokeObjectURL(url);urls.clear();cache.clear();embedded.clear();visible.clear();byPage.clear();}
    };
  }
  window.paperMarkdownFigures={create,completeBackup,stageBackup};
})();
