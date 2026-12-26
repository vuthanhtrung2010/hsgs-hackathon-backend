import { eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../src/db/index.js";
import { replayRatings } from "../src/utils/ratingHistory.js";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function rebuildRatings(tx: Transaction, apply: boolean) {
  if (apply) {
    // Allow reads but keep sync and another rebuild from racing this snapshot.
    await tx.execute(sql`SET LOCAL lock_timeout = '5s'`);
    await tx.execute(
      sql`LOCK TABLE quizzes, questions, users, topic_ratings IN SHARE ROW EXCLUSIVE MODE`,
    );
  }
  const users = await tx.query.users.findMany({
    columns: { id: true, courseId: true },
    with: {
      topicRatings: true,
      quizzes: {
        columns: { id: true, submittedAt: true, score: true, maxScore: true },
        with: {
          question: {
            columns: {
              types: true,
              quizName: true,
              lesson: true,
              courseId: true,
            },
          },
        },
      },
    },
  });

  const summary = {
    quizzes: 0,
    learnerCoursesChanged: 0,
    insert: 0,
    update: 0,
    remove: 0,
    preservedWithoutQuizzes: 0,
  };
  for (const user of users) {
    const { quizzes, topicRatings, id: userId, courseId } = user;
    if (!quizzes.length) {
      summary.preservedWithoutQuizzes += topicRatings.length;
      continue;
    }
    summary.quizzes += quizzes.length;
    for (const q of quizzes) {
      const { types } = q.question;
      if (
        q.question.courseId !== courseId ||
        !types.length ||
        new Set(types).size !== types.length ||
        !(q.maxScore > 0) ||
        !Number.isFinite(q.maxScore) ||
        !Number.isFinite(q.score / q.maxScore)
      ) {
        throw new Error(
          `Invalid source data for quiz row ${q.id}. Rebuild cancelled.`,
        );
      }
    }
    const { topics } = replayRatings(quizzes);
    const existing = new Map(
      topicRatings
        .filter((t) => t.courseId === courseId)
        .map((t) => [t.topic, t]),
    );
    let changed = false;
    for (const [topic, { rating, count }] of topics) {
      const row = existing.get(topic);
      existing.delete(topic);
      if (row?.rating === rating && row.submissionCount === count) continue;
      changed = true;
      const values = { rating, submissionCount: count };
      if (row) {
        summary.update++;
        if (apply)
          await tx
            .update(schema.topicRatings)
            .set(values)
            .where(eq(schema.topicRatings.id, row.id));
      } else {
        summary.insert++;
        if (apply)
          await tx
            .insert(schema.topicRatings)
            .values({ userId, courseId, topic, ...values });
      }
    }
    // An old tag may have been removed from every quiz in this course.
    if (existing.size) {
      summary.remove += existing.size;
      changed = true;
      if (apply)
        await tx.delete(schema.topicRatings).where(
          inArray(
            schema.topicRatings.id,
            Array.from(existing.values(), (t) => t.id),
          ),
        );
    }
    if (changed) summary.learnerCoursesChanged++;
  }
  return summary;
}

if (import.meta.main) {
  const args = Bun.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== "--apply")) {
    throw new Error("Usage: bun run ratings:rebuild [--apply]");
  }
  const apply = args[0] === "--apply";
  const result = await db.transaction(
    (tx) => rebuildRatings(tx, apply),
    apply
      ? undefined
      : { isolationLevel: "repeatable read", accessMode: "read only" },
  );
  console.log(apply ? "Committed" : "Preview only", result);
}
