import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export function fixture() {
  const definition = JSON.parse(readFileSync(new URL('./workflows.json',import.meta.url),'utf8'));
  return {definition,allow:input=>input.source==='local'};
}

export async function exercise({page,choose,click,save,capture,factory}) {
  await click('New workflow');
  await page.getByRole('dialog').getByLabel('Workflow name').fill('Evening round');
  await click('Create workflow');
  await click('Add first step');
  await click('Add Checklist item');
  await page.getByRole('textbox',{name:'Item',exact:true}).fill('Close the windows');
  await click('Insert on Next');
  await click('Add Sign off');
  await page.getByLabel('Confirmation').fill('Confirm all windows are closed.');
  await save();
  await page.reload();
  await choose.waitFor();
  assert.equal(await choose.inputValue(),'evening-round');
  await click('Run workflow');
  await click('Start run');
  await page.locator('.timeline').getByText('Close the windows',{exact:true}).waitFor();
  await page.locator('.actions').getByText('Confirm all windows are closed.',{exact:true}).waitFor();
  await capture('approval');
  await click('Approve and continue');
  await page.locator('.run-details').getByText('Completed',{exact:true}).waitFor();
  assert.equal(factory.getState().runs[0].status,'completed');
  await page.setViewportSize({width:390,height:844});
  await click('Canvas');
  await click('Manual only');
  await page.getByRole('checkbox',{name:'Enable schedule'}).check();
  await page.getByRole('complementary').getByRole('button',{name:'Save changes'}).click();
  await page.getByText('Saved to .factory/workflows.json').waitFor();
  assert.equal(factory.getState().definition.workflows.find(w=>w.id==='evening-round').schedule.enabled,true);
  await click('Done editing');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth),true);
}
