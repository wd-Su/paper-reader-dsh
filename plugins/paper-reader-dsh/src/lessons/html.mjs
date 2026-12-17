import { parse, parseFragment, serializeOuter } from 'parse5';
import { Script } from 'node:vm';

// The lesson has no access to the reader's privileged MessagePort. Page
// references are ordinary HTML buttons, so the model needs no host API.
function bridge() {
  const embedded=window.parent!==window;
  const send=data=>{if (embedded) parent.postMessage(data,'*');};
  document.addEventListener('click',e=>{
    const link=e.target.closest?.('[data-paper-page]');
    const anchor=e.target.closest?.('a,area');
    if (anchor && !anchor.getAttribute('href')?.startsWith('#')) e.preventDefault();
    if (!link || !e.isTrusted) return;
    e.preventDefault();
    const page=Number(link.dataset.paperPage);
    if (Number.isSafeInteger(page) && page>0) send({type:'lesson-page',page});
  },true);
  document.addEventListener('keydown',e=>{
    if (e.key==='Escape' && e.isTrusted) send({type:'lesson-escape'});
  });
  let pending;
  addEventListener('scroll',()=>{
    clearTimeout(pending);
    pending=setTimeout(()=>send({type:'lesson-position',y:scrollY}),180);
  },{passive:true});
  addEventListener('message',e=>{
    if (embedded && e.source===parent && e.data?.type==='lesson-restore' && Number.isFinite(e.data.y))
      window.scrollTo(0,e.data.y);
  });
}
const policy="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'";
const safety='<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+policy+'">'+
  '<meta name="referrer" content="no-referrer"><script data-lesson-bridge>('+bridge.toString()+')();</script>';
const attr=(node,name)=>node.attrs?.find(a=>a.name===name)?.value;
const content=node=>node.childNodes?.map(n=>n.value || '').join('') || '';

// Validate the document without executing generated code on the host. There is
// deliberately no fixed lesson schema, layout, list of sections or CSS theme.
export function lessonHTML(value,{reference=false}={}) {
  if (typeof value!=='string' || !value.trim() || Buffer.byteLength(value)>(reference?1024:512)*1024)
    throw new Error('讲解 HTML 为空或超过 512 KiB。');
  const raw=value.trim().replace(/^\x60\x60\x60(?:html)?\s*/i,'').replace(/\s*\x60\x60\x60$/,'');
  if (!reference && (!/<(?:!doctype\s+html|html|body)\b/i.test(raw) || !/<\/(?:html|body)>/i.test(raw)))
    throw new Error('请返回完整 HTML 文档，包含正文和闭合标签。');
  const tree=parse(raw);
  const root=tree.childNodes.find(n=>n.tagName==='html');
  const body=root.childNodes.find(n=>n.tagName==='body');
  if (!body?.childNodes.some(n=>n.tagName || n.value?.trim())) throw new Error('讲解页面缺少正文。');
  let title='',hasViewport=false;
  function visit(parent) {
    parent.childNodes=parent.childNodes.filter(node=>{
      const tag=node.tagName;
      if (!tag) return true;
      if (tag==='meta') {
        if (attr(node,'http-equiv')!==undefined || attr(node,'charset')!==undefined || attr(node,'name')==='referrer') return false;
        if (attr(node,'name')==='viewport') hasViewport=true;
      }
      if (tag==='title' && !title) title=content(node).trim().replace(/\s+/g,' ').slice(0,120);
      if (['base','iframe','object','embed','frame','frameset','portal','link'].includes(tag)) {
        if (!reference && (tag!=='link' || attr(node,'rel')==='stylesheet'))
          throw new Error('请移除嵌入网页和外部资源，把所有样式、图形和脚本写在单个 HTML 文件里。');
        return false;
      }
      if (tag==='script') {
        if (attr(node,'data-lesson-bridge')!==undefined) return false;
        if (attr(node,'src')!==undefined || attr(node,'href')!==undefined) {
          if (!reference) throw new Error('请用内联 JavaScript 实现交互，不能依赖外部脚本。');
          return false;
        }
        if (!reference && /^(?:(?:application|text)\/(?:java|ecma)script)?$/i.test(attr(node,'type') || '')) {
          try {new Script(content(node));} // Compile only, never run.
          catch(error) {throw new Error('内联脚本语法错误。'+error.message.slice(0,180));}
        }
      }
      if (node.childNodes) visit(node);
      if (node.content?.childNodes) visit(node.content);
      return true;
    });
  }
  visit(root);
  const source='<!DOCTYPE html>\n'+serializeOuter(root);
  const head=root.childNodes.find(n=>n.tagName==='head');
  if (!head) throw new Error('请返回标准的单页 HTML。');
  const guard=safety+(hasViewport?'':'<meta name="viewport" content="width=device-width,initial-scale=1">');
  head.childNodes.unshift(...parseFragment(head,guard).childNodes);
  return {title,source,html:'<!DOCTYPE html>\n'+serializeOuter(root)};
}
