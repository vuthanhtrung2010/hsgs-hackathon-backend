import { Elysia } from "elysia";
import { cors } from "@elysiajs/cors";
import { userRoutes } from "./src/routes/users.js";
import { rankingRoutes } from "./src/routes/ranking.js";
import { syncRoutes } from "./src/routes/sync.js";
import { healthRoutes } from "./src/routes/health.js";
import { courseRoutes } from "./src/routes/courses.js";
import { problemRoutes } from "./src/routes/problems.js";
import { adminApp } from "./src/adminApp.js";
import { announcementRoutes } from "./src/routes/announcements.js";
import { startCronJobs, stopCronJobs } from "./src/services/cron.js";
import {
  activeSyncCount,
  drainSyncs,
  isStopping,
} from "./src/services/syncLifecycle.js";
import { db } from "./src/db/index.js";
import { auth } from "./src/auth.js";
import { env } from "./src/env.js";

const app = new Elysia()
  // CORS middleware - allow all origins while supporting credentials
  .use(
    cors({
      origin: true,
      methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
      credentials: true,
      allowedHeaders: ["Content-Type", "Authorization"],
    }),
  )

  // Better Auth handler
  .mount(auth.handler)

  // Handle preflight requests
  .options("*", () => new Response(null, { status: 200 }))

  // Health check endpoint
  .use(healthRoutes)

  // API routes
  .use(courseRoutes)
  .use(problemRoutes)
  .use(userRoutes)
  .use(rankingRoutes)
  .use(syncRoutes)
  .use(announcementRoutes)
  .use(adminApp)

  // Root endpoint
  .get("/", () => ({
    message: "HSGS Hackathon Backend API",
    version: "1.0.0",
    timestamp: new Date().toISOString(),
    endpoints: {
      health: "/api/health",
      courses: {
        list: "/api/courses",
        students: "/api/courses/:courseId/students",
      },
      problems: "/api/problems",
      users: {
        details: "/api/users/details/:userId",
        list: "/api/users/list",
      },
      ranking: {
        course: "/api/ranking/:courseId",
        default: "/api/ranking",
      },
      sync: {
        manual: "POST /api/sync",
        status: "/api/sync/status/:courseId",
      },
      subLeaderboards: {
        ranking: "/api/ranking/sub/:id",
        admin: "/api/admin/sub-leaderboards",
      },
    },
  }))

  // Error handling
  .onError(({ code, error, set }) => {
    console.error("Application error:", { code, error });

    if (code === "VALIDATION") {
      set.status = 400;
      return { error: "Validation failed", details: error.message };
    }

    if (code === "NOT_FOUND") {
      set.status = 404;
      return { error: "Endpoint not found" };
    }

    set.status = 500;
    return {
      error: "Internal server error",
      message: error instanceof Error ? error.message : "Unknown error",
    };
  })

  // Start server
  .listen(env.PORT);

console.log(`🚀 Server is running at http://localhost:${app.server?.port}`);

let interrupts = 0;
let lastInterrupt = -Infinity;

async function shutdown() {
  // Close admission synchronously before waiting for requests and syncs.
  const results = await Promise.allSettled([
    drainSyncs(),
    stopCronJobs(),
    app.stop(false),
  ]);
  await db.$client.close();
  for (const result of results) {
    if (result.status === "rejected") throw result.reason;
  }
}

function requestShutdown() {
  if (isStopping()) return;
  console.log(
    `\nGraceful shutdown started. Waiting for requests and ${activeSyncCount()} active sync(s). Press Ctrl+C three times in total to force exit.`,
  );
  shutdown().then(
    () => {
      console.log("Graceful shutdown complete.");
      process.exit(0);
    },
    (error) => {
      console.error("Shutdown failed:", error);
      process.exit(1);
    },
  );
}

process.on("SIGINT", () => {
  // Under `bun run dev/start` the terminal and the script runner can both
  // send SIGINT for one keypress. Ignore the immediate forwarded copy.
  const now = performance.now();
  if (process.stdin.isTTY && now - lastInterrupt < 30) return;
  lastInterrupt = now;
  interrupts++;
  if (interrupts >= 3) {
    console.error("Forcing shutdown. Unfinished sync work may be lost.");
    process.exit(130);
  }
  if (interrupts === 2) {
    console.warn(
      `Still shutting down. ${activeSyncCount()} active sync(s). Press Ctrl+C once more to force exit.`,
    );
  }
  requestShutdown();
});
process.on("SIGTERM", requestShutdown);

startCronJobs().catch((error) => {
  console.error("❌ Failed to start cron jobs:", error);
});
