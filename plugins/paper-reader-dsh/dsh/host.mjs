import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { storeCall } from '../src/store.mjs';
import { createLessons, lessonMethods } from '../src/lessons/service.mjs';
import { createLessonModels } from './lesson-model.mjs';
import { storageCall, storageMethods, startStorageTasks } from '../src/storage.mjs';
import assetTags from '../ui/asset-tags.cjs';
import { beginPdfExport, readPdfExport, finishPdfExport } from '../src/pdf-export.mjs';
import { agentLocator, agentPages, pageImage } from '../src/agent-reader.mjs';
import { workspacePaperTool } from '../src/workspace-paper.mjs';
import { previewQuestion, answerQuestion } from '../src/ai.mjs';
import { receiveDesk } from '../src/handoff.mjs';
import { availableImageModels, modelContext } from './model.mjs';
import { createWordbook } from '../src/wordbook/service.mjs';
import { paperWords, wordbookEntries, wordHint, setMastered } from '../src/wordbook/paper-words.mjs';

export const name='paper-reader-dsh';
export const inject=['connection','tools','llm','agentDefaultModel'];
const assetsRoot=path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
const uiRoot=new URL('../ui/',import.meta.url);
const panelMethods=new Set([
  'listFolders','createFolder','moveFolder','removeFolder','moveDocuments',
  'list','get','setShelfInfo','importFile','readFile','beginImport','importChunk','finishImport','abortImport','progress',
  'saveAsset','removeAsset','restoreAssetState','newThread','deleteThread','exportMarkdown','backup','restore',
  'getPrefs','setPrefs','getGroups','saveGroup','renameDoc','deleteDoc','searchAssets','indexPages','readPages','beginImage','saveImage','readImage'
]);
const styles=['style.css','reader.css','workspace.css','library.css','folders.css','folder-dialogs.css','storage.css','sidebar.css','selection.css','navigation.css','wordbook.css','summary.css','note-links.css','lessons.css'];
const scripts=['bridge.js','vendor/notes/markdown-it.js','vendor/notes/katex.js','vendor/notes/texmath.js',
  'prose.js','pdf-figures.js','page-text.cjs','citations.cjs','pdf-range.cjs','asset-tags.cjs','color-palette.js',
  'mark-geometry.cjs','markdown-figures.js','figure-viewer.js','capture.js','position-notes.js','ink-notes.js',
  'selection.js','continuous.js','navigation.js','reader.js','folder-dialogs.js','folders.js','library.js',
  'sidebar.js','history.js','wordbook.js','summary.js','note-links.js','workspace.js','storage.js','lesson-dialogs.js','lessons.js','app.js'];
const files=['index.html',...styles,...scripts];
async function renderPanel() {
  const [template,...sources] = await Promise.all(files.map(n=>readFile(new URL(n,uiRoot),'utf8')));
  let result=template;
  for (const [i,file] of files.slice(1).entries()) {
    if (file.endsWith('.css')) {
      const pattern=new RegExp('<link\\b[^>]*href=["\'](?:\\./)?'+file.replace('.','\\.')+'["\'][^>]*>','gi');
      result=result.replace(pattern,()=>'<style>'+sources[i]+'</style>');
    } else {
      const pattern=new RegExp('<script\\b[^>]*src=["\'](?:\\./)?'+file.replace('.','\\.')+'["\'][^>]*>\\s*</script>','gi');
      result=result.replace(pattern,'');
    }
  }
  const embedded=sources.slice(styles.length).map(code=>'<script>'+code.replace(/<\/script/gi,'<\\/script')+'</script>');
  return result.replace('</body>',()=>embedded.join('\n')+'</body>');
}

function assetFile(name) {
  if (name==='pdf.min.mjs' || name==='pdf.worker.min.mjs') return path.join(assetsRoot,'build',name);
  if (typeof name==='string' && /^(cmaps\/[\w-]+\.bcmap|standard_fonts\/[\w.-]+\.(?:ttf|otf|pfb)|wasm\/[\w.-]+\.(?:wasm|js))$/.test(name)) return path.join(assetsRoot,name);
  throw new Error('阅读组件不存在。');
}

