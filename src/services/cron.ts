import * as cron from "node-cron";
import { syncAllCourses } from "./sync.js";
import { isStopping, startSync } from "./syncLifecycle.js";
import { env } from "../env.js";

let task: cron.ScheduledTask | undefined;

async function runFullSync(source: string) {
  try {
    const job = startSync(syncAllCourses);
    if (!job) return;
    const result = await job;
    console.log(`${source} sync: ${result.message}`);
  } catch (error) {
    console.error(`${source} sync failed:`, error);
  }
}

export async function startCronJobs(): Promise<void> {
  console.log("🚀 Starting initial full sync on server startup...");
  await runFullSync("Initial");
  if (isStopping()) return;

  task = cron.schedule(env.CRON_INTERVAL, () => runFullSync("Scheduled"), {
    timezone: "UTC",
  });
  console.log(`🕒 Cron jobs initialized (${env.CRON_INTERVAL} UTC)`);
}

export async function stopCronJobs(): Promise<void> {
  await task?.stop();
}
