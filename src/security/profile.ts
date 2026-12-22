// GarroWare production ceiling. The environment allowlist can only narrow this profile.
import type { ToolDefinition } from './guard.js';

export const GARROWARE_READ_TOOLS = ["list_thirdparties","get_thirdparty","get_thirdparty_invoices","get_thirdparty_proposals","get_thirdparty_orders","get_thirdparty_contacts","list_contacts","list_invoices","get_invoice","list_supplier_invoices","get_supplier_invoice","list_proposals","get_proposal","list_products","get_product","list_orders","get_order","list_projects","get_project","list_tasks","list_contracts","list_expense_reports","get_expense_report","list_documents","list_categories"] as const;
const flag = (key: string) => ['1', 'true'].includes(process.env[key] ?? '');
export const garrowareProfile = () => flag('GARROWARE_REQUIRE_ALLOWLIST');
export const controlledWriteEnabled = () =>
  garrowareProfile() && flag('MCP_CONTROLLED_WRITE') && process.env.MCP_READ_ONLY === '0';

type Field = { type: 'string' | 'number'; description?: string; enum?: number[]; minimum?: number; maximum?: number; maxLength?: number; minLength?: number };
const str = (description: string, maxLength = 500): Field => ({ type: 'string', description, minLength: 1, maxLength });
const num = (description: string, minimum: number, maximum: number): Field => ({ type: 'number', description, minimum, maximum });
const choice = (description: string, values: number[]): Field => ({ type: 'number', description, enum: values });
const id = num('Positive integer Dolibarr ID', 1, Number.MAX_SAFE_INTEGER);
const details = {
  name: str('Company or individual name'), address: str('Street address'), zip: str('Postal code', 32),
  town: str('City'), email: str('Email address', 254), phone: str('Telephone', 80),
  client: choice('Customer status: 0 none, 1 customer, 2 prospect, 3 both', [0,1,2,3]),
  fournisseur: choice('Supplier: 0 no, 1 yes', [0,1]),
};
const product = {
  label: str('Product or service label'), description: str('Description', 4000),
  price: num('Unit price before VAT', 0, 1e9), tva_tx: num('VAT percentage, explicitly supplied', 0, 100),
};
const doc = { socid: id, note_private: str('Internal note', 4000), note_public: str('Public note', 4000) };
const line = {
  id, desc: str('Line description', 4000), qty: num('Quantity, strictly positive', 0.000001, 1e6),
  subprice: num('Unit price excluding VAT', 0, 1e9), tva_tx: num('VAT percentage, explicitly supplied', 0, 100),
  product_type: choice('0 physical product, 1 service', [0,1]),
  remise_percent: num('Discount percentage', 0, 100), fk_product: id,
};
const lineRequired = ['id','desc','qty','subprice','tva_tx','product_type'];
const project = { title: str('Project title'), description: str('Description', 4000) };
const task = { label: str('Task label'), description: str('Description', 4000), progress: num('Completion percentage', 0, 100) };
function tool(name: string, description: string, properties: Record<string, Field>, required: string[]): ToolDefinition {
  return { name, description, inputSchema: { type: 'object', properties, required },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } };
}

export const GARROWARE_WRITE_TOOLS = [
  tool('create_thirdparty', 'Create a customer, prospect or supplier. Confirm first; do not retry an uncertain result.', details, ['name','client','fournisseur']),
  tool('update_thirdparty', 'Update only the selected contact details of an existing third party.', { id, name: details.name, address: details.address, zip: details.zip, town: details.town, email: details.email, phone: details.phone }, ['id']),
  tool('create_contact', 'Create a contact linked to a third party.', { socid: id, lastname: str('Last name'), firstname: str('First name'), email: details.email, phone_pro: details.phone }, ['socid','lastname']),
  tool('create_product', 'Create a catalog product or service with explicit price and VAT.', { ref: str('Unique reference', 128), type: choice('0 physical product, 1 service', [0,1]), ...product }, ['ref','type','label','price','tva_tx']),
  tool('update_product', 'Update catalog label, description or price and VAT (provide both together).', { id, ...product }, ['id']),
  tool('create_invoice', 'Create a standard customer invoice in DRAFT only. Does not validate or send.', doc, ['socid']),
  tool('add_invoice_line', 'Add one line to a draft customer invoice only. Explicit price, VAT and type required.', line, lineRequired),
  tool('create_proposal', 'Create a commercial proposal in DRAFT only. Does not validate or send.', doc, ['socid']),
  tool('add_proposal_line', 'Add one line to a draft commercial proposal only. Explicit price, VAT and type required.', line, lineRequired),
  tool('create_project', 'Create a project with an explicit reference (or auto).', { ref: str('Reference or auto', 128), ...project, socid: id }, ['ref','title']),
  tool('update_project', 'Update project title or description without changing its status or permissions.', { id, ...project }, ['id']),
  tool('create_task', 'Create a task in an existing project. Reference can be auto.', { fk_project: id, ref: str('Reference or auto', 128), ...task }, ['fk_project','ref','label']),
  tool('update_task', 'Update a task label, description or progress, not assignment or project.', { id, ...task }, ['id']),
];
const writeByName = new Map(GARROWARE_WRITE_TOOLS.map(t => [t.name, t]));
export const isGarroWareRead = (name: string) => (GARROWARE_READ_TOOLS as readonly string[]).includes(name);
export const isGarroWareWrite = (name: string) => writeByName.has(name);

// Central second barrier. No extra actions, arbitrary paths, PATCH or DELETE.
export function isControlledWriteRoute(method: string, path: string): boolean {
  if (method === 'POST') return /^\/(thirdparties|contacts|products|invoices|proposals|projects|tasks)$/.test(path)
    || /^\/invoices\/[1-9]\d*\/lines$/.test(path) || /^\/proposals\/[1-9]\d*\/line$/.test(path);
  return method === 'PUT' && /^\/(thirdparties|products|projects|tasks)\/[1-9]\d*$/.test(path);
}

// Independent of upstream's shallow checker and environment flags; strictly scalar schemas.
export function validateControlledArgs(name: string, args: Record<string, unknown>): void {
  const schema = writeByName.get(name)?.inputSchema;
  if (!schema || !args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Invalid controlled operation');
  const fields = schema.properties as Record<string, Field>;
  for (const key of schema.required ?? []) {
    if (!Object.prototype.hasOwnProperty.call(args, key)) throw new Error('Missing required parameter: ' + key);
  }
  for (const [key, val] of Object.entries(args)) {
    if (!Object.prototype.hasOwnProperty.call(fields, key)) throw new Error('Unexpected parameter');
    const f = fields[key];
    if (f.type === 'string') {
      if (typeof val !== 'string' || !val.trim() || val.length > (f.maxLength ?? 500)) throw new Error('Invalid text: ' + key);
    } else {
      if (typeof val !== 'number' || !Number.isFinite(val) || (f.minimum !== undefined && val < f.minimum) || (f.maximum !== undefined && val > f.maximum) || (f.enum && !f.enum.includes(val))) throw new Error('Invalid number: ' + key);
      if (['id','socid','fk_project','fk_product','progress'].includes(key) && !Number.isSafeInteger(val)) throw new Error('Expected integer: ' + key);
    }
  }
  if (name.startsWith('update_') && Object.keys(args).length < 2) throw new Error('No changes requested');
  if (name === 'update_product' && (('price' in args) !== ('tva_tx' in args))) throw new Error('Price and VAT must be provided together');
}
