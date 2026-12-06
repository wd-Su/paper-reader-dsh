// Shared by the browser editor and the local store, including backup restore.
(() => {
  'use strict';
  const maxTags=12, maxLength=32;
  const textboxFont=Object.freeze({defaultSize:10,min:6,max:72,step:0.5});
  const inkPen=Object.freeze({defaultWidth:2,min:.5,max:12,maxPoints:100000});
  const noteKindLabels=Object.freeze({sticky:'便利贴',textbox:'文本框',ink:'自由画线'});
  const groupLabels=Object.freeze({evidence:'证据',question:'疑问',idea:'想法',method:'方法',limitation:'局限'});
  const groupColors=Object.freeze({evidence:'#67509D',question:'#327F80',idea:'#87548B',method:'#406C88',limitation:'#946445'});
  const builtinGroups=Object.freeze(Object.entries(groupLabels).map(([id,label])=>Object.freeze({id,label,color:groupColors[id]})));
  function groupLabel(value) {
    if (typeof value!=='string') throw new Error('请填写分类名称。');
    const label=value.normalize('NFKC').trim().replace(/ +/g,' ');
    if (!label || Array.from(label).length>32 || /[\u0000-\u001f\u007f]/u.test(label)) throw new Error('分类名称应为 1 至 32 个可显示字符。');
    return label;
  }
  function normalizeColor(value) {
    if (typeof value!=='string' || !/^#[0-9a-f]{6}$/i.test(value.trim())) throw new Error('批注颜色应使用 #RRGGBB 格式。');
    return value.trim().toUpperCase();
  }
  function normalizeTag(value) {
    if (typeof value!=='string') throw new Error('标签名称必须是文字。');
    return value.normalize('NFKC').trim().replace(/^#+\s*/u,'').replace(/\s+/gu,' ');
  }
  function tagKey(value) {
    return normalizeTag(value).toLowerCase();
  }
  function normalizeTags(values) {
    if (!Array.isArray(values)) throw new Error('请提供标签列表。');
    const tags=[], seen=new Set();
    for (const value of values) {
      const tag=normalizeTag(value);
      if (!tag) continue;
      if (Array.from(tag).length>maxLength) throw new Error('每个标签最多 '+maxLength+' 个字符。');
      if (/[\u0000-\u001f\u007f]/u.test(tag)) throw new Error('标签含有无法显示的字符。');
      const key=tag.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      tags.push(tag);
      if (tags.length>maxTags) throw new Error('每条记录最多添加 '+maxTags+' 个标签。');
    }
    return tags;
  }
  const api={normalizeTag,tagKey,normalizeTags,normalizeColor,maxTags,maxLength,groupLabels,groupColors,builtinGroups,groupLabel,textboxFont,inkPen,noteKindLabels};
  if (typeof module==='object' && module.exports) module.exports=api;
  else window.paperAssetTags=api;
})();
