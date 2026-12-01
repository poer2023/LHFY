import { test, expect } from '../fixtures/extension.js';
import { getShinkansenFrameEvaluators } from './helpers/run-inject.js';

const FIXTURE = 'iframe-content-scripts.html';
const EXPECTED_ROLES = ['child', 'related', 'top'];

test('content scripts load in normal and related frames and receive tab broadcasts', async ({
  context,
  localServer,
}) => {
  const page = await context.newPage();
  await page.goto(`${localServer.baseUrl}/${FIXTURE}`, { waitUntil: 'load' });

  await expect.poll(() => page.frames().length).toBe(3);

  const evaluators = await getShinkansenFrameEvaluators(page, { expectedCount: 3 });
  const frameFacts = [];

  for (const evaluator of evaluators) {
    const facts = await evaluator.evaluate(`
      (() => {
        window.__lhfyFrameBroadcasts = [];
        browser.runtime.onMessage.addListener((message) => {
          if (message?.type === 'TRANSLATE' || message?.type === 'RESTORE') {
            window.__lhfyFrameBroadcasts.push(message.type);
          }
        });
        return {
          role: document.body?.dataset?.frameRole || null,
          version: browser.runtime.getManifest().version,
          hasNamespace: !!window.__SK,
          hasDebugApi: !!window.__shinkansen,
        };
      })()
    `);
    frameFacts.push(facts);
  }

  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 10_000 });
  const installedVersion = await worker.evaluate(() => chrome.runtime.getManifest().version);

  expect(frameFacts.map((fact) => fact.role).sort()).toEqual(EXPECTED_ROLES);
  for (const fact of frameFacts) {
    expect(fact.version).toBe(installedVersion);
    expect(fact.hasNamespace).toBe(true);
    expect(fact.hasDebugApi).toBe(true);
  }

  await page.bringToFront();
  await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('active fixture tab not found');
    await chrome.tabs.sendMessage(tab.id, { type: 'TRANSLATE' });
    await chrome.tabs.sendMessage(tab.id, { type: 'RESTORE' });
  });

  await expect.poll(async () => {
    return Promise.all(evaluators.map((evaluator) =>
      evaluator.evaluate('window.__lhfyFrameBroadcasts.slice()')
    ));
  }).toEqual(EXPECTED_ROLES.map(() => ['TRANSLATE', 'RESTORE']));

  await page.close();
});
