// Keep the question, its selected passage and the final answer. Omit model
// thoughts, screenshots, tool logs and automatically added instructions.
export function createAnswerBookmark(React,host,paperQuestion) {
  const h=React.createElement;
  function userText(chat,turn,docId) {
    for (const key of chat.locations.getTurn(turn.turn)) {
      const node=chat.nodes.get(key);
      if (node?.kind!=='user') continue;
      for (const part of node.data.content || []) {
        if (part.type!=='text') continue;
        const location=paperQuestion(part.text);
        // A turn may include extra host context as a separate user part.
        // Only the reader-authored part has a source for this document.
        if (!location || location.data.docId!==docId) continue;
        const prompt=part.text.slice(0,location.start).trim();
        if (prompt) {
          const selection=part.text.slice(location.end)
            .match(/\n读者选中的原文 \[p\.(\d+)\]：\n([\s\S]+)\n\n请用 paper_reader_pages /);
          return {question:prompt,quote:selection?.[2] || '',page:Number(selection?.[1])};
        }
      }
    }
    return {question:'论文追问'};
  }
  return function AnswerBookmark({chat,turn,origin,style}) {
    const [status,setStatus]=React.useState('');
    const [error,setError]=React.useState('');
    async function save() {
      if (status) return;
      setStatus('正在收藏…');
      setError('');
      try {
        const answer=turn.data.get('turn-tail').closing.blocks
          .filter(b=>b.kind==='text').map(b=>b.text).join('\n\n').trim();
        const source=userText(chat,turn,origin.docId), {question,quote}=source, page=source.page||origin.page;
        const content=new TextEncoder().encode(JSON.stringify([origin.docId,page,quote,question,answer]));
        const hash=await crypto.subtle.digest('SHA-256',content);
        const id='agent-'+Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
        await host('saveAsset',{id:origin.docId,createOnly:true,asset:{
          id,type:'qa',page,group:'evidence',quote,question,answer,tags:['智能体']
        }});
        setStatus('已收藏到笔记');
      } catch(e) {
        setStatus('');
        setError(e.message || '无法保存，请重试。');
      }
    }
    return h(React.Fragment,null,
      h('button',{type:'button',style,onClick:save,disabled:Boolean(status),
        title:'将本轮问题和回答文字保存到提问时的论文笔记'},status || '收藏到笔记'),
      error && h('span',{role:'alert'},error));
  };
}
