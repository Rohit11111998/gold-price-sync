// Tag products for occasion / shop-for / gifting and build tag-based collections.
import { CFG, gql, sleep } from './lib.js';

const ONLINE_STORE = 'gid://shopify/Publication/132738810065';
const has = (s, ...w) => w.some(x => s.includes(x));

function classify(p) {
  const t = p.title.toLowerCase();
  const c = p.collections.nodes.map(x => x.handle);
  const price = parseFloat(p.variants.nodes[0]?.price || 0);
  const earr = c.includes('earrings') || has(t, 'stud', 'bali', 'earring', 'jhumka', 'hoop', 'drop');
  const ring = c.includes('rings') || has(t, ' ring', 'band');
  const neck = c.includes('necklaces') || has(t, 'necklace');
  const pend = c.includes('pendants') || has(t, 'pendant');
  const mang = c.includes('mangalsutra') || has(t, 'mangalsutra');
  const bang = c.includes('bangles') || has(t, 'bangle', 'kada');
  const brac = c.includes('bracelets') || has(t, 'bracelet');
  const stud = earr && has(t, 'stud', 'top');
  const statementEar = earr && has(t, 'jhumka', 'drop', 'dangler', 'chandbali', 'chandelier');
  const solitaire = ring && has(t, 'solitaire', 'engagement');
  const tags = new Set();
  // occasion
  if ((earr && !statementEar) || (ring && !solitaire) || pend || brac) if (price < 60000) tags.add('occasion-daily');
  if (statementEar || neck || bang || mang || ((earr || ring) && price >= 60000 && price < 150000)) tags.add('occasion-festive');
  if (neck || mang || bang || solitaire || price >= 150000) tags.add('occasion-bridal');
  // shop for
  const men = (ring && has(t, 'band', 'men', 'gents', 'bold', 'classic')) || (brac && has(t, 'link', 'chain', 'men', 'bold', 'classic', 'cuban'));
  if (men) tags.add('shop-men');
  if (!has(t, ' men', 'gents')) tags.add('shop-women');
  if ((stud && price < 20000) || ((neck || pend) && price < 25000)) tags.add('shop-kids');
  // gifting
  if ((earr || pend || brac) && price < 50000) tags.add('gift-birthday');
  if (ring || neck || brac || bang) tags.add('gift-anniversary');
  if ((ring || neck || pend || earr) && price >= 20000) tags.add('gift-wife');
  if (bang || mang || neck || statementEar) tags.add('gift-mom');
  if (ring || stud || brac) tags.add('gift-self');
  if ((stud || pend || brac) && price < 30000) tags.add('gift-daughter');
  return [...tags];
}

const tag = (title, handle, tags) => ({ title, handle, sources: [{ source: { title: 'Tagged', targetType: 'PRODUCTS', inclusion: { matchType: 'ANY', conditions: tags.map(x => ({ productTag: { matchType: 'ANY', relation: 'TAGGED_WITH', values: [x] } })) } } }] });
const under = (title, handle, amt) => ({ title, handle, sources: [{ source: { title: `Under ${amt}`, targetType: 'PRODUCTS', inclusion: { matchType: 'ALL', conditions: [{ variantPrice: { relation: 'LESS_THAN', value: { amount: String(amt), currencyCode: 'INR' } } }] } } }] });
const COLLECTIONS = [
  tag('Daily / Work Wear', 'daily-wear', ['occasion-daily']),
  tag('Festive Wear', 'festive-traditional', ['occasion-festive']),
  tag('Bridal', 'bridal-wedding', ['occasion-bridal']),
  tag('Women', 'women', ['shop-women']),
  tag('Men', 'men', ['shop-men']),
  tag('Kids', 'kids', ['shop-kids']),
  tag('Gifting', 'gifts', ['gift-birthday', 'gift-anniversary', 'gift-wife', 'gift-mom', 'gift-self', 'gift-daughter']),
  under('Gifts Under ₹10,000', 'gifts-under-10k', 10000),
  under('Gifts Under ₹20,000', 'gifts-under-20k', 20000),
  under('Gifts Under ₹30,000', 'gifts-under-30k', 30000),
  tag('Birthday Gifts', 'birthday-gifts', ['gift-birthday']),
  tag('Anniversary Gifts', 'anniversary-gifts', ['gift-anniversary']),
  tag('Gifts for Wife', 'gifts-for-wife', ['gift-wife']),
  tag('Gifts for Mom', 'gifts-for-mom', ['gift-mom']),
  tag('Gifts for Self', 'gifts-for-self', ['gift-self']),
  tag('Gifts for Daughter', 'gifts-for-daughter', ['gift-daughter']),
];

// 1) tag products
const counts = {}; let tagged = 0, after = null;
do {
  const d = await gql(`query($after:String){ products(first:50, after:$after, query:"status:active"){ pageInfo{hasNextPage endCursor}
    nodes{ id title tags collections(first:20){ nodes{ handle } } variants(first:1){ nodes{ price } } } } }`, { after });
  for (const p of d.products.nodes) {
    const add = classify(p).filter(x => !p.tags.includes(x));
    classify(p).forEach(x => counts[x] = (counts[x] || 0) + 1);
    if (!add.length || CFG.dryRun) continue;
    const r = await gql(`mutation($id:ID!,$t:[String!]!){ tagsAdd(id:$id, tags:$t){ userErrors{ message } } }`, { id: p.id, t: add });
    if (r.tagsAdd.userErrors.length) console.error(p.title, JSON.stringify(r.tagsAdd.userErrors)); else tagged++;
    await sleep(100);
  }
  after = d.products.pageInfo.hasNextPage ? d.products.pageInfo.endCursor : null;
} while (after);
console.log('Tag counts:', JSON.stringify(counts), '| products tagged:', tagged);
if (CFG.dryRun) process.exit(0);

// 2) create / update collections
for (const c of COLLECTIONS) {
  const ex = await gql(`query($h:String!){ collectionByIdentifier(identifier:{handle:$h}){ id } }`, { h: c.handle }).catch(() => null);
  const id = ex?.collectionByIdentifier?.id;
  let cid = id;
  if (id) {
    const r = await gql(`mutation($c:CollectionUpdateInput!){ collectionUpdate(collection:$c){ collection{ id } userErrors{ field message } } }`,
      { c: { id, title: c.title, sourcesToCreate: c.sources } });
    if (r.collectionUpdate.userErrors.length) console.error('UPD', c.handle, JSON.stringify(r.collectionUpdate.userErrors));
  } else {
    const r = await gql(`mutation($c:CollectionCreateInput!){ collectionCreate(collection:$c){ collection{ id } userErrors{ field message } } }`,
      { c: { title: c.title, handle: c.handle, sortOrder: 'BEST_SELLING', sources: c.sources } });
    if (r.collectionCreate.userErrors.length) { console.error('NEW', c.handle, JSON.stringify(r.collectionCreate.userErrors)); continue; }
    cid = r.collectionCreate.collection.id;
  }
  await gql(`mutation($id:ID!,$p:[PublicationInput!]!){ publishablePublish(id:$id, input:$p){ userErrors{ message } } }`, { id: cid, p: [{ publicationId: ONLINE_STORE }] }).catch(e => console.error('PUB', c.handle, e.message));
  console.log(`${id ? 'updated' : 'created'} ${c.handle}`);
  await sleep(300);
}
