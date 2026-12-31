import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

/**
 * Standalone, zero-dependency Model Context Protocol (MCP) server for Blood.
 * Speaks JSON-RPC 2.0 over stdio (newline-delimited messages per MCP stdio spec).
 */

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const PROTOCOL_VERSION = '2024-11-05';

function resolveBloodBin(): string {
  const fromEnv = process.env.BLOOD_BIN?.trim();
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;

  const exeName = process.platform === 'win32' ? 'blood.exe' : 'blood';
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, exeName);
    if (fs.existsSync(candidate)) return candidate;
  }

  const defaultInstall = path.join(os.homedir(), '.blood', 'bin', exeName);
  if (fs.existsSync(defaultInstall)) return defaultInstall;

  return exeName;
}

function runBlood(args: string[], cwd?: string): Promise<string> {
  const bin = resolveBloodBin();
  return new Promise((resolve) => {
    execFile(
      bin,
      args,
      { cwd: cwd || process.cwd(), maxBuffer: 25 * 1024 * 1024 },
      (err, stdout, stderr) => {
        const out = (stdout ?? '').trim();
        const errText = (stderr ?? '').trim();
        if (err && !out) {
          resolve(JSON.stringify({ ok: false, error: errText || err.message }));
          return;
        }
        resolve(out || errText);
      },
    );
  });
}

const TOOLS = [
  {
    name: 'blood_check',
    description: 'Typecheck and ownership-check a Blood package (`blood check --json --all-errors`).',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string', description: 'Path to the Blood package root (containing package.blood).' },
      },
    },
  },
  {
    name: 'blood_lint',
    description: 'Run soundness, style, and dead-code lints on a Blood package (`blood lint --json`).',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string', description: 'Path to the Blood package root.' },
      },
    },
  },
  {
    name: 'blood_test',
    description: 'List or run tests in a Blood package (`blood test --json`).',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string', description: 'Path to the Blood package root.' },
        list: { type: 'boolean', description: 'If true, only list tests without executing.' },
        filter: { type: 'string', description: 'Optional test name substring filter (`-k`).' },
      },
    },
  },
  {
    name: 'blood_guide',
    description: 'Read Blood offline compiler docs (`overview`, `std`, `language`, `ownership`, `effects`, `packages`, `concurrency`, `testing`, `perf`, `ffi`, `style`, `naming`, `traps`, `upgrading`, or `list`).',
    inputSchema: {
      type: 'object',
      properties: {
        topic: { type: 'string', description: 'Guide topic name (default: overview).' },
      },
    },
  },
  {
    name: 'blood_map',
    description: 'Inspect Blood workspace or stdlib symbols, signatures, and outline (`blood map --outline --sig --json`).',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string', description: 'Path to the Blood package root.' },
        pattern: { type: 'string', description: 'Optional glob pattern, e.g. `std.sys.*`.' },
      },
    },
  },
  {
    name: 'blood_show',
    description: 'Show full Blood definitions including service operations, struct fields, and enum variants (`blood show --json`).',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string', description: 'Path to the Blood package root.' },
        symbols: {
          type: 'array',
          items: { type: 'string' },
          description: 'Symbol names, e.g. `["std.sys.Stdio", "std.sys.IoKind"]`.',
        },
      },
      required: ['symbols'],
    },
  },
  {
    name: 'blood_pkg_search',
    description: 'Search Blood\'s built-in offline catalog of 128 first-party packages (`blood pkg search --json`).',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional search keyword (omit to list all).' },
      },
    },
  },
];

function send(message: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

async function handleRequest(req: JsonRpcRequest): Promise<void> {
  if (req.id === undefined || req.id === null) {
    // Notification (e.g., notifications/initialized)
    return;
  }

  try {
    if (req.method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id: req.id,
        result: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: 'blood-toolkit-mcp', version: '0.7.0' },
        },
      });
      return;
    }

    if (req.method === 'ping') {
      send({ jsonrpc: '2.0', id: req.id, result: {} });
      return;
    }

    if (req.method === 'tools/list') {
      send({ jsonrpc: '2.0', id: req.id, result: { tools: TOOLS } });
      return;
    }

    if (req.method === 'tools/call') {
      const name = String(req.params?.name ?? '');
      const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
      const cwd = typeof args.cwd === 'string' && args.cwd.trim() ? args.cwd.trim() : process.cwd();
      let text = '';

      switch (name) {
        case 'blood_check':
          text = await runBlood(['check', '--json', '--all-errors'], cwd);
          break;
        case 'blood_lint':
          text = await runBlood(['lint', '--json'], cwd);
          break;
        case 'blood_test': {
          const cmd = ['test', '--json'];
          if (args.list) cmd.push('--list');
          if (typeof args.filter === 'string' && args.filter.trim()) {
            cmd.push('-k', args.filter.trim());
          }
          text = await runBlood(cmd, cwd);
          break;
        }
        case 'blood_guide': {
          const topic = typeof args.topic === 'string' && args.topic.trim() ? args.topic.trim() : 'overview';
          text = await runBlood(['guide', topic, '--json'], cwd);
          break;
        }
        case 'blood_map': {
          const cmd = ['map', '--outline', '--sig', '--json'];
          if (typeof args.pattern === 'string' && args.pattern.trim()) {
            cmd.push(args.pattern.trim());
          }
          text = await runBlood(cmd, cwd);
          break;
        }
        case 'blood_show': {
          const syms = Array.isArray(args.symbols) ? args.symbols.map(String).filter(Boolean) : [];
          if (syms.length === 0) {
            text = JSON.stringify({ ok: false, error: 'symbols array must be non-empty' });
          } else {
            text = await runBlood(['show', '--json', ...syms], cwd);
          }
          break;
        }
        case 'blood_pkg_search': {
          const cmd = ['pkg', 'search', '--json'];
          if (typeof args.query === 'string' && args.query.trim()) {
            cmd.push(args.query.trim());
          }
          text = await runBlood(cmd, cwd);
          break;
        }
        default:
          send({
            jsonrpc: '2.0',
            id: req.id,
            error: { code: -32601, message: `Unknown tool: ${name}` },
          });
          return;
      }

      send({
        jsonrpc: '2.0',
        id: req.id,
        result: { content: [{ type: 'text', text }] },
      });
      return;
    }

    send({
      jsonrpc: '2.0',
      id: req.id,
      error: { code: -32601, message: `Method not found: ${req.method}` },
    });
  } catch (err) {
    send({
      jsonrpc: '2.0',
      id: req.id,
      error: {
        code: -32603,
        message: err instanceof Error ? err.message : String(err),
      },
    });
  }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
  buffer += chunk;
  while (true) {
    const nl = buffer.indexOf('\n');
    if (nl === -1) break;
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    if (!line) continue;
    try {
      const req = JSON.parse(line) as JsonRpcRequest;
      void handleRequest(req);
    } catch {
      send({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      });
    }
  }
});
