// Download rings zip from Drive, match SKU-named images to products in a collection, attach missing ones.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { CFG, gql, sleep } from './lib.js';
const sh = c => execSync(c, { stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 28 }).toString();
const COLL = process.env.COLLECTION_ID;
sh('pip install -q -U gdown');
sh(`python3 -m gdown -q -O rings.zip ${process.env.DRIVE_ID}`);
sh('rm -rf rz && mkdir rz && unzip -q rings.zip -d rz -x "__MACOSX/*"');
const files = sh('find rz -type f').split('\n').filter(f => /\.(png|jpe?g|webp|heic)$/i.test(f));
const byStem = new Map();
for (const f of files) {
  const base = f.split('/').pop(); const m = base.match(/^(.*)-(\d+)\.([a-z]+)$/i); if (!m) { console.log('skip name', f); continue; }
  const sku = m[1].toUpperCase();
  if (!byStem.has(sku)) byStem.set(sku, []);
  byStem.get(sku).push({ f, k: +m[2], ext: m[3].toLowerCase(), stem: `${sku}-${m[2]}`, name: base });
}
const baseSku = s => { const p = (s || '').split('-'); if (p.length < 6) return null; return [p[0], p[1], '18', 'VVS', ...p.slice(4, -1)].join('-').toUpperCase(); };
const stem = u => decodeURIComponent(u.split('/').pop().split('?')[0]).replace(/\.[^.]+$/, '').replace(/_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{20,}$/i, '').toUpperCase();
const mime = e => ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', heic: 'image/heic' }[e]);

const used = new Set(); const report = []; let after = null, added = 0, errors = 0;
do {
  const PQ = process.env.PRODUCT_QUERY;
  const sel = `pageInfo{hasNextPage endCursor} nodes{ id title handle variants(first:1){ nodes{ sku } } media(first:50){ nodes{ preview{ image{ url } } } } }`;
  const d = PQ ? await gql(`query($q:String,$a:String){ products(first:50, after:$a, query:$q){ ${sel} } }`, { q: PQ, a: after })
               : await gql(`query($id:ID!,$a:String){ collection(id:$id){ products(first:50, after:$a){ ${sel} } } }`, { id: COLL, a: after });
  const pg = PQ ? d.products : d.collection.products;
  for (const p of pg.nodes) {
    const sku = baseSku(p.variants.nodes[0]?.sku);
    const have = new Set(p.media.nodes.map(m => m.preview?.image?.url).filter(Boolean).map(stem));
    const imgs = (sku && byStem.get(sku)) || [];
    if (imgs.length) used.add(sku);
    const todo = imgs.filter(i => !have.has(i.stem.toUpperCase())).sort((a, b) => ((a.ext === 'heic') - (b.ext === 'heic')) || a.k - b.k);
    report.push({ title: p.title, sku: p.variants.nodes[0]?.sku, base: sku, had: have.size, zip: imgs.length, add: todo.length });
    if (!todo.length || CFG.dryRun) { added += todo.length; continue; }
    const st = await gql(`mutation($i:[StagedUploadInput!]!){ stagedUploadsCreate(input:$i){ stagedTargets{ url resourceUrl parameters{ name value } } userErrors{ message } } }`,
      { i: todo.map(t => ({ filename: t.name, mimeType: mime(t.ext), resource: 'PRODUCT_IMAGE', httpMethod: 'POST', fileSize: String(fs.statSync(t.f).size) })) });
    const tg = st.stagedUploadsCreate.stagedTargets; const src = [];
    for (let i = 0; i < todo.length; i++) {
      const fd = new FormData(); for (const { name, value } of tg[i].parameters) fd.append(name, value);
      fd.append('file', new Blob([fs.readFileSync(todo[i].f)], { type: mime(todo[i].ext) }), todo[i].name);
      const r = await fetch(tg[i].url, { method: 'POST', body: fd });
      if (r.ok) src.push(tg[i].resourceUrl); else { errors++; console.error('upload', todo[i].name, r.status); }
    }
    const r = await gql(`mutation($id:ID!,$m:[CreateMediaInput!]!){ productCreateMedia(productId:$id, media:$m){ mediaUserErrors{ message } } }`,
      { id: p.id, m: src.map(u => ({ originalSource: u, mediaContentType: 'IMAGE', alt: p.title })) });
    const ue = r.productCreateMedia.mediaUserErrors;
    if (ue.length) { errors++; console.error(p.handle, JSON.stringify(ue).slice(0, 300)); } else added += src.length;
    console.log(`${p.title}: +${src.length}`);
    await sleep(400);
  }
  after = pg.pageInfo.hasNextPage ? pg.pageInfo.endCursor : null;
} while (after);
const unmatched = [...byStem.keys()].filter(k => !used.has(k));
fs.mkdirSync('media-out/data', { recursive: true });
fs.writeFileSync('media-out/data/zip-attach-report.json', JSON.stringify({ dryRun: CFG.dryRun, added, errors, unmatched, sample: files.slice(0, 20), report }, null, 1));
console.log(`${CFG.dryRun ? 'would add' : 'added'} ${added} | errors ${errors} | unmatched zip SKUs ${unmatched.length}`);
