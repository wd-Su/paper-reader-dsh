import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { call, pageImageTool, readerTools } from '../dsh/host.mjs';

const root=await mkdtemp(path.join(os.tmpdir(),'paper-agent-read-'));
process.env.PAPER_READER_HOME=root;
after(()=>rm(root,{recursive:true,force:true}));
const read=readerTools().find(t=>t.name==='paper_reader_pages').execute;
const importBytes=(filename,bytes)=>call('importFile',{filename,base64:bytes.toString('base64')});

// Two pages, one textual and one containing a solid colored figure only.
function specimen() {
  const objects=[];
  const stream=value=>'<< /Length '+value.length+' >>\nstream\n'+value+'\nendstream';
  objects.push('<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>');
  for(const content of [6,7]) objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 280 180] /Resources << /Font << /F1 5 0 R >> >> /Contents '+content+' 0 R >>');
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    stream('BT /F1 14 Tf 25 145 Td (Ablation experiment) Tj ET'), stream('0 0 1 rg 0 0 280 180 re f'));
  let pdf='%PDF-1.4\n';
  const offsets=[];
  for(let i=0;i<objects.length;i++){offsets.push(pdf.length);pdf+=(i+1)+' 0 obj\n'+objects[i]+'\nendobj\n';}
  const xref=pdf.length;
  return Buffer.from(pdf+'xref\n0 8\n0000000000 65535 f \n'+offsets.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF');
}

test('tools follow library locations across a partial index, bounded searches and long-page continuations',async()=>{
  const original=Array.from({length:51},(_,i)=>'Page '+(i+1));
  original[50]='a'.repeat(6050)+' targeted phrase';
  const {id}=await importBytes('location.txt',Buffer.from(original.join('\f')));
  await call('indexPages',{id,pages:[{page:1,text:'Page 1'}]});
  const loc=await call('agentLocator',{id});
  assert.equal(loc.uri,'paper-reader://document/'+id); assert.equal(loc.filename,'location.txt');
  let hit=await read({docId:id,query:'TARGETED'});
  assert.equal(hit.nextPage,49); assert.equal(hit.pages.length,0);
  hit=await read({docId:id,query:'TARGETED',page:hit.nextPage});
  assert.equal(hit.pageCount,51); assert.equal(hit.pages[0].page,51); assert.match(hit.pages[0].text,/targeted phrase/);
  const first=(await read({docId:id,page:51,limit:1})).pages[0];
  const rest=(await read({docId:id,page:51,offset:first.nextOffset,limit:1})).pages[0];
  assert.equal(first.text+rest.text,original[50]); assert.equal(rest.nextOffset,null);
});

test('PDF tools read the imported original and supply an actual page or crop as a native vision attachment',async()=>{
  const {id}=await importBytes('research.pdf',specimen());
  const result=await read({docId:id,page:1});
  assert.equal(result.pageCount,2); assert.match(result.pages[0].text,/Ablation experiment/); assert.deepEqual(result.emptyPages,[2]);
  const imageTool=pageImageTool({
    llm:{async resolveModelInfo(_provider,model){return {inputModalities:model==='vision'?['text','image']:['text']};}},
    attachments:{async saveImage({data,mediaType}) {
      assert.equal(Buffer.from(data).toString('ascii',1,4),'PNG');
      return {attachmentId:'fixture',width:data.readUInt32BE(16),height:data.readUInt32BE(20),bytes:data.length,mediaType};
    }},
  });
  const exec=model=>({agent:{session:{requestHeader:()=>({config:{provider:'local',model}})}}});
  await assert.rejects(imageTool.execute({docId:id,page:2},exec('text')),/图像输入/);
  const args={docId:id,page:2,region:{x:.3,y:0,width:.4,height:.8}};
  const value=await imageTool.execute(args,exec('vision'));
  const [label,image]=imageTool.output.render(args,value);
  assert.match(label.text,/p\.2.*局部/); assert.equal(image.type,'image'); assert.ok(image.attachment.height>image.attachment.width);
});
