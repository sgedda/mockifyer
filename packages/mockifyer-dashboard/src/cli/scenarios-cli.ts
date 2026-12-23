import fs from 'fs';
import path from 'path';
import chalk from 'chalk';
import type { Command } from 'commander';
import type { ScenarioExportBundle } from '../utils/scenario-bundle';
import { assertValidImportBundle } from '../utils/scenario-bundle';
import {
  assertSafeScenarioName,
  discoverScenarioSources,
  normalizeBundleForGit,
  writeScenarioBundleFile,
} from '../utils/scenario-sync';

export interface ScenarioCliAuthOptions {
  token?: string;
  user?: string;
  password?: string;
  /** Full Authorization header value (e.g. `Bearer …` or `Basic …`). */
  authorization?: string;
}

export interface ScenarioPullOptions extends ScenarioCliAuthOptions {
  from: string;
  out: string;
  scenario?: string;
  all?: boolean;
}

export interface ScenarioPushOptions extends ScenarioCliAuthOptions {
  from: string;
  to: string;
  scenario?: string;
  all?: boolean;
  replace?: boolean;
  noDateConfig?: boolean;
  noProxyConfig?: boolean;
}

function normalizeDashboardBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('Dashboard URL must not be empty');
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new Error(`Dashboard URL must start with http:// or https:// (got: ${raw})`);
  }
  return trimmed;
}

export function buildDashboardAuthHeaders(opts: ScenarioCliAuthOptions): Record<string, string> {
  if (opts.authorization?.trim()) {
    return { Authorization: opts.authorization.trim() };
  }
  if (opts.token?.trim()) {
    return { Authorization: `Bearer ${opts.token.trim()}` };
  }
  const user = opts.user?.trim() || process.env.MOCKIFYER_DASHBOARD_AUTH_USER?.trim();
  if (user) {
    const password =
      opts.password !== undefined
        ? opts.password
        : (process.env.MOCKIFYER_DASHBOARD_AUTH_PASSWORD ?? '');
    const encoded = Buffer.from(`${user}:${password}`, 'utf8').toString('base64');
    return { Authorization: `Basic ${encoded}` };
  }
  return {};
}

async function dashboardFetch(
  url: string,
  init: RequestInit & { auth?: ScenarioCliAuthOptions }
): Promise<{ status: number; bodyText: string; json: unknown }> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(init.headers as Record<string, string> | undefined),
    ...buildDashboardAuthHeaders(init.auth ?? {}),
  };

  let response: Response;
  try {
    response = await fetch(url, { ...init, headers });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Network error calling ${url}: ${message}`);
  }

  const bodyText = await response.text();
  let json: unknown = null;
  if (bodyText.trim()) {
    try {
      json = JSON.parse(bodyText);
    } catch {
      json = null;
    }
  }

  return { status: response.status, bodyText, json };
}

function formatHttpError(status: number, json: unknown, bodyText: string): string {
  if (json && typeof json === 'object') {
    const o = json as Record<string, unknown>;
    const error = typeof o.error === 'string' ? o.error : null;
    const details = typeof o.details === 'string' ? o.details : null;
    if (error && details) return `HTTP ${status}: ${error} — ${details}`;
    if (error) return `HTTP ${status}: ${error}`;
  }
  const snippet = bodyText.trim().slice(0, 200);
  return snippet ? `HTTP ${status}: ${snippet}` : `HTTP ${status}`;
}

async function listRemoteScenarios(
  baseUrl: string,
  auth: ScenarioCliAuthOptions
): Promise<string[]> {
  const url = `${baseUrl}/api/scenario-config`;
  const { status, json, bodyText } = await dashboardFetch(url, { method: 'GET', auth });
  if (status < 200 || status >= 300) {
    throw new Error(`Failed to list scenarios from ${url}: ${formatHttpError(status, json, bodyText)}`);
  }
  if (!json || typeof json !== 'object' || !Array.isArray((json as { scenarios?: unknown }).scenarios)) {
    throw new Error(`Unexpected response listing scenarios from ${url}`);
  }
  return ((json as { scenarios: unknown[] }).scenarios as unknown[])
    .filter((s): s is string => typeof s === 'string' && s.trim() !== '')
    .map((s) => s.trim())
    .sort((a, b) => a.localeCompare(b, 'en'));
}

async function exportRemoteScenario(
  baseUrl: string,
  scenario: string,
  auth: ScenarioCliAuthOptions
): Promise<ScenarioExportBundle> {
  const url = `${baseUrl}/api/scenario-config/export?scenario=${encodeURIComponent(scenario)}`;
  const { status, json, bodyText } = await dashboardFetch(url, { method: 'GET', auth });
  if (status < 200 || status >= 300) {
    throw new Error(`Failed to export "${scenario}": ${formatHttpError(status, json, bodyText)}`);
  }
  try {
    return assertValidImportBundle(json);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid export payload for "${scenario}": ${message}`);
  }
}

/**
 * Pull scenario bundle(s) from a running dashboard into git-friendly JSON files.
 */
