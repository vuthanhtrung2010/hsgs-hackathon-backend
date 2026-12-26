import { Elysia } from "elysia";
import { syncCourseSubmissions, syncAllCourses } from "../services/sync.js";
import { startSync } from "../services/syncLifecycle.js";
import { env } from "../env.js";
import { db } from "../db/index.js";
import * as schema from "../db/schema.js";
import { eq } from "drizzle-orm";

export const syncRoutes = new Elysia({ prefix: "/api/sync" })
  .post("/", async ({ body, status }) => {
    try {
      const { password, courseId } = body as {
        password: string;
        courseId: string;
      };

      // Check sync password
      if (password !== env.SYNC_PASSWORD) {
        return {
          error: "Unauthorized",
          status: 401,
        };
      }

      const targetCourseId = courseId;

      if (!targetCourseId) {
        return {
          error: "Course ID is required",
          status: 400,
        };
      }

      console.log(`Manual sync requested for course: ${targetCourseId}`);

      const job = startSync(() => syncCourseSubmissions(targetCourseId));
      if (!job) return status(503, { error: "Server is shutting down" });
      await job;

      return {
        success: true,
        message: `Sync completed for course ${targetCourseId}`,
        timestamp: new Date().toISOString(),
      };
    } catch (error) {
      console.error("Manual sync error:", error);
      return {
        error: "Sync failed",
        details: error instanceof Error ? error.message : "Unknown error",
        status: 500,
      };
    }
  })

  .get("/status/:courseId", async ({ params: { courseId } }) => {
    try {
      const syncHistory = await db.query.syncHistory.findFirst({
        where: eq(schema.syncHistory.courseId, courseId),
      });

      if (!syncHistory) {
        return {
          courseId,
          lastSync: null,
          status: "Never synced",
        };
      }

      return {
        courseId,
        lastSync: syncHistory.lastSync.toISOString(),
        status: "Synced",
      };
    } catch (error) {
      console.error("Error getting sync status:", error);
      return {
        error: "Failed to get sync status",
        status: 500,
      };
    }
  })

  .post("/all", async ({ body, status }) => {
    try {
      const { password } = body as { password: string };

      // Check sync password
      if (password !== env.SYNC_PASSWORD) {
        return {
          error: "Unauthorized",
          status: 401,
        };
      }

      console.log("Manual sync requested for all courses");

      const job = startSync(syncAllCourses);
      if (!job) return status(503, { error: "Server is shutting down" });
      const result = await job;

      return {
        message: result.message,
        success: result.success,
        timestamp: new Date().toISOString(),
      };
    } catch (error) {
      console.error("Sync error:", error);
      return {
        error:
          "Sync failed: " +
          (error instanceof Error ? error.message : "Unknown error"),
        status: 500,
      };
    }
  });
