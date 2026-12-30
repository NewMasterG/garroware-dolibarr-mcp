import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AxiosInstance } from 'axios';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/server.js';
import { catalog } from '../src/security/catalog.js';
import { Operations, operationTools, schema } from '../src/security/operations.js';
import { isToolEnabled } from '../src/security/guard.js';
import { z } from 'zod';

const prior = { ...process.env };
const fixture = { id: '9', statut: '0', ref: 'TEST', total_ttc: '120.00', lines: [{ rowid: '6' }] };
const get = vi.fn();
const request = vi.fn();
const session = () => new Operations({ get, request } as unknown as AxiosInstance);
let ops: Operations;
beforeEach(() => {
  Object.assign(process.env, {
    GARROWARE_REQUIRE_ALLOWLIST: '1',
    GARROWARE_FULL_OPERATIONS: '1',
    MCP_READ_ONLY: '0',
    MCP_ALLOW_NO_AUTH: '0',
    MCP_CONTROLLED_WRITE: '1',
    MCP_SAFE_FILTERS_ONLY: '1',
    MCP_STRICT_ARGS: '1',
    MCP_ALLOWED_TOOLS: operationTools.map((t) => t.name).join(','),
    MCP_ALLOWED_OPERATIONS: [...catalog.keys()].join(','),
    MCP_DISABLED_TOOLS: '',
    DOLIBARR_URL: 'https://example.test/api/index.php',
    DOLIBARR_API_KEY: 'dummy',
  });
  get.mockReset().mockResolvedValue({ data: fixture });
  request.mockReset().mockResolvedValue({ status: 200, data: 10 });
  ops = session();
});
afterEach(() => {
  process.env = { ...prior };
  vi.useRealTimers();
});

const prepare = async (operation: string, params: Record<string, unknown> = { id: 9 }) =>
  JSON.parse(await ops.call('prepare_operation', { operation, params }));
const execute = (operation: string, token: string, instance = ops) =>
  instance.call('execute_operation', { operation, token, confirmed: true });

