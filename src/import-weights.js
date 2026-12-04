// Loads gross / net weights and diamond / stone carats from data/weights.csv onto each variant (matched by SKU).
// Gross weight -> variant shipping weight (grams). Net gold weight + carats -> pricing metafields.
// Only fills values that are missing. Does NOT tag products for pricing (diamond value / making charge still needed).
import fs from 'node:fs';
import { NS, gql, parseCSV, sleep } from './lib.js';

const rows = parseCSV(fs.readFileSync(process.argv[2] || 'data/weights.csv', 'utf8')).filter(r => r.sku);
console.log(`${rows.length} SKUs in sheet`);
const bySku = Object.fromEntries(rows.map(r => [r.sku.trim(), r]));
const skus = Object.keys(bySku);

const Q = `query($q:String!){ productVariants(first:50, query:$q){ nodes{ id sku product{ id }
  inventoryItem{ measurement{ weight{ value unit } } }
  metafields(namespace:"${NS}", first:10){ nodes{ key value } } } } }`;
const found = [];
for (let i = 0; i < skus.length; i += 40) {
  const q = skus.slice(i, i + 40).map(s => `sku:${s}`).join(' OR ');
  const d = await gql(Q, { q });
  for (const v of d.productVariants.nodes) if (bySku[v.sku]) found.push(v);
  await sleep(150);
}
const missing = skus.filter(s => !found.some(v => v.sku === s));
console.log(`matched ${found.length} variants; not in store: ${missing.length}${missing.length ? ' -> ' + missing.join(', ') : ''}`);

const UPD = `mutation($p:ID!,$v:[ProductVariantsBulkInput!]!){ productVariantsBulkUpdate(productId:$p, variants:$v){ userErrors{ field message } } }`;
const SET = `mutation($m:[MetafieldsSetInput!]!){ metafieldsSet(metafields:$m){ userErrors{ field message } } }`;
let wUpd = 0, errs = 0; const mfs = [];
for (const v of found) {
  const r = bySku[v.sku];
  const gross = parseFloat(r.gross_g) || 0, net = parseFloat(r.net_g) || 0;
  const dia = parseFloat(r.dia_ct) || 0, stone = parseFloat(r.stone_ct) || 0;
  const cur = v.inventoryItem?.measurement?.weight?.value || 0;
  if (gross > 0 && !(cur > 0)) {
    const d = await gql(UPD, { p: v.product.id, v: [{ id: v.id, inventoryItem: { measurement: { weight: { value: gross, unit: 'GRAMS' } } } }] });
    for (const e of d.productVariantsBulkUpdate.userErrors) { errs++; console.error(v.sku, JSON.stringify(e)); }
    wUpd++; await sleep(120);
  }
  const have = Object.fromEntries(v.metafields.nodes.map(m => [m.key, m.value]));
  const add = (key, type, value) => { if (!have[key]) mfs.push({ ownerId: v.id, namespace: NS, key, type, value: String(value) }); };
  add('metal', 'single_line_text_field', 'gold');
  add('purity', 'single_line_text_field', (v.sku.match(/-(\d{2})-/)?.[1] || '18') + 'K');
  if (net > 0) add('weight_g', 'number_decimal', net);
  if (gross > 0) add('gross_weight_g', 'number_decimal', gross);
  add('diamond_ct', 'number_decimal', dia);
  add('stone_ct', 'number_decimal', stone);
}
for (let i = 0; i < mfs.length; i += 25) {
  const d = await gql(SET, { m: mfs.slice(i, i + 25) });
  for (const e of d.metafieldsSet.userErrors) { errs++; console.error(JSON.stringify(e)); }
  await sleep(150);
}
console.log(`shipping weight set on ${wUpd} variants; ${mfs.length} pricing fields written; ${errs} errors`);
if (errs) process.exitCode = 1;
