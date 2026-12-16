import { gql, sleep } from './lib.js';
const V = process.env.VENDOR; let after=null, n=0, err=0, skip=0;
do { const d=await gql(`query($a:String){ products(first:100, after:$a){ pageInfo{hasNextPage endCursor} nodes{ id vendor } } }`,{a:after});
 for (const p of d.products.nodes){ if(p.vendor===V){skip++;continue;}
  const r=await gql(`mutation($p:ProductUpdateInput!){ productUpdate(product:$p){ userErrors{ message } } }`,{p:{id:p.id,vendor:V}});
  if(r.productUpdate.userErrors.length){err++;console.error(p.id,JSON.stringify(r.productUpdate.userErrors));} else n++; await sleep(120); }
 after=d.products.pageInfo.hasNextPage?d.products.pageInfo.endCursor:null; } while(after);
console.log(`updated ${n} | already ${skip} | errors ${err}`);
