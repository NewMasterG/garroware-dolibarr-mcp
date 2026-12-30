// Run after npm run build. This command only reads the local reviewed catalog.
import { catalog } from '../build/security/catalog.js';
import { operationTools, schema } from '../build/security/operations.js';
import { z } from 'zod';

const [mode, ...filters] = process.argv.slice(2);
const entries = [...catalog.values()];
if (mode === 'env') {
  if (!filters.length) throw new Error('Specify exact keys or module names.');
  const selected = new Set();
  for (const filter of filters) {
    const matches = entries.filter((op) => filter === '--all' || op.key === filter || op.key.split('.')[0] === filter);
    if (!matches.length) throw new Error('Unknown selection: ' + filter);
    for (const op of matches) selected.add(op.key);
  }
  console.log('GARROWARE_FULL_OPERATIONS=1');
  console.log('MCP_ALLOWED_TOOLS=' + operationTools.map((tool) => tool.name).join(','));
  console.log('MCP_ALLOWED_OPERATIONS=' + [...selected].sort().join(','));
} else if (mode === 'schema') {
  const operation = catalog.get(filters[0]);
  if (!operation) throw new Error('Specify one operation key.');
  console.log(JSON.stringify(z.toJSONSchema(schema(operation)), null, 2));
} else if (mode === 'list' || !mode) {
  for (const op of entries) {
    if (filters.length && !filters.includes(op.key.split('.')[0])) continue;
    console.log([op.key, op.write ? 'WRITE' : 'READ', op.method, op.path, op.fields.join(' ')].join('\t'));
  }
} else throw new Error('Usage: node scripts/operations.mjs list [module...] | schema key | env module/key ...');
