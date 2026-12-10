// Full store export into media-out/: every file in Files, plus all content as JSON.
// Each section runs on its own; a missing access scope is logged and the rest continues.
import fs from 'node:fs';
import path from 'node:path';
import { gql, sleep } from './lib.js';

const OUT = 'media-out';
const DATA = path.join(OUT, 'data');
fs.mkdirSync(DATA, { recursive: true });
const report = [];
const save = (name, obj) => fs.writeFileSync(path.join(DATA, name), JSON.stringify(obj, null, 2));

async function all(query, pick, vars = {}) {
  const out = []; let after = null;
  do {
    const d = await gql(query, { ...vars, after });
    const conn = pick(d);
    out.push(...conn.nodes);
    after = conn.pageInfo.hasNextPage ? conn.pageInfo.endCursor : null;
  } while (after);
  return out;
}
async function section(name, fn) {
  try { const n = await fn(); report.push(`OK      ${name}: ${n}`); }
  catch (e) {
    const m = String(e.message).match(/Required access: ([^"]+?)\./);
    report.push(`MISSING ${name}: ${m ? m[1] : e.message.slice(0, 200)}`);
  }
}
const MF = `metafields(first: 50) { nodes { namespace key type value } }`;
const PI = `pageInfo { hasNextPage endCursor }`;

await section('products', async () => {
  const items = await all(`query($after:String){ products(first: 20, after: $after){ ${PI} nodes {
    id handle title status vendor productType tags descriptionHtml templateSuffix
    seo { title description } options { name values } ${MF}
    media(first: 50) { nodes { alt mediaContentType ... on MediaImage { image { url } } ... on Video { originalSource { url } } } }
    variants(first: 100) { nodes { id title sku barcode price compareAtPrice taxable inventoryQuantity
      selectedOptions { name value } image { url } inventoryItem { measurement { weight { unit value } } } ${MF} } } } } }`, d => d.products);
  save('products.json', items); return items.length;
});
await section('collections', async () => {
  const items = await all(`query($after:String){ collections(first: 50, after: $after){ ${PI} nodes {
    id handle title descriptionHtml templateSuffix sortOrder seo { title description } image { url altText }
    ruleSet { appliedDisjunctively rules { column relation condition } } ${MF}
    products(first: 250) { nodes { handle } } } } }`, d => d.collections);
  save('collections.json', items); return items.length;
});
await section('pages', async () => {
  const items = await all(`query($after:String){ pages(first: 50, after: $after){ ${PI} nodes {
    id handle title body templateSuffix isPublished ${MF} } } }`, d => d.pages);
  save('pages.json', items); return items.length;
});
await section('blogs & articles', async () => {
  const items = await all(`query($after:String){ blogs(first: 20, after: $after){ ${PI} nodes {
    id handle title articles(first: 250) { nodes { handle title body summary tags isPublished image { url altText } author { name } } } } } }`, d => d.blogs);
  save('blogs.json', items); return items.length;
});
await section('menus', async () => {
  const items = await all(`query($after:String){ menus(first: 50, after: $after){ ${PI} nodes {
    id handle title items { title type url items { title type url items { title type url } } } } } }`, d => d.menus);
  save('menus.json', items); return items.length;
});
await section('redirects', async () => {
  const items = await all(`query($after:String){ urlRedirects(first: 250, after: $after){ ${PI} nodes { path target } } }`, d => d.urlRedirects);
  save('redirects.json', items); return items.length;
});
await section('metaobjects', async () => {
  const defs = await all(`query($after:String){ metaobjectDefinitions(first: 50, after: $after){ ${PI} nodes {
    type name fieldDefinitions { key name type { name } } } } }`, d => d.metaobjectDefinitions);
  const objs = {};
  for (const df of defs) objs[df.type] = await all(`query($after:String,$t:String!){ metaobjects(type: $t, first: 100, after: $after){ ${PI} nodes {
    handle fields { key value } } } }`, d => d.metaobjects, { t: df.type });
  save('metaobjects.json', { definitions: defs, objects: objs }); return defs.length;
});
await section('metafield definitions', async () => {
  const res = {};
  for (const t of ['PRODUCT', 'PRODUCTVARIANT', 'COLLECTION', 'PAGE', 'SHOP', 'CUSTOMER', 'ORDER']) {
    res[t] = await all(`query($after:String,$t:MetafieldOwnerType!){ metafieldDefinitions(ownerType: $t, first: 100, after: $after){ ${PI} nodes {
      namespace key name type { name } description } } }`, d => d.metafieldDefinitions, { t });
  }
  save('metafield-definitions.json', res); return Object.values(res).flat().length;
});
await section('shop settings & policies', async () => {
  const d = await gql(`{ shop { name email contactEmail currencyCode primaryDomain { host } ${MF}
    shopPolicies { type title body url } } }`);
  save('shop.json', d.shop); return 1;
});
await section('theme (live)', async () => {
  const t = await gql(`{ themes(first: 1, roles: [MAIN]) { nodes { id name } } }`);
  const theme = t.themes.nodes[0];
  const files = await all(`query($after:String,$id:ID!){ theme(id: $id) { files(first: 50, after: $after) { ${PI} nodes {
    filename body { __typename ... on OnlineStoreThemeFileBodyText { content } ... on OnlineStoreThemeFileBodyBase64 { contentBase64 } ... on OnlineStoreThemeFileBodyUrl { url } } } } } }`,
    d => d.theme.files, { id: theme.id });
  for (const f of files) {
    const p = path.join(OUT, 'theme', f.filename); fs.mkdirSync(path.dirname(p), { recursive: true });
    const b = f.body;
    if (b.content !== undefined) fs.writeFileSync(p, b.content);
    else if (b.contentBase64) fs.writeFileSync(p, Buffer.from(b.contentBase64, 'base64'));
    else if (b.url) { const r = await fetch(b.url); if (r.ok) fs.writeFileSync(p, Buffer.from(await r.arrayBuffer())); }
  }
  return `${files.length} files (${theme.name})`;
});

// Every file in Settings > Files
let fileJobs = [];
await section('files (Settings > Files)', async () => {
  const items = await all(`query($after:String){ files(first: 100, after: $after){ ${PI} nodes { __typename alt
    ... on MediaImage { image { url } } ... on GenericFile { url } ... on Video { filename originalSource { url } } } } }`, d => d.files);
  save('files.json', items);
  fileJobs = items.map(n => ({ url: n.image?.url || n.url || n.originalSource?.url, name: n.filename })).filter(x => x.url);
  return items.length;
});
// Fallback when Files can't be listed: product media + theme images
if (!fileJobs.length && fs.existsSync(path.join(DATA, 'products.json'))) {
  for (const p of JSON.parse(fs.readFileSync(path.join(DATA, 'products.json'))))
    p.media.nodes.forEach((m, i) => { const u = m.image?.url || m.originalSource?.url; if (u) fileJobs.push({ url: u, name: `${p.handle}__${String(i + 1).padStart(2, '0')}${path.extname(new URL(u).pathname)}` }); });
  report.push('NOTE    files: listed from products only (add read_files for the full Files library)');
}
if (process.env.SKIP_FILES) fileJobs = [];
const seen = new Set(); let ok = 0, fail = 0;
fs.mkdirSync(path.join(OUT, 'files'), { recursive: true });
for (const j of fileJobs) {
  let name = j.name || decodeURIComponent(path.basename(new URL(j.url).pathname)), base = name, i = 1;
  while (seen.has(name)) { const e = path.extname(base); name = `${path.basename(base, e)}-${i++}${e}`; }
  seen.add(name);
  try { const r = await fetch(j.url); if (!r.ok) throw new Error(r.status); fs.writeFileSync(path.join(OUT, 'files', name), Buffer.from(await r.arrayBuffer())); ok++; }
  catch (e) { fail++; }
  if ((ok + fail) % 200 === 0) await sleep(20);
}
report.push(`OK      downloaded files: ${ok} (failed ${fail})`);
fs.writeFileSync(path.join(OUT, 'EXPORT-REPORT.txt'), report.join('\n') + '\n');
console.log('\n' + report.join('\n'));
