// One-time: creates the "pricing" metafield fields so they appear as editable boxes on every product & variant in Shopify admin.
import { NS, gql } from './lib.js';

const choices = arr => [{ name: 'choices', value: JSON.stringify(arr) }];
const FIELDS = [
  { key: 'metal', name: 'Metal', type: 'single_line_text_field', validations: choices(['gold', 'silver']), description: 'gold or silver' },
  { key: 'purity', name: 'Purity', type: 'single_line_text_field', validations: choices(['24K', '22K', '20K', '18K', '14K', '10K', '999', '925']), description: 'Gold karat or silver fineness' },
  { key: 'weight_g', name: 'Metal weight (g)', type: 'number_decimal', description: 'Net metal weight in grams (exclude stones)' },
  { key: 'making_type', name: 'Making charge type', type: 'single_line_text_field', validations: choices(['percent', 'per_gram', 'flat']), description: 'percent of metal value, per gram, or flat amount' },
  { key: 'making_value', name: 'Making charge', type: 'number_decimal', description: 'e.g. 12 (= 12%) / 450 (per gram) / 2500 (flat)' },
  { key: 'extra_cost', name: 'Stone / extra cost', type: 'number_decimal', description: 'Fixed amount added: stones, hallmarking, etc.' },
];

const MUT = `mutation($d: MetafieldDefinitionInput!) {
  metafieldDefinitionCreate(definition: $d) { createdDefinition { id } userErrors { code message } } }`;

for (const ownerType of ['PRODUCT', 'PRODUCTVARIANT']) {
  for (const fld of FIELDS) {
    const d = await gql(MUT, { d: { ...fld, namespace: NS, ownerType, ...(fld.validations ? {} : { validations: [] }) } });
    const r = d.metafieldDefinitionCreate;
    const taken = r.userErrors.some(e => e.code === 'TAKEN');
    console.log(`${ownerType.padEnd(14)} ${NS}.${fld.key.padEnd(13)} ${r.createdDefinition ? 'created' : taken ? 'already exists' : 'ERROR ' + JSON.stringify(r.userErrors)}`);
  }
}
console.log('\nDone. Fields now show under "Metafields" on each product and variant page.');
