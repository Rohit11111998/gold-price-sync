// One-time: copy each product's pricing.variant_spec text into real variant metafields
// (weight_g, gross_weight_g, purity, extra_cost, diamond_ct, stone_ct, metal, making_type, making_value)
// so the price sync and theme can read them. Spec line: title~w~gross~purity~extra~dct~sct~metal~mtype~mvalue
import { gql, sleep } from './lib.js';

const FIELDS = [
  ['weight_g', 'number_decimal'], ['gross_weight_g', 'number_decimal'], ['purity', 'single_line_text_field'],
  ['extra_cost', 'number_decimal'], ['diamond_ct', 'number_decimal'], ['stone_ct', 'number_decimal'],
  ['metal', 'single_line_text_field'], ['making_type', 'single_line_text_field'], ['making_value', 'number_decimal'],
];

const ONLY = (process.env.ONLY || '').split(',').map(x => x.trim()).filter(Boolean);
const Q = ONLY.length ? ONLY.map(h => `handle:${h}`).join(' OR ') : null;
let after = null, products = 0, variants = 0, noSpec = 0, noMatch = 0, errors = 0;
do {
  const d = await gql(`query($after:String,$q:String){ products(first:25, after:$after, query:$q){ pageInfo{ hasNextPage endCursor }
    nodes{ id handle spec: metafield(namespace:"pricing", key:"variant_spec"){ value } variants(first:100){ nodes{ id title } } } } }`, { after, q: Q });
  for (const p of d.products.nodes) {
    products++;
    if (!p.spec?.value) { noSpec++; continue; }
    const map = {};
    for (const line of p.spec.value.split('|')) { const parts = line.split('~'); map[parts[0]] = parts.slice(1); }
    const input = [];
    for (const v of p.variants.nodes) {
      const s = map[v.title];
      if (!s) { noMatch++; continue; }
      const mfs = [];
      FIELDS.forEach(([key, type], i) => {
        const val = (s[i] ?? '').trim();
        if (val === '') return;
        if (type === 'number_decimal' && isNaN(parseFloat(val))) return;
        mfs.push({ namespace: 'pricing', key, type, value: val });
      });
      if (mfs.length) input.push({ id: v.id, metafields: mfs });
    }
    if (!input.length) continue;
    const r = await gql(`mutation($pid:ID!,$v:[ProductVariantsBulkInput!]!){ productVariantsBulkUpdate(productId:$pid, variants:$v){ userErrors{ field message } } }`, { pid: p.id, v: input });
    const ue = r.productVariantsBulkUpdate.userErrors;
    if (ue.length) { errors++; console.log(`  ERR ${p.handle}: ${JSON.stringify(ue).slice(0, 300)}`); }
    else variants += input.length;
    await sleep(150);
  }
  after = d.products.pageInfo.hasNextPage ? d.products.pageInfo.endCursor : null;
  console.log(`  ...${products} products, ${variants} variants set`);
} while (after);

console.log(`\nDone. Products: ${products} | variants set: ${variants} | products without spec: ${noSpec} | unmatched variants: ${noMatch} | product errors: ${errors}`);
