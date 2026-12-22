import type { DolibarrAPI } from '../api.js';
import { controlledWriteEnabled, validateControlledArgs } from './profile.js';

type Row = Record<string, unknown>;
const isId = (v: unknown) => (typeof v === 'number' || (typeof v === 'string' && /^[1-9]\d*$/.test(v))) && Number.isSafeInteger(Number(v)) && Number(v) > 0;
const hasId = (data: unknown, id: number): data is Row =>
  !!data && typeof data === 'object' && !Array.isArray(data) && isId((data as Row).id) && Number((data as Row).id) === id;

export function isDraft(row: Row): boolean {
  const values = [row.statut, row.status].filter(v => v !== null && v !== undefined && v !== '');
  return values.length > 0 && values.every(v => v === 0 || v === '0');
}

async function requireObject(api: DolibarrAPI, path: string, id: number): Promise<Row> {
  const row = await api.get(path + '/' + id);
  if (!hasId(row, id)) throw new Error('Unable to verify target record. No change attempted.');
  return row;
}
async function mutation<T>(action: () => Promise<T>): Promise<T> {
  try { return await action(); } catch {
    // POST may have succeeded before a timeout or transport failure; never imply safe retry.
    throw new Error('Write not confirmed. Inspect Dolibarr before retrying; the request may have been applied.');
  }
}
async function create(api: DolibarrAPI, path: string, payload: Row, draft = false): Promise<Row> {
  const rawId = await mutation(() => api.post(path, payload));
  if (!isId(rawId)) return { applied: 'unknown', verified: false, warning: 'Unexpected write response. Inspect Dolibarr before retrying.' };
  const id = Number(rawId);
  const row = await api.get(path + '/' + id).catch(() => null);
  const identity = hasId(row, id);
  const verified = identity && (!draft || isDraft(row));
  return { applied: true, id, verified, status: verified ? 'READBACK_CONFIRMED' : 'READBACK_UNCONFIRMED',
    ...(verified ? {} : { warning: 'Write returned an ID but readback was not confirmed. Do not retry automatically.' }) };
}
async function update(api: DolibarrAPI, path: string, id: number, payload: Row): Promise<Row> {
  await requireObject(api, path, id);
  await mutation(() => api.put(path + '/' + id, payload));
  const row = await api.get(path + '/' + id).catch(() => null);
  const verified = hasId(row, id) && Object.entries(payload).every(([key, val]) =>
    typeof val === 'number' ? (row[key] !== null && row[key] !== '' && Number(row[key]) === val) : row[key] === val);
  return { applied: true, id, verified, status: verified ? 'FIELDS_CONFIRMED' : 'FIELDS_UNCONFIRMED',
    ...(verified ? {} : { warning: 'Update accepted but not all fields confirmed. Inspect before retrying.' }) };
}
async function addLine(api: DolibarrAPI, path: '/invoices' | '/proposals', args: Row): Promise<Row> {
  const { id: rawId, ...payload } = args;
  const id = Number(rawId);
  if (payload.fk_product !== undefined) await requireObject(api, '/products', Number(payload.fk_product));
  const before = await requireObject(api, path, id);
  if (!isDraft(before)) throw new Error('Only a confirmed draft may be edited. No change attempted.');
  const route = path + '/' + id + (path === '/invoices' ? '/lines' : '/line');
  const rawLineId = await mutation(() => api.post(route, { ...payload, label: payload.desc, price_base_type: 'HT', remise_percent: payload.remise_percent ?? 0, localtax1_tx: 0, localtax2_tx: 0 }));
  if (!isId(rawLineId)) return { applied: 'unknown', verified: false, id, warning: 'Unexpected line response. Inspect before retrying.' };
  const lineId = Number(rawLineId);
  const after = await api.get<Row>(path + '/' + id).catch(() => null);
  const lines = await api.get<unknown>(path + '/' + id + '/lines').catch(() => null);
  const verified = hasId(after, id) && isDraft(after) && Array.isArray(lines) &&
    lines.some(line => line && typeof line === 'object' && Number((line as Row).id ?? (line as Row).rowid) === lineId);
  return { applied: true, verified, id, line_id: lineId, ...(verified ? {} : { warning: 'Line returned an ID but readback not confirmed. Inspect before retrying.' }) };
}

export async function handleControlledWrite(name: string, args: Row, api: DolibarrAPI): Promise<string> {
  if (!controlledWriteEnabled()) throw new Error('Controlled writes are disabled.');
  validateControlledArgs(name, args);
  let result: Row;
  const { id, ...fields } = args;
  switch (name) {
    case 'create_thirdparty':
      result = await create(api, '/thirdparties', { ...args,
        ...(Number(args.client) > 0 ? { code_client: '-1' } : {}),
        ...(Number(args.fournisseur) === 1 ? { code_fournisseur: '-1' } : {}) });
      break;
    case 'update_thirdparty': result = await update(api, '/thirdparties', Number(id), fields); break;
    case 'create_contact':
      await requireObject(api, '/thirdparties', Number(args.socid));
      result = await create(api, '/contacts', args); break;
    case 'create_product': result = await create(api, '/products', { ...args, price_base_type: 'HT', status: 1 }); break;
    case 'update_product': result = await update(api, '/products', Number(id), { ...fields, ...('price' in fields ? { price_base_type: 'HT' } : {}) }); break;
    case 'create_invoice':
      await requireObject(api, '/thirdparties', Number(args.socid));
      result = await create(api, '/invoices', { ...args, type: 0, statut: 0, date: Math.floor(Date.now()/1000) }, true); break;
    case 'create_proposal':
      await requireObject(api, '/thirdparties', Number(args.socid));
      result = await create(api, '/proposals', { ...args, statut: 0, date: Math.floor(Date.now()/1000) }, true); break;
    case 'add_invoice_line': result = await addLine(api, '/invoices', args); break;
    case 'add_proposal_line': result = await addLine(api, '/proposals', args); break;
    case 'create_project':
      if (args.socid !== undefined) await requireObject(api, '/thirdparties', Number(args.socid));
      result = await create(api, '/projects', args); break;
    case 'update_project': result = await update(api, '/projects', Number(id), fields); break;
    case 'create_task':
      await requireObject(api, '/projects', Number(args.fk_project));
      result = await create(api, '/tasks', args); break;
    case 'update_task': result = await update(api, '/tasks', Number(id), fields); break;
    default: throw new Error('Unknown controlled write tool.');
  }
  return JSON.stringify(result);
}
