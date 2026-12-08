// Attach SKU-named images from Files to matching products (no files scope needed):
// probes https://cdn.shopify.com/.../files/<SKU>-<n>.<ext> and adds found images as product media, in order.
import { CFG, gql, sleep } from './lib.js';
const CDN = 'https://cdn.shopify.com/s/files/1/0681/2683/4897/files/';
const EXTS = ['png', 'jpg', 'jpeg', 'webp', 'PNG', 'JPG', 'heic', 'HEIC'];
const exists = async u => { try { const r = await fetch(u, { method: 'HEAD', signal: AbortSignal.timeout(6000) }); return r.ok; } catch { return false; } };
const probe = async (sku, k) => { const res = await Promise.all(EXTS.map(e => exists(`${CDN}${sku}-${k}.${e}`).then(ok => ok ? e : null))); const e = res.find(Boolean); return e ? { u: `${CDN}${sku}-${k}.${e}`, k, heic: /heic/i.test(e), stem: `${sku}-${k}`.toUpperCase() } : null; };
const baseSku = s => { const p = (s || '').split('-'); if (p.length < 6) return null; return [p[0], p[1], '18', 'VVS', ...p.slice(4, -1)].join('-'); };
const stem = u => decodeURIComponent(u.split('/').pop().split('?')[0]).replace(/\.[^.]+$/, '').replace(/_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{20,}$/i, '').toUpperCase();

let after = null, products = 0, added = 0, errors = 0, withImgs = 0;
do {
  const d = await gql(`query($a:String){ products(first:50, after:$a, query:"status:active"){ pageInfo{hasNextPage endCursor}
    nodes{ id handle variants(first:1){ nodes{ sku } } media(first:50){ nodes{ preview{ image{ url } } } } } } }`, { a: after });
  for (const p of d.products.nodes) {
    products++;
    const sku = baseSku(p.variants.nodes[0]?.sku); if (!sku) continue;
    const have = new Set(p.media.nodes.map(m => m.preview?.image?.url).filter(Boolean).map(stem));
    const found = [];
    for (let k = 1; k <= 10; k++) {
      const hit = await probe(sku, k);
      if (!hit) { if (k > 1) break; else continue; }
      found.push(hit);
    }
    if (!found.length) continue;
    withImgs++;
    const todo = found.filter(f => !have.has(f.stem)).sort((a, b) => (a.heic - b.heic) || (a.k - b.k));
    if (!todo.length) continue;
    if (CFG.dryRun) { console.log(`${p.handle}: +${todo.map(f => f.stem.split('-').pop() + (f.heic ? 'h' : '')).join(',')} (has ${have.size})`); added += todo.length; continue; }
    const r = await gql(`mutation($id:ID!,$m:[CreateMediaInput!]!){ productCreateMedia(productId:$id, media:$m){ mediaUserErrors{ message } } }`,
      { id: p.id, m: todo.map(f => ({ originalSource: f.u, mediaContentType: 'IMAGE', alt: '' })) });
    const ue = r.productCreateMedia.mediaUserErrors;
    if (ue.length) { errors++; console.error(p.handle, JSON.stringify(ue).slice(0, 300)); } else added += todo.length;
    await sleep(300);
  }
  after = d.products.pageInfo.hasNextPage ? d.products.pageInfo.endCursor : null;
} while (after);
console.log(`Scanned ${products} | products with SKU images ${withImgs} | images ${CFG.dryRun ? 'to add' : 'added'} ${added} | errors ${errors}`);
