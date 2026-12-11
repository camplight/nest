import {createApp, type AppConfig} from '../../vendor/orgops/apps/api/src/app';

// Browser fixtures have no federation peers and close multiple in-process DBs.
// Disable two unrelated timers through their supported configuration, because
// upstream leaves both alive after db.close(): the federation poller, and event
// retention, whose first pass fires a minute later against a closed database
// while a later test is running. Production is unchanged.
const fixtureEnv = {ORGOPS_FEDERATION_SYNC_INTERVAL_MS: '0', ORGOPS_EVENT_RETENTION_DAYS: '0'};

export function createEngine(config: AppConfig) {
  const previous = Object.fromEntries(Object.keys(fixtureEnv).map(key => [key, process.env[key]]));
  Object.assign(process.env, fixtureEnv);
  try { return createApp(config); }
  finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
