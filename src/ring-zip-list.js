// Download the rings zip from Google Drive and list its contents.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
const sh = c => execSync(c, { stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 28 }).toString();
const id = process.env.DRIVE_ID;
sh('pip install -q gdown');
sh(`gdown --fuzzy -O rings.zip "https://drive.google.com/file/d/${id}/view"`);
console.log(sh('ls -la rings.zip'));
const list = sh('unzip -Z1 rings.zip').split('\n').filter(Boolean);
fs.mkdirSync('media-out/data', { recursive: true });
fs.writeFileSync('media-out/data/ring-zip-list.json', JSON.stringify(list, null, 1));
console.log(list.length, 'entries');
console.log(list.slice(0, 40).join('\n'));
