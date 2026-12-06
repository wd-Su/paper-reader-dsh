// Reader and PDF export use the same normalized page coordinates.
(() => {
  'use strict';
  function sameLine(a,b) {
    const overlap=Math.min(a.bottom,b.bottom)-Math.max(a.y,b.y);
    const shorter=Math.min(a.height,b.height), taller=Math.max(a.height,b.height);
    return overlap>=shorter*.65 && Math.abs(a.y+a.bottom-b.y-b.bottom)<=taller*.7;
  }
  // Older DOM ranges saved element bounds as well as the enclosed text. A
  // wrapper can cover several lines, a column gutter, or a full row around one word.
  function isWrapper(boxes,index,aspect) {
    const box=boxes[index];
    let first,minRight=Infinity,maxLeft=-Infinity,left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
    for (let j=index+1;j<boxes.length && boxes[j].y<box.bottom;j++) {
      const inner=boxes[j];
      if (inner.x<box.x || inner.right>box.right || inner.bottom>box.bottom) continue;
      if (inner.x===box.x && inner.right===box.right && inner.y===box.y && inner.bottom===box.bottom) continue;
      if (first && (!sameLine(first,inner) || minRight<=inner.x || inner.right<=maxLeft)) return true;
      first??=inner;
      minRight=Math.min(minRight,inner.right);maxLeft=Math.max(maxLeft,inner.x);
      left=Math.min(left,inner.x);right=Math.max(right,inner.right);
      top=Math.min(top,inner.y);bottom=Math.max(bottom,inner.bottom);
    }
    if (!first) return false;
    const width=box.right-box.x, content=right-left;
    return box.height>2.1*(bottom-top) || (width>content*3 && width-content>first.height*aspect*2.5);
  }
  function mergeMarkRects(rects,pageAspect=1,{textOnly=false}={}) {
    if (!Number.isFinite(pageAspect) || pageAspect<=0) pageAspect=1;
    const boxes=[];
    for (const r of rects || []) {
      if (!r || ![r.x,r.y,r.width,r.height].every(Number.isFinite)) continue;
      const x=Math.max(0,r.x),y=Math.max(0,r.y);
      const right=Math.min(1,r.x+r.width),bottom=Math.min(1,r.y+r.height);
      if (right>x && bottom>y) boxes.push({x,y,right,bottom,height:bottom-y,order:boxes.length});
    }
    boxes.sort((a,b)=>a.y-b.y || b.bottom-a.bottom || a.x-b.x || b.right-a.right);
    const rows=[];
    let active=[],lastTop=-1;
    for (let i=0;i<boxes.length;i++) {
      const box=boxes[i],prev=boxes[i-1];
      if (prev && prev.x===box.x && prev.y===box.y && prev.right===box.right && prev.bottom===box.bottom) continue;
      if (!textOnly && isWrapper(boxes,i,pageAspect)) continue;
      if (box.y!==lastTop) {active=active.filter(r=>r.reference.bottom>box.y);lastTop=box.y;}
      let row=active.findLast(r=>sameLine(r.reference,box));
      if (!row) {row={reference:box,parts:[]};rows.push(row);active.push(row);}
      row.parts.push(box);
    }
    const merged=[];
    for (const row of rows) {
      row.parts.sort((a,b)=>a.x-b.x);
      let run;
      for (const part of row.parts) {
        // Allow an ordinary inter-word space, measured in glyph heights. A
        // normalized height needs H/W to express that gap on the horizontal axis.
        const gap=Math.min(part.height,row.reference.height)*pageAspect*.32;
        if (!run || part.x>run.right+gap) {
          run={...part};merged.push(run);
        } else {
          run.right=Math.max(run.right,part.right);run.y=Math.min(run.y,part.y);
          run.bottom=Math.max(run.bottom,part.bottom);run.order=Math.min(run.order,part.order);
        }
      }
    }
    return merged.sort((a,b)=>a.order-b.order).map(r=>({x:r.x,y:r.y,width:r.right-r.x,height:r.bottom-r.y}));
  }
  const api={mergeMarkRects};
  if (typeof module==='object' && module.exports) module.exports=api;
  else window.paperMarkGeometry=api;
})();
