// Make "Rose Gold / 18KT / VVS EF" (or "Rose Gold / 18KT") the first/default variant.
import { gql, sleep } from './lib.js';
let after = null, done = 0, errors = 0;
do {
  const d = await gql(`query($after:String){ products(first:50, after:$after, query:"status:active"){ pageInfo{hasNextPage endCursor}
    nodes{ id handle variants(first:30){ nodes{ id title position } } } } }`, { after });
  for (const p of d.products.nodes) {
    const v = p.variants.nodes.find(x => x.title === 'Rose Gold / 18KT / VVS EF') || p.variants.nodes.find(x => x.title === 'Rose Gold / 18KT');
    if (!v || v.position === 1) continue;
    try {
      const r = await gql(`mutation($pid:ID!,$pos:[ProductVariantPositionInput!]!){ productVariantsBulkReorder(productId:$pid, positions:$pos){ userErrors{ message } } }`,
        { pid: p.id, pos: [{ id: v.id, position: 1 }] });
      if (r.productVariantsBulkReorder.userErrors.length) { errors++; console.error(p.handle, JSON.stringify(r.productVariantsBulkReorder.userErrors)); } else done++;
    } catch (e) { errors++; console.error(p.handle, e.message.slice(0, 200)); }
    await sleep(150);
  }
  after = d.products.pageInfo.hasNextPage ? d.products.pageInfo.endCursor : null;
} while (after);
console.log(`Reordered ${done}, errors ${errors}`);
