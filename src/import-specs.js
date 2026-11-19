// Reads specs.csv, writes the pricing metafields to each variant and tags the product so the sync picks it up.
import fs from 'node:fs';
import { CFG, NS, gql, parseCSV, sleep } from './lib.js';

const file = process.argv[2] || 'specs.csv';
const rows = parseCSV(fs.readFileSync(file, 'utf8')).filter(r => r.variant_id && parseFloat(r.weight_g) > 0);
console.log(`${rows.length} rows with weight_g in ${file}`);

const TYPES = { metal: 'single_line_text_field', purity: 'single_line_text_field', weight_g: 'number_decimal',
  making_type: 'single_line_text_field', making_value: 'number_decimal', extra_cost: 'number_decimal' };
const DEFAULTS = { metal: 'gold', purity: '22K', making_type: 'percent', making_value: '0', extra_cost: '0' };

const mfs = [];
for (const r of rows) {
  for (const key of Object.keys(TYPES)) {
    let value = (r[key] || DEFAULTS[key] || '').trim();
    if (!value) continue;
    if (key === 'metal' || key === 'making_type') value = value.toLowerCase();
    if (key === 'purity') value = value.toUpperCase().replace(/\s/g, '');
    if (TYPES[key] === 'number_decimal') value = String(parseFloat(value) || 0);
    mfs.push({ ownerId: `gid://shopify/ProductVariant/${r.variant_id}`, namespace: NS, key, type: TYPES[key], value });
  }
}

const SET = `mutation($m:[MetafieldsSetInput!]!){ metafieldsSet(metafields:$m){ userErrors{ field message } } }`;
let errs = 0;
for (let i = 0; i < mfs.length; i += 25) {
  const d = await gql(SET, { m: mfs.slice(i, i + 25) });
  for (const e of d.metafieldsSet.userErrors) { errs++; console.error('  ', JSON.stringify(e)); }
  process.stdout.write(`\r  metafields ${Math.min(i + 25, mfs.length)}/${mfs.length}`);
  await sleep(200);
}
console.log();

// Tag the parent products
const handles = [...new Set(rows.map(r => r.product_handle).filter(Boolean))];
for (const h of handles) {
  const d = await gql(`query($q:String!){ productByIdentifier(identifier:{handle:$q}){ id tags } }`, { q: h });
  const p = d.productByIdentifier;
  if (!p || p.tags.includes(CFG.tag)) continue;
  const t = await gql(`mutation($id:ID!,$tags:[String!]!){ tagsAdd(id:$id, tags:$tags){ userErrors{ message } } }`, { id: p.id, tags: [CFG.tag] });
  if (t.tagsAdd.userErrors.length) { errs++; console.error(`  tag ${h}:`, JSON.stringify(t.tagsAdd.userErrors)); }
  await sleep(150);
}
console.log(`Done. ${rows.length} variants saved, ${handles.length} products tagged "${CFG.tag}". Errors: ${errs}`);
if (errs) process.exitCode = 1;
