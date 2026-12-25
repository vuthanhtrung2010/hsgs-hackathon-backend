import { describe, expect, it } from "bun:test";
import { userRoutes } from "../src/routes/users.js";
import { db } from "../src/db/index.js";
import * as schema from "../src/db/schema.js";
import { eq, inArray } from "drizzle-orm";

describe("GET /api/users/details/:userId/unsolved", () => {
  it("returns 404 when user does not exist", async () => {
    const res = await userRoutes.handle(
      new Request(
        "http://localhost/api/users/details/nonexistent-student-id-xyz/unsolved",
      ),
    );
    expect(res.status).toBe(404);
    const body = (await res.json()) as any;
    expect(body.error).toBe("User not found");
  });

  it("returns only unsolved exercises across enrolled courses with counts and metadata", async () => {
    const suffix = `${Date.now()}`;
    const courseA = `unsolved-course-a-${suffix}`;
    const courseB = `unsolved-course-b-${suffix}`;
    const otherCourse = `unsolved-course-other-${suffix}`;
    const studentId = `unsolved-student-${suffix}`;

    await db.insert(schema.courses).values([
      { id: courseA, name: "Course Alpha", assignmentCount: 2 },
      { id: courseB, name: "Course Beta", assignmentCount: 1 },
      { id: otherCourse, name: "Other Course", assignmentCount: 1 },
    ]);

    const insertedUsers = await db
      .insert(schema.users)
      .values([
        {
          studentId,
          name: "Test Student",
          shortName: "Test",
          courseId: courseA,
          rating: 1550,
        },
        {
          studentId,
          name: "Test Student",
          shortName: "Test",
          courseId: courseB,
          rating: 1450,
        },
      ])
      .returning();

    const userA = insertedUsers.find((u) => u.courseId === courseA)!;

    const insertedQuestions = await db
      .insert(schema.questions)
      .values([
        {
          quizId: `qa-1-${suffix}`,
          quizName: "Raw Quiz A1",
          lesson: "Solved Exercise A1",
          courseId: courseA,
          types: ["Reading"],
          rating: 1400,
          submissionCount: 5,
        },
        {
          quizId: `qa-2-${suffix}`,
          quizName: "Raw Quiz A2",
          lesson: "Unsolved Exercise A2",
          courseId: courseA,
          types: ["Technology", "Reading"],
          rating: 1625.4,
          submissionCount: 3,
        },
        {
          quizId: `qb-1-${suffix}`,
          quizName: "Unsolved Quiz B1",
          lesson: null,
          courseId: courseB,
          types: ["Health"],
          rating: 1320,
          submissionCount: 1,
        },
        {
          quizId: `qo-1-${suffix}`,
          quizName: "Unenrolled Course Quiz",
          lesson: "Should Not Appear",
          courseId: otherCourse,
          types: ["Art"],
          rating: 1500,
          submissionCount: 0,
        },
      ])
      .returning();

    const solvedQ = insertedQuestions.find((q) => q.quizId === `qa-1-${suffix}`)!;

    await db.insert(schema.quizzes).values({
      userId: userA.id,
      questionId: solvedQ.id,
      submissionId: `sub-${suffix}`,
      score: 9,
      maxScore: 10,
      submittedAt: new Date("2026-03-01T10:00:00.000Z"),
      ratingChange: 10,
    });

    try {
      const res = await userRoutes.handle(
        new Request(`http://localhost/api/users/details/${studentId}/unsolved`),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as any;

      expect(body.success).toBe(true);
      expect(body.total).toBe(2);
      expect(body.solvedCount).toBe(1);
      expect(body.totalQuestions).toBe(3);

      expect(body.courses).toEqual([
        { id: courseA, name: "Course Alpha" },
        { id: courseB, name: "Course Beta" },
      ]);

      const quizIds = body.unsolved.map((q: any) => q.quizId).sort();
      expect(quizIds).toEqual([`qa-2-${suffix}`, `qb-1-${suffix}`].sort());

      const qA2 = body.unsolved.find((q: any) => q.quizId === `qa-2-${suffix}`);
      expect(qA2.quizName).toBe("Unsolved Exercise A2");
      expect(qA2.courseName).toBe("Course Alpha");
      expect(qA2.types).toEqual(["Technology", "Reading"]);
      expect(qA2.rating).toBe(1625);
      expect(qA2.submissionCount).toBe(3);
      expect(qA2.canvasUrl).toContain(`/courses/${courseA}/quizzes/qa-2-${suffix}`);

      const qB1 = body.unsolved.find((q: any) => q.quizId === `qb-1-${suffix}`);
      expect(qB1.quizName).toBe("Unsolved Quiz B1");
      expect(qB1.courseName).toBe("Course Beta");
    } finally {
      await db
        .delete(schema.quizzes)
        .where(eq(schema.quizzes.userId, userA.id));
      await db
        .delete(schema.questions)
        .where(inArray(schema.questions.courseId, [courseA, courseB, otherCourse]));
      await db
        .delete(schema.users)
        .where(eq(schema.users.studentId, studentId));
      await db
        .delete(schema.courses)
        .where(inArray(schema.courses.id, [courseA, courseB, otherCourse]));
    }
  });
});
