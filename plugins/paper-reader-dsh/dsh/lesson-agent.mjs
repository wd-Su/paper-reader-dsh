import { randomUUID } from 'node:crypto';
import { createLessonConsent } from './lesson-consent.mjs';

const names={
  paper_reader_pages:'检索论文原文',paper_reader_page_image:'核对论文页面',
  paper_reader_find_notes:'查阅笔记',paper_reader_library:'查找文献',
  read:'读取文件',glob:'查找文件',grep:'检索代码',bash:'运行命令',powershell:'运行命令',
  web_search:'检索网页',web_fetch:'阅读网页'
};

function message(text) {
  // Same user-message shape as DSH's createUserMessage. The SDK is owned
  // by the host and need not be installed in a linked plugin's node_modules.
  return Object.freeze({id:randomUUID(),role:'user',source:Object.freeze({kind:'user'}),
    content:Object.freeze([Object.freeze({type:'text',text})])});
}

async function settle(agent,children,signal) {
  // A child can wake its parent again after the first idle transition.
  do {
    await agent.whenIdle();
    signal.throwIfAborted();
    const seq=agent.session.seq;
    const pending=await children?.waitForTreeWork(agent);
    signal.throwIfAborted();
    if (!pending && agent.status==='idle' && agent.session.seq===seq) return;
  } while (true);
}

// One task owns one native session, including its optional repair turn. Never
// attach it to mainView, replace a draft, or change the user's default model.
export function lessonAgent(ctx,{options,cwd,permissionMode}) {
  let handle,consent;
  const cleanup=[];
  const label='DSH · '+options.provider+' / '+options.model;
  const children=ctx.get('subagents');
  function owns(agent) {
    if (!agent || !handle) return false;
    if (agent===handle.agent) return true;
    try {return children?.rootOf(agent)===handle.agent;}
    catch {return false;}
  }
  async function open(signal,notify) {
    const presets=ctx.get('agentPresets'),permissions=ctx.get('permissionPresets');
    const {id:agentPreset}=await presets.resolve();
    const fs=ctx.get('fs');
    const directory=fs?fs.processPath(await fs.resolve(cwd,{signal})):cwd;
    signal.throwIfAborted();
    handle=await ctx.get('agents').create({
      sessionId:'session-'+randomUUID(),agentOptions:options,signal,
      meta:{cwd:directory,agentPreset,origin:'side'},
      setup:async agentCtx=>{await presets.mount(agentCtx,agentPreset);}
    });
    const {agent}=handle;
    permissions.set(agent.session,permissionMode);
    if (permissions.current(agent.session)!==permissionMode) throw new Error('未能应用 DSH 工作区权限。');
    const stop=()=>agent.cancel({kind:'user'});
    signal.addEventListener('abort',stop,{once:true});
    cleanup.push(()=>signal.removeEventListener('abort',stop));
    signal.throwIfAborted();
    consent=createLessonConsent(ctx,owns,signal,requests=>notify({requests}));
  }
  async function complete(messages,signal,notify=()=>{}) {
    signal.throwIfAborted();
    const first=!handle;
    if (first) {
      notify({stage:'启动 Harness 智能体'});
      try {await open(signal,notify);}
      catch {throw new Error('无法启动 DSH 智能体，请检查工作区、权限及智能体预设。');}
    }
    const {agent}=handle;
    let response='',reason,failure=false;
    const off=ctx.on('session/event',(session,event)=>{
      if (session!==agent.session) return;
      if (event.type==='tool/call') {
        const name=String(event.data.name).slice(0,96);
        const action=names[name] || '使用工具 '+name;
        notify({stage:action,activity:names[name]?action+' · '+name:action});
      }
      if (event.type==='tool/result') notify({stage:'分析工具结果'});
      if (event.type==='assistant/message') {
        response=event.data.message.content.filter(b=>b.type==='text').map(b=>b.text).join('');
      }
      if (event.type==='turn/end') reason=event.data.reason;
    });
    const errorOff=ctx.on('agent/error',e=>{if(e.agent===agent)failure=true;});
    try {
      signal.throwIfAborted();
      notify({stage:first?'智能体正在研读论文':'智能体正在修正页面'});
      agent.followup(message(messages.map(m=>m.content).join('\n\n')));
      await settle(agent,children,signal);
    } catch {
      signal.throwIfAborted();
      throw new Error('DSH 智能体执行失败，请检查模型、工作区及可用工具。');
    } finally {off();errorOff();}
    if (reason?.kind==='max-tokens') throw new Error('智能体输出被截断，请调高输出上限或缩小讲解范围。');
    if (failure || reason?.kind!=='completed') {
      const code=reason?.error?.code;
      const suffix=typeof code==='string' && /^[A-Z_]{3,50}$/.test(code)?'（'+code+'）':'';
      throw new Error('DSH 智能体未完成讲解'+suffix+'，请检查模型和工具状态。');
    }
    if (!response.trim()) throw new Error('智能体没有返回 HTML 页面。');
    return response.trim();
  }
  return {
    label,complete,
    answer(id,answers) {
      if (!consent) throw new Error('该请求已结束。');
      return consent.answer(id,answers);
    },
    async dispose() {
      if (!handle) return;
      try {await handle.dispose();}
      finally {
        consent?.dispose();
        for (const fn of cleanup.splice(0)) fn();
        handle=consent=null;
      }
    }
  };
}
