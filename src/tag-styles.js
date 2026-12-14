// Adds sub-category ("style-*") tags used by the header mega menu, from product type + title.
// Only adds tags; never removes. Rules can be extended once the client sends the remaining lists.
import { gql, sleep } from './lib.js';

const RULES = [
  { type: 'Earrings', rx: /\bstuds?\b/i, tag: 'style-studs' },
  { type: 'Earrings', rx: /\bbalis?\b|\bhoops?\b/i, tag: 'style-hoops' },
  { type: 'Earrings', rx: /\bdrops?\b|\bdangl|\bhanging/i, tag: 'style-hangings' },
  { type: 'Earrings', rx: /jhumk/i, tag: 'style-jhumkas' },
  { type: 'Finger Rings', rx: /solitaire/i, tag: 'style-solitaire' },
];
const EXTRA = (process.env.EXTRA_TAGS || '').trim(); // "handle:tag,handle:tag"
const extra = {};
for (const pair of EXTRA.split(',').map(s => s.trim()).filter(Boolean)) {
  const [h, t] = pair.split(':'); (extra[h] ||= []).push(t);
}

let after = null, scanned = 0, tagged = 0;
const counts = {};
do {
  const d = await gql(`query($after:String){ products(first:100, after:$after){ pageInfo{ hasNextPage endCursor } nodes{ id handle title productType tags } } }`, { after });
  for (const p of d.products.nodes) {
    scanned++;
    const want = RULES.filter(r => r.type === p.productType && r.rx.test(p.title)).map(r => r.tag).concat(extra[p.handle] || []);
    const add = [...new Set(want)].filter(t => !p.tags.includes(t));
    want.forEach(t => counts[t] = (counts[t] || 0) + 1);
    if (!add.length) continue;
    const r = await gql(`mutation($id:ID!,$t:[String!]!){ tagsAdd(id:$id, tags:$t){ userErrors{ message } } }`, { id: p.id, t: add });
    if (r.tagsAdd.userErrors.length) console.log('ERR', p.handle, JSON.stringify(r.tagsAdd.userErrors));
    else tagged++;
    await sleep(120);
  }
  after = d.products.pageInfo.hasNextPage ? d.products.pageInfo.endCursor : null;
} while (after);
console.log('Counts:', JSON.stringify(counts));
console.log(`Done. Scanned ${scanned}, products updated ${tagged}`);
