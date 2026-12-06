// Older backups and saved Q&A may have a quotation but no selection rectangles.
// Use the source text layer only when the quotation can be verified on its own page.
function quoteLocator(content,view) {
  const runs=content.items.filter(item=>item.str);
  const text=runs.map(item=>item.str).join('');
  const compact=text.replace(/\s+/gu,'');
  let rawEnd=0, compactEnd=0;
  const ranges=runs.map(item=>{
    rawEnd+=item.str.length; compactEnd+=item.str.replace(/\s+/gu,'').length;
    return {item,rawEnd,compactEnd};
  });
  return asset=>{
    const quote=asset.quote.trim(), start=asset.anchor?.start, end=asset.anchor?.end;
    let index, field;
    if (Number.isInteger(start) && Number.isInteger(end) && text.slice(start,end).trim()===quote) {
      index=text.indexOf(quote,start); field='rawEnd';
    } else {
      const needle=quote.replace(/\s+/gu,'');
      index=compact.indexOf(needle); field='compactEnd';
      if (index<0 || compact.indexOf(needle,index+1)>=0) return;
    }
    let low=0,high=ranges.length;
    while (low<high) {
      const mid=Math.floor((low+high)/2);
      if (ranges[mid][field]>index) high=mid; else low=mid+1;
    }
    const run=ranges[low]?.item;
    if (!run) return;
    const [, , c,d,e,f]=run.transform, ascent=content.styles[run.fontName]?.ascent ?? .8;
    // Return the start of this PDF text run. Individual glyph widths are not stored in these backups.
    const x=e+c*ascent, y=f+d*ascent;
    if (x>=view[0] && x<=view[2] && y>=view[1] && y<=view[3]) return [x,y];
  };
}

export async function findQuoteLocations(bytes,byPage) {
  const result=new Map();
  if (!byPage.size) return result;
  let source;
  try {
    const {openSource}=await import('./agent-reader.mjs');
    // PDF.js may transfer the buffer to its worker. pdf-lib is still using the original.
    source=await openSource({kind:'pdf'},Uint8Array.from(bytes));
    for (const [number,assets] of byPage) {
      let page;
      try {
        page=await source.pdf.getPage(number);
        const locate=quoteLocator(await page.getTextContent(),page.view);
        for (const asset of assets) {
          const point=locate(asset);
          if (point) result.set(asset,point);
        }
      } catch {
        // A page without a usable text layer still has a valid page-only destination.
      } finally { page?.cleanup(); }
    }
  } catch {
    // Geometry already recorded by the reader remains usable on image-only or unusual PDFs.
  } finally { await source?.close().catch(()=>{}); }
  return result;
}
