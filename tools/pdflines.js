ObjC.import('PDFKit');
function run(a){const d=$.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(a[0]));const out=[];
for(let i=0;i<d.pageCount;i++){const p=d.pageAtIndex(i);const sel=p.selectionForRect(p.boundsForBox(0));const ls=sel.selectionsByLine;
for(let k=0;k<ls.count;k++){const s=ls.objectAtIndex(k),b=s.boundsForPage(p);out.push([i+1,b.origin.x.toFixed(1),b.origin.y.toFixed(1),ObjC.unwrap(s.string)].join('\t'))}}
return out.join('\n')}
