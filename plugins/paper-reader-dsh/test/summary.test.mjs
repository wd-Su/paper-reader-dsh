import test from 'node:test';
import assert from 'node:assert/strict';
import '../ui/summary.js';
import citations from '../ui/citations.cjs';
globalThis.paperCitations=citations;

const {groupsFor,markdown,draftText,addWord}=globalThis.paperSummary;
const title='全文 (1) #读.pdf';
const paper={
  kind:'pdf',title:'学习与记忆',filename:title,
  groups:[{id:'evidence',label:'实验支撑'},{id:'question',label:'复核'},{id:'extra',label:'延伸材料'}],
  assets:[
    {id:'1',type:'annotation',page:4,group:'evidence',quote:'Recall improves.',text:'复核图表。',tags:['实验']},
    {id:'2',type:'note',page:2,group:'extra',text:'词义取决于语境。',tags:['观点']},
    {id:'3',type:'note',page:3,group:'extra',text:'扩展资料。'},
    {id:'4',type:'qa',page:4,question:'What changed?',answer:'有差异 $x^2$。'},
    {id:'5',type:'annotation',group:'evidence',style:'wavy',tags:['翻译','术语'],quote:'charge',page:2,text:'/tʃɑːdʒ/\n电荷'},
    {id:'6',type:'note',page:4,group:'question',text:'是否控制时长？'},
  ],
  threads:[{turns:[{id:'4',page:4,question:'What changed?',answer:'有差异 $x^2$。'},
    {id:'7',page:4,question:'private',answer:'not shared'}]}]
};
test('summary respects renamed and custom categories, manual translations, matching senses and saved Q&A',()=>{
  const map=new Map();
  for(const [page,translation] of [[4,'服务费'],[3,'电荷'],[2,'电荷'],[3,'电荷']]) {
    addWord(map,{text:'charge',phonetic:'/tʃɑːdʒ/',translation,page});
  }
  const groups=groupsFor(paper,map.values());
  assert.deepEqual(groups.map(g=>g.name),['核心观点','实验支撑','复核','延伸材料','词汇与翻译','收藏问答']);
  const words=groups.find(g=>g.kind==='words');
  assert.equal(words.items.length,2);
  assert.deepEqual(words.items[0].pages,[2,3]);
  assert.deepEqual(words.items[0].tags,['术语']);
  const text=markdown(paper,groups);
  assert.match(text,/## 实验支撑/);
  assert.match(text,/复核图表/);
  assert.match(text,/\[第 4 页\]\(%E5%85%A8%E6%96%87%20%281%29%20%23%E8%AF%BB\.pdf#page=4\)/);
  assert.match(text,/\$x\^2\$/);
  assert.doesNotMatch(text,/private|not shared/);
  const all=markdown(paper,groupsFor(paper,map.values(),{includeWords:false,allTurns:true}));
  assert.match(all,/private/);
  assert.doesNotMatch(all,/charge|服务费/);
  assert.equal(all.match(/What changed\?/g).length,1);
});
test('no synthetic findings and no automatic external embeds in exported notes',()=>{
  const empty={...paper,assets:[],threads:[]};
  assert.deepEqual(groupsFor(empty,[]),[]);
  const data={...empty,kind:'text',assets:[{type:'note',page:1,group:'extra',
    text:'![](https://example.invalid/a) <img src="report"> ![[private]]\n## injected'}]};
  const output=markdown(data,groupsFor(data,[]));
  assert.doesNotMatch(output,/<img|!\[|^## injected|#page=/m);
  assert.match(output,/> ## injected/);
});
test('draft stays below the composer limit while representing multiple groups',()=>{
  const doc={...paper,assets:[...paper.assets,...Array.from({length:50},(_,i)=>({
    id:'x'+i,type:'annotation',page:1,group:'evidence',quote:'长文'.repeat(10000)}))]};
  const result=draftText(doc,groupsFor(doc,[]));
  assert.ok(result.length<=3000);
  assert.match(result,/是否控制时长/);
  assert.match(result,/已省略/);
  assert.doesNotMatch(result,/private/);
});
test('summary retains math syntax and links only explicit valid answer references',()=>{
  const answer='$A[x] < 2$ and $a & b$ 「cited text」[p.2] [p.9] '+String.fromCharCode(96)+'[p.3]'+String.fromCharCode(96);
  const data={...paper,progress:{pageCount:4},assets:[{type:'qa',page:1,answer}]};
  const output=markdown(data,groupsFor(data,[]));
  assert.ok(output.includes('$A[x] < 2$ and $a & b$'));
  assert.match(output,/回答引用.*#page=2/);
  assert.doesNotMatch(output,/#page=[39]/);
});
