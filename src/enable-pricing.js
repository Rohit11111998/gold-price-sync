// Turns on automatic pricing for VV products that have weights:
//   diamond value (extra_cost) = diamond carats x DIAMOND_RATE_PER_CT, making = MAKING_PCT % of gold value.
// Pieces with colour stones are skipped until a stone rate is agreed (they keep "Price on request").
import { NS, CFG, gql, sleep } from './lib.js';

const RATE = parseFloat(process.env.DIAMOND_RATE_PER_CT || '100000');
const MAKING = String(parseFloat(process.env.MAKING_PCT || '20'));
console.log(`Diamond rate ₹${RATE}/ct, making ${MAKING}% of gold value, tag "${CFG.tag}"`);

const vars = []; let after = null;
do {
  const d = await gql(`query($a:String){ productVariants(first:200, after:$a, query:"sku:VV-*"){ pageInfo{ hasNextPage endCursor }
    nodes{ id sku product{ id tags } metafields(namespace:"${NS}", first:15){ nodes{ key value } } } } }`, { a: after });
  vars.push(...d.productVariants.nodes.filter(v => v.sku?.startsWith('VV-')));
  after = d.productVariants.pageInfo.hasNextPage ? d.productVariants.pageInfo.endCursor : null;
} while (after);
console.log(`${vars.length} VV variants`);

const mfs = []; const tagIds = new Set(); let skipStone = 0, skipNoWt = 0;
for (const v of vars) {
  const m = Object.fromEntries(v.metafields.nodes.map(x => [x.key, x.value]));
  if (!(parseFloat(m.weight_g) > 0)) { skipNoWt++; continue; }
  if (parseFloat(m.stone_ct) > 0) { skipStone++; continue; }
  const dia = Math.round((parseFloat(m.diamond_ct) || 0) * RATE);
  mfs.push({ ownerId: v.id, namespace: NS, key: 'extra_cost', type: 'number_decimal', value: String(dia) });
  mfs.push({ ownerId: v.id, namespace: NS, key: 'making_type', type: 'single_line_text_field', value: 'percent' });
  mfs.push({ ownerId: v.id, namespace: NS, key: 'making_value', type: 'number_decimal', value: MAKING });
  if (!v.product.tags.includes(CFG.tag)) tagIds.add(v.product.id);
}
let errs = 0;
for (let i = 0; i < mfs.length; i += 25) {
  const d = await gql(`mutation($m:[MetafieldsSetInput!]!){ metafieldsSet(metafields:$m){ userErrors{ field message } } }`, { m: mfs.slice(i, i + 25) });
  for (const e of d.metafieldsSet.userErrors) { errs++; console.error(JSON.stringify(e)); }
  await sleep(150);
}
for (const id of tagIds) {
  const d = await gql(`mutation($id:ID!,$t:[String!]!){ tagsAdd(id:$id, tags:$t){ userErrors{ field message } } }`, { id, t: [CFG.tag] });
  for (const e of d.tagsAdd.userErrors) { errs++; console.error(JSON.stringify(e)); }
  await sleep(80);
}
console.log(`priced setup: ${mfs.length / 3} variants; tagged ${tagIds.size} products; skipped colour-stone ${skipStone}, no weight ${skipNoWt}; errors ${errs}`);
if (errs) process.exitCode = 1;
