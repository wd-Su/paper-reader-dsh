import { createRequire } from 'node:module';
import assetTags from '../ui/asset-tags.cjs';

const require=createRequire(import.meta.url);

// Crop to the handwriting rather than embedding its entire mostly empty page.
// The stored page size is measured in points, as is the pen width.
export function inkPng(note,groupColor) {
  const {createCanvas}=require('@napi-rs/canvas');
  const {width,height}=note.inkPageSize ?? {width:595.28,height:841.89};
  const pen=note.lineWidth ?? assetTags.inkPen.defaultWidth;
  const color=note.color || groupColor || assetTags.groupColors[note.group] || assetTags.groupColors.evidence;
  let left=1,top=1,right=0,bottom=0;
  for (const stroke of note.strokes) for (const [x,y] of stroke) {
    left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y);
  }
  const w=(right-left)*width,h=(bottom-top)*height;
  const scale=Math.min(2,2040/(Math.max(w,h)+pen));
  const thickness=Math.max(1,pen*scale), margin=4+thickness/2;
  const canvas=createCanvas(Math.ceil(w*scale+2*margin),Math.ceil(h*scale+2*margin));
  const ctx=canvas.getContext('2d');
  const [r,g,b]=[1,3,5].map(i=>parseInt(color.slice(i,i+2),16)/255)
    .map(c=>c<=.04045 ? c/12.92 : ((c+.055)/1.055)**2.4);
  // Give pale ink its own dark paper so white writing survives a light Markdown theme.
  ctx.fillStyle=.2126*r+.7152*g+.0722*b>.3 ? '#292C41' : '#FFFFFF';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle=ctx.strokeStyle=color;
  ctx.lineWidth=thickness;ctx.lineCap='round';ctx.lineJoin='round';
  for (const stroke of note.strokes) {
    const [x0,y0]=stroke[0];
    const cx=(x0-left)*width*scale+margin,cy=(y0-top)*height*scale+margin;
    ctx.beginPath();
    if (stroke.every(([x,y])=>x===x0 && y===y0)) {
      ctx.arc(cx,cy,thickness/2,0,2*Math.PI);ctx.fill();
    } else {
      ctx.moveTo(cx,cy);
      for (let i=1;i<stroke.length;i++) {
        const [x,y]=stroke[i];
        ctx.lineTo((x-left)*width*scale+margin,(y-top)*height*scale+margin);
      }
      ctx.stroke();
    }
  }
  return canvas.toBuffer('image/png');
}
