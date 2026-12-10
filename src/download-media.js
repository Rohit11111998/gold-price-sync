// Download every file in Settings > Files (images, videos, other files) into media-out/.
import fs from 'node:fs';
import path from 'node:path';
import { gql, sleep } from './lib.js';

const OUT = 'media-out';
fs.mkdirSync(OUT, { recursive: true });
const Q = `query($after:String){ files(first:100, after:$after){ pageInfo{hasNextPage endCursor}
  nodes{ __typename id
    ... on MediaImage { image { url } }
    ... on GenericFile { url }
    ... on Video { originalSource { url } sources { url height } }
  } } }`;

const urls = [];
let after = null;
do {
  const d = await gql(Q, { after });
  for (const n of d.files.nodes) {
    const u = n.image?.url || n.url || n.originalSource?.url ||
      (n.sources || []).sort((a, b) => (b.height || 0) - (a.height || 0))[0]?.url;
    if (u) urls.push(u);
  }
  after = d.files.pageInfo.hasNextPage ? d.files.pageInfo.endCursor : null;
} while (after);
console.log(`Files found: ${urls.length}`);

const seen = new Set();
let ok = 0, fail = 0;
for (const u of urls) {
  let name = decodeURIComponent(path.basename(new URL(u).pathname)) || 'file';
  let base = name, i = 1;
  while (seen.has(name)) { const e = path.extname(base); name = `${path.basename(base, e)}-${i++}${e}`; }
  seen.add(name);
  try {
    const r = await fetch(u);
    if (!r.ok) throw new Error(r.status);
    fs.writeFileSync(path.join(OUT, name), Buffer.from(await r.arrayBuffer()));
    ok++;
  } catch (e) { fail++; console.log(`  fail ${u}: ${e.message}`); }
  if ((ok + fail) % 100 === 0) { console.log(`  ${ok + fail}/${urls.length}`); await sleep(50); }
}
console.log(`Done. Downloaded ${ok}, failed ${fail}.`);