export async function call(method,args={},context={}) {
  if (!args || typeof args!=='object' || Array.isArray(args)) throw new Error('操作参数无效。');
  if (panelMethods.has(method)) return storeCall(method,args);
  if (storageMethods.has(method)) return storageCall(method,args,storeCall);
  switch(method) {
    case 'beginPdfExport': return beginPdfExport(args);
    case 'readPdfExport': return readPdfExport(args);
    case 'finishPdfExport': return finishPdfExport(args);
    case 'document': return renderPanel();
    case 'readerAsset': return (await readFile(assetFile(args.name))).toString('base64');
    case 'ping': return {ready:true};
    case 'agentLocator': return agentLocator(args);
    case 'launch': return {docId:null}; // Earlier desktop bridges may forward this navigation hint.
    case 'receiveDesk': return receiveDesk(args.token);
    case 'preview': return previewQuestion(args,context);
    case 'ask': return answerQuestion(args,context);
    default: throw new Error('未知阅读操作。');
  }
}

const text=(description)=>({type:'string',description});
const number=(description)=>({type:'integer',description});
function tool(name,description,properties,required,run) {
  return {name,description,parameters:{type:'object',properties,required,additionalProperties:false},
    output:{schema:{type:'object',additionalProperties:true},render:(_args,value)=>[{type:'text',text:JSON.stringify(value)}]},
    execute:run};
}

export function readerTools() {
  const group=text('可选的分类 ID。用 paper_reader_library 返回的 groups 查阅当前的分类 ID 和名称。');
  return [
    tool('paper_reader_library','根据题名查找本机阅读库中的论文，返回文档 ID、阅读进度及当前分类定义 groups；省略关键词列出最近的论文。',
      {query:text('可选的题名关键词')},[],async({query})=>{
        const [rows,groups]=await Promise.all([storeCall('list'),storeCall('getGroups')]);
        return {groups,papers:rows.filter(r=> !query || r.title.toLowerCase().includes(query.toLowerCase()))
          .slice(0,60).map(({id,title,progress,assetCount,turnCount})=>({id,title,progress,assetCount,turnCount}))};
      }),
    tool('paper_reader_pages','按需读取阅读库中保存的原件，阅读器关闭后也可使用。页码从 1 开始，按页、相邻页或关键词查找原文，用 [p.N] 标注依据。能逐字核对的关键原文请用「原文短句」[p.N]，便于定位。检索一次最多检查 48 页，nextPage 非空可从该页继续。长页用同一 page 和 nextOffset（省略 query）续读。',
      {docId:text('阅读库文档 ID'),page:number('要读取的起始页（不填为第 1 页）'),query:text('可选的正文关键词，按原文语言查找'),
        offset:number('可选，起始页内的字符起点'),limit:number('返回页数 1～4，默认 4')},['docId'],agentPages),
    tool('paper_reader_find_notes','按内容、分类或自定义标签查找已保存的阅读记录，返回论文题名、页码及笔记。',
      {query:text('可选的内容关键词'),tag:text('可选的精确标签名'),group,docId:text('可选的阅读库文档 ID')},[],
      async({query,tag,group,docId})=>({matches:await storeCall('searchAssets',{query,tag,group,id:docId,limit:35})})),
    tool('paper_reader_save_note','当读者要求保存想法、结论或待查问题时，在指定论文页写入一条可编辑的笔记。引用原文时将准确的原文传入 quote。',
      {docId:text('阅读库文档 ID'),page:number('页码，从 1 起'),text:text('读者希望保存的内容'),quote:text('可选的原文摘录'),
        group,tags:{type:'array',items:{type:'string'},maxItems:assetTags.maxTags,description:'可选的自定义标签名称'}},['docId','page','text'],async({docId,page,text,quote,group,tags})=>{
        if (!Number.isInteger(page) || page<1 || typeof text!=='string' || !text.trim()) throw new Error('请指定页码和笔记内容。');
        return {asset:await storeCall('saveAsset',{id:docId,asset:{type:'note',page,text,quote,group:group ?? 'idea',tags}})};
      })
  ];
}

