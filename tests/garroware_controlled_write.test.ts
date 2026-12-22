import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DolibarrAPI } from '../src/api.js';
import { isToolEnabled, exposeTools } from '../src/security/guard.js';
import { GARROWARE_READ_TOOLS, GARROWARE_WRITE_TOOLS, isControlledWriteRoute } from '../src/security/profile.js';
import { handleControlledWrite, isDraft } from '../src/security/controlled-write.js';

const saved = { ...process.env };
beforeEach(() => {
  process.env.GARROWARE_REQUIRE_ALLOWLIST = '1';
  process.env.MCP_ALLOWED_TOOLS = [...GARROWARE_READ_TOOLS, ...GARROWARE_WRITE_TOOLS.map(t => t.name), 'delete_invoice', 'list_users', 'validate_invoice', 'create_credit_note', 'send_invoice_email'].join(',');
  process.env.MCP_READ_ONLY = '0';
  process.env.MCP_CONTROLLED_WRITE = '1';
});
afterEach(() => { process.env = { ...saved }; });

const line = { id: 8, desc: 'Fixture service', qty: 1, subprice: 100, tva_tx: 22, product_type: 1 };
function mockApi() {
  const mock = { get: vi.fn(), post: vi.fn(), put: vi.fn() };
  return { mock, api: mock as unknown as DolibarrAPI };
}

describe('GarroWare controlled writes', () => {
  it('permits only the production ceiling, and only opts into writes explicitly', () => {
    expect(GARROWARE_READ_TOOLS).toHaveLength(25);
    expect(exposeTools(GARROWARE_WRITE_TOOLS)).toHaveLength(13);
    for (const name of ['delete_invoice','list_users','validate_invoice','create_credit_note','send_invoice_email']) expect(isToolEnabled(name)).toBe(false);
    delete process.env.MCP_CONTROLLED_WRITE;
    expect(exposeTools(GARROWARE_WRITE_TOOLS)).toHaveLength(0);
    expect(isToolEnabled('list_invoices')).toBe(true);
    process.env.MCP_CONTROLLED_WRITE = '1';
    process.env.MCP_READ_ONLY = '1';
    expect(isToolEnabled('create_invoice')).toBe(false);
  });

  it('blocks disallowed REST actions independently of tool names before HTTP', async () => {
    const api = new DolibarrAPI('https://example.test', 'dummy-key');
    await expect(api.post('/invoices/42/validate', {})).rejects.toThrow('blocked');
    await expect(api.post('/users', {})).rejects.toThrow('blocked');
    await expect(api.delete('/invoices/42')).rejects.toThrow('blocked');
    await expect(api.patch('/products/42', {})).rejects.toThrow('blocked');
    await expect(api.put('/invoices/42', { statut: 1 })).rejects.toThrow('blocked');
    expect(isControlledWriteRoute('POST', '/proposals/8/line')).toBe(true);
    expect(isControlledWriteRoute('POST', '/proposals/8/lines')).toBe(false);
    expect(isControlledWriteRoute('POST', '/invoices/8/lines?x=1')).toBe(false);
    delete process.env.MCP_CONTROLLED_WRITE;
    await expect(api.post('/invoices', {})).rejects.toThrow('blocked');
  });

  it('requires a verified draft and rejects missing status or conflicting aliases', async () => {
    expect(isDraft({ status: '0' })).toBe(true);
    expect(isDraft({ statut: '0', status: 1 })).toBe(false);
    expect(isDraft({})).toBe(false);
    const { api, mock } = mockApi();
    mock.get.mockResolvedValue({ id: 8, statut: '1' });
    await expect(handleControlledWrite('add_invoice_line', line, api)).rejects.toThrow('confirmed draft');
    expect(mock.post).not.toHaveBeenCalled();
    mock.get.mockResolvedValue({ id: 8 });
    await expect(handleControlledWrite('add_proposal_line', line, api)).rejects.toThrow('confirmed draft');
    expect(mock.post).not.toHaveBeenCalled();
  });

  it('uses the single proposal line endpoint with explicit VAT and verified line ID', async () => {
    const { api, mock } = mockApi();
    mock.get.mockResolvedValueOnce({ id: 8, statut: '0' }).mockResolvedValueOnce({ id: 8, status: 0 }).mockResolvedValueOnce([{ id: 12 }]);
    mock.post.mockResolvedValue(12);
    const result = JSON.parse(await handleControlledWrite('add_proposal_line', line, api));
    expect(mock.post).toHaveBeenCalledWith('/proposals/8/line', expect.objectContaining({ tva_tx: 22, qty: 1, subprice: 100, price_base_type: 'HT' }));
    expect(result).toMatchObject({ applied: true, verified: true, id: 8, line_id: 12 });
  });

  it('rejects unauthorized fields and invalid values, before any REST request', async () => {
    const { api, mock } = mockApi();
    for (const args of [{ socid: 1, statut: 1 }, { socid: 1, user_author_id: 1 }, { socid: 1, lines: [] }, { socid: 1.5 }]) {
      await expect(handleControlledWrite('create_invoice', args, api)).rejects.toThrow();
    }
    await expect(handleControlledWrite('add_invoice_line', { ...line, qty: -1 }, api)).rejects.toThrow();
    await expect(handleControlledWrite('add_invoice_line', { ...line, tva_tx: 200 }, api)).rejects.toThrow();
    await expect(handleControlledWrite('update_product', { id: 1, stock_reel: 10 }, api)).rejects.toThrow();
    expect(mock.get).not.toHaveBeenCalled();
    expect(mock.post).not.toHaveBeenCalled();
  });

  it('creates only a standard draft; reports failed verification without repeating a POST', async () => {
    const { api, mock } = mockApi();
    mock.get.mockResolvedValueOnce({ id: 3 }).mockRejectedValueOnce(new Error('readback failure'));
    mock.post.mockResolvedValue(10);
    const result = JSON.parse(await handleControlledWrite('create_invoice', { socid: 3 }, api));
    expect(mock.post).toHaveBeenCalledWith('/invoices', expect.objectContaining({ socid: 3, type: 0, statut: 0 }));
    expect(mock.post).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ applied: true, id: 10, verified: false });
  });

  it('distinguishes an uncertain POST from a confirmed success and does not retry', async () => {
    const { api, mock } = mockApi();
    mock.get.mockResolvedValue({ id: 3 });
    mock.post.mockRejectedValue(new Error('transport failure'));
    await expect(handleControlledWrite('create_invoice', { socid: 3 }, api)).rejects.toThrow('Inspect Dolibarr before retrying');
    expect(mock.post).toHaveBeenCalledTimes(1);
  });
});
