import { controlledWriteEnabled, garrowareProfile } from './profile.js';
import { catalog, type Operation } from './catalog.js';

const names = ['list_operations', 'get_operation', 'read_operation', 'prepare_operation', 'execute_operation'];
export const isOperationTool = (name: string) => names.includes(name);
export function operationToolAllowed(name: string) {
  if (
    !isOperationTool(name) ||
    process.env.MCP_ALLOW_NO_AUTH === '1' ||
    !garrowareProfile() ||
    process.env.GARROWARE_FULL_OPERATIONS !== '1' ||
    process.env.MCP_STRICT_ARGS !== '1' ||
    process.env.MCP_SAFE_FILTERS_ONLY !== '1'
  )
    return false;
  const write = name === 'prepare_operation' || name === 'execute_operation';
  if (write && !controlledWriteEnabled()) return false;
  return enabledOperations().some(
    (op) => name === 'list_operations' || name === 'get_operation' || op.write === write,
  );
}
export function enabledOperations() {
  const keys = new Set((process.env.MCP_ALLOWED_OPERATIONS ?? '').split(',').map((s) => s.trim()));
  const write = controlledWriteEnabled();
  const disabled = (process.env.MCP_DISABLED_TOOLS ?? '').split(',').map(p => p.trim()).filter(Boolean);
  return [...catalog.values()].filter((op) => {
    if (!keys.has(op.key) || (op.write && !write)) return false;
    const [module, action] = op.key.split('.');
    const aliases = [op.key, action + '_' + module, action + '_' + module.replace(/s$/, '')];
    return !disabled.some(pattern => aliases.some(alias =>
      pattern.endsWith('*') ? alias.startsWith(pattern.slice(0, -1)) : alias === pattern
    ));
  });
}

export function permitted(op: Operation) {
  return enabledOperations().includes(op);
}
