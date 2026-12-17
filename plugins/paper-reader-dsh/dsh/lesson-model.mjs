import { lessonSettings } from '../src/lessons/settings.mjs';

const maxText=512*1024;
class LessonError extends Error {}

function routeOf(selection) {
  const {provider,model}=selection ?? {};
  const valid=value=>typeof value==='string' && value.trim() && value.length<=240 && !/[\x00-\x1f]/.test(value);
  return valid(provider) && valid(model) ? {provider,model} : null;
}

// Some DSH providers ignore cancellation during discovery or network I/O.
// Bound how long the task queue must wait as well as passing the signal on.
async function interruptible(signal,work) {
  signal.throwIfAborted();
  let stop;
  const aborted=new Promise((_,reject)=>{
    stop=()=>reject(signal.reason);
    signal.addEventListener('abort',stop,{once:true});
  });
  try {return await Promise.race([work(),aborted]);}
  finally {signal.removeEventListener('abort',stop);}
}

async function catalog(ctx,current,callerSignal) {
  const deadline=AbortSignal.timeout(7000);
  const signal=callerSignal ? AbortSignal.any([deadline,callerSignal]) : deadline;
  const models=[];
  const providers=ctx.llm?.listProviders?.() ?? [];
  await Promise.all(providers.map(async({id:provider})=>{
    try {
      const rows=await interruptible(signal,()=>ctx.llm.listModels(provider));
      for (const {id:model,name} of rows) {
        if (routeOf({provider,model})) models.push({provider,model,label:typeof name==='string' && name || model});
      }
    } catch { /* A single unreachable provider must not hide other routes. */ }
  }));
  callerSignal?.throwIfAborted();
  if (current && !models.some(m=>m.provider===current.provider && m.model===current.model))
    models.push({...current,label:current.model});
  models.sort((a,b)=>a.provider.localeCompare(b.provider)||a.label.localeCompare(b.label));
  return {current,models};
}

const incomplete='模型输出被截断，请调高输出上限或缩小讲解范围。';
async function harness(ctx,route,messages,maxTokens,signal) {
  const call=await ctx.llm.prepareCall({...route,maxTokens},signal);
  signal.throwIfAborted();
  const blocks=new Map();
  let finish;
  for await (const chunk of call.stream({
    ...call.config,system:messages[0].content,signal,
    messages:[{role:'user',content:[{type:'text',text:messages[1].content}]}]
  })) {
    signal.throwIfAborted();
    if (chunk.type==='block-end' && chunk.block?.type==='text') {
      if (chunk.block.text.length>maxText || blocks.size>=128) throw new LessonError('讲解内容过长。');
      blocks.set(chunk.index,chunk.block.text);
    }
    if (chunk.type==='finish') finish=chunk.reason?.kind;
  }
  if (finish==='max-tokens') throw new LessonError(incomplete);
  if (finish!=='stop') throw new LessonError('DSH 讲解模型未正常完成，请检查模型配置与额度。');
  return [...blocks].sort(([a],[b])=>a-b).map(([,text])=>text).join('');
}

async function independent({settings,apiKey},messages,maxTokens,signal) {
  const headers={'Content-Type':'application/json'};
  if (apiKey) headers.Authorization='Bearer '+apiKey;
  const response=await fetch(settings.baseURL+'/chat/completions',{
    method:'POST',headers,signal,redirect:'error',
    body:JSON.stringify({model:settings.apiModel,messages,max_tokens:maxTokens,stream:false})
  });
  // Error bodies from proxies can echo credentials and full paper content.
  if (!response.ok) {
    await response.body?.cancel().catch(()=>{});
    const hint=({401:'请检查 API 密钥。',403:'请检查密钥权限。',404:'请检查 Base URL 和模型名称。',
      429:'请检查额度，或稍后重试。'})[response.status] || '请检查模型名称、输出上限和服务状态。';
    throw new LessonError('独立 API 返回 HTTP '+response.status+'。'+hint);
  }
  const parts=[];
  let length=0;
  for await (const bytes of response.body) {
    length+=bytes.byteLength;
    if (length>4*1024*1024) throw new LessonError('独立 API 返回内容过长。');
    parts.push(bytes);
  }
  const choice=JSON.parse(Buffer.concat(parts).toString('utf8'))?.choices?.[0];
  if (choice?.finish_reason==='length') throw new LessonError(incomplete);
  if (choice?.finish_reason && choice.finish_reason!=='stop')
    throw new LessonError('独立 API 未完成讲解，请检查模型和服务设置。');
  return choice?.message?.content;
}

export function createLessonModels(ctx) {
  const config=lessonSettings();
  const current=route=>routeOf(route) ?? routeOf(ctx.agentDefaultModel?.currentSelection?.());
  async function prepare(selection,testing=false) {
    // A queued lesson and any correction pass use the same route and endpoint
    // even if the reader changes models or switches documents meanwhile.
    const snapshot=await config.read(), {settings,apiKey}=snapshot;
    const api=settings.mode==='api';
    const route=api ? null : settings.mode==='dsh' ? routeOf(settings) : current(selection);
    if (!api && (!route || !ctx.llm?.prepareCall)) throw new Error('请先选择可用的 DSH 模型，或配置独立 API。');
    const maxTokens=testing ? 512 : settings.maxTokens;
    const label=api ? 'API · '+settings.apiModel : 'DSH · '+route.provider+' / '+route.model;
    async function complete(messages,callerSignal) {
      if (!Array.isArray(messages) || messages.length!==2 || messages[0]?.role!=='system' ||
          messages[1]?.role!=='user' || !messages.every(m=>typeof m.content==='string' && m.content.trim()))
        throw new Error('讲解请求需包含系统指令和问题。');
      const input=messages.map(({role,content})=>({role,content}));
      const deadline=AbortSignal.timeout(testing ? 45_000 : 600_000);
      const signal=callerSignal ? AbortSignal.any([callerSignal,deadline]) : deadline;
      try {
        const text=await interruptible(signal,()=>api ? independent(snapshot,input,maxTokens,signal) :
          harness(ctx,route,input,maxTokens,signal));
        if (typeof text!=='string' || (api && apiKey && text.includes(apiKey)))
          throw new LessonError('讲解模型返回内容无效。');
        if (text.length>maxText) throw new LessonError('讲解内容过长，请缩小讲解范围。');
        const result=text.replace(/^(?:\s*<(think|thinking|tool_call)>[\s\S]*?<\/\1>)+/i,'').trim();
        if (!result || /^<(think|thinking|tool_call)>/i.test(result))
          throw new LessonError('讲解模型没有返回完整内容。');
        return result;
      } catch(error) {
        if (callerSignal?.aborted) throw new Error('已取消模型调用。');
        if (deadline.aborted) throw new Error('讲解模型请求超时，请重试或缩小讲解范围。');
        if (error instanceof LessonError) throw error;
        throw new Error(api ? '独立 API 调用失败，请检查地址、网络及 Chat Completions 兼容性。' :
          'DSH 模型调用失败，请检查所选模型及登录状态。');
      }
    }
    return {label,complete};
  }
  return {
    settings:async()=>(await config.read()).settings,
    save:config.save,
    catalog:(selection,signal)=>catalog(ctx,current(selection),signal),
    prepare:selection=>prepare(selection),
    async test(selection,signal) {
      const model=await prepare(selection,true);
      await model.complete([{role:'system',content:'这是连接测试，请直接用一个词回复。'},{role:'user',content:'请回复 OK'}],signal);
      return {ok:true};
    }
  };
}