it('lists and describes only configured keys through the MCP server', async () => {
  process.env.MCP_ALLOWED_OPERATIONS = 'invoices.validate,invoices.get';
  const client = new Client({ name: 'fixture', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const server = createServer();
  await Promise.all([server.connect(b), client.connect(a)]);
  try {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(operationTools.map((t) => t.name));
    expect(tools.find((t) => t.name === 'execute_operation')?.annotations?.destructiveHint).toBe(true);
    const result = await client.callTool({ name: 'list_operations', arguments: { module: 'invoices' } });
    expect(JSON.stringify(result.content)).toContain('invoices.validate');
    expect(JSON.stringify(result.content)).not.toContain('invoices.delete');
    const invalid = await client.callTool({
      name: 'read_operation',
      arguments: { operation: 'invoices.get', params: { id: '../secret' } },
    });
    expect(invalid.isError).toBe(true);
    expect(JSON.stringify(invalid)).not.toContain('../secret');
  } finally {
    await client.close();
    await server.close();
  }
});

it('publishes strict schemas and binds every parameterized path to safe segments', () => {
  expect(catalog.size).toBeGreaterThan(400);
  for (const op of catalog.values()) {
    const spec = z.toJSONSchema(schema(op));
    expect(spec.additionalProperties).toBe(false);
    expect(op.path).toMatch(/^\/[a-zA-Z0-9_{}\/-]+$/);
    expect(op.key).toMatch(/^[a-z_]+\.[a-z_]+$/);
    if (!op.write) expect(op.method).toBe('GET');
    for (const [, key] of op.path.matchAll(/\{(\w+)\}/g)) {
      expect(spec.required).toContain(key);
      expect(schema(op).shape[key].safeParse('../setup').success).toBe(false);
    }
    for (const [, key] of (op.target ?? '').matchAll(/\{(\w+)\}/g)) expect(op.path).toContain('{' + key + '}');
  }
});

it('keeps the original profile closed and checks both allowlists and safety flags', async () => {
  for (const key of [
    'GARROWARE_REQUIRE_ALLOWLIST',
    'GARROWARE_FULL_OPERATIONS',
    'MCP_STRICT_ARGS',
    'MCP_SAFE_FILTERS_ONLY',
    'MCP_CONTROLLED_WRITE',
  ]) {
    process.env[key] = '0';
    expect(isToolEnabled('execute_operation')).toBe(false);
    process.env[key] = '1';
  }
  process.env.MCP_ALLOWED_OPERATIONS = '*';
  expect(isToolEnabled('prepare_operation')).toBe(false);
  process.env.MCP_ALLOWED_OPERATIONS = 'invoices.validate';
  await expect(prepare('invoices.delete')).rejects.toThrow();
  process.env.MCP_DISABLED_TOOLS = 'execute_*';
  await expect(prepare('invoices.validate')).rejects.toThrow();
  expect(get).not.toHaveBeenCalled();
});
it('prevents GET side effects and write actions from crossing the read boundary', async () => {
  for (const operation of ['users.assign_group', 'accountancy.export', 'invoices.pay', 'invoices.delete']) {
    await expect(ops.call('read_operation', { operation, params: { id: 9 } })).rejects.toThrow();
  }
  process.env.MCP_READ_ONLY = '1';
  expect(isToolEnabled('execute_operation')).toBe(false);
  await expect(prepare('orders.close')).rejects.toThrow();
  expect(get).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
});
it('rejects unknown paths, extra fields, coercions and nested overrides before I/O', async () => {
  for (const params of [
    { id: 0 },
    { id: 1.2 },
    { id: '9' },
    { id: 9, statut: 1 },
    { id: 9, notrigger: 1 },
    { id: 9, path: '/users' },
  ]) {
    await expect(prepare('invoices.validate', params)).rejects.toThrow();
  }
  await expect(
    prepare('supplierorders.receive', {
      id: 9,
      closeopenorder: 0,
      comment: 'Test',
      lines: [{ id: 1, fk_product: 2, qty: 1, warehouse: 3, price: 10, notrigger: 1 }],
    }),
  ).rejects.toThrow();
  await expect(
    ops.call('read_operation', { operation: 'orders.list', params: { sqlfilters: 'raw' } }),
  ).rejects.toThrow();
  await expect(prepare('unknown.delete')).rejects.toThrow();
  expect(get).not.toHaveBeenCalled();
});
it('reads with bounded pagination and recursively masks credentials', async () => {
  get.mockResolvedValueOnce({
    data: [{ id: 9, pass: 'private', nested: { api_key: 'private', token: 'private' } }],
  });
  const result = await ops.call('read_operation', { operation: 'users.list', params: { page: 1 } });
  expect(result).not.toContain('private');
  expect(get.mock.calls[0][1].params.limit).toBeLessThanOrEqual(50);
});
it('checks drafts, record identity and line membership', async () => {
  for (const data of [
    { id: 8, status: 0 },
    { id: 9 },
    { id: 9, status: 1, statut: 0 },
    { id: 9, status: 0, lines: [] },
  ]) {
    get.mockResolvedValueOnce({ data });
    await expect(prepare('invoices.delete_line', { id: 9, lineid: 6 })).rejects.toThrow();
  }
  expect(request).not.toHaveBeenCalled();
});
it('ties a single immutable action to the session and consumes it before network I/O', async () => {
  const operation = 'invoices.validate';
  const { token } = await prepare(operation);
  expect(request).not.toHaveBeenCalled();
  await expect(execute(operation, token, session())).rejects.toThrow();
  await expect(
    ops.call('execute_operation', { operation, token, confirmed: true, params: { id: 10 } }),
  ).rejects.toThrow();
  await expect(ops.call('execute_operation', { operation, token, confirmed: false })).rejects.toThrow();
  const calls = await Promise.allSettled([execute(operation, token), execute(operation, token)]);
  expect(calls.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(request).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ method: 'POST', url: '/invoices/9/validate', data: {}, maxRedirects: 0 }),
  );
});
it('rejects changed state, expired tokens and revoked permissions', async () => {
  vi.useFakeTimers();
  const op = 'orders.validate';
  const a = await prepare(op);
  get.mockResolvedValueOnce({ data: { ...fixture, total_ttc: 121 } });
  await expect(execute(op, a.token)).rejects.toThrow();
  const b = await prepare(op);
  vi.advanceTimersByTime(180001);
  await expect(execute(op, b.token)).rejects.toThrow();
  const c = await prepare(op);
  process.env.MCP_ALLOWED_OPERATIONS = 'invoices.validate';
  await expect(execute(op, c.token)).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
});
it('never retries an uncertain payment or exposes the upstream body', async () => {
  const operation = 'invoices.pay';
  const params = { id: 9, datepaye: '2026-01-01', paymentid: 1, closepaidinvoices: 1, accountid: 3 };
  await expect(prepare(operation, params)).rejects.toThrow();
  get.mockResolvedValue({ data: { ...fixture, statut: 1, paye: 0 } });
  const { token } = await prepare(operation, params);
  request.mockRejectedValueOnce(new Error('private data'));
  await expect(execute(operation, token)).rejects.toThrow(/incerto/);
  await expect(execute(operation, token)).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][0].data).not.toHaveProperty('id');
});
it('routes conversion, line deletion and supplier payment using exact contracts', async () => {
  for (const [operation, params, url, method] of [
    ['orders.from_proposal', { proposalid: 9 }, '/orders/createfromproposal/9', 'POST'],
    ['proposals.delete_line', { id: 9, lineid: 6 }, '/proposals/9/lines/6', 'DELETE'],
    [
      'supplierinvoices.pay',
      { id: 9, datepaye: 1770000000, payment_mode_id: 1, amount: 10, closepaidinvoices: 0, accountid: 1 },
      '/supplierinvoices/9/payments',
      'POST',
    ],
  ] as const) {
    if (operation.endsWith('.pay')) get.mockResolvedValue({ data: { ...fixture, statut: 1, paye: '0' } });
    const { token } = await prepare(operation, params);
    await execute(operation, token);
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ url, method }));
  }
});

