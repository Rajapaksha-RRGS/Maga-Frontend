/**
 * Performance & Load Testing Suite for Report Module (/api/reports/*)
 *
 * Usage:
 *   npx tsx scripts/perf_test_reports.ts
 *   npx tsx scripts/perf_test_reports.ts --base-url=http://localhost:5000 --project=M00000521 --iterations=5 --concurrency=10
 */
import 'dotenv/config';
import jwt from 'jsonwebtoken';
import { performance } from 'perf_hooks';

interface EndpointCase {
  name: string;
  path: string;
  query: Record<string, string>;
}

interface RunResult {
  status: number;
  durationMs: number;
  bytes: number;
  ok: boolean;
  error?: string;
}

const args = process.argv.slice(2);
const getArg = (prefix: string, fallback: string): string => {
  const found = args.find((a) => a.startsWith(`${prefix}=`));
  return found ? found.slice(prefix.length + 1) : fallback;
};

const BASE_URL = getArg('--base-url', 'http://localhost:5000');
const PROJECT_CODE = getArg('--project', 'M00000521');
const DATE_FROM = getArg('--from', '2026-07-01');
const DATE_TO = getArg('--to', '2026-07-31');
const STATUS_FILTER = getArg('--status', 'submitted');
const ITERATIONS = Number(getArg('--iterations', '5'));
const CONCURRENCY = Number(getArg('--concurrency', '10'));

function createAuthToken(): string {
  const secret = process.env.JWT_SECRET || 'supersecret';
  return jwt.sign(
    {
      userId: 'perf-test-runner',
      tenantId: 'GLOBAL',
      role: 'super_admin',
    },
    secret,
    { expiresIn: '1h' }
  );
}

function buildEndpoints(projectId: string, dateFrom: string, dateTo: string, status: string): EndpointCase[] {
  const common = { tenantId: projectId, projectId, dateFrom, dateTo, status };
  return [
    { name: 'hub-stats', path: '/api/reports/hub-stats', query: { tenantId: projectId, projectId } },
    { name: 'filter-options', path: '/api/reports/filter-options', query: { tenantId: projectId, projectId } },
    { name: 'summary', path: '/api/reports/summary', query: common },
    { name: 'day-ot-summary', path: '/api/reports/day-ot-summary', query: common },
    { name: 'bp-bill', path: '/api/reports/bp-bill', query: common },
    { name: 'erp-upload', path: '/api/reports/erp-upload', query: common },
    { name: 'running-chart', path: '/api/reports/running-chart', query: common },
    { name: 'equipment-running-chart', path: '/api/reports/equipment-running-chart', query: common },
    { name: 'equipment-summary', path: '/api/reports/equipment-summary', query: common },
    { name: 'equipment-erp-upload', path: '/api/reports/equipment-erp-upload', query: common },
    { name: 'operator-erp-upload', path: '/api/reports/operator-erp-upload', query: common },
    { name: 'subcontractor-deduction', path: '/api/reports/subcontractor-deduction', query: common },
    { name: 'time-card', path: '/api/reports/time-card', query: common },
  ];
}

async function hitEndpoint(url: string, token: string): Promise<RunResult> {
  const start = performance.now();
  try {
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    });
    const text = await res.text();
    const durationMs = performance.now() - start;
    return {
      status: res.status,
      durationMs,
      bytes: Buffer.byteLength(text, 'utf8'),
      ok: res.ok,
      error: res.ok ? undefined : text.slice(0, 120),
    };
  } catch (err: any) {
    return {
      status: 0,
      durationMs: performance.now() - start,
      bytes: 0,
      ok: false,
      error: err?.message || String(err),
    };
  }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(idx, sorted.length - 1))];
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function pad(str: string, len: number): string {
  return str.length >= len ? str.slice(0, len) : str + ' '.repeat(len - str.length);
}

