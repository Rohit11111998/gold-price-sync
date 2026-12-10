// Update diamond cost on every diamond variant from per-carat rates, then reprice it.
// extra_cost = diamond_ct x rate for the variant's Diamond option (VVS EF / SI GH / Lab VVS EF).
// Prices are rewritten only for products tagged PRODUCT_TAG (same rule as sync-prices).
import { CFG, NS, gql, iterateProducts, mfMap, getRates, calcPrice, sleep } from './lib.js';

const num = (k, d) => { const v = parseFloat(process.env[k]); return Number.isFinite(v) && v > 0 ? v : d; };
const RATES = {
  'VVS EF': num('RATE_VVS_EF', 60000),
  'SI GH': num('RATE_SI_GH', 54000),
  'Lab VVS EF': num('RATE_LAB_VVS_EF', 25000),
};
console.log('Diamond rates per carat:', JSON.stringify(RATES));

const rates = await getRates();
console.log(`Gold 24K ${CFG.currency} ${(rates.gold24g * 10).toFixed(0)}/10g (${rates.src})`);
if (CFG.dryRun) console.log('DRY RUN — nothing will be written.');

const MF_SET = `mutation($m:[MetafieldsSetInput!]!){ metafieldsSet(metafields:$m){ userErrors{ field message } } }`;
const PRICE = `mutation($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
  productVariantsBulkUpdate(productId: $productId, variants: $variants) { userErrors { field message } } }`;

let products = 0, variants = 0, priced = 0, errors = 0;
for await (const p of iterateProducts(false)) {
  const pSpec = mfMap(p);
  const tagged = p.tags.includes(CFG.tag);
  const mfs = [], prices = [];
  for (const v of p.variants.nodes) {
    const opt = v.title.split(' / ').map(s => s.trim()).find(s => RATES[s]);
    if (!opt) continue;
    const spec = { ...pSpec, ...mfMap(v) };
    const ct = parseFloat(spec.diamond_ct) || 0;
    if (!(ct > 0)) continue;
    const extra = Math.round(ct * RATES[opt]);
    mfs.push({ ownerId: v.id, namespace: NS, key: 'extra_cost', type: 'number_decimal', value: String(extra) });
    variants++;
    if (tagged) {
      const c = calcPrice({ ...spec, extra_cost: extra }, rates);
      if (c) { prices.push({ id: v.id, price: c.price.toFixed(2) }); console.log(`  ${p.title} / ${v.title}: ${spec.extra_cost} -> ${extra} | price ${v.price} -> ${c.price}`); }
    }
  }
  if (!mfs.length) continue;
  products++;
  if (CFG.dryRun) { priced += prices.length; continue; }
  try {
    for (let i = 0; i < mfs.length; i += 25) {
      const d = await gql(MF_SET, { m: mfs.slice(i, i + 25) });
      if (d.metafieldsSet.userErrors.length) { errors++; console.error(`  MF ERROR ${p.title}: ${JSON.stringify(d.metafieldsSet.userErrors)}`); }
    }
    if (prices.length) {
      const d = await gql(PRICE, { productId: p.id, variants: prices });
      if (d.productVariantsBulkUpdate.userErrors.length) { errors++; console.error(`  PRICE ERROR ${p.title}: ${JSON.stringify(d.productVariantsBulkUpdate.userErrors)}`); }
      else priced += prices.length;
    }
  } catch (e) { errors++; console.error(`  ERROR ${p.title}: ${e.message}`); }
  await sleep(200);
}
console.log(`\nDone. Products: ${products} | diamond variants: ${variants} | ${CFG.dryRun ? 'would reprice' : 'repriced'}: ${priced} | errors: ${errors}`);
if (errors) process.exitCode = 1;
