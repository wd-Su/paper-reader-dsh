const maxText = 24_000;
const settingsHint='请在阅读对话中选择支持图片输入的 DSH 模型，或前往 DSH 模型设置连接支持图片的模型后刷新。';
const refusedImage=error=>error?.code==='UNSUPPORTED_CONTENT' || /(?:unsupported image|does not support image)/i.test(error?.message);

function modelRoute(selection) {
  if (!selection || typeof selection.provider !== 'string' || typeof selection.model !== 'string') return null;
  if (!selection.provider.trim() || !selection.model.trim() ||
      selection.provider.length > 200 || selection.model.length > 240) return null;
  return { provider: selection.provider, model: selection.model };
}
export async function availableImageModels(ctx,selection,callerSignal) {
  const current=modelRoute(selection) ?? modelRoute(ctx.agentDefaultModel?.currentSelection());
  const models=[], unavailable=[];
  const timeout=AbortSignal.timeout(7000);
  const signal=callerSignal ? AbortSignal.any([timeout,callerSignal]) : timeout;
  let currentSupportsImages=null;
  const providers=ctx.llm?.listProviders?.() || [];
  // Some adapters discover their catalog over the network and ignore cancellation.
  // Return the providers that did answer without waiting indefinitely for the rest.
  await Promise.all(providers.map(async provider=>{
    let onAbort;
    const aborted=new Promise((_,reject)=>{
      onAbort=()=>reject(new Error('catalog timeout'));
      if(signal.aborted) onAbort(); else signal.addEventListener('abort',onAbort,{once:true});
    });
    try {
      const rows=[...await Promise.race([ctx.llm.listModels(provider.id),aborted])];
      if(current?.provider===provider.id && !rows.some(row=>row.id===current.model))
        rows.unshift({id:current.model,name:current.model});
      const unknown=[];
      function include(row,modalities) {
        const active=current?.provider===provider.id && current.model===row.id;
        if(active && Array.isArray(modalities)) currentSupportsImages=modalities.includes('image');
        if(modalities?.includes('image')) models.push({provider:provider.id,model:row.id,label:row.name || row.id});
      }
      for(const row of rows) {
        if(!modelRoute({provider:provider.id,model:row.id})) continue;
        if(row.inputModalities || !ctx.llm.resolveModelInfo) include(row,row.inputModalities);
        else if(current?.provider===provider.id && current.model===row.id) unknown.unshift(row);
        else unknown.push(row);
      }
      let next=0;
      async function resolveUnknown() {
        while(next<unknown.length && !signal.aborted) {
          const row=unknown[next++];
          try {
            const resolved=await Promise.race([ctx.llm.resolveModelInfo(provider.id,row.id,signal),aborted]);
            include(row,resolved?.inputModalities);
          } catch {if(!unavailable.includes(provider.id)) unavailable.push(provider.id);}
        }
      }
      await Promise.all(Array.from({length:Math.min(3,unknown.length)},resolveUnknown));
    } catch {unavailable.push(provider.id);}
    finally {signal.removeEventListener('abort',onAbort);}
  }));
  models.sort((a,b)=>a.provider.localeCompare(b.provider)||a.label.localeCompare(b.label));
  return {current,currentSupportsImages,models,unavailable};
}

