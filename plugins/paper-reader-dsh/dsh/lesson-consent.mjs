import { randomUUID } from 'node:crypto';

const allowOnce='仅允许这一次';
const nonempty=v=>typeof v==='string' && Boolean(v.trim());
const localized=text=>text?.['zh-CN'] || text?.zh || text?.en;
const malformed=()=>new Error('智能体的提问格式无效。');

function questionForReader(q) {
  if (!nonempty(q?.id) || !nonempty(q.question) || !Array.isArray(q.options ?? [])) throw malformed();
  const intent=q.intent;
  if (intent && !['approval','plan-review'].includes(intent.kind)) throw malformed();
  const grant=intent?.kind==='approval';
  const options=(q.options ?? []).map(o=>{
    if (!nonempty(o?.label)) throw malformed();
    return {label:o.label,...(nonempty(o.description) && {description:o.description})};
  });
  const labels=new Set(options.map(o=>o.label));
  if (labels.size!==options.length || (intent && !labels.has(intent.approve))) throw malformed();
  if (grant && (!labels.has(intent.reject) || intent.reject===intent.approve || !nonempty(q.detail))) throw malformed();
  // Some DSH tools also offer "remember this choice". Never forward those
  // options, even if an untrusted client sends their exact labels back.
  return {
    id:q.id, question:localized(intent?.display?.question) || q.question,
    detail:[q.header,intent?.subject?.name,localized(intent?.display?.detail) || q.detail].filter(nonempty).join('\n'),
    options:grant?[intent.reject,intent.approve].map(label=>options.find(o=>o.label===label)):options,
    multiSelect:!intent && q.multiSelect===true, allowCustom:!grant
  };
}

function approvalForReader(req,call) {
  const cwd=req.agent.session?.header?.cwd;
  const reason=localized(req.displayReason) || req.reason;
  const details=[cwd && '工作目录　'+cwd,reason];
  // Only the matching tool call is relevant. Never relay full session events,
  // previous tool output, model reasoning, or a command with a different id.
  if (call?.name===req.toolName && nonempty(call.arguments)) {
    let args=call.arguments;
    try {
      args=JSON.stringify(JSON.parse(args),(name,value)=>
        /^(?:authorization|api[_-]?key|password|passwd|cookie|token|access[_-]?token|secret)$/i.test(name)?'••••':value,2);
    } catch { /* Preserve the exact original text for non-JSON tools. */ }
    details.push('调用参数\n'+args);
  }
  return {title:'工具操作需要授权',detail:details.filter(nonempty).join('\n'),
    questions:[{id:'decision',question:'允许智能体调用 '+req.toolName+' 吗？',
      options:[{label:'拒绝'},{label:allowOnce}],multiSelect:false,allowCustom:false}]};
}

function validate(questions,answers) {
  if (!Array.isArray(answers) || answers.length!==questions.length) throw new Error('请逐项回答所有问题。');
  return questions.map(q=>{
    const a=answers.find(row=>row?.id===q.id), selected=a?.selected;
    const custom=a?.custom===undefined?'':a.custom;
    if (!Array.isArray(selected) || new Set(selected).size!==selected.length ||
        selected.some(label=>!q.options.some(o=>o.label===label)) ||
        typeof custom!=='string' || custom.length>8000 || (custom && !q.allowCustom))
      throw new Error('请检查所选答案和输入内容。');
    const count=selected.length+Number(nonempty(custom));
    if (!count || (!q.multiSelect && count!==1)) throw new Error('请按要求选择或填写答案。');
    return {id:q.id,selected:[...selected],...(nonempty(custom) && {custom:custom.trim()})};
  });
}

// Each subscription lives only as long as a single background lesson. Cordis
// waterfalls share a process: never consume requests owned by a normal chat.
export function createLessonConsent(ctx,owns,signal,onChange) {
  const pending=new Map(),calls=new WeakMap(),listeners=[];
  let closed=false;
  const changed=()=>onChange([...pending.values()].map(entry=>structuredClone(entry.card)));
  const mine=agent=>Boolean(agent && owns(agent)===true);

  function wait(req,card,approval=false) {
    const id=randomUUID();
    return new Promise((resolve,reject)=>{
      const finish=answers=>{
        if (!pending.delete(id)) return;
        req.signal?.removeEventListener('abort',cancel);
        if (!answers) {
          if (approval) resolve('cancelled');
          else reject(new DOMException('提问已取消。','AbortError'));
        } else if (approval) resolve(answers[0].selected[0]===allowOnce?'allowed-once':'rejected');
        else resolve({answers});
        changed();
      };
      const cancel=()=>finish();
      pending.set(id,{card:{id,...card},finish,cancel});
      if (closed || req.signal?.aborted) return cancel();
      req.signal?.addEventListener('abort',cancel,{once:true});
      changed();
    });
  }

  function answer(requestId,answers) {
    const entry=pending.get(requestId);
    if (!entry || closed) throw new Error('这项请求已处理或已过期。');
    entry.finish(validate(entry.card.questions,answers));
    return {ok:true};
  }

  function dispose() {
    if (closed) return;
    closed=true;
    signal?.removeEventListener('abort',dispose);
    for (const off of listeners) off();
    for (const entry of pending.values()) entry.cancel();
  }

  if (signal?.aborted) closed=true;
  else {
    signal?.addEventListener('abort',dispose,{once:true});
    try {
      listeners.push(ctx.on('session/event',(session,event)=>{
        if (event.type==='tool/call') {
          const agent=(ctx.get?.('agents') ?? ctx.agents)?.get(session.id);
          if (agent?.session!==session || !mine(agent)) return;
          if (!calls.has(session)) calls.set(session,new Map());
          calls.get(session).set(event.data.callId,event.data);
        } else if (event.type==='tool/result') calls.get(session)?.delete(event.data.message?.toolCallId);
        else if (event.type==='turn/end') calls.delete(session);
      }));
      listeners.push(ctx.on('approval/request',async(req,next)=>{
        if (!mine(req.agent)) return next();
        if (!nonempty(req.toolName)) return 'rejected';
        const call=req.callId && calls.get(req.agent.session)?.get(req.callId);
        return wait(req,approvalForReader(req,call),true);
      },{prepend:true}));
      listeners.push(ctx.on('user-questions/request',async(req,next)=>{
        if (!mine(req.agent)) return next();
        const questions=req.questions.map(questionForReader);
        if (!questions.length || new Set(questions.map(q=>q.id)).size!==questions.length) throw malformed();
        const title=req.questions.some(q=>q.intent?.kind==='approval')?'智能体请求授权':'智能体需要你的回答';
        return wait(req,{title,questions});
      },{prepend:true}));
    } catch(error) {dispose();throw error;}
  }
  return {answer,dispose};
}
