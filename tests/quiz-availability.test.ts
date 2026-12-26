import { describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { db, schema } from "../src/db/index.js";
import {
  isQuizAvailable,
  reconcileQuizAvailability,
} from "../src/services/quizAvailability.js";
import {
  getRecommendationsForUser,
  getBalancedRecommendationsForUser,
} from "../src/services/recommendations.js";
import { problemRoutes } from "../src/routes/problems.js";
import { userRoutes } from "../src/routes/users.js";
import { calculateCourseRanking } from "../src/services/rankingService.js";

const now = new Date("2026-12-26T06:00:00Z");
const quiz = {
  id: 21910,
  title: "[DL] Practice",
  published: true,
  points_possible: 10,
};
const teacher = {
  locked_for_user: true,
  lock_info: { missing_permission: "participate_as_student" },
};

describe("Canvas quiz availability", () => {
  it("checks publication even for a token that can open unpublished quizzes", () => {
    expect(
      isQuizAvailable(
        { ...quiz, published: false, locked_for_user: false },
        now,
      ),
    ).toBe(false);
    expect(
      isQuizAvailable({ ...quiz, ...teacher, published: false }, now),
    ).toBe(false);
    expect(
      isQuizAvailable({ ...quiz, only_visible_to_overrides: true }, now),
    ).toBe(false);
  });

  it("distinguishes teacher permissions from access locks and respects time bounds", () => {
    expect(isQuizAvailable({ ...quiz, ...teacher }, now)).toBe(true);
    expect(isQuizAvailable({ ...quiz, locked_for_user: true }, now)).toBe(
      false,
    );
    expect(
      isQuizAvailable({ ...quiz, ...teacher, lock_at: now.toISOString() }, now),
    ).toBe(false);
    expect(
      isQuizAvailable({ ...quiz, unlock_at: "2026-12-26T07:00:00Z" }, now),
    ).toBe(false);
    expect(
      isQuizAvailable({ ...quiz, unlock_at: now.toISOString() }, now),
    ).toBe(true);
  });

  it("hides unavailable and removed quizzes, keeps submissions and restores republished quizzes", async () => {
    const courseId = "quiz-availability-" + crypto.randomUUID();
    const [course] = await db
      .insert(schema.courses)
      .values({ id: courseId, name: "Availability test" })
      .returning();
    const studentId = String(Date.now());
    const [user] = await db
      .insert(schema.users)
      .values({ courseId, studentId, name: "Test", shortName: "Test" })
      .returning();
    try {
      const [hidden, open] = await db
        .insert(schema.questions)
        .values(
          [quiz.id, 2, 3].map((id) => ({
            courseId,
            quizId: String(id),
            quizName: quiz.title,
            types: ["DL"],
          })),
        )
        .returning();
      await db
        .insert(schema.quizzes)
        .values({
          userId: user!.id,
          questionId: open!.id,
          submissionId: crypto.randomUUID(),
          score: 8,
          maxScore: 10,
          submittedAt: now,
        });
      const catalog = [
        { ...quiz, published: false },
        { ...quiz, ...teacher, id: 2 },
      ];
      const { quizzes } = await reconcileQuizAvailability(
        courseId,
        catalog,
        now,
      );
      expect(quizzes.map((q) => q.id)).toEqual([2]);

      const res = await problemRoutes.handle(
        new Request("http://localhost/api/problems"),
      );
      const problems = (await res.json()) as {
        course: { courseId: string };
        problemId: string;
      }[];
      expect(
        problems
          .filter((p) => p.course.courseId === courseId)
          .map((p) => p.problemId),
      ).toEqual(["2"]);
      const unsolved = await userRoutes.handle(
        new Request(`http://localhost/api/users/details/${studentId}/unsolved`),
      );
      expect(await unsolved.json()).toMatchObject({
        totalQuestions: 1,
        solvedCount: 1,
        total: 0,
      });
      expect(await getRecommendationsForUser(studentId, courseId)).toEqual([]);
      expect(
        await getBalancedRecommendationsForUser(studentId, courseId),
      ).toEqual([]);
      const board = await calculateCourseRanking(course!);
      expect(board.ranking[0]?.course.courseCompleted).toBe(true);

      await reconcileQuizAvailability(courseId, [], now);
      const submissions = await db.query.quizzes.findMany({
        where: eq(schema.quizzes.userId, user!.id),
      });
      expect(submissions).toHaveLength(1);
      const restored = await reconcileQuizAvailability(courseId, [quiz], now);
      expect(restored.previouslyAvailable.size).toBe(0);
      expect(
        (await getBalancedRecommendationsForUser(studentId, courseId)).map(
          (q) => q.quizId,
        ),
      ).toEqual([hidden!.quizId]);
    } finally {
      await db.delete(schema.users).where(eq(schema.users.courseId, courseId));
      await db
        .delete(schema.questions)
        .where(eq(schema.questions.courseId, courseId));
      await db.delete(schema.courses).where(eq(schema.courses.id, courseId));
    }
  });
});
