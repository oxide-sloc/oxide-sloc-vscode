// Open a generated HTML report, either externally or in a webview panel.

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

/** Open an HTML report file according to the `oxideSloc.report.viewer` setting. */
export async function openReport(htmlPath: string): Promise<void> {
  const viewer = vscode.workspace
    .getConfiguration('oxideSloc')
    .get<string>('report.viewer', 'external');

  if (viewer === 'webview') {
    openInWebview(htmlPath);
  } else {
    await vscode.env.openExternal(vscode.Uri.file(htmlPath));
  }
}

function openInWebview(htmlPath: string): void {
  const panel = vscode.window.createWebviewPanel(
    'oxideSlocReport',
    'Oxide SLOC Report',
    vscode.ViewColumn.Active,
    {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.file(path.dirname(htmlPath))],
    },
  );
  // The oxide-sloc HTML report is fully self-contained (inline CSS/JS, data: images),
  // so we load its markup directly — but first inject a Content-Security-Policy so a
  // crafted file path/content reflected into the report can't load or exfiltrate to
  // anything external inside the webview.
  const html = fs.readFileSync(htmlPath, 'utf8');
  panel.webview.html = withCsp(html, panel.webview);
}

/**
 * Inject a restrictive CSP `<meta>` into the report markup. The report's own inline
 * styles and scripts (the charts) keep working via `'unsafe-inline'`, while
 * `default-src 'none'` + `connect-src 'none'` block any external fetch/script/frame,
 * so injected content can't phone home or pull a remote payload.
 */
function withCsp(html: string, webview: vscode.Webview): string {
  const csp = [
    "default-src 'none'",
    `img-src ${webview.cspSource} data:`,
    `style-src ${webview.cspSource} 'unsafe-inline'`,
    `font-src ${webview.cspSource} data:`,
    "script-src 'unsafe-inline'",
    "connect-src 'none'",
  ].join('; ');
  const meta = `<meta http-equiv="Content-Security-Policy" content="${csp}">`;
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (m) => `${m}\n  ${meta}`);
  }
  return `${meta}\n${html}`;
}
