// Rebuild variants: Color x Purity x Diamond (diamond pieces) or Color x Purity (gold-only).
// Ring / bangle sizes are chosen on the product page (line-item property), not variants.
import { CFG, NS, gql, getRates, calcPrice, sleep } from './lib.js';

const LOCATION = 'gid://shopify/Location/74801610961';
const STOCK = 50;
const COLORS = [['Rose Gold', 'RG'], ['Yellow Gold', 'YG']];
const PURITIES = [['14KT', '14K', '14'], ['18KT', '18K', '18'], ['22KT', '22K', '22']];
const DIAMONDS = [['VVS EF', 'VVS', 100000], ['SI GH', 'SI', 65000], ['Lab VVS EF', 'LAB', 35000]];
const DENSITY = { '14K': 13.07, '18K': 15.58, '22K': 17.8 };
const LIMIT = parseInt(process.env.LIMIT || '0', 10);

const r3 = n => Math.round(n * 1000) / 1000;

async function* products() {
  let after = null;
  do {
    const d = await gql(`query($after:String){ products(first:25, after:$after, query:"status:active") {
      pageInfo { hasNextPage endCursor }
      nodes { id handle title tags options { name values }
        variants(first: 5) { nodes { sku price metafields(namespace:"${NS}", first:20){ nodes { key value type } } } } } } }`, { after });
    for (const p of d.products.nodes) yield p;
    after = d.products.pageInfo.hasNextPage ? d.products.pageInfo.endCursor : null;
  } while (after);
}

const rates = await getRates();
console.log(`Rates: 24K/g ${rates.gold24g.toFixed(2)} (${rates.src}) dryRun=${CFG.dryRun}`);
let done = 0, skipped = 0, errors = 0, n = 0;

for await (const p of products()) {
  if (LIMIT && n >= LIMIT) break;
  n++;
  if (p.options.some(o => o.name === 'Diamond') || p.options.some(o => o.name === 'Color')) { skipped++; continue; }
  const base = p.variants.nodes[0];
  const mf = Object.fromEntries((base?.metafields?.nodes || []).map(m => [m.key, m.value]));
  const w = parseFloat(mf.weight_g) || 0;
  const basePur = String(mf.purity || '18K').toUpperCase().replace('KT', 'K');
  const dct = parseFloat(mf.diamond_ct) || 0;
  const sct = parseFloat(mf.stone_ct) || 0;
  const priced = p.tags.includes(CFG.tag);
  const parts = (base?.sku || '').split('-');
  const skuFor = (pur, dq, col) => parts.length >= 5
    ? [parts[0], parts[1], pur, dq || parts[3], ...parts.slice(4), col].join('-')
    : `${p.handle.toUpperCase().slice(0, 24)}-${pur}${dq ? '-' + dq : ''}-${col}`;

  const diamondList = dct > 0 ? DIAMONDS : [null];
  const variants = [];
  for (const [colName, colCode] of COLORS) for (const [purName, purKey, purCode] of PURITIES) for (const dia of diamondList) {
    const ratio = DENSITY[purKey] / (DENSITY[basePur] || DENSITY['18K']);
    const net = w > 0 ? r3(w * ratio) : 0;
    const gross = net > 0 ? r3(net + (dct + sct) * 0.2) : 0;
    const extra = dia ? Math.round(dct * dia[2]) : (parseFloat(mf.extra_cost) || 0);
    const mfs = [
      ['metal', 'single_line_text_field', mf.metal || 'gold'],
      ['purity', 'single_line_text_field', purKey],
      ['making_type', 'single_line_text_field', mf.making_type || 'percent'],
      ['making_value', 'number_decimal', String(mf.making_value || 20)],
      ['extra_cost', 'number_decimal', String(extra)],
    ];
    if (net > 0) mfs.push(['weight_g', 'number_decimal', String(net)], ['gross_weight_g', 'number_decimal', String(gross)]);
    if (dct > 0) mfs.push(['diamond_ct', 'number_decimal', String(dct)]);
    if (sct > 0) mfs.push(['stone_ct', 'number_decimal', String(sct)]);
    let price = 0;
    if (priced && net > 0) {
      const c = calcPrice({ metal: mf.metal || 'gold', purity: purKey, weight_g: net, making_type: mf.making_type || 'percent', making_value: mf.making_value || 20, extra_cost: extra }, rates);
      price = c ? c.price : 0;
    }
    const optionValues = [{ optionName: 'Color', name: colName }, { optionName: 'Purity', name: purName }];
    if (dia) optionValues.push({ optionName: 'Diamond', name: dia[0] });
    const v = {
      optionValues,
      sku: skuFor(purCode, dia ? dia[1] : null, colCode),
      price: price.toFixed(2),
      inventoryPolicy: 'DENY',
      inventoryItem: { tracked: true, ...(gross > 0 ? { measurement: { weight: { unit: 'GRAMS', value: gross } } } : {}) },
      inventoryQuantities: [{ locationId: LOCATION, name: 'available', quantity: STOCK }],
      metafields: mfs.map(([key, type, value]) => ({ namespace: NS, key, type, value })),
    };
    variants.push(v);
  }
  const productOptions = [
    { name: 'Color', position: 1, values: COLORS.map(c => ({ name: c[0] })) },
    { name: 'Purity', position: 2, values: PURITIES.map(x => ({ name: x[0] })) },
  ];
  if (dct > 0) productOptions.push({ name: 'Diamond', position: 3, values: DIAMONDS.map(x => ({ name: x[0] })) });

  if (CFG.dryRun) {
    if (n <= 3) console.log(JSON.stringify({ handle: p.handle, oldOptions: p.options, basePur, w, dct, priced, count: variants.length, sample: variants.slice(0, 3).map(v => ({ sku: v.sku, price: v.price, ov: v.optionValues.map(o => o.name).join(' / ') })) }, null, 1));
    done++; continue;
  }
  try {
    const d = await gql(`mutation($id:ID!,$input:ProductSetInput!){ productSet(identifier:{id:$id}, input:$input, synchronous:true){ product{ id variantsCount{count} } userErrors{ field message code } } }`,
      { id: p.id, input: { productOptions, variants } });
    const ue = d.productSet.userErrors;
    if (ue.length) { errors++; console.error(`ERR ${p.handle}: ${JSON.stringify(ue).slice(0, 400)}`); }
    else { done++; if (done % 25 === 0) console.log(`  ${done} done (last ${p.handle}, ${d.productSet.product.variantsCount.count} variants)`); }
  } catch (e) { errors++; console.error(`ERR ${p.handle}: ${e.message.slice(0, 300)}`); }
  await sleep(300);
}
console.log(`\nDone. updated ${done} | skipped (already done) ${skipped} | errors ${errors} | scanned ${n}`);
if (errors) process.exitCode = 1;
