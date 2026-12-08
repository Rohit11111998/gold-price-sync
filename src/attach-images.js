// Attach SKU-named Files (e.g. VV-FR-18-VVS-12-061-A-3.png) to matching products, in order.
import { CFG, gql, sleep } from './lib.js';
const SINCE = process.env.SINCE || '2026-12-08T00:00:00Z';
const keyFromSku = s => { const p = (s || '').toUpperCase().split('-'); return p.length >= 6 ? `${p[0]}-${p[1]}|${p.slice(4, -1).join('-')}` : null; };

// files
const files = new Map(); let after = null, nf = 0;
do {
  const d = await gql(`query($a:String,$q:String){ files(first:250, after:$a, query:$q){ pageInfo{hasNextPage endCursor} nodes{ ... on MediaImage{ id image{ url } } } } }`, { a: after, q: `created_at:>=${SINCE}` });
  for (const f of d.files.nodes) {
    if (!f.id || !f.image) continue;
    const name = decodeURIComponent(f.image.url.split('/').pop().split('?')[0]);
    const m = name.match(/^(.*)-(\d+)\.(\w+)$/); if (!m) continue;
    const p = m[1].toUpperCase().split('-'); if (p.length < 6) continue;
    const key = `${p[0]}-${p[1]}|${p.slice(4).join('-')}`;
    if (!files.has(key)) files.set(key, []);
    files.get(key).push({ id: f.id, k: +m[2], heic: /heic|heif/i.test(m[3]), name }); nf++;
  }
  after = d.files.pageInfo.hasNextPage ? d.files.pageInfo.endCursor : null;
} while (after);
console.log(`Files since ${SINCE}: ${nf} across ${files.size} SKUs`);

// products
let matched = 0, attached = 0, errors = 0; const used = new Set(); after = null;
do {
  const d = await gql(`query($a:String){ products(first:100, after:$a, query:"status:active"){ pageInfo{hasNextPage endCursor} nodes{ id handle variants(first:1){ nodes{ sku } } media(first:50){ nodes{ id } } } } }`, { a: after });
  for (const p of d.products.nodes) {
    const key = keyFromSku(p.variants.nodes[0]?.sku); const list = key && files.get(key); if (!list) continue;
    used.add(key); matched++;
    const have = new Set(p.media.nodes.map(m => m.id));
    const todo = list.filter(f => !have.has(f.id)).sort((a, b) => (a.heic - b.heic) || (a.k - b.k));
    if (!todo.length) continue;
    if (CFG.dryRun) { console.log(p.handle, todo.map(f => f.name).join(', ')); continue; }
    for (const f of todo) {
      const r = await gql(`mutation($f:[FileUpdateInput!]!){ fileUpdate(files:$f){ userErrors{ message } } }`, { f: [{ id: f.id, referencesToAdd: [p.id] }] });
      if (r.fileUpdate.userErrors.length) { errors++; console.error(p.handle, f.name, JSON.stringify(r.fileUpdate.userErrors)); } else attached++;
      await sleep(120);
    }
  }
  after = d.products.pageInfo.hasNextPage ? d.products.pageInfo.endCursor : null;
} while (after);
const unmatched = [...files.keys()].filter(k => !used.has(k));
console.log(`Products matched ${matched} | images attached ${attached} | errors ${errors} | unmatched SKUs ${unmatched.length}: ${unmatched.join(' ')}`);