async function runSequentialBenchmark(endpoints: EndpointCase[], token: string) {
  console.log(`\n=== 1. Sequential Benchmark (1 Cold + ${ITERATIONS} Warm runs per endpoint) ===`);
  console.log(
    `${pad('Endpoint', 26)} | ${pad('Status', 6)} | ${pad('Cold(ms)', 9)} | ${pad('Avg(ms)', 8)} | ${pad('P50(ms)', 8)} | ${pad('P95(ms)', 8)} | ${pad('Max(ms)', 8)} | ${pad('Payload', 9)}`
  );
  console.log('-'.repeat(102));

  const resultsSummary: Array<{
    name: string;
    avg: number;
    p95: number;
    cold: number;
    bytes: number;
    ok: boolean;
    url: string;
  }> = [];

  for (const ep of endpoints) {
    const qs = new URLSearchParams(ep.query).toString();
    const url = `${BASE_URL}${ep.path}?${qs}`;

    const cold = await hitEndpoint(url, token);
    const warmRuns: RunResult[] = [];
    for (let i = 0; i < ITERATIONS; i++) {
      warmRuns.push(await hitEndpoint(url, token));
    }

    const times = warmRuns.map((r) => r.durationMs).sort((a, b) => a - b);
    const avg = times.reduce((s, v) => s + v, 0) / times.length;
    const p50 = percentile(times, 50);
    const p95 = percentile(times, 95);
    const max = times[times.length - 1] ?? 0;
    const allOk = cold.ok && warmRuns.every((r) => r.ok);
    const statusStr = allOk ? `${cold.status}` : `${cold.status}/ERR`;

    console.log(
      `${pad(ep.name, 26)} | ${pad(statusStr, 6)} | ${pad(cold.durationMs.toFixed(1), 9)} | ${pad(avg.toFixed(1), 8)} | ${pad(p50.toFixed(1), 8)} | ${pad(p95.toFixed(1), 8)} | ${pad(max.toFixed(1), 8)} | ${pad(formatBytes(cold.bytes), 9)}`
    );

    if (!allOk) {
      const errSample = cold.error || warmRuns.find((r) => !r.ok)?.error;
      console.log(`   -> Error: ${errSample}`);
    }

    resultsSummary.push({
      name: ep.name,
      avg,
      p95,
      cold: cold.durationMs,
      bytes: cold.bytes,
      ok: allOk,
      url,
    });
  }

  return resultsSummary;
}

async function runConcurrencyTest(
  targets: Array<{ name: string; url: string }>,
  token: string,
  concurrency: number
) {
  console.log(`\n=== 2. Concurrency Stress Test (${concurrency} parallel requests per endpoint) ===`);
  console.log(
    `${pad('Endpoint', 26)} | ${pad('OK/Tot', 7)} | ${pad('Wall(ms)', 9)} | ${pad('RPS', 7)} | ${pad('Avg(ms)', 8)} | ${pad('P95(ms)', 8)} | ${pad('Max(ms)', 8)}`
  );
  console.log('-'.repeat(90));

  for (const t of targets) {
    const wallStart = performance.now();
    const runs = await Promise.all(
      Array.from({ length: concurrency }, () => hitEndpoint(t.url, token))
    );
    const wallMs = performance.now() - wallStart;
    const okCount = runs.filter((r) => r.ok).length;
    const times = runs.map((r) => r.durationMs).sort((a, b) => a - b);
    const avg = times.reduce((s, v) => s + v, 0) / times.length;
    const p95 = percentile(times, 95);
    const max = times[times.length - 1] ?? 0;
    const rps = (concurrency / (wallMs / 1000)).toFixed(2);

    console.log(
      `${pad(t.name, 26)} | ${pad(`${okCount}/${concurrency}`, 7)} | ${pad(wallMs.toFixed(1), 9)} | ${pad(rps, 7)} | ${pad(avg.toFixed(1), 8)} | ${pad(p95.toFixed(1), 8)} | ${pad(max.toFixed(1), 8)}`
    );
  }
}

async function main() {
  console.log('====================================================================');
  console.log(' Report Module Performance Test');
  console.log(` Target:      ${BASE_URL}`);
  console.log(` Project:     ${PROJECT_CODE}`);
  console.log(` Date Range:  ${DATE_FROM} -> ${DATE_TO}`);
  console.log(` Iterations:  1 cold + ${ITERATIONS} warm | Concurrency: ${CONCURRENCY}`);
  console.log('====================================================================');

  const token = createAuthToken();
  const endpoints = buildEndpoints(PROJECT_CODE, DATE_FROM, DATE_TO, STATUS_FILTER);

  const summary = await runSequentialBenchmark(endpoints, token);

  // Pick top 5 slowest healthy endpoints for concurrency testing
  const topSlow = [...summary]
    .filter((s) => s.ok)
    .sort((a, b) => b.avg - a.avg)
    .slice(0, 5)
    .map((s) => ({ name: s.name, url: s.url }));

  if (topSlow.length > 0) {
    await runConcurrencyTest(topSlow, token, CONCURRENCY);
  }

  console.log('\nDone.');
}

main().catch((err) => {
  console.error('Performance test failed:', err);
  process.exit(1);
});
