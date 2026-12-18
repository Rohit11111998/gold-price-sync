import fs from 'node:fs';
import { gql } from './lib.js';
const d = await gql(`{ currentAppInstallation { accessScopes { handle } } themes(first:10){ nodes{ id name role } } }`);
console.log(JSON.stringify(d));
