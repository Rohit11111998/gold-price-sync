// Exports every product variant to specs.csv so weights / purity / making charges can be filled in bulk (Excel / Google Sheets).
import fs from 'node:fs';
import { CFG, iterateProducts, mfMap, csvCell } from './lib.js';

const COLS = ['variant_id', 'product_handle', 'product_title', 'variant_title', 'sku', 'current_price', 'tagged',
  'metal', 'purity', 'weight_g', 'making_type', 'making_value', 'extra_cost'];
const out = [COLS.join(',')];
let n = 0;
for await (const p of iterateProducts(false)) {
  const ps = mfMap(p);
  for (const v of p.variants.nodes) {
    const s = { ...ps, ...mfMap(v) };
    out.push([v.id.split('/').pop(), p.handle, p.title, v.title, v.sku, v.price, p.tags.includes(CFG.tag) ? 'yes' : '',
      s.metal, s.purity, s.weight_g, s.making_type, s.making_value, s.extra_cost].map(csvCell).join(','));
    n++;
  }
}
fs.writeFileSync('specs.csv', '﻿' + out.join('\n'));
console.log(`Wrote specs.csv with ${n} variants. Fill metal/purity/weight_g/making_type/making_value/extra_cost, then run: npm run import`);
