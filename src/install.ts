// Download and install the oxide-sloc binary straight from its GitHub releases,
// so users don't have to install the tool by hand. Picks the asset for the
// current platform/arch, verifies its SHA-256, drops it in extension storage,
// and points `oxideSloc.binaryPath` at it.

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as https from 'https';
import * as crypto from 'crypto';
import { probeVersion } from './binary';

/** Default upstream repository the prebuilt binaries are published from. */
export const DEFAULT_REPO = 'oxide-sloc/oxide-sloc';

/** `owner/repo` to pull releases from, overridable for mirrors/air-gapped forks. */
export function releaseRepo(): string {
  const configured = vscode.workspace
    .getConfiguration('oxideSloc')
    .get<string>('releaseRepo', '')
    .trim();
  return configured || DEFAULT_REPO;
}

export interface PlatformAsset {
  /** Release asset filename for this platform (e.g. `oxide-sloc-linux-x86_64`). */
  asset: string;
  /** Local filename to install as (`oxide-sloc` or `oxide-sloc.exe`). */
  exe: string;
}

/**
 * Map a platform + architecture to the matching release asset. Mirrors the
 * raw binaries published by oxide-sloc's release workflow. Returns undefined
 * for combinations with no prebuilt binary (caller falls back to manual setup).
 */
export function assetForPlatform(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): PlatformAsset | undefined {
  const exe = platform === 'win32' ? 'oxide-sloc.exe' : 'oxide-sloc';
  switch (platform) {
    case 'linux':
      if (arch === 'x64') { return { asset: 'oxide-sloc-linux-x86_64', exe }; }
      if (arch === 'arm64') { return { asset: 'oxide-sloc-linux-arm64', exe }; }
      return undefined;
    case 'darwin':
      if (arch === 'x64') { return { asset: 'oxide-sloc-macos-x86_64', exe }; }
      if (arch === 'arm64') { return { asset: 'oxide-sloc-macos-arm64', exe }; }
      return undefined;
    case 'win32':
      if (arch === 'x64') { return { asset: 'oxide-sloc-windows-x86_64.exe', exe }; }
      return undefined;
    default:
      return undefined;
  }
}

/** SHA-256 of a buffer, lowercase hex. */
function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * Pull the expected hash for `asset` out of a `SHA256SUMS.txt` body. Lines look
 * like `<hex>  <name>` (optionally `*name` for binary mode). Match on basename
 * so a `./` or path prefix doesn't throw it off.
 */
export function expectedHash(sumsText: string, asset: string): string | undefined {
  for (const line of sumsText.split(/\r?\n/)) {
    const m = line.trim().match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/);
    if (m && path.basename(m[2].trim()) === asset) {
      return m[1].toLowerCase();
    }
  }
  return undefined;
}

interface HttpResult {
  status: number;
  body: Buffer;
}

/** HTTPS GET that follows redirects (GitHub release downloads 302 to a CDN). */
function httpsGet(url: string, headers: Record<string, string> = {}, redirects = 5): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { headers: { 'User-Agent': 'oxide-sloc-vscode', ...headers } },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location && redirects > 0) {
          res.resume(); // drain so the socket is freed
          const next = new URL(res.headers.location, url).toString();
          httpsGet(next, headers, redirects - 1).then(resolve, reject);
          return;
        }
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status, body: Buffer.concat(chunks) }));
      },
    );
    req.on('error', reject);
    req.setTimeout(60_000, () => req.destroy(new Error('request timed out')));
  });
}

/** Resolve the latest release tag via the GitHub API. */
async function latestTag(repo: string): Promise<string> {
  const res = await httpsGet(`https://api.github.com/repos/${repo}/releases/latest`, {
    Accept: 'application/vnd.github+json',
  });
  if (res.status !== 200) {
    throw new Error(`GitHub API returned HTTP ${res.status} for ${repo}`);
  }
  const json = JSON.parse(res.body.toString('utf8')) as { tag_name?: string };
  if (!json.tag_name) {
    throw new Error('could not read the latest release tag');
  }
  return json.tag_name;
}

/**
 * Download the latest oxide-sloc binary for this platform, verify it, install
 * it into the extension's global storage, and set `oxideSloc.binaryPath` to it.
 * Returns the installed path, or undefined if it couldn't be installed.
 */
export async function installBinary(context: vscode.ExtensionContext): Promise<string | undefined> {
  const repo = releaseRepo();
  const target = assetForPlatform();
  if (!target) {
    void vscode.window
      .showErrorMessage(
        `Oxide SLOC: no prebuilt binary for ${process.platform}/${process.arch}. Build it from source instead.`,
        'Open Instructions',
      )
      .then((c) => c === 'Open Instructions' && vscode.env.openExternal(vscode.Uri.parse(`https://github.com/${repo}`)));
    return undefined;
  }

  return vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: 'Oxide SLOC', cancellable: false },
    async (progress): Promise<string | undefined> => {
      try {
        progress.report({ message: 'Resolving the latest release…' });
        const tag = await latestTag(repo);
        const base = `https://github.com/${repo}/releases/download/${tag}`;

        progress.report({ message: `Downloading ${target.asset} (${tag})…` });
        const bin = await httpsGet(`${base}/${target.asset}`);
        if (bin.status !== 200) {
          throw new Error(`download failed (HTTP ${bin.status})`);
        }

        // Verify against the release checksum manifest when it's available.
        progress.report({ message: 'Verifying checksum…' });
        const sums = await httpsGet(`${base}/SHA256SUMS.txt`);
        if (sums.status === 200) {
          const want = expectedHash(sums.body.toString('utf8'), target.asset);
          const got = sha256(bin.body);
          if (want && want !== got) {
            throw new Error(`checksum mismatch for ${target.asset} — aborting`);
          }
        }

        const dir = path.join(context.globalStorageUri.fsPath, 'bin');
        fs.mkdirSync(dir, { recursive: true });
        const dest = path.join(dir, target.exe);
        fs.writeFileSync(dest, bin.body, { mode: 0o755 });
        if (process.platform !== 'win32') {
          fs.chmodSync(dest, 0o755);
        }

        const version = probeVersion(dest);
        if (!version) {
          throw new Error('the downloaded binary did not run');
        }

        await vscode.workspace
          .getConfiguration('oxideSloc')
          .update('binaryPath', dest, vscode.ConfigurationTarget.Global);

        void vscode.window.showInformationMessage(`Oxide SLOC: installed oxide-sloc ${version}.`);
        return dest;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        void vscode.window
          .showErrorMessage(
            `Oxide SLOC: install failed — ${msg}.`,
            'Open Instructions',
          )
          .then((c) => c === 'Open Instructions' && vscode.env.openExternal(vscode.Uri.parse(`https://github.com/${repo}`)));
        return undefined;
      }
    },
  );
}
