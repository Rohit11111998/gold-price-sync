import fs from 'node:fs';
import { gql } from './lib.js';
let after=null; const all=[];
do { const d=await gql(`query($a:String){ products(first:250, after:$a){ pageInfo{hasNextPage endCursor} nodes{ title handle status productType mediaCount{count} collections(first:10){nodes{title}} } } }`,{a:after});
 all.push(...d.products.nodes); after=d.products.pageInfo.hasNextPage?d.products.pageInfo.endCursor:null; } while(after);
fs.mkdirSync('media-out/data',{recursive:true});
fs.writeFileSync('media-out/data/no-image-report.json',JSON.stringify(all.map(p=>({t:p.title,h:p.handle,s:p.status,type:p.productType,m:p.mediaCount.count,c:p.collections.nodes.map(c=>c.title)})),null,0));
console.log(all.length);