export function pageImageTool(ctx) {
  const item=tool('paper_reader_page_image','用支持图像的模型查看 PDF 的指定页，适合扫描页、图表、公式。可按从左上角起算的归一化坐标放大局部。',
    {docId:text('阅读库文档 ID'),page:number('PDF 页码，从 1 开始'),region:{type:'object',
      properties:Object.fromEntries(['x','y','width','height'].map(key=>[key,{type:'number'}])),
      required:['x','y','width','height'],additionalProperties:false,description:'可选，左上角 x,y 和宽高都是页尺寸比例 0～1'}},
    ['docId','page'],async(args,exec)=>{
      const route=exec.agent?.session?.requestHeader?.()?.config;
      const provider=route?.provider ?? exec.agent?.options?.provider;
      const model=route?.model ?? exec.agent?.options?.model;
      const current=provider && model && await ctx.llm.resolveModelInfo(provider,model,exec.signal);
      if (!current?.inputModalities?.includes('image')) throw new Error('当前对话模型未声明图像输入。请用 paper_reader_pages 读取文字，或切换到支持图像的模型查看扫描页、图表和公式。');
      const image=await pageImage(args,exec.signal);
      const attachment=await ctx.attachments.saveImage({...image,mediaType:'image/png'});
      return {docId:args.docId,page:args.page,attachment,...(args.region ? {region:args.region} : {})};
    });
  item.output.render=(_args,value)=>[{type:'text',text:'论文 '+value.docId+' [p.'+value.page+']'+(value.region ? ' 局部图像 '+JSON.stringify(value.region) : ' 全页图像')},
    {type:'image',attachment:value.attachment}];
  return item;
}

const json=(value,status=200)=>Response.json(value,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
export function apply(ctx) {
  startStorageTasks(ctx);
  const lessons=createLessons(createLessonModels(ctx));
  ctx.on?.('dispose',()=>lessons.dispose());
  const wordbook=createWordbook();
  ctx.connection.fetch.register({path:'/api/paper-reader',methods:['POST'],requestBody:'buffered',async fetch(request){
    if (request.headers.get('content-type')?.split(';')[0].trim()!=='application/json') return json({error:'请求需要 JSON 格式。'},415);
    try {
      const {method,params,modelRoute}=await request.json();
      if (lessonMethods.has(method)) return json({value:await lessons.call(method,params,modelRoute,request.signal)});
      if (method==='wordbookSettings') {
        const {configFile,storageDir}=await wordbook.settings();
        return json({value:{configFile,storageDir}});
      }
      if (['paperWords','wordbookEntries','wordHint','setMastered'].includes(method)) {
        const {storageDir}=await wordbook.settings();
        const read={paperWords,wordbookEntries,wordHint,setMastered}[method];
        return json({value:await read(storageDir,params,request.signal)});
      }
      if (method==='translate') {
        if (!params || typeof params!=='object' || Array.isArray(params)) throw new Error('翻译请求无效。');
        const getModel=route=>modelContext(ctx,route ?? modelRoute,request.signal);
        return json({value:await wordbook.translate(params,getModel,request.signal)});
      }
      if (method==='defaultAgentSupportsImages') {
        const route=ctx.agentDefaultModel.currentSelection();
        const model=route && await ctx.llm.resolveModelInfo(route.provider,route.model,request.signal);
        return json({value:model?.inputModalities?.includes('image') ?? null});
      }
      if (method==='imageModels') return json({value:await availableImageModels(ctx,modelRoute,request.signal)});
      const selected=Array.isArray(params?.captures) && params.captures.length ? params.imageModel ?? modelRoute : modelRoute;
      const model=['ask','preview'].includes(method) ? modelContext(ctx,selected,request.signal) : {};
      return json({value:await call(method,params,model)});
    } catch(error) {
      return json({error:error.code && /^(ENOENT|EPERM|EACCES|EROFS|ENOSPC)$/.test(error.code) ? '本机阅读资料不可访问，请检查磁盘、权限及剩余空间。' : error.message || '阅读请求失败。'},400);
    }
  }});
  for (const item of readerTools()) ctx.tools.register(item);
  ctx.inject?.(['attachments'], scope=>scope.tools.register(pageImageTool(scope)));
  ctx.inject?.(['fs','workingDirectory'], scope=>scope.tools.register(workspacePaperTool(scope)));
}
