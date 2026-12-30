import * as path from 'node:path';
import * as vscode from 'vscode';
import { findBloodRoot, resolveBloodBinary, runBlood } from '../bloodCli.js';

interface MapOutlineItem {
  name: string;
  file?: string;
  kind?: string;
  cc?: number;
  callers?: number;
  callees?: number;
  exprs?: number;
}

interface MapReportJson {
  outline?: MapOutlineItem[];
  hotspots?: Array<{ name?: string; file?: string; reason?: string; cc?: number; exprs?: number }>;
  smells?: Array<{ name?: string; file?: string; kind?: string; message?: string }>;
}

class HotspotTreeItem extends vscode.TreeItem {
  constructor(
    label: string,
    description: string,
    tooltip: string,
    absFile?: string,
    iconId = 'symbol-function',
  ) {
    super(label, vscode.TreeItemCollapsibleState.None);
    this.description = description;
    this.tooltip = tooltip;
    this.iconPath = new vscode.ThemeIcon(iconId);
    if (absFile) {
      this.command = {
        command: 'vscode.open',
        title: 'Open file',
        arguments: [vscode.Uri.file(absFile)],
      };
    }
  }
}

export class BloodHotspotsProvider implements vscode.TreeDataProvider<vscode.TreeItem>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<vscode.TreeItem | undefined>();
  public readonly onDidChangeTreeData = this.emitter.event;
  private items: vscode.TreeItem[] = [];

  public async refresh(hintPath?: string): Promise<void> {
    const binary = resolveBloodBinary();
    const active = hintPath ?? vscode.window.activeTextEditor?.document.uri.fsPath;
    const root =
      (active ? findBloodRoot(active) : undefined) ??
      vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!binary || !root) {
      this.items = [new HotspotTreeItem('Open a Blood package', '', 'No package.blood found', undefined, 'info')];
      this.emitter.fire(undefined);
      return;
    }

    const res = await runBlood(binary, ['map', '--outline', '--hotspots', '--smells', '--json'], root);
    if (!res.stdout.trim()) return;

    try {
      const parsed = JSON.parse(res.stdout) as MapReportJson;
      const next: vscode.TreeItem[] = [];

      for (const s of parsed.smells ?? []) {
        const abs = s.file ? path.join(root, s.file) : undefined;
        next.push(
          new HotspotTreeItem(
            s.name ?? s.kind ?? 'smell',
            s.kind ?? 'smell',
            s.message ?? 'Code smell reported by `blood map --smells`',
            abs,
            'warning',
          ),
        );
      }

      for (const h of parsed.hotspots ?? []) {
        const abs = h.file ? path.join(root, h.file) : undefined;
        next.push(
          new HotspotTreeItem(
            h.name ?? 'hotspot',
            `cc ${h.cc ?? '?'}`,
            h.reason ?? 'Complexity hotspot',
            abs,
            'flame',
          ),
        );
      }

      for (const o of parsed.outline ?? []) {
        const abs = o.file ? path.join(root, o.file) : undefined;
        next.push(
          new HotspotTreeItem(
            o.name,
            `cc ${o.cc ?? 1} · ${o.callers ?? 0} in / ${o.callees ?? 0} out`,
            `${o.kind ?? 'fn'} in ${o.file ?? '?'} (${o.exprs ?? 0} exprs)`,
            abs,
            o.kind === 'fn' ? 'symbol-function' : 'symbol-struct',
          ),
        );
      }

      this.items = next;
      this.emitter.fire(undefined);
    } catch {
      // ignore parse errors
    }
  }

  public getTreeItem(element: vscode.TreeItem): vscode.TreeItem {
    return element;
  }

  public getChildren(): vscode.TreeItem[] {
    return this.items;
  }

  public dispose(): void {
    this.emitter.dispose();
  }
}