it('keeps delete exclusions effective inside the dispatcher and rejects allowlist expansion', async () => {
  process.env.MCP_DISABLED_TOOLS='delete_*';
  await expect(prepare('invoices.delete')).rejects.toThrow();
  process.env.MCP_DISABLED_TOOLS='invoices.*';
  await expect(prepare('invoices.validate')).rejects.toThrow();
  process.env.MCP_ALLOW_NO_AUTH='1';
  expect(isToolEnabled('list_operations')).toBe(false);
  expect(get).not.toHaveBeenCalled();
});

it('blocks incomplete replacement and rejects changes after approval even in the same session',async () => {
  await expect(prepare('invoices.update',{id:9})).rejects.toThrow();
  await expect(prepare('invoices.update',{id:9,statut:1})).rejects.toThrow();
  await expect(prepare('invoices.update',{id:9,lines:[]})).rejects.toThrow();
  await expect(prepare('invoices.update',{id:9,socid:7})).rejects.toThrow();
  await expect(prepare('documents.delete',{modulepart:'invoice',original_file:'../private'})).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
});

it('submits the previewed creation once and returns only safe acknowledgement fields',async () => {
  const operation='orders.create';
  const params={socid:7,date:'2026-01-02'};
  const {token}=await prepare(operation,params);
  expect(get).not.toHaveBeenCalled();
  request.mockResolvedValueOnce({data:{id:'22',login:'private business data'},status:201});
  const result=await execute(operation,token);
  expect(JSON.parse(result).resultId).toBe(22);
  expect(result).not.toContain('private business data');
  expect(request).toHaveBeenCalledWith(expect.objectContaining({url:'/orders',data:params}));
});

it('does not follow stale plans across operations, including destructive changes',async () => {
  const {token}=await prepare('invoices.delete');
  await expect(execute('orders.delete',token)).rejects.toThrow();
  await expect(execute('invoices.delete',token)).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
});
