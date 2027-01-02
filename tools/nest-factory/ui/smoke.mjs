// npm run build && npm run smoke [-- /path/to/trusted/project]
// Load the stock demo handler with a synthetic local viewer. Keep all workflow state temporary.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { chromium } from 'playwright';
import { linkNest } from '../scripts/setup.mjs';
import { createFactoryApp } from '../server/routes.ts';
import { demoPath } from '../server/artifacts.ts';

const nest = linkNest(dirname(import.meta.dirname),process.env.NEST_ROOT,{requireExisting:true});
const { registerDemoRoutes } = await import(pathToFileURL(resolve(nest,'apps/api/src/demos.ts')));
const repo = resolve(process.argv[2] ?? 'examples/checklist');
const { createFactory, project, validateDispatch, present } = await import(pathToFileURL(join(repo,'.factory/project.mjs')));
const { fixture, exercise } = await import(pathToFileURL(join(repo,'.factory/ui-smoke.mjs')));
const test = fixture();
const stateDir = mkdtempSync(join(tmpdir(), 'nest-factory-smoke-'));
const definitionPath = join(stateDir, 'workflows.json');
let factory, server, browser;
try {
  writeFileSync(definitionPath, JSON.stringify(test.definition));
  factory = createFactory({...test.options,stateDir,definitionPath});
  const engine = {
    status: async () => ({online:true,agents:project.roles.map(r=>r.agent),nextFireAt:null}),
    sync: async () => {},
    queue: async (_, { action, input }) => {
      if (action === 'dispatch') assert.ok(test.allow(input));
      const run = await factory[action](input);
      return { requestId:input.requestId, runId:run.id };
    },
  };
  const stock = new Hono();
  registerDemoRoutes(stock,{
    root:resolve(process.env.FACTORY_DIST ?? 'dist/demos'),
    orgops:{currentHuman:async()=>({id:'local-smoke-viewer'})},
  });
  let app;
  server = serve({ fetch:(...args)=>app.fetch(...args), port:0, hostname:'127.0.0.1' });
  await once(server, 'listening');
  const { port } = server.address();
  app = createFactoryApp({
    port,repo,factory,engine,project,validateDispatch,
    present:snapshot=>present(snapshot,test.ready),asset:path=>stock.request(path),
  });
  browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, args:['--renderer-process-limit=1']});
  const page = await browser.newPage({viewport:{width:1366,height:850}});
  const errors = [];
  page.on('response', r=>{ if(r.status()>=400 && !r.url().endsWith('/validate') && !r.url().includes('/receipts/')) console.warn(r.url(),r.status()); });
  page.on('pageerror', e=>{ errors.push(e.message); console.warn(e.message) });
  page.setDefaultTimeout(7500);
  const local = 'http://127.0.0.1:'+port;
  await page.route('**/*', route=>route.request().url().startsWith(local+'/') ? route.continue() : route.abort());

  const first = test.definition.workflows[0].id;
  await page.goto(local+'/#'+first);
  const click = name=>page.getByRole('button',{name,exact:typeof name==='string'}).click();
  const choose = page.getByLabel('Choose workflow');
  const save = async()=>{
    await click('Save changes');
    await page.getByText('Saved to .factory/workflows.json').waitFor();
  };
  const capture = async name=>{
    if (process.env.FACTORY_SCREEN) await page.screenshot({animations:'disabled',path:join(process.env.FACTORY_SCREEN,name+'.png')});
  };
  await choose.waitFor();
  await page.evaluate(()=>document.fonts.ready);
  await capture('workflow');

  assert.equal(page.url(),local+demoPath+'#'+first);
  assert.equal(await choose.inputValue(),first);
  await click('Files');
  const link = page.getByRole('link',{name:/software factory/i});
  await link.waitFor();
  assert.equal(await link.getAttribute('href'),demoPath);
  await capture('files');
  await click('Canvas');
  await exercise({page,choose,click,save,capture,definitionPath,factory});
  assert.deepEqual(errors,[]);
  console.log('Factory smoke passed · '+project.title+' · stock demo and Files, isolated workflow state');
} finally {
  await browser?.close();
  server?.close();
  factory?.close();
  rmSync(stateDir,{recursive:true,force:true});
}
