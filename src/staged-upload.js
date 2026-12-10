// POST each file in migrate/upload*.json to its Shopify staged-upload target.
import fs from 'node:fs';
for (const f of fs.readdirSync('migrate').filter(n => /^upload.*\.json$/.test(n))) {
  const cfg = JSON.parse(fs.readFileSync('migrate/' + f, 'utf8'));
  const fd = new FormData();
  for (const [k, v] of cfg.params) fd.append(k, v);
  let blob;
  if (cfg.fromUrl) { const r = await fetch(cfg.fromUrl); blob = new Blob([await r.arrayBuffer()]); }
  else blob = new Blob([fs.readFileSync(cfg.file)]);
  fd.append('file', blob, cfg.name || 'upload');
  const r = await fetch(cfg.url, { method: 'POST', body: fd });
  console.log(`${f}: ${r.status} ${(await r.text()).slice(0, 300)}`);
}
