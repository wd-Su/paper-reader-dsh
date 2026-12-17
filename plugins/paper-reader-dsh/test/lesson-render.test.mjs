import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { modelExample } from '../src/lessons/render.mjs';
import { lessonHTML } from '../src/lessons/html.mjs';

test('model reference is standalone, marked as fictional, and accepted by lesson preview',()=>{
  const source=modelExample();
  assert.ok(source.length<20000);
  assert.match(source,/教学示例 · 虚构材料/);
  assert.doesNotMatch(source,/<(?:script|img|iframe)\b[^>]*\bsrc=|https?:\/\//i);
  const {title,html}=lessonHTML(source);
  assert.equal(title,'从词向量到自注意力输出');
  assert.match(html,/Content-Security-Policy/);
});

// Run only the bundled example in this test. User files and generated HTML
// must never be executed on the host.
test('attention demo recalculates shape, scores, weights, output and highlighted Python together',()=>{
  class Element {
    children=[];dataset={};style={setProperty(){}};
    setAttribute(){}
    append(item){this.children.push(item);}
    replaceChildren(){this.children=[];}
    scrollIntoView(){}
  }
  const byId=new Map();
  const get=id=>{
    if(!byId.has(id)) byId.set(id,new Element());
    return byId.get(id);
  };
  for (const [id,n] of Object.entries({tokens:3,dimensions:2,tau:1})) get(id).value=String(n);
  const script=modelExample().match(/<script>([\s\S]+?)<\/script>/)[1];
  runInNewContext(script,{document:{getElementById:get,createElement:()=>new Element()},clearInterval(){}},{timeout:1500});
  assert.equal(get('shape').textContent,'[1, 3, 2]');
  assert.match(get('output').textContent,/0\.457, 0\.679/);
  get('steps').children[2].onclick();
  assert.equal(get('shape').textContent,'[1, 3, 3]');
  assert.match(get('detail').children[1].textContent,/≈ 0\.361$/);
  assert.equal(get('code').children.filter(line=>line.className==='active').length,1);
  get('tau').value='0.25';
  get('tokens').value='5';
  get('dimensions').value='4';
  get('dimensions').onchange();
  assert.equal(get('shape').textContent,'[1, 5, 5]');
  assert.match(get('detail').children[1].textContent,/≈ 0\.171$/);
  get('code').children.at(-1).onclick();
  assert.equal(get('shape').textContent,'[1, 5, 4]');
  assert.match(get('output').textContent,/0\.348, 0\.730, 0\.509, 0\.697/);
  get('reset').onclick();
  assert.equal(get('shape').textContent,'[1, 3, 2]');
});
