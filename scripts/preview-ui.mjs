#!/usr/bin/env node

import { chromium } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const extensionPath = path.join(repoRoot, 'shinkansen');
const captureOnly = process.argv.includes('--capture-only');

if (!fs.existsSync(path.join(extensionPath, 'manifest.json'))) {
  throw new Error(`找不到扩展 manifest：${path.join(extensionPath, 'manifest.json')}`);
}

const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
const outputDir = path.join(repoRoot, 'test-results', `ui-preview-${timestamp}`);
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lhfy-ui-preview-'));
fs.mkdirSync(outputDir, { recursive: true });

let context;
let closing = false;

async function cleanup({ closeBrowser = true } = {}) {
  if (closing) return;
  closing = true;

  if (closeBrowser && context) {
    try {
      await context.close();
    } catch {
      // The user may already have closed the browser window.
    }
  }

  fs.rmSync(userDataDir, { recursive: true, force: true });
}

function recordRuntimeErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  return errors;
}

async function settle(page) {
  await page.waitForLoadState('load');
  await page.evaluate(async () => {
    if (document.fonts?.ready) await document.fonts.ready;
  });
  await page.waitForTimeout(500);
}

async function openExtensionPage(extensionId, relativePath, viewport) {
  const page = await context.newPage();
  const errors = recordRuntimeErrors(page);
  await page.setViewportSize(viewport);
  await page.goto(`chrome-extension://${extensionId}/${relativePath}`, { waitUntil: 'load' });
  await settle(page);
  return { page, errors };
}

process.once('SIGINT', () => {
  void cleanup().then(() => process.exit(0));
});
process.once('SIGTERM', () => {
  void cleanup().then(() => process.exit(0));
});

try {
  context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    viewport: { width: 1280, height: 800 },
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--window-size=1320,900',
    ],
  });

  let [worker] = context.serviceWorkers();
  if (!worker) {
    worker = await context.waitForEvent('serviceworker', { timeout: 15_000 });
  }
  const extensionId = worker.url().split('/')[2];

  for (const page of context.pages()) {
    if (page.url() === 'about:blank') await page.close();
  }

  const popup = await openExtensionPage(
    extensionId,
    'popup/popup.html',
    { width: 360, height: 640 },
  );
  const desktop = await openExtensionPage(
    extensionId,
    'options/options.html',
    { width: 1280, height: 800 },
  );
  const mobile = await openExtensionPage(
    extensionId,
    'options/options.html',
    { width: 390, height: 844 },
  );

  const screenshots = {
    popup: path.join(outputDir, 'popup-360x640.png'),
    optionsDesktop: path.join(outputDir, 'options-1280x800.png'),
    optionsMobile: path.join(outputDir, 'options-390x844.png'),
    modelsDesktop: path.join(outputDir, 'models-1280x800.png'),
    modelsMobile: path.join(outputDir, 'models-390x844.png'),
  };

  await popup.page.screenshot({ path: screenshots.popup });
  await desktop.page.screenshot({ path: screenshots.optionsDesktop });
  await mobile.page.screenshot({ path: screenshots.optionsMobile });
  for (const target of [desktop, mobile]) {
    await target.page.locator('#tab-gemini-tab').click();
    await target.page.locator('[data-provider="zhipu"]').scrollIntoViewIfNeeded();
  }
  await desktop.page.screenshot({ path: screenshots.modelsDesktop });
  await mobile.page.screenshot({ path: screenshots.modelsMobile });

  const verification = {
    generatedAt: new Date().toISOString(),
    isolatedProfile: true,
    extensionPath,
    extensionId,
    screenshots,
    viewports: {
      popup: { width: 360, height: 640 },
      optionsDesktop: { width: 1280, height: 800 },
      optionsMobile: { width: 390, height: 844 },
      modelsDesktop: { width: 1280, height: 800 },
      modelsMobile: { width: 390, height: 844 },
    },
    runtimeErrors: {
      popup: popup.errors,
      optionsDesktop: desktop.errors,
      optionsMobile: mobile.errors,
    },
  };
  const verificationPath = path.join(outputDir, 'verification.json');
  fs.writeFileSync(verificationPath, `${JSON.stringify(verification, null, 2)}\n`);

  console.log('LHFY UI 隔离预览已打开。');
  console.log(`截图目录：${outputDir}`);
  console.log(`验证结果：${verificationPath}`);

  if (captureOnly) {
    await cleanup();
  } else {
    // Capturing the mobile page can leave the shared headed browser window at
    // the narrow viewport. Force one resize cycle so the interactive preview
    // opens at the desktop acceptance width.
    await desktop.page.setViewportSize({ width: 1279, height: 800 });
    await desktop.page.setViewportSize({ width: 1280, height: 800 });
    await desktop.page.bringToFront();
    console.log('浏览器会保持打开；关闭预览窗口或按 Ctrl+C 后会清理临时配置。');
    await new Promise(resolve => context.once('close', resolve));
    await cleanup({ closeBrowser: false });
  }
} catch (error) {
  await cleanup();
  console.error(error);
  process.exitCode = 1;
}
