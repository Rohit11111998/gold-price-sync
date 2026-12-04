// Turns inventory tracking on and sets "available" stock to TARGET at the store's location for every variant.
import crypto from 'node:crypto';
import { gql, sleep } from './lib.js';

const TARGET = parseInt(process.env.STOCK_QTY || '50', 10);
const LOC = (await gql(`{ locations(first:5){ nodes{ id name isActive } } }`)).locations.nodes.filter(l => l.isActive);
if (LOC.length !== 1) throw new Error('Expected exactly one active location, found ' + LOC.map(l => l.name).join(', '));
const loc = LOC[0];
console.log(`Location: ${loc.name}; target available = ${TARGET}`);

const items = [];
let after = null;
do {
  const d = await gql(`query($a:String){ productVariants(first:200, after:$a){ pageInfo{ hasNextPage endCursor }
    nodes{ sku inventoryItem{ id tracked inventoryLevel(locationId:"${loc.id}"){ quantities(names:["available"]){ quantity } } } } } }`, { a: after });
  for (const v of d.productVariants.nodes) items.push(v);
  after = d.productVariants.pageInfo.hasNextPage ? d.productVariants.pageInfo.endCursor : null;
} while (after);
console.log(`${items.length} variants`);

let tracked = 0, activated = 0, errs = 0;
for (const v of items) {
  const it = v.inventoryItem;
  if (!it.tracked) {
    const d = await gql(`mutation($id:ID!){ inventoryItemUpdate(id:$id, input:{ tracked:true }){ userErrors{ field message } } }`, { id: it.id });
    for (const e of d.inventoryItemUpdate.userErrors) { errs++; console.error(v.sku, JSON.stringify(e)); }
    tracked++; await sleep(60);
  }
  if (!it.inventoryLevel) {
    const d = await gql(`mutation($i:ID!,$l:ID!,$q:Int!){ inventoryActivate(inventoryItemId:$i, locationId:$l, available:$q){ userErrors{ field message } } }`, { i: it.id, l: loc.id, q: TARGET });
    for (const e of d.inventoryActivate.userErrors) { errs++; console.error(v.sku, JSON.stringify(e)); }
    activated++; await sleep(60);
  }
}
const todo = items.filter(v => v.inventoryItem.inventoryLevel)
  .map(v => ({ inventoryItemId: v.inventoryItem.id, locationId: loc.id, quantity: TARGET,
    changeFromQuantity: v.inventoryItem.inventoryLevel.quantities[0]?.quantity ?? 0 }))
  .filter(q => q.changeFromQuantity !== TARGET);
let set = 0;
for (let i = 0; i < todo.length; i += 100) {
  const batch = todo.slice(i, i + 100);
  const key = crypto.randomUUID();
  const d = await gql(`mutation($in:InventorySetQuantitiesInput!){ inventorySetQuantities(input:$in) @idempotent(key:"${key}") { userErrors{ code field message } } }`,
    { in: { name: 'available', reason: 'correction', quantities: batch } });
  for (const e of d.inventorySetQuantities.userErrors) { errs++; console.error(JSON.stringify(e)); }
  set += batch.length; await sleep(300);
}
console.log(`tracking turned on: ${tracked}; activated at location: ${activated}; stock set to ${TARGET}: ${set}; errors: ${errs}`);
if (errs) process.exitCode = 1;
