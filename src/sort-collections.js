// Keeps products WITHOUT images at the end of every collection.
// Each collection keeps its original order (e.g. Best selling) for products with images;
// image-less products follow in the same order. The original sort is remembered in the
// collection metafield vvsort.base_sort, and the collection is switched to Manual so Shopify uses our order.
import { CFG, gql, sleep } from './lib.js';

const SKIP = new Set((process.env.SORT_SKIP || 'frontpage').split(',').map(s => s.trim()).filter(Boolean));
const KEY_FOR = { BEST_SELLING: ['BEST_SELLING', false], CREATED_DESC: ['CREATED', true], CREATED: ['CREATED', false],
  PRICE_ASC: ['PRICE', false], PRICE_DESC: ['PRICE', true], ALPHA_ASC: ['TITLE', false], ALPHA_DESC: ['TITLE', true] };

async function allCollections() {
  const out = []; let after = null;
  do {
    const d = await gql(`query($a:String){ collections(first:100, after:$a){ nodes{ id handle title sortOrder
      base: metafield(namespace:"vvsort", key:"base_sort"){ value } } pageInfo{ hasNextPage endCursor } } }`, { a: after });
    out.push(...d.collections.nodes);
    after = d.collections.pageInfo.hasNextPage ? d.collections.pageInfo.endCursor : null;
  } while (after);
  return out;
}

async function productsOf(id, sortKey, reverse) {
  const out = []; let after = null;
  do {
    const d = await gql(`query($id:ID!,$a:String,$k:ProductCollectionSortKeys,$r:Boolean){ collection(id:$id){
      products(first:250, after:$a, sortKey:$k, reverse:$r){ nodes{ id mediaCount{ count } } pageInfo{ hasNextPage endCursor } } } }`,
      { id, a: after, k: sortKey, r: reverse });
    const p = d.collection.products;
    out.push(...p.nodes);
    after = p.pageInfo.hasNextPage ? p.pageInfo.endCursor : null;
  } while (after);
  return out;
}

let changed = 0, ok = 0, failed = 0;
for (const c of await allCollections()) {
  if (SKIP.has(c.handle)) continue;
  try {
    let base = c.base?.value;
    if (!base) {
      base = c.sortOrder;
      if (!CFG.dryRun) {
        const r = await gql(`mutation($m:[MetafieldsSetInput!]!){ metafieldsSet(metafields:$m){ userErrors{ message } } }`,
          { m: [{ ownerId: c.id, namespace: 'vvsort', key: 'base_sort', type: 'single_line_text_field', value: base }] });
        if (r.metafieldsSet.userErrors.length) throw new Error(JSON.stringify(r.metafieldsSet.userErrors));
      }
    }
    // Order the products should follow before we split them (MANUAL / MOST_RELEVANT keep the current manual order)
    const [k, rev] = KEY_FOR[base] || [c.sortOrder === 'MANUAL' ? 'MANUAL' : 'COLLECTION_DEFAULT', false];
    const ordered = await productsOf(c.id, k, rev);
    const desired = [...ordered.filter(p => p.mediaCount.count > 0), ...ordered.filter(p => p.mediaCount.count === 0)].map(p => p.id);

    if (c.sortOrder !== 'MANUAL') {
      if (CFG.dryRun) { console.log(`  would switch ${c.handle} to manual (${desired.length} products)`); changed++; continue; }
      const r = await gql(`mutation($i:CollectionInput!){ collectionUpdate(input:$i){ userErrors{ message } } }`, { i: { id: c.id, sortOrder: 'MANUAL' } });
      if (r.collectionUpdate.userErrors.length) throw new Error(JSON.stringify(r.collectionUpdate.userErrors));
    }
    const current = (await productsOf(c.id, 'MANUAL', false)).map(p => p.id);
    const first = desired.findIndex((id, i) => current[i] !== id);
    const moves = first < 0 ? [] : desired.slice(first).map((id, j) => ({ id, newPosition: String(first + j) }));
    if (!moves.length) { ok++; continue; }
    if (CFG.dryRun) { console.log(`  would reorder ${c.handle}: ${moves.length} moves`); changed++; continue; }
    for (let i = 0; i < moves.length; i += 250) {
      const r = await gql(`mutation($id:ID!,$m:[MoveInput!]!){ collectionReorderProducts(id:$id, moves:$m){ job{ id } userErrors{ message } } }`,
        { id: c.id, m: moves.slice(i, i + 250) });
      if (r.collectionReorderProducts.userErrors.length) throw new Error(JSON.stringify(r.collectionReorderProducts.userErrors));
      const job = r.collectionReorderProducts.job?.id;
      for (let t = 0; job && t < 30; t++) {   // wait for Shopify to apply this batch before the next one
        const j = await gql(`query($id:ID!){ job(id:$id){ done } }`, { id: job });
        if (j.job?.done) break;
        await sleep(1000);
      }
    }
    changed++;
    console.log(`  ${c.handle}: image-less products moved to the end (${moves.length} moves)`);
  } catch (e) { failed++; console.error(`  ERROR ${c.handle}: ${e.message}`); }
}
console.log(`Collections sorted. Changed: ${changed} | already in order: ${ok} | errors: ${failed}`);
if (failed) process.exitCode = 1;
