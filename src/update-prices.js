// Reprices every variant of products tagged PRODUCT_TAG from the live gold/silver rate.
import { CFG, NS, gql, iterateProducts, mfMap, getRates, calcPrice, sleep } from './lib.js';

const rates = await getRates();
const cur = CFG.currency;
const f = v => v.toLocaleString('en-IN', { maximumFractionDigits: 2 });
console.log(`Rates (${rates.src}): Gold 24K ${cur} ${f(rates.gold24g * 10)}/10g | Silver ${cur} ${f(rates.silverG * 1000)}/kg` +
  ` | spot XAU $${f(rates.xauUsdOz)} XAG $${f(rates.xagUsdOz)} | USD/${cur} ${f(rates.fx)}`);
if (CFG.dryRun) console.log('DRY RUN — no prices will be written.');

const MUT = `mutation($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
  productVariantsBulkUpdate(productId: $productId, variants: $variants) { userErrors { field message } } }`;

let updated = 0, unchanged = 0, skipped = 0, blocked = 0, errors = 0;
const jobs = [];
for await (const p of iterateProducts(true)) {
  const pSpec = mfMap(p);
  const changes = [];
  for (const v of p.variants.nodes) {
    const spec = { ...pSpec, ...mfMap(v) };           // variant values override product values
    const calc = calcPrice(spec, rates);
    const label = `${p.title}${v.title !== 'Default Title' ? ' / ' + v.title : ''}${v.sku ? ' [' + v.sku + ']' : ''}`;
    if (!calc) { skipped++; console.log(`  skip  ${label} — missing/invalid ${NS}.weight_g or purity`); continue; }
    const old = parseFloat(v.price);
    const pct = old > 0 ? Math.abs(calc.price - old) / old * 100 : 100;
    if (pct < CFG.minChangePct) { unchanged++; continue; }
    if (CFG.maxChangePct > 0 && old > 0 && pct > CFG.maxChangePct) {
      blocked++; console.log(`  BLOCK ${label} — ${old} -> ${calc.price} (${pct.toFixed(1)}% > MAX_CHANGE_PCT ${CFG.maxChangePct}%)`); continue;
    }
    const input = { id: v.id, price: calc.price.toFixed(2) };
    if (CFG.setCompareAt) input.compareAtPrice = null;
    changes.push(input);
  }
  if (!changes.length || CFG.dryRun) { if (CFG.dryRun) updated += changes.length; continue; }
  jobs.push({ p, changes });
}

// Save products in parallel (gql() backs off automatically when Shopify throttles).
const CONC = Number(process.env.SYNC_CONCURRENCY || 8);
let next = 0;
async function worker() {
  while (next < jobs.length) {
    const { p, changes } = jobs[next++];
    try {
      const d = await gql(MUT, { productId: p.id, variants: changes });
      const errs = d.productVariantsBulkUpdate.userErrors;
      if (errs.length) { errors += changes.length; console.error(`  ERROR ${p.title}: ${JSON.stringify(errs)}`); }
      else updated += changes.length;
    } catch (e) { errors += changes.length; console.error(`  ERROR ${p.title}: ${e.message}`); }
  }
}
const t0 = Date.now();
await Promise.all(Array.from({ length: CONC }, worker));
if (jobs.length) console.log(`Saved ${jobs.length} products in ${((Date.now() - t0) / 1000).toFixed(1)}s (concurrency ${CONC})`);

// Publish today's rate to shop metafields so the theme can show it: {{ shop.metafields.pricing.gold_24k_10g }}
if (!CFG.dryRun) {
  try {
    const { shop } = await gql('{ shop { id } }');
    const mk = (key, value) => ({ ownerId: shop.id, namespace: NS, key, type: 'number_decimal', value: value.toFixed(2) });
    const g = rates.gold24g * 10;
    const d = await gql(`mutation($m:[MetafieldsSetInput!]!){ metafieldsSet(metafields:$m){ userErrors{ message } } }`, { m: [
      mk('gold_24k_10g', g), mk('gold_22k_10g', g * 0.916 / 0.999), mk('gold_18k_10g', g * 0.75 / 0.999), mk('silver_1kg', rates.silverG * 1000),
      { ownerId: shop.id, namespace: NS, key: 'rates_updated_at', type: 'date_time', value: new Date().toISOString() },
    ] });
    if (d.metafieldsSet.userErrors.length) console.warn('Rate metafields:', JSON.stringify(d.metafieldsSet.userErrors));
  } catch (e) { console.warn('Could not save rate to shop metafields:', e.message); }
}

console.log(`\nDone. ${CFG.dryRun ? 'Would update' : 'Updated'}: ${updated} | unchanged: ${unchanged} | missing specs: ${skipped} | blocked: ${blocked} | errors: ${errors}`);
if (errors) process.exitCode = 1;
