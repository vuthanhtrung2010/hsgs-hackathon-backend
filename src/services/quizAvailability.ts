import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import type { CanvasQuiz } from "../types.js";

// The catalog is shared by the whole course. A due date alone doesn't
// prevent late attempts, and teacher tokens can open unpublished quizzes.
export function isQuizAvailable(quiz: CanvasQuiz, now: Date): boolean {
  // A teacher-only token lacks student participation rights even on open quizzes.
  const teacherLock =
    quiz.lock_info?.missing_permission === "participate_as_student";
  return (
    quiz.published === true &&
    (!quiz.locked_for_user || teacherLock) &&
    !quiz.only_visible_to_overrides &&
    (!quiz.unlock_at || Date.parse(quiz.unlock_at) <= now.getTime()) &&
    (!quiz.lock_at || Date.parse(quiz.lock_at) > now.getTime())
  );
}

// Call only after every page has been fetched successfully. Keep unavailable
// questions and their foreign keys so grades and rating history survive.
export async function reconcileQuizAvailability(
  courseId: string,
  catalog: CanvasQuiz[],
  now: Date,
) {
  const quizzes = catalog.filter((quiz) => isQuizAvailable(quiz, now));
  const availableIds = new Set(quizzes.map((quiz) => String(quiz.id)));
  const existing = await db.query.questions.findMany({
    columns: { id: true, quizId: true, isAvailable: true },
    where: eq(schema.questions.courseId, courseId),
  });
  const previouslyAvailable = new Set(
    existing.filter((q) => q.isAvailable).map((q) => q.quizId),
  );
  const changed = existing.filter(
    (q) => q.isAvailable !== availableIds.has(q.quizId),
  );
  if (changed.length) {
    await db
      .update(schema.questions)
      .set({ isAvailable: inArray(schema.questions.quizId, [...availableIds]) })
      .where(
        and(
          eq(schema.questions.courseId, courseId),
          inArray(
            schema.questions.id,
            changed.map((q) => q.id),
          ),
        ),
      );
  }
  return { quizzes, previouslyAvailable };
}
