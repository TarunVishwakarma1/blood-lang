import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { findBloodRoot, resolveBloodBinary, runBlood } from '../bloodCli.js';

interface MapDefItem {
  name: string;
  file?: string;
  module?: string;
  kind?: string;
  visibility?: string;
  sig?: string;
  exprs?: number;
  cc?: number;
  callers?: number;
  callees?: number;
  wrapper?: boolean;
}

interface MapModuleItem {
  name: string;
  defs?: number;
  pub?: number;
  exprs?: number;
  wrappers?: number;
  max_cc?: number;
  max_cc_name?: string;
}

interface MetricBucket {
  metric: string;
  defs?: MapDefItem[];
  modules?: MapModuleItem[];
}

interface MapReportJson {
  outline?: MapDefItem[];
  hotspots?: MetricBucket[];
  smells?: MetricBucket[];
}

const HOTSPOT_LABELS: Record<string, string> = {
  callers: 'Most Called',
  cc: 'Highest Complexity (cc)',
  exprs: 'Largest Functions (exprs)',
};

const SMELL_LABELS: Record<string, string> = {
  shallow: 'Shallow Modules',
  wrapper_ratio: 'High Wrapper Ratio',
  zero_prod_callers: 'No Production Callers',
  one_caller_wrappers: 'One-Caller Wrappers',
};

function findDefLine(absFile: string, fullName: string): number {
  const short = fullName.split('.').pop() ?? fullName;
  try {
    const lines = fs.readFileSync(absFile, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (new RegExp(`^\\s*(?:pub\\s+|priv\\s+)?(?:fn|struct|enum|trait|service|type)\\s+(?:[A-Z][a-zA-Z0-9_]*\\.)?${short}\\b`).test(lines[i])) {
        return i;
      }
    }
  } catch {
    // ignore
  }
  return 0;
}

function formatHotspotMetric(metric: string, d: MapDefItem): string {
  if (metric === 'callers') return `${d.callers ?? 0} caller${d.callers === 1 ? '' : 's'}`;
  if (metric === 'cc') return `cc ${d.cc ?? 1}`;
  if (metric === 'exprs') return `${d.exprs ?? 0} exprs`;
  return `cc ${d.cc ?? 1}`;
}

class TreeNode extends vscode.TreeItem {
  public readonly children: TreeNode[];

  constructor(
    label: string,
    description: string,
    tooltip: string,
    iconId: string,
    children: TreeNode[] = [],
    collapsible = children.length > 0
      ? vscode.TreeItemCollapsibleState.Expanded
      : vscode.TreeItemCollapsibleState.None,
    absFile?: string,
    line = 0,
  ) {
    super(label, collapsible);
    this.description = description;
    this.tooltip = tooltip;
    this.iconPath = new vscode.ThemeIcon(iconId);
    this.children = children;
    if (absFile) {
      this.command = {
        command: 'vscode.open',
        title: 'Open file',
        arguments: [
          vscode.Uri.file(absFile),
          { selection: new vscode.Range(line, 0, line, 0) },
        ],
      };
    }
  }
}

