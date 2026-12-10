// Download store media into media-out/: products/<handle>/ (every product image & video) and site/ (theme images, videos).
import fs from 'node:fs';
import path from 'node:path';
import { gql, sleep } from './lib.js';

const OUT = 'media-out';
const CDN = 'https://cdn.shopify.com/s/files/1/0681/2683/4897/files/';
const jobs = []; // [dir, filename, url]

let after = null;
do {
  const d = await gql(`query($after:String){ products(first:50, after:$after){ pageInfo{hasNextPage endCursor}
    nodes{ handle media(first:50){ nodes{ __typename
      ... on MediaImage { image { url } }
      ... on Video { originalSource { url } }
      ... on Model3d { originalSource { url } } } } } } }`, { after });
  for (const p of d.products.nodes) p.media.nodes.forEach((m, i) => {
    const u = m.image?.url || m.originalSource?.url;
    if (!u) return;
    const ext = path.extname(new URL(u).pathname) || '.jpg';
    jobs.push([`products/${p.handle}`, `${String(i + 1).padStart(2, '0')}${ext}`, u]);
  });
  after = d.products.pageInfo.hasNextPage ? d.products.pageInfo.endCursor : null;
} while (after);

for (const line of fs.readFileSync('media-extra.txt', 'utf8').split('\n').map(s => s.trim()).filter(Boolean)) {
  const [name, url] = line.split(/\s+/);
  jobs.push(['site', name, url || CDN + encodeURIComponent(name)]);
}
console.log(`Files to download: ${jobs.length}`);

let ok = 0, fail = 0;
for (const [dir, name, url] of jobs) {
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error(r.status);
    fs.mkdirSync(path.join(OUT, dir), { recursive: true });
    fs.writeFileSync(path.join(OUT, dir, name), Buffer.from(await r.arrayBuffer()));
    ok++;
  } catch (e) { fail++; console.log(`  fail ${dir}/${name}: ${e.message}`); }
  if ((ok + fail) % 200 === 0) { console.log(`  ${ok + fail}/${jobs.length}`); await sleep(50); }
}
console.log(`Done. Downloaded ${ok}, failed ${fail}.`);
