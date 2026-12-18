// Put purity option values in order 14KT, 18KT, 22KT (first variant becomes 14KT).
import { CFG, gql, sleep } from './lib.js';
const ORDER = ['14KT', '18KT', '22KT'];
let after = null, done = 0, skip = 0, err = 0;
do {
  const d = await gql(`query($a:String){ products(first:50, after:$a){ pageInfo{hasNextPage endCursor} nodes{ id title options{ name optionValues{ name } } variants(first:1){ nodes{ title } } } } }`, { a: after });
  for (const p of d.products.nodes) {
    const po = p.options.find(o => /purity|karat/i.test(o.name));
    if (!po) { skip++; continue; }
    const vals = po.optionValues.map(v => v.name);
    const sorted = [...vals].sort((a, b) => (ORDER.indexOf(a) + 99) % 99 - (ORDER.indexOf(b) + 99) % 99 || 0);
    const want = ORDER.filter(x => vals.includes(x)).concat(vals.filter(x => !ORDER.includes(x)));
    if (want.join() === vals.join() && /14KT/.test(p.variants.nodes[0]?.title || '14KT')) { skip++; continue; }
    if (CFG.dryRun) { done++; if (done < 4) console.log(p.title, vals.join(','), '->', want.join(',')); continue; }
    const options = p.options.map(o => o === po ? { name: o.name, values: want.map(name => ({ name })) } : { name: o.name, values: o.optionValues.map(v => ({ name: v.name })) });
    const r = await gql(`mutation($id:ID!,$o:[OptionReorderInput!]!){ productOptionsReorder(productId:$id, options:$o){ product{ variants(first:1){ nodes{ title } } } userErrors{ field message } } }`, { id: p.id, o: options });
    const ue = r.productOptionsReorder.userErrors;
    if (ue.length) { err++; console.error(p.title, JSON.stringify(ue).slice(0, 200)); } else { done++; if (done < 4) console.log(p.title, '-> first:', r.productOptionsReorder.product.variants.nodes[0].title); }
    await sleep(250);
  }
  after = d.products.pageInfo.hasNextPage ? d.products.pageInfo.endCursor : null;
} while (after);
console.log(`${CFG.dryRun ? 'WOULD reorder' : 'reordered'} ${done} | skipped ${skip} | errors ${err}`);