export class BloodHotspotsProvider implements vscode.TreeDataProvider<TreeNode>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<TreeNode | undefined>();
  public readonly onDidChangeTreeData = this.emitter.event;
  private roots: TreeNode[] = [];

  public async refresh(hintPath?: string): Promise<void> {
    const binary = resolveBloodBinary();
    const active = hintPath ?? vscode.window.activeTextEditor?.document.uri.fsPath;
    const root =
      (active ? findBloodRoot(active) : undefined) ??
      vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!binary || !root) {
      this.roots = [
        new TreeNode('Open a Blood package', '', 'No package.blood found', 'info'),
      ];
      this.emitter.fire(undefined);
      return;
    }

    const res = await runBlood(binary, ['map', '--outline', '--hotspots', '--smells', '--json'], root);
    if (!res.stdout.trim()) return;

    try {
      const parsed = JSON.parse(res.stdout) as MapReportJson;
      const nextRoots: TreeNode[] = [];

      // 1. Outline
      const outlineChildren = (parsed.outline ?? []).map((o) => {
        const abs = o.file ? path.join(root, o.file) : undefined;
        const line = abs ? findDefLine(abs, o.name) : 0;
        const desc = `cc ${o.cc ?? 1} · ${o.callers ?? 0} in / ${o.callees ?? 0} out`;
        const tip = `${o.sig ?? o.name}\n${o.file ?? '?'} (${o.exprs ?? 0} exprs)`;
        return new TreeNode(
          o.name,
          desc,
          tip,
          o.kind === 'fn' ? 'symbol-function' : 'symbol-struct',
          [],
          vscode.TreeItemCollapsibleState.None,
          abs,
          line,
        );
      });
      if (outlineChildren.length > 0) {
        nextRoots.push(
          new TreeNode(
            'Outline',
            `${outlineChildren.length}`,
            'All symbols discovered by `blood map --outline`',
            'list-tree',
            outlineChildren,
            vscode.TreeItemCollapsibleState.Expanded,
          ),
        );
      }

      // 2. Hotspots (grouped by metric: callers, cc, exprs)
      const hotspotGroups: TreeNode[] = [];
      for (const bucket of parsed.hotspots ?? []) {
        const defs = bucket.defs ?? [];
        if (defs.length === 0) continue;
        const items = defs.slice(0, 5).map((d) => {
          const abs = d.file ? path.join(root, d.file) : undefined;
          const line = abs ? findDefLine(abs, d.name) : 0;
          return new TreeNode(
            d.name,
            formatHotspotMetric(bucket.metric, d),
            `${d.sig ?? d.name}\n${d.file ?? '?'} · ${d.exprs ?? 0} exprs · cc ${d.cc ?? 1}`,
            'flame',
            [],
            vscode.TreeItemCollapsibleState.None,
            abs,
            line,
          );
        });
        hotspotGroups.push(
          new TreeNode(
            HOTSPOT_LABELS[bucket.metric] ?? bucket.metric,
            `${defs.length}`,
            `Hotspot metric: ${bucket.metric}`,
            'flame',
            items,
            vscode.TreeItemCollapsibleState.Collapsed,
          ),
        );
      }
      if (hotspotGroups.length > 0) {
        nextRoots.push(
          new TreeNode(
            'Hotspots',
            `${hotspotGroups.length} metrics`,
            'Top functions ranked by callers, complexity (cc), and size (exprs)',
            'flame',
            hotspotGroups,
            vscode.TreeItemCollapsibleState.Collapsed,
          ),
        );
      }

      // 3. Smells (grouped by metric; skip empty groups)
      const smellGroups: TreeNode[] = [];
      for (const bucket of parsed.smells ?? []) {
        const items: TreeNode[] = [];

        for (const d of bucket.defs ?? []) {
          // Skip `main` in zero_prod_callers since it's the entry point
          if (bucket.metric === 'zero_prod_callers' && d.name.endsWith('.main')) continue;
          const abs = d.file ? path.join(root, d.file) : undefined;
          const line = abs ? findDefLine(abs, d.name) : 0;
          items.push(
            new TreeNode(
              d.name,
              `${d.exprs ?? 0} exprs · ${d.callers ?? 0} caller${d.callers === 1 ? '' : 's'}`,
              `${d.sig ?? d.name}\n${d.file ?? '?'}`,
              'warning',
              [],
              vscode.TreeItemCollapsibleState.None,
              abs,
              line,
            ),
          );
        }

        for (const mod of bucket.modules ?? []) {
          const total = mod.defs ?? 0;
          const wrappers = mod.wrappers ?? 0;
          items.push(
            new TreeNode(
              mod.name === '.' ? '(root package)' : mod.name,
              `${wrappers}/${total} wrappers`,
              `${wrappers} of ${total} defs are small wrappers (max cc ${mod.max_cc ?? 1} in ${mod.max_cc_name ?? '?'})`,
              'warning',
            ),
          );
        }

        if (items.length === 0) continue;
        smellGroups.push(
          new TreeNode(
            SMELL_LABELS[bucket.metric] ?? bucket.metric,
            `${items.length}`,
            `Code smell metric: ${bucket.metric}`,
            'warning',
            items,
            vscode.TreeItemCollapsibleState.Collapsed,
          ),
        );
      }
      if (smellGroups.length > 0) {
        nextRoots.push(
          new TreeNode(
            'Smells',
            `${smellGroups.length} checks`,
            'Structural advice reported by `blood map --smells`',
            'warning',
            smellGroups,
            vscode.TreeItemCollapsibleState.Collapsed,
          ),
        );
      }

      this.roots = nextRoots;
      this.emitter.fire(undefined);
    } catch {
      // ignore parse errors
    }
  }

  public getTreeItem(element: TreeNode): vscode.TreeItem {
    return element;
  }

  public getChildren(element?: TreeNode): TreeNode[] {
    if (!element) return this.roots;
    return element.children;
  }

  public dispose(): void {
    this.emitter.dispose();
  }
}
