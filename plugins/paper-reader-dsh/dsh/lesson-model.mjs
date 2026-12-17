import { realpath, stat } from 'node:fs/promises';
import { lessonSettings } from '../src/lessons/settings.mjs';
import { lessonAgent } from './lesson-agent.mjs';

const valid=value=>typeof value==='string' && value.trim() && value.length<=240 && !/[\x00-\x1f]/.test(value);
function routeOf(selection) {
  const {provider,model,reasoningEffort}=selection ?? {};
  if (!valid(provider) || !valid(model)) return null;
  return {provider,model,...(valid(reasoningEffort) && {reasoningEffort})};
}
function deadline(signal) {
  const timer=AbortSignal.timeout(10000);
  return signal?AbortSignal.any([signal,timer]):timer;
}
async function bounded(signal,work) {
  signal.throwIfAborted();
  let stop;
  const aborted=new Promise((_,reject)=>{
    stop=()=>reject(signal.reason);
    signal.addEventListener('abort',stop,{once:true});
  });
  try {return await Promise.race([work(),aborted]);}
  finally {signal.removeEventListener('abort',stop);}
}
function permissions(ctx) {
  const service=ctx.get('permissionPresets');
  if (!service) throw new Error('请在 DSH 中启用工作区权限预设。');
  return service;
}
async function validate(ctx,cfg) {
  const presets=permissions(ctx);
  if (!presets.catalog().options.some(p=>p.value===cfg.permissionMode))
    throw new Error('DSH 不支持这个权限预设，请重新选择。');
  if (cfg.workspaceDir) {
    const dir=await stat(cfg.workspaceDir).catch(()=>null);
    if (!dir?.isDirectory()) throw new Error('工作区不存在或不可访问，请选择已有的本机目录。');
  }
}

export function createLessonModels(ctx) {
  const config=lessonSettings();
  function current(selection) {
    const active=routeOf(selection),defaults=routeOf(ctx.agentDefaultModel?.currentSelection?.());
    if (!active) return defaults;
    if (!active.reasoningEffort && active.provider===defaults?.provider && active.model===defaults.model) return defaults;
    return active;
  }
  async function catalog(selection,callerSignal) {
    const signal=deadline(callerSignal),selected=current(selection),models=[];
    const providers=ctx.llm?.listProviders?.() ?? [];
    await Promise.all(providers.map(async({id:provider})=>{
      try {
        const rows=await bounded(signal,()=>ctx.llm.listModels(provider));
        for (const {id:model,name} of rows) if (routeOf({provider,model}))
          models.push({provider,model,label:valid(name)?name:model});
      } catch { /* An offline provider must not hide the others. */ }
    }));
    if (selected && !models.some(m=>m.provider===selected.provider && m.model===selected.model))
      models.push({...selected,label:selected.model});
    models.sort((a,b)=>a.provider.localeCompare(b.provider)||a.label.localeCompare(b.label));
    const presets=permissions(ctx);
    const workspaces=(ctx.get('workspaceRegistry')?.list()||[]).filter(w=>w.path)
      .map(w=>({name:w.title || w.path,path:w.path}));
    return {current:selected,models,workspaces,permissions:presets.catalog().options.map(({value,name,description})=>{
      const {sandbox,approval}=presets.resolve(value);
      return {value,name,description,sandbox,approval};
    })};
  }
  async function efforts(args,selection,callerSignal) {
    const route=(args.provider || args.model)?routeOf(args):current(selection);
    if (!route) throw new Error('请先选择 DSH 模型。');
    const signal=deadline(callerSignal);
    let info;
    try {info=await bounded(signal,()=>ctx.llm.resolveModelInfo(route.provider,route.model,signal));}
    catch {throw new Error('无法读取该模型的思考等级，请检查 DSH 模型设置。');}
    const efforts=(info.reasoning?.efforts||[]).map(({id,name,description})=>({id,name:name||id,description}));
    return {efforts,current:route.reasoningEffort || info.reasoning?.defaultEffort || ''};
  }
  async function prepare(selection,cfg,directory,signal) {
    if (cfg.needsSetup) throw new Error('原独立 API 已停用。请先在讲解设置确认 DSH 模型、工作区和权限。');
    await validate(ctx,cfg);
    const route=cfg.mode==='dsh'?routeOf(cfg):current(selection);
    if (!route) throw new Error('请在 DSH 中设置可用的智能体模型。');
    if (!ctx.get('agents')?.create || !ctx.get('agentPresets')?.mount)
      throw new Error('当前 DSH 未提供智能体或预设服务，请检查插件配置。');
    const options={...route,maxTokens:cfg.maxTokens};
    if (cfg.thinking) options.reasoningEffort=cfg.thinking;
    const timeout=deadline(signal);
    try {await bounded(timeout,()=>ctx.llm.resolveCallConfig(options,timeout));}
    catch {throw new Error('智能体模型或思考等级不可用，请在讲解设置中重新选择。');}
    const cwd=cfg.workspaceDir?await realpath(cfg.workspaceDir):directory;
    return lessonAgent(ctx,{options,cwd,permissionMode:cfg.permissionMode});
  }
  return {
    settings:config.read,save:patch=>config.save(patch,cfg=>validate(ctx,cfg)),catalog,efforts,prepare,
    async test(selection,signal) {
      await prepare(selection,await config.read(),undefined,signal);
      return {ok:true};
    }
  };
}
