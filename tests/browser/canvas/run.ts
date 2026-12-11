// Canvas browser suite: imports each scenario file in order. Each file runs its runChatTest
// calls against fresh servers; a failure sets process.exitCode and the next file still runs.
// Usage: npm run test:ui:canvas. NEST_CANVAS_SHARD=2/3 runs every third file from the second,
// which CI uses to split the suite (about ten minutes in one job) across parallel jobs.
export {};
const scenarios=['./entry.ts','./surface.ts','./new-chat.ts','./cards.ts','./pile.ts','./open-chat.ts','./agents.ts','./sharing.ts','./canvases-page.ts','./access.ts','./presence.ts','./find.ts','./devices.ts','./context.ts','./files-voice.ts','./apps.ts','./rows.ts','./links.ts','./forks.ts','./schedules.ts'];
const shard=process.env.NEST_CANVAS_SHARD?.trim();
const [index,count]=shard?shard.split('/').map(Number):[1,1];
if(!Number.isInteger(index)||!Number.isInteger(count)||index<1||index>count)throw new Error(`NEST_CANVAS_SHARD must look like 2/3, not ${shard}`);
for(const [position,scenario] of scenarios.entries()){
  if(position%count!==index-1)continue;
  console.log(`\n=== canvas ${scenario}`);
  await import(scenario);
}
