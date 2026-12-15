// Build contact sheets (current media order) for products listed in migrate/front-check.json.
import fs from 'node:fs'; import { execSync } from 'node:child_process';
import { gql } from './lib.js';
execSync('pip install -q pillow pillow-heif');
const titles = JSON.parse(fs.readFileSync('migrate/front-check.json','utf8'));
const out = [];
for (const t of titles) {
  const d = await gql(`query($q:String){ products(first:5, query:$q){ nodes{ title handle media(first:10){ nodes{ preview{ image{ url } } } } } } }`, { q: `title:'${t.replace(/'/g,"\\'")}'` });
  const p = d.products.nodes.find(n => n.title === t); if (!p) { console.log('nf', t); continue; }
  out.push({ handle: p.handle, title: p.title, urls: p.media.nodes.map(m => m.preview?.image?.url).filter(Boolean) });
}
fs.mkdirSync('media-out/data', { recursive: true });
fs.writeFileSync('/tmp/cs.json', JSON.stringify(out));
fs.writeFileSync('/tmp/cs.py', `
import json,io,urllib.request
from PIL import Image,ImageDraw
import pillow_heif; pillow_heif.register_heif_opener()
L=json.load(open('/tmp/cs.json')); W=200; per=10
for s in range(0,len(L),per):
  rows=L[s:s+per]; sheet=Image.new('RGB',(W*6+10,(W+24)*len(rows)),'white'); dr=ImageDraw.Draw(sheet)
  for r,p in enumerate(rows):
    y=r*(W+24); dr.text((4,y+4),f"{s+r}: {p['handle']}",fill='black')
    for i,u in enumerate(p['urls'][:6]):
      try:
        sep='&' if '?' in u else '?'
        b=urllib.request.urlopen(u+sep+'width=400',timeout=30).read(); im=Image.open(io.BytesIO(b)).convert('RGB'); im.thumbnail((W-6,W-6))
        sheet.paste(im,(i*W+3,y+22))
      except Exception as e: dr.text((i*W+10,y+80),'ERR',fill='red')
      dr.text((i*W+6,y+24),str(i+1),fill='red')
  sheet.save(f'media-out/data/sheet-{s//per:02d}.jpg',quality=80)
json.dump([p['handle'] for p in L],open('media-out/data/sheet-index.json','w'))
`);
execSync('python3 /tmp/cs.py', { stdio: 'inherit' });
