// Adds a "Size" option to finger rings and sets each size's weight and price.
// Client rule: up to size 14 the weight is the listed weight; above 14 add 0.1 g per size.
// Env: SIZES (default 8..20), BASE_SIZE (14), STEP_G (0.1), ONLY=handle1,handle2 (test), STOCK (50), DRY_RUN.
import crypto from 'node:crypto';
import { CFG, gql, sleep, getRates, calcPrice } from './lib.js';

const SIZES = (process.env.SIZES || '8,9,10,11,12,13,14,15,16,17,18,19,20').split(',').map(s => s.trim());
const BASE = +(process.env.BASE_SIZE || 14), STEP = +(process.env.STEP_G || 0.1), STOCK = +(process.env.STOCK || 50);
const ONLY = (process.env.ONLY || '').split(',').map(x => x.trim()).filter(Boolean);
const FIELDS = [['weight_g', 'number_decimal'], ['gross_weight_g', 'number_decimal'], ['purity', 'single_line_text_field'],
  ['extra_cost', 'number_decimal'], ['diamond_ct', 'number_decimal'], ['stone_ct', 'number_decimal'],
  ['metal', 'single_line_text_field'], ['making_type', 'single_line_text_field'], ['making_value', 'number_decimal']];
const r3 = n => Math.round(n * 1000) / 1000;

const rates = await getRates();
const loc = (await gql(`{ locations(first:1){ nodes{ id } } }`)).locations.nodes[0].id;
const Q = ONLY.length ? ONLY.map(h => `handle:${h}`).join(' OR ') : `product_type:'Finger Rings' OR product_type:Ring`;

const VQ = `variants(first:250){ nodes{ id title sku inventoryQuantity selectedOptions{ name value } inventoryItem{ id } } }`;
let after = null, done = 0, skipped = 0, errors = 0;
const list = [];
do {
  const d = await gql(`query($after:String,$q:String){ products(first:50, after:$after, query:$q){ pageInfo{ hasNextPage endCursor }
    nodes{ id handle options{ name } spec: metafield(namespace:"pricing", key:"variant_spec"){ value } } } }`, { after, q: Q });
  list.push(...d.products.nodes);
  after = d.products.pageInfo.hasNextPage ? d.products.pageInfo.endCursor : null;
} while (after);
console.log(`${list.length} ring products · sizes ${SIZES.join(',')} · +${STEP} g per size above ${BASE}${CFG.dryRun ? ' · DRY RUN' : ''}`);

for (const p of list) {
  if (p.options.some(o => o.name.toLowerCase() === 'size')) { console.log(`${p.handle}: already has Size`); skipped++; continue; }
  if (!p.spec?.value) { console.log(`${p.handle}: no variant_spec, skipped`); skipped++; continue; }
  const spec = {};
  for (const line of p.spec.value.split('|')) { const a = line.split('~'); spec[a[0]] = a.slice(1); }
  const before = (await gql(`query($id:ID!){ product(id:$id){ ${VQ} } }`, { id: p.id })).product.variants.nodes;
  const skuOf = Object.fromEntries(before.map(v => [v.title, v.sku || '']));
  if (CFG.dryRun) { console.log(`${p.handle}: would add ${SIZES.length} sizes to ${before.length} variants (${before.length * SIZES.length} total)`); done++; continue; }
  try {
    const c = await gql(`mutation($id:ID!,$o:[OptionCreateInput!]!){ productOptionsCreate(productId:$id, options:$o, variantStrategy:CREATE){ userErrors{ field message } } }`,
      { id: p.id, o: [{ name: 'Size', values: SIZES.map(name => ({ name })) }] });
    if (c.productOptionsCreate.userErrors.length) throw new Error(JSON.stringify(c.productOptionsCreate.userErrors));
    const vars = (await gql(`query($id:ID!){ product(id:$id){ ${VQ} } }`, { id: p.id })).product.variants.nodes;
    const updates = [], stock = [], lines = [];
    for (const v of vars) {
      const size = v.selectedOptions.find(o => o.name === 'Size')?.value;
      const baseTitle = v.selectedOptions.filter(o => o.name !== 'Size').map(o => o.value).join(' / ');
      const s = spec[baseTitle];
      if (!s || !size) continue;
      const add = Math.max(0, +size - BASE) * STEP;
      const parts = [...s];
      if (parseFloat(parts[0]) > 0) parts[0] = String(r3(parseFloat(parts[0]) + add));
      if (parseFloat(parts[1]) > 0) parts[1] = String(r3(parseFloat(parts[1]) + add));
      lines.push(`${v.title}~${parts.join('~')}`);
      const mfs = [];
      FIELDS.forEach(([key, type], i) => { const val = (parts[i] ?? '').trim(); if (val !== '' && !(type === 'number_decimal' && isNaN(parseFloat(val)))) mfs.push({ namespace: 'pricing', key, type, value: val }); });
      const obj = Object.fromEntries(FIELDS.map(([k], i) => [k, parts[i]]));
      const calc = calcPrice(obj, rates);
      const baseSku = skuOf[baseTitle] || '';
      const gw = parseFloat(parts[1]) > 0 ? parseFloat(parts[1]) : parseFloat(parts[0]);
      const u = { id: v.id, metafields: mfs, inventoryItem: { tracked: true, sku: baseSku ? `${baseSku}-S${size}` : undefined, measurement: gw > 0 ? { weight: { value: gw, unit: 'GRAMS' } } : undefined } };
      if (calc) u.price = calc.price.toFixed(2);
      updates.push(u);
      if (!(v.inventoryQuantity > 0)) stock.push({ inventoryItemId: v.inventoryItem.id, locationId: loc, quantity: STOCK, changeFromQuantity: null });
    }
    for (let i = 0; i < updates.length; i += 100) {
      const r = await gql(`mutation($id:ID!,$v:[ProductVariantsBulkInput!]!){ productVariantsBulkUpdate(productId:$id, variants:$v){ userErrors{ field message } } }`, { id: p.id, v: updates.slice(i, i + 100) });
      if (r.productVariantsBulkUpdate.userErrors.length) throw new Error(JSON.stringify(r.productVariantsBulkUpdate.userErrors).slice(0, 400));
    }
    for (let i = 0; i < stock.length; i += 100) {
      const r = await gql(`mutation($in:InventorySetQuantitiesInput!,$k:String!){ inventorySetQuantities(input:$in) @idempotent(key:$k) { userErrors{ field message } } }`,
        { in: { name: 'available', reason: 'correction', quantities: stock.slice(i, i + 100) }, k: crypto.randomUUID() });
      if (r.inventorySetQuantities.userErrors.length) throw new Error(JSON.stringify(r.inventorySetQuantities.userErrors).slice(0, 400));
    }
    const m = await gql(`mutation($m:[MetafieldsSetInput!]!){ metafieldsSet(metafields:$m){ userErrors{ field message } } }`,
      { m: [{ ownerId: p.id, namespace: 'pricing', key: 'variant_spec', type: 'multi_line_text_field', value: lines.join('|') }] });
    if (m.metafieldsSet.userErrors.length) throw new Error(JSON.stringify(m.metafieldsSet.userErrors));
    console.log(`${p.handle}: ${vars.length} variants (${updates.length} priced, ${stock.length} stocked)`);
    done++;
  } catch (e) { errors++; console.log(`${p.handle}: ERROR ${e.message}`); }
  await sleep(300);
}
console.log(`\nDone: ${done} rings sized, ${skipped} skipped, ${errors} errors`);