// Authentication, provider-specific transport, quota handling and the model
// catalog are DSH's responsibility. This one-shot request has no conversation
// history, agent loop, tools or connection to the user's shell.
export function modelContext(ctx, selection, callerSignal) {
  if (!ctx.llm?.prepareCall) return {};
  async function complete(messages, maxTokens, captures=[]) {
    if (!Array.isArray(messages) || messages.length !== 2 || messages[0]?.role !== 'system' ||
        messages[1]?.role !== 'user' || !messages.every(m => typeof m.content === 'string' && m.content.trim())) {
      throw new Error('模型请求需要一条系统指令和一条用户消息。');
    }
    const [system, user] = messages;
    const route = modelRoute(selection) ?? modelRoute(ctx.agentDefaultModel?.currentSelection());
    if (!route) throw new Error('请在 DSH 对话中先选择可用的模型。');
    const deadline = AbortSignal.timeout(60_000);
    const signal = callerSignal ? AbortSignal.any([callerSignal, deadline]) : deadline;
    const completed = new Map();
    let finish;
    let attachmentError;
    try {
      const call = await ctx.llm.prepareCall({ ...route, maxTokens }, signal, (controls, info) => {
        // DSH orders supported reasoning efforts from lowest to highest.
        const fastest = info?.reasoning?.efforts?.[0]?.id;
        return fastest ? { ...controls, reasoningEffort: fastest } : controls;
      });
      const content=[{ type:'text',text:user.content }];
      if(captures.length) {
        const modalities=call.inputModalities ?? (await ctx.llm.resolveModelInfo?.(route.provider,route.model,signal))?.inputModalities;
        if(!modalities?.includes('image')) {
          attachmentError=new Error('当前模型（'+route.provider+'/'+route.model+'）未声明支持图片。'+settingsHint); throw attachmentError;
        }
        const attachments=ctx.reflect?.get ? ctx.reflect.get('attachments') : ctx.attachments;
        if(!attachments?.saveImages) {
          attachmentError=new Error('DSH 图片附件服务未就绪。请启用 DSH 的本地附件服务后重试。'); throw attachmentError;
        }
        const refs=await attachments.saveImages(captures.map(({meta,bytes})=>({mediaType:meta.mimeType,data:bytes})));
        if(refs.length!==captures.length) throw new Error('截图附件不完整。');
        for(let i=0;i<refs.length;i++) content.push(
          {type:'text',text:'截图 '+(i+1)+' [p.'+captures[i].meta.page+']'},
          {type:'image',attachment:refs[i]});
      }
      for await (const chunk of call.stream({
        ...call.config, system: system.content,
        messages: [{ role:'user',content }],
        signal,
      })) {
        signal.throwIfAborted();
        // DSH adapters put the assembled, authoritative block on block-end.
        // Reasoning blocks and tool calls never become user-facing text.
        if (chunk.type === 'block-end' && chunk.block?.type === 'text') {
          if (chunk.block.text.length > maxText || completed.size >= 12) throw new Error();
          completed.set(chunk.index, chunk.block.text);
        }
        if (chunk.type === 'finish') finish = chunk.reason;
      }
    } catch(error) {
      if (signal.aborted) throw new Error('DSH 模型请求超时或已取消。');
      if(attachmentError) throw attachmentError;
      if(captures.length && refusedImage(error))
        throw new Error('模型未接受图片。'+settingsHint);
      throw new Error('DSH 模型调用未完成，请检查当前模型和登录状态。');
    }
    if (finish?.kind !== 'stop') {
      if(captures.length && refusedImage(finish?.failure)) throw new Error('模型未接受图片。'+settingsHint);
      if(finish?.kind==='aborted') throw new Error('DSH 模型请求已取消。');
      if (finish?.kind === 'max-tokens') throw new Error('DSH 模型回复超过输出上限。');
      throw new Error('DSH 模型未正常完成，请检查当前模型、登录状态或账户额度。');
    }
    const text = [...completed].sort(([a], [b]) => a - b).map(([, part]) => part).join('').trim();
    if (text.length > maxText) throw new Error('DSH 模型回复过长。');
    // Some text-only adapters serialize reasoning as a leading XML block.
    const answer = text.replace(/^(?:<(think|thinking|tool_call)>[\s\S]*?<\/\1>\s*)+/i, '').trim();
    if (!answer || /^<(?:think|thinking|tool_call)>/i.test(answer)) throw new Error('DSH 模型没有返回完整的回答。');
    return answer;
  }
  return {route: modelRoute(selection) ?? modelRoute(ctx.agentDefaultModel?.currentSelection()), complete: (messages,captures) => complete(messages,2800,captures)};
}
