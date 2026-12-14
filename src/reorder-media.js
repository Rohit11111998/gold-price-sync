// Moves the chosen product photo to position 1 for each handle in data-media-front.json
// ({ handle: 1-based index of the photo in the current media order }).
// Logs the original order so it can be restored. DRY_RUN=true previews only.
import fs from 'node:fs';
import { CFG, gql, sleep } from './lib.js';

const map = JSON.parse(fs.readFileSync(process.env.MEDIA_MAP || 'data-media-front.json', 'utf8'));
const backup = {};
let moved = 0, skipped = 0;

for (const [handle, idx] of Object.entries(map)) {
  const d = await gql(`query($h:String!){ productByIdentifier(identifier:{handle:$h}){ id media(first:20){ nodes{ id } } } }`, { h: handle });
  const p = d.productByIdentifier;
  if (!p) { console.log(`${handle}: not found`); skipped++; continue; }
  const ids = p.media.nodes.map(n => n.id);
  backup[handle] = ids;
  const target = ids[idx - 1];
  if (!target || idx === 1) { console.log(`${handle}: skip (idx ${idx}, ${ids.length} media)`); skipped++; continue; }
  if (CFG.dryRun) { console.log(`${handle}: would move #${idx} to first`); moved++; continue; }
  const r = await gql(`mutation($id:ID!,$moves:[MoveInput!]!){ productReorderMedia(id:$id, moves:$moves){ job{ id } mediaUserErrors{ field message } } }`,
    { id: p.id, moves: [{ id: target, newPosition: '0' }] });
  const errs = r.productReorderMedia.mediaUserErrors;
  if (errs.length) { console.log(`${handle}: ERROR ${JSON.stringify(errs)}`); skipped++; }
  else { console.log(`${handle}: moved #${idx} to first`); moved++; }
  await sleep(300);
}
fs.mkdirSync('media-out/data', { recursive: true });
fs.writeFileSync('media-out/data/media-order-backup.json', JSON.stringify(backup, null, 1));
console.log(`Done: ${moved} moved, ${skipped} skipped${CFG.dryRun ? ' (dry run)' : ''}`);
