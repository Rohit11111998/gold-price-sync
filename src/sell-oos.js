import { gql, sleep } from './lib.js';
let after=null, prods=0, vars=0, err=0;
do { const d=await gql(`query($a:String){ products(first:50, after:$a){ pageInfo{hasNextPage endCursor} nodes{ id variants(first:250){ nodes{ id inventoryPolicy } } } } }`,{a:after});
 for (const p of d.products.nodes){ const todo=p.variants.nodes.filter(v=>v.inventoryPolicy!=='CONTINUE'); if(!todo.length) continue;
  const r=await gql(`mutation($id:ID!,$v:[ProductVariantsBulkInput!]!){ productVariantsBulkUpdate(productId:$id, variants:$v){ userErrors{ message } } }`,{id:p.id,v:todo.map(v=>({id:v.id,inventoryPolicy:'CONTINUE'}))});
  const ue=r.productVariantsBulkUpdate.userErrors; if(ue.length){err++;console.error(p.id,JSON.stringify(ue).slice(0,200));} else {prods++;vars+=todo.length;} await sleep(150); }
 after=d.products.pageInfo.hasNextPage?d.products.pageInfo.endCursor:null; } while(after);
console.log(`products ${prods} | variants ${vars} | errors ${err}`);
