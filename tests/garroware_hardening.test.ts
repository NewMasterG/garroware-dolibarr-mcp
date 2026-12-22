import { afterEach, describe, expect, it } from 'vitest';
import { checkArguments, exposeTools, isToolEnabled, type ToolDefinition } from '../src/security/guard.js';
import { DolibarrAPI } from '../src/api.js';

const saved = { ...process.env };
afterEach(() => { process.env = { ...saved }; });

const tool: ToolDefinition = {
  name: 'list_invoices',
  inputSchema: { type: 'object', properties: {
    status: { type: 'string', enum: ['draft', 'unpaid', 'paid', 'cancelled'] },
    limit: { type: 'number' },
    sqlfilters: { type: 'string' },
  } },
};

describe('GarroWare fail-closed read-only deployment', () => {
  it('requires an allowlist and filters both advertised and callable tools', () => {
    process.env.GARROWARE_REQUIRE_ALLOWLIST = '1';
    delete process.env.MCP_ALLOWED_TOOLS;
    expect(isToolEnabled('list_invoices')).toBe(false);
    process.env.MCP_ALLOWED_TOOLS = 'list_invoices,get_invoice';
    process.env.MCP_READ_ONLY = '1';
    expect(isToolEnabled('list_invoices')).toBe(true);
    expect(isToolEnabled('delete_invoice')).toBe(false);
    expect(exposeTools([tool, { ...tool, name: 'delete_invoice' }]).map(t => t.name)).toEqual(['list_invoices']);
    process.env.MCP_ALLOWED_TOOLS = '';
    expect(isToolEnabled('list_invoices')).toBe(false);
  });

  it('checks required arguments, unknown fields, wrong types and enum values', () => {
    process.env.MCP_STRICT_ARGS = '1';
    const required: ToolDefinition = {
      name: 'get_invoice', inputSchema: { type: 'object', properties: { id: { type: 'number' } }, required: ['id'] },
    };
    expect('error' in checkArguments(required, {})).toBe(true);
    expect('error' in checkArguments(required, { id: 1, hidden: true })).toBe(true);
    expect('error' in checkArguments(tool, { status: 1 })).toBe(true);
    expect('error' in checkArguments(tool, { status: 'invalid' })).toBe(true);
    expect(checkArguments(tool, { status: 'unpaid', limit: 12 })).toEqual({ args: { status: 'unpaid', limit: 12 } });
  });

  it('removes unsafe SQL filters from the tool schema and from execution', () => {
    process.env.MCP_SAFE_FILTERS_ONLY = '1';
    process.env.MCP_ALLOWED_TOOLS = 'list_invoices';
    process.env.MCP_STRICT_ARGS = '1';
    const advertised = exposeTools([tool])[0];
    expect(advertised.inputSchema.properties).not.toHaveProperty('sqlfilters');
    expect('error' in checkArguments(tool, { sqlfilters: "(1:=:1)" })).toBe(true);
  });

  it('blocks POST, PUT, PATCH and DELETE before any network request in read-only mode', async () => {
    process.env.MCP_READ_ONLY = '1';
    const api = new DolibarrAPI('https://example.test/api/index.php', 'dummy-key');
    await expect(api.post('/invoices', {})).rejects.toThrow('MCP_READ_ONLY');
    await expect(api.put('/invoices/1', {})).rejects.toThrow('MCP_READ_ONLY');
    await expect(api.patch('/invoices/1', {})).rejects.toThrow('MCP_READ_ONLY');
    await expect(api.delete('/invoices/1')).rejects.toThrow('MCP_READ_ONLY');
  });
});