export async function runScenariosPull(opts: ScenarioPullOptions): Promise<{ written: string[] }> {
  const baseUrl = normalizeDashboardBaseUrl(opts.from);
  const outDir = path.resolve(opts.out);
  const auth: ScenarioCliAuthOptions = opts;

  if (!opts.all && !opts.scenario?.trim()) {
    throw new Error('Specify --scenario <name> or --all');
  }
  if (opts.all && opts.scenario?.trim()) {
    throw new Error('Use either --scenario or --all, not both');
  }

  const names = opts.all
    ? (await listRemoteScenarios(baseUrl, auth)).map((name) =>
        assertSafeScenarioName(name, `${baseUrl}/api/scenario-config`)
      )
    : [assertSafeScenarioName(opts.scenario!.trim(), '--scenario')];

  if (names.length === 0) {
    throw new Error('No scenarios found on the dashboard to pull');
  }

  fs.mkdirSync(outDir, { recursive: true });
  const written: string[] = [];

  for (const name of names) {
    const bundle = await exportRemoteScenario(baseUrl, name, auth);
    const filePath = writeScenarioBundleFile(outDir, { ...bundle, sourceScenario: name }, name);
    written.push(filePath);
    console.log(chalk.green(`✓ pulled ${name} → ${filePath} (${bundle.mocks.length} mocks)`));
  }

  return { written };
}

/**
 * Push local scenario bundle files and/or scenario folders to a running dashboard.
 */
export async function runScenariosPush(opts: ScenarioPushOptions): Promise<{
  pushed: Array<{ name: string; mocksWritten: number }>;
}> {
  const baseUrl = normalizeDashboardBaseUrl(opts.to);
  const fromDir = path.resolve(opts.from);
  const auth: ScenarioCliAuthOptions = opts;

  if (!opts.all && !opts.scenario?.trim()) {
    throw new Error('Specify --scenario <name> or --all');
  }
  if (opts.all && opts.scenario?.trim()) {
    throw new Error('Use either --scenario or --all, not both');
  }

  if (!fs.existsSync(fromDir)) {
    throw new Error(`Source directory does not exist: ${fromDir}`);
  }

  const sources = discoverScenarioSources(fromDir, {
    scenario: opts.all ? undefined : opts.scenario?.trim(),
  });

  if (sources.length === 0) {
    throw new Error(`No scenario bundles or folders found under ${fromDir}`);
  }

  const pushed: Array<{ name: string; mocksWritten: number }> = [];

  for (const source of sources) {
    const body = {
      ...normalizeBundleForGit(source.bundle),
      targetScenario: source.name,
      replaceExistingMocks: opts.replace === true,
      applyDateConfig: opts.noDateConfig !== true && source.bundleHadDateKey,
      applyProxyConfig: opts.noProxyConfig !== true && source.bundleHadProxyKey,
      applyDomainPathRules: source.bundleHadDomainPathRulesKey,
    };

    const url = `${baseUrl}/api/scenario-config/import`;
    const { status, json, bodyText } = await dashboardFetch(url, {
      method: 'POST',
      auth,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (status < 200 || status >= 300) {
      throw new Error(`Failed to push "${source.name}": ${formatHttpError(status, json, bodyText)}`);
    }

    const mocksWritten =
      json && typeof json === 'object' && typeof (json as { mocksWritten?: unknown }).mocksWritten === 'number'
        ? (json as { mocksWritten: number }).mocksWritten
        : source.bundle.mocks.length;

    pushed.push({ name: source.name, mocksWritten });
    console.log(
      chalk.green(
        `✓ pushed ${source.name} (${mocksWritten} mock${mocksWritten === 1 ? '' : 's'}${opts.replace ? ', replace' : ', merge'})`
      )
    );
  }

  return { pushed };
}

function attachAuthOptions(cmd: Command): Command {
  return cmd
    .option('--token <token>', 'Bearer token for Authorization header')
    .option('--user <user>', 'Basic auth username (or MOCKIFYER_DASHBOARD_AUTH_USER)')
    .option('--password <password>', 'Basic auth password (or MOCKIFYER_DASHBOARD_AUTH_PASSWORD)')
    .option(
      '--authorization <value>',
      'Full Authorization header value (overrides --token / --user)'
    );
}

/**
 * Register `mockifyer-dashboard scenarios pull|push` on a commander program.
 */
export function registerScenariosCommands(program: Command): void {
  const scenarios = program
    .command('scenarios')
    .description('Sync scenario bundles between git and a running Mockifyer dashboard');

  attachAuthOptions(
    scenarios
      .command('pull')
      .description('Download scenario bundle JSON from the dashboard into a directory')
      .requiredOption('--from <url>', 'Dashboard base URL (e.g. http://localhost:3002)')
      .requiredOption('--out <dir>', 'Output directory for <scenario>.json files')
      .option('--scenario <name>', 'Pull a single scenario')
      .option('--all', 'Pull every scenario listed by the dashboard')
  ).action(async (options: ScenarioPullOptions) => {
    try {
      await runScenariosPull(options);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(chalk.red(`\n❌ scenarios pull failed: ${message}\n`));
      process.exitCode = 1;
    }
  });

  attachAuthOptions(
    scenarios
      .command('push')
      .description('Upload scenario bundles or folders from a directory to the dashboard')
      .requiredOption('--from <dir>', 'Directory of <scenario>.json bundles and/or scenario folders')
      .requiredOption('--to <url>', 'Dashboard base URL (e.g. http://localhost:3002)')
      .option('--scenario <name>', 'Push a single scenario')
      .option('--all', 'Push every discovered scenario under --from')
      .option('--replace', 'Replace existing mocks before import (default: merge)')
      .option('--no-date-config', 'Do not apply dateManipulation from the bundle')
      .option('--no-proxy-config', 'Do not apply proxyConfig from the bundle')
  ).action(async (options: ScenarioPushOptions) => {
    try {
      await runScenariosPush(options);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(chalk.red(`\n❌ scenarios push failed: ${message}\n`));
      process.exitCode = 1;
    }
  });
}
