import path from 'node:path';
import { agentLocator } from './agent-reader.mjs';
import { importRanges, storeCall } from './store.mjs';

const textLimit = 100 * 1024 * 1024;
const usePicker = '请在「论文阅读」中点「导入论文」选择文件。';

export function workspacePaperTool(ctx) {
  return {
    name:'paper_reader_open_file',
    description:'通过 DSH 文件系统打开读者给出的 PDF、Markdown 或 UTF-8 TXT，将原件保存到阅读库，返回稳定的 docId。接着使用 paper_reader_pages 按页码或关键词查阅原文。工作区外的论文可用完整绝对路径。',
    parameters:{type:'object',properties:{path:{type:'string',description:'读者给出的完整磁盘路径，也支持当前工作区内相对于会话工作目录的路径。'}},required:['path'],additionalProperties:false},
    output:{schema:{type:'object',additionalProperties:true},render:(_args,value)=>[{type:'text',text:JSON.stringify(value)}]},
    async execute({path:requested},exec) {
      if(typeof requested!=='string' || !requested.trim() || requested.includes('\0') || requested.length>32768)
        throw new Error('请给出论文文件的路径。');
      const agent=exec?.agent, signal=exec?.signal, rootPath=agent?.session?.header?.cwd;
      if(!agent || !ctx.fs || !ctx.workingDirectory) throw new Error('当前对话缺少文件读取服务。'+usePicker);

      // Resolve and read via the same DSH filesystem as its native read tools.
      const cwd=await ctx.workingDirectory.ensure(agent,signal);
      const paths=/^(?:[a-z]:|\\\\)/i.test(cwd)?path.win32:path.posix;
      const absolute=paths.isAbsolute(requested) && (paths!==path.win32 || paths.parse(requested).root.length>1);
      if(!absolute && !rootPath) throw new Error('请给出论文的完整绝对路径。');
      const root=absolute?null:await ctx.fs.resolve(rootPath,{signal});
      const target=await ctx.fs.resolve(requested,{cwd,signal});
      if(root && !ctx.fs.contains(root,target)) throw new Error('该相对路径指向工作区外。请使用读者给出的完整绝对路径。');
      const name=paths.basename(ctx.fs.processPath(target));
      if(!/\.(?:pdf|md|markdown|txt)$/i.test(name)) throw new Error('可读取 PDF、Markdown 或 UTF-8 文本文件。');
      const info=await ctx.fs.stat(target,signal);
      if(!info || info.type!=='file') throw new Error('找不到该论文文件，请核对路径。');
      const pdf=/\.pdf$/i.test(name);
      if(!Number.isSafeInteger(info.size) || info.size<1) throw new Error('请选择非空的论文文件。');
      if(!pdf && info.size>textLimit) throw new Error('请选择 100 MiB 以内的 Markdown 或文本文件。');
      // Publish only if the checked path still points to the same file and version.
      async function verify() {
        const fresh=await ctx.fs.resolve(requested,{cwd,signal});
        if((root && !ctx.fs.contains(root,fresh)) || fresh.targetKey!==target.targetKey ||
          (await ctx.fs.stat(fresh,signal))?.version!==info.version)
          throw new Error('论文文件已变动，请重新打开。');
        signal?.throwIfAborted();
      }
      if(pdf && typeof ctx.fs.readByteRange==='function') {
        const doc=await importRanges({filename:name,size:info.size},
          (offset,length)=>ctx.fs.readByteRange(target,{offset,length},signal),verify);
        return agentLocator({id:doc.id});
      }
      const bytes=await ctx.fs.readBytes(target,signal,pdf?info.size:textLimit);
      if(bytes.byteLength!==info.size) throw new Error('论文文件已变动，请重新打开。');
      await verify();
      const doc=await storeCall('importBuffer',{filename:name,bytes:Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength)});
      return agentLocator({id:doc.id});
    },
  };
}
