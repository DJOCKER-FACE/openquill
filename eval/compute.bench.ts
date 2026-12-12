import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, test, type CDPSession, type Worker } from '@playwright/test';
import { startFixture } from '../tests/e2e/support';
import { consentToHost, useToolbar } from '../tests/e2e/toolbar';
import { draft, keystrokes } from './typing';

/**
 * Measures what the packaged extension costs while somebody writes: processor time, model
 * time and memory. Run `bun run build` first, then `bun run bench`.
 */
const {
  BENCH_LABEL: label = 'latest',
  BENCH_EXTENSION: extension = '.output/chrome-mv3',
  BENCH_REPEAT: repeat = '1',
  BENCH_PARAGRAPHS: paragraphs = '4',
  BENCH_PROFILE: profileTo,
} = process.env;
const typed = draft.split('\n\n').slice(0, Number(paragraphs)).join('\n\n');

const path = resolve(extension);

type Usage = Map<number, number>;

async function processorSeconds(cdp: CDPSession): Promise<Usage> {
  const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
  return new Map(processInfo.map(({ id, cpuTime }) => [id, cpuTime]));
}

/** Private memory of one process in megabytes. */
function memory(pid: number) {
  const output =
    process.platform === 'win32'
      ? execFileSync('powershell', [
          '-NoProfile',
          '-Command',
          `(Get-Process -Id ${pid}).PrivateMemorySize64 / 1KB`,
        ])
      : execFileSync('ps', ['-o', 'rss=', '-p', String(pid)]);
  return Math.round(Number(output.toString().trim()) / 1024);
}

/** Find the process behind a page or worker by keeping it busy for a moment. */
async function findProcess(cdp: CDPSession, spin: () => Promise<unknown>) {
  const before = await processorSeconds(cdp);
  await spin();
  const after = await processorSeconds(cdp);
  return [...after]
    .map(([pid, time]) => ({ pid, time: time - (before.get(pid) ?? 0) }))
    .sort((a, b) => b.time - a.time)[0]!.pid;
}

const busy = () => {
  const end = performance.now() + 400;
  while (performance.now() < end);
};

/** Count model requests and how long the background waits for them. */
async function watchModel(worker: Worker) {
  await worker.evaluate(() => {
    const scope = globalThis as typeof globalThis & {
      modelCalls?: { text: string; ms: number }[];
    };
    const calls: { text: string; ms: number }[] = (scope.modelCalls = []);
    const send = chrome.runtime.sendMessage.bind(chrome.runtime) as (
      message: unknown,
    ) => Promise<unknown>;
    chrome.runtime.sendMessage = (async (message: {
      type?: string;
      payload?: { text: string };
    }) => {
      const start = performance.now();
      const reply = await send(message);
      if (message.type === 'grammar-run')
        calls.push({
          text: message.payload!.text,
          ms: performance.now() - start,
        });
      return reply;
    }) as typeof chrome.runtime.sendMessage;
  });
  return () =>
    worker.evaluate(
      () =>
        (
          globalThis as unknown as {
            modelCalls: { text: string; ms: number }[];
          }
        ).modelCalls,
    );
}

