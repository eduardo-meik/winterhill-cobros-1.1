import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import puppeteer from 'puppeteer';
import ts from 'typescript';

const source = readFileSync(new URL('./HtmlIframePreview.jsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true },
}).outputText;
const context = { exports: {}, require: createRequire(import.meta.url) };
vm.runInNewContext(compiled, context);
const { HtmlIframePreview } = context.exports;

test('real browser isolates scripts and renders each contract template', async () => {
  const browser = await puppeteer.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const reference = await browser.newPage();
    const attack = '<h1 id="document">Vista previa</h1><script>window.previewScriptRan = true; window.parent.previewAttack = true</script>';
    await page.setContent(renderToStaticMarkup(React.createElement(HtmlIframePreview, {
      title: 'Vista previa',
      html: attack,
    })));
    let frame = await (await page.$('iframe')).contentFrame();
    await frame.waitForSelector('#document');
    await frame.waitForFunction(() => document.readyState === 'complete');
    assert.equal(await page.evaluate(() => window.previewAttack), undefined);
    assert.equal(await frame.evaluate(() => window.previewScriptRan), undefined);
    assert.equal(await frame.evaluate(() => {
      try { return window.parent.document.title; } catch (error) { return error.name; }
    }), 'SecurityError');

    for (const name of ['prestacion', 'pagare', 'descuento', 'prioritario', 'pagare_deuda', 'pagarerepac']) {
      const html = readFileSync(new URL(`../../../contratos/${name}.html`, import.meta.url), 'utf8');
      await page.setContent(renderToStaticMarkup(React.createElement(HtmlIframePreview, {
        title: 'Vista previa',
        html,
      })));
      frame = await (await page.$('iframe')).contentFrame();
      const heading = await frame.waitForSelector('h1');
      await frame.waitForFunction(() => document.readyState === 'complete');
      const headingLayout = (element) => {
        const bounds = element.getBoundingClientRect();
        return { text: element.textContent.trim(), width: bounds.width, height: bounds.height, font: getComputedStyle(element).fontSize };
      };
      const actual = await heading.evaluate(headingLayout);
      assert.ok(actual.text, `${name} heading missing`);
      assert.equal(await frame.evaluate(() => document.documentElement.classList.contains('has-total-pages')), false);
      const viewport = await page.$eval('iframe', (element) => ({ width: element.clientWidth, height: element.clientHeight }));
      await reference.setViewport(viewport);
      await reference.setContent(html);
      assert.deepEqual(actual, await reference.$eval('h1', headingLayout), `${name} heading layout changed`);
    }
  } finally {
    await browser.close();
  }
});
