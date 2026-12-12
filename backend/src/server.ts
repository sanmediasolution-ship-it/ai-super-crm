import { config } from './config.js';
import { createApp } from './app.js';
import { runMigrations } from './migrate.js';
import { startJobs } from './jobs/sweep.js';

await runMigrations();
const app = createApp();
app.listen(config.PORT, () => console.log(`AI SUPER CRM API listening on :${config.PORT} (${config.NODE_ENV})`));
startJobs();
