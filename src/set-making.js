// Set percent making charge to MAKING_PCT on every variant (metafield pricing.making_value) and in the product's variant_spec text.
import { CFG, gql, sleep } from './lib.js';
const PCT = String(process.env.MAKING_PCT || '30');
const SET = `mutation($m:[MetafieldsSetInput!]!){ metafieldsSet(metafields:$m){ userErrors{ field message } } }`;
let after = null, vChanged = 0, vSkip = 0, other = {}, pSpec = 0, errors = 0;
do {
  const d = await gql(`query($a:String){ products(first:25, after:$a){ pageInfo{hasNextPage endCursor}
    nodes{ id title spec: metafield(namespace:"pricing", key:"variant_spec"){ value }
      variants(first:250){ nodes{ id mt: metafield(namespace:"pricing", key:"making_type"){ value } mv: metafield(namespace:"pricing", key:"making_value"){ value } } } } } }`, { a: after });
  for (const p of d.products.nodes) {
    const mfs = [];
    for (const v of p.variants.nodes) {
      const mt = (v.mt?.value || '').toLowerCase();
      if (!v.mv && !v.mt) continue;
      if (mt && mt !== 'percent') { other[mt] = (other[mt] || 0) + 1; continue; }
      if (parseFloat(v.mv?.value) === parseFloat(PCT)) { vSkip++; continue; }
      mfs.push({ ownerId: v.id, namespace: 'pricing', key: 'making_value', type: 'number_decimal', value: PCT });
    }
    if (p.spec?.value) {
      const nv = p.spec.value.split('|').map(seg => { const f = seg.split('~'); if (f.length >= 10 && (f[8] || 'percent').toLowerCase() === 'percent') f[9] = PCT; return f.join('~'); }).join('|');
      if (nv !== p.spec.value) { mfs.push({ ownerId: p.id, namespace: 'pricing', key: 'variant_spec', type: 'multi_line_text_field', value: nv }); pSpec++; }
    }
    vChanged += mfs.filter(m => m.key === 'making_value').length;
    if (CFG.dryRun || !mfs.length) continue;
    for (let i = 0; i < mfs.length; i += 25) {
      const r = await gql(SET, { m: mfs.slice(i, i + 25) });
      if (r.metafieldsSet.userErrors.length) { errors++; console.error(p.title, JSON.stringify(r.metafieldsSet.userErrors).slice(0, 200)); }
      await sleep(150);
    }
  }
  after = d.products.pageInfo.hasNextPage ? d.products.pageInfo.endCursor : null;
} while (after);
console.log(`${CFG.dryRun ? 'WOULD set' : 'set'} making ${PCT}% on ${vChanged} variants | already ${PCT}%: ${vSkip} | product specs: ${pSpec} | non-percent: ${JSON.stringify(other)} | errors ${errors}`);
