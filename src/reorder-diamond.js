// Reverse diamond option values (Lab VVS EF first) so the first variant is 14KT Lab.
import { CFG, gql, sleep } from './lib.js';
let after = null, done = 0, skip = 0, err = 0, sample = [];
do {
  const d = await gql(`query($a:String){ products(first:50, after:$a){ pageInfo{hasNextPage endCursor} nodes{ id title options{ name optionValues{ name } } } } }`, { a: after });
  for (const p of d.products.nodes) {
    const dopt = p.options.find(o => /diamond/i.test(o.name));
    if (!dopt) { skip++; continue; }
    const vals = dopt.optionValues.map(v => v.name);
    const want = [...vals].reverse();
    const lab = want.findIndex(v => /lab/i.test(v)); if (lab > 0) want.unshift(...want.splice(lab, 1));
    if (want.join() === vals.join()) { skip++; continue; }
    if (sample.length < 3) sample.push(`${p.title}: ${vals.join(',')} -> ${want.join(',')}`);
    if (CFG.dryRun) { done++; continue; }
    const options = p.options.map(o => ({ name: o.name, values: (o === dopt ? want : o.optionValues.map(v => v.name)).map(name => ({ name })) }));
    const r = await gql(`mutation($id:ID!,$o:[OptionReorderInput!]!){ productOptionsReorder(productId:$id, options:$o){ product{ variants(first:1){ nodes{ title price } } } userErrors{ field message } } }`, { id: p.id, o: options });
    const ue = r.productOptionsReorder.userErrors;
    if (ue.length) { err++; console.error(p.title, JSON.stringify(ue).slice(0, 200)); } else { done++; if (done < 4) console.log(p.title, '-> first:', JSON.stringify(r.productOptionsReorder.product.variants.nodes[0])); }
    await sleep(250);
  }
  after = d.products.pageInfo.hasNextPage ? d.products.pageInfo.endCursor : null;
} while (after);
console.log(sample.join('\n'));
console.log(`${CFG.dryRun ? 'WOULD reorder' : 'reordered'} ${done} | skipped ${skip} | errors ${err}`);