async function session(enabled: boolean) {
  const profile = await mkdtemp(join(tmpdir(), 'openquill-bench-'));
  const site = await startFixture('127.0.0.1');
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    args: [`--disable-extensions-except=${path}`, `--load-extension=${path}`],
  });
  try {
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent('serviceworker'));
    const id = new URL(worker.url()).hostname;
    const page = context.pages()[0]!;
    await page.goto(`${site.origin}/page.html`);
    const cdp = await context.browser()!.newBrowserCDPSession();
    const extensionPid = await findProcess(cdp, () => worker.evaluate(busy));
    const pagePid = await findProcess(cdp, () => page.evaluate(busy));
    if (enabled) {
      await consentToHost(context, id, 'http://127.0.0.1/*');
      await useToolbar(context, page, id, (toolbar) =>
        toolbar.click('Enable on this site'),
      );
      await page
        .locator('[data-openquill-host]')
        .waitFor({ state: 'attached' });
    }
    const calls = await watchModel(worker);
    const inspector = await context.newCDPSession(page);
    await inspector.send('Performance.enable');
    /** Seconds the page spent in scripts, style and layout. */
    async function pageWork() {
      const { metrics } = await inspector.send('Performance.getMetrics');
      const read = (name: string) =>
        metrics.find((metric) => metric.name === name)?.value ?? 0;
      return {
        script: read('ScriptDuration'),
        style: read('RecalcStyleDuration'),
        layout: read('LayoutDuration'),
        all: read('TaskDuration'),
      };
    }
    const editor = page.locator('#draft');
    await editor.fill('');
    await editor.evaluate((node) => {
      node.style.cssText = 'width:700px;height:400px';
    });
    await editor.focus();

    async function measure(action: () => Promise<unknown>) {
      const earlier = (await calls()).length;
      const work = await pageWork();
      const before = await processorSeconds(cdp);
      const start = performance.now();
      await action();
      const after = await processorSeconds(cdp);
      const workAfter = await pageWork();
      const spent = (pid: number) =>
        (after.get(pid) ?? 0) - (before.get(pid) ?? 0);
      const model = (await calls()).slice(earlier);
      return {
        wallSeconds: (performance.now() - start) / 1000,
        extensionCpuSeconds: spent(extensionPid),
        pageCpuSeconds: spent(pagePid),
        pageWork: {
          script: workAfter.script - work.script,
          style: workAfter.style - work.style,
          layout: workAfter.layout - work.layout,
          all: workAfter.all - work.all,
        },
        modelCalls: model.length,
        modelWaitMs: model.reduce((sum, { ms }) => sum + ms, 0),
      };
    }

    // The first sentence loads both checkers, which would otherwise hide the cost of writing.
    const load = await measure(async () => {
      await editor.fill('This sentence only warms things up. ');
      await page.waitForTimeout(6000);
    });
    await editor.fill('');
    await page.waitForTimeout(1500);

    if (profileTo && enabled) {
      await inspector.send('Profiler.enable');
      await inspector.send('Profiler.start');
    }
    const typing = await measure(async () => {
      for (const { key, pause } of keystrokes(typed)) {
        await page.waitForTimeout(pause);
        await page.keyboard.press(key);
      }
      await page.waitForTimeout(3000);
    });
    if (profileTo && enabled) {
      const { profile } = await inspector.send('Profiler.stop');
      await writeFile(profileTo, JSON.stringify(profile));
    }
    const loadedMemory = memory(extensionPid);
    const idle = await measure(() => page.waitForTimeout(20_000));
    const opening = await measure(async () => {
      // A long draft the extension has not seen, as when a saved document is opened.
      await editor.fill(
        draft
          .replaceAll('Marta', 'Elena')
          .replace(/\b(the|we)\b/giu, '$1 other'),
      );
      await page.waitForTimeout(9000);
    });
    return { load, typing, idle, opening, memoryMb: loadedMemory };
  } finally {
    await context.close();
    await site.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}

const round = (value: number) => Math.round(value * 1000) / 1000;
type Session = Awaited<ReturnType<typeof session>>;

test('compute used while writing', async () => {
  const runs: { without: Session; with: Session }[] = [];
  for (let index = 0; index < Number(repeat); index++) {
    const without = await session(false);
    const withExtension = await session(true);
    runs.push({ without, with: withExtension });
  }
  const mean = (pick: (run: (typeof runs)[number]) => number) =>
    round(runs.reduce((sum, run) => sum + pick(run), 0) / runs.length);
  const words = typed.split(/\s+/u).length;
  const summary = {
    words,
    typingExtensionCpuSeconds: mean(
      (run) => run.with.typing.extensionCpuSeconds,
    ),
    typingPageCpuSeconds: mean(
      (run) =>
        run.with.typing.pageCpuSeconds - run.without.typing.pageCpuSeconds,
    ),
    typingModelCalls: mean((run) => run.with.typing.modelCalls),
    typingModelSeconds: mean((run) => run.with.typing.modelWaitMs / 1000),
    typingWallSeconds: mean((run) => run.with.typing.wallSeconds),
    openingCpuSeconds: mean((run) => run.with.opening.extensionCpuSeconds),
    openingModelCalls: mean((run) => run.with.opening.modelCalls),
    loadCpuSeconds: mean((run) => run.with.load.extensionCpuSeconds),
    idleCpuSeconds: mean((run) => run.with.idle.extensionCpuSeconds),
    memoryMb: mean((run) => run.with.memoryMb),
  };
  console.table(summary);
  const results = resolve('eval/results');
  await mkdir(results, { recursive: true });
  await writeFile(
    join(results, `compute-${label}.json`),
    JSON.stringify({ summary, runs }, null, 2) + '\n',
  );
});
