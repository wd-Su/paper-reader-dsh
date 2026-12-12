import assert from 'node:assert/strict';
import test from 'node:test';
import citations from '../ui/citations.cjs';

test('parse explicit, adjacent quotes without treating code or stray page numbers as links',()=>{
  const input=['「a verified sentence」 [p.1] and **“原文短句”**[P. 2].',
    '[p.3]: "a later quote" the same page [p.3].',
    '[p.4] 「belongs to five」[p.5] [p.0] [p.9007199254740992]',
    '\\[p.7] `[p.8]` page 33','```js','[p.9]','```'].join('\n');
  const items=citations.read(input);
  assert.deepEqual(items.map(({page,quote})=>[page,quote]),[
    [1,'a verified sentence'],[2,'原文短句'],[3,'a later quote'],[3,''],[4,''],[5,'belongs to five']
  ]);
  for (const {page,start,end} of citations.read(input,false)) {
    assert.equal(input.slice(start,end).toLowerCase().replace(/\s/g,''),'[p.'+page+']');
  }
});

test('match the visible UTF-16 range across PDF whitespace, ligatures and break elements',()=>{
  const text='Intro. 🔎 The ﬁrst\n  efﬁcient method. Last.';
  const result=citations.locate(text,'The first efficient method.');
  assert.equal(text.slice(result.start,result.end),'The ﬁrst\n  efﬁcient method.');
  assert.deepEqual(citations.locate('FinalwordAfter','word',new Set([5,9])),{start:5,end:9});
  assert.deepEqual(citations.locate('图一展示研究方法。','研究方法'),{start:4,end:8});
});

test('preserve word boundaries in Markdown and text, allowing the omitted gaps of PDF spans',()=>{
  assert.deepEqual(citations.locate('Something notable.','not able'),{reason:'missing'});
  assert.deepEqual(citations.locate('Not able to reproduce.','Notable'),{reason:'missing'});
  assert.deepEqual(citations.locate('Not\n  able to reproduce.','Not able'),{start:0,end:10});
  assert.deepEqual(citations.locate('Notable','Not able',new Set([3])),{start:0,end:7});
});

test('never guess between competing locations or substitute incomplete or unavailable evidence',()=>{
  for (const [raw,quote,reason] of [
    ['duplicate duplicate','duplicate','ambiguous'],
    ['text text. text  text.','text text','ambiguous'],
    ['研究方法研究方法','研究方法','ambiguous'],
    ['No fuzzy matching','No fuzzy mistakes','missing'],
    ['Massively different','Mass','missing'],
    ['x² + y² = z²','x2 + y2 = z2','missing'],
    ['Foo','Foo','short'],['','no text layer','unreadable']
  ]) assert.deepEqual(citations.locate(raw,quote),{reason},quote);
});
