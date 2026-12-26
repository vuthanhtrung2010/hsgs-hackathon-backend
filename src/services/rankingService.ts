import { db } from "../db/index.js";
import * as schema from "../db/schema.js";
import { eq, desc, inArray, and, count } from "drizzle-orm";

export type CourseWithThresholds = typeof schema.courses.$inferSelect & {
  ratingThresholds?: typeof schema.ratingThresholds.$inferSelect | null;
};

export function calculateCurrentStreak(
  submittedDates: Date[],
  now: Date = new Date(),
): number {
  if (!submittedDates.length) return 0;

  const dayKey = (d: Date) => d.toISOString().slice(0, 10);
  const activeDays = new Set(
    submittedDates
      .filter((d) => !Number.isNaN(d.getTime()))
      .map((d) => dayKey(d)),
  );

  const cursor = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  const todayKey = dayKey(cursor);
  const yesterday = new Date(cursor);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  const yesterdayKey = dayKey(yesterday);

  if (!activeDays.has(todayKey)) {
    if (!activeDays.has(yesterdayKey)) {
      return 0;
    }
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }

  let streak = 0;
  while (activeDays.has(dayKey(cursor))) {
    streak += 1;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return streak;
}

export interface LeaderboardUserEntry {
  id: number;
  name: string;
  shortName: string;
  course: {
    courseId: number;
    courseName: string;
    rating: number;
    quizzesCompleted: number;
    debt: number;
    streak: number;
    courseCompleted: boolean;
    quote: string | null;
    quoteAuthor: string | null;
    showDebt: boolean;
    showStreak: boolean;
    assignmentCount: number;
    customRatingThresholds: boolean;
    ratingThresholds: typeof schema.ratingThresholds.$inferSelect | null;
  };
}

export interface RecentSubmissionEntry {
  id: number;
  submittedAt: Date;
  userName: string;
  userShortName: string;
  userId: number;
  quizName: string | null;
}

export async function calculateCourseRanking(
  realCourse: CourseWithThresholds,
  filterStudentIds?: string[],
): Promise<{
  ranking: LeaderboardUserEntry[];
  recentSubmissions: RecentSubmissionEntry[];
}> {
  if (filterStudentIds && filterStudentIds.length === 0) {
    return { ranking: [], recentSubmissions: [] };
  }

  const userWhereClause = filterStudentIds
    ? and(
        eq(schema.users.courseId, realCourse.id),
        inArray(schema.users.studentId, filterStudentIds),
      )
    : eq(schema.users.courseId, realCourse.id);

  // Get all users for the specified course (optionally filtered by student IDs)
  const users = await db.query.users.findMany({
    where: userWhereClause,
    with: {
      topicRatings: {
        where: eq(schema.topicRatings.courseId, realCourse.id),
      },
      quizzes: {
        with: {
          question: true,
        },
      },
    },
  });

  if (!users.length) {
    return { ranking: [], recentSubmissions: [] };
  }

  const courseName = realCourse.name || `Course ${realCourse.id}`;

  const availableQuestions = and(
    eq(schema.questions.courseId, realCourse.id),
    eq(schema.questions.isAvailable, true),
  );
  const submissionWhere = filterStudentIds
    ? and(availableQuestions, inArray(schema.users.studentId, filterStudentIds))
    : availableQuestions;

  // Get total question count for this course (to detect course completion per student)
  const [questionCountRow] = await db
    .select({ value: count() })
    .from(schema.questions)
    .where(availableQuestions);
  const totalCourseQuestions = Number(questionCountRow?.value ?? 0);

  // Get last 5 recent submissions for the course (optionally filtered by student IDs)
  const recentSubmissions = await db
    .select({
      id: schema.quizzes.id,
      submittedAt: schema.quizzes.submittedAt,
      studentId: schema.users.studentId,
      userName: schema.users.name,
      userShortName: schema.users.shortName,
      quizName: schema.questions.quizName,
      lesson: schema.questions.lesson,
    })
    .from(schema.quizzes)
    .innerJoin(schema.users, eq(schema.quizzes.userId, schema.users.id))
    .innerJoin(
      schema.questions,
      eq(schema.quizzes.questionId, schema.questions.id),
    )
    .where(submissionWhere)
    .orderBy(desc(schema.quizzes.submittedAt))
    .limit(5);

  // Filter quizzes per user to only those belonging to this course
  const usersWithCourseQuizzes = users.map((u) => ({
    ...u,
    courseQuizzes: u.quizzes.filter(
      (q) => q.question.courseId === realCourse.id && q.question.isAvailable,
    ),
  }));

  // Calculate max quizzes completed by any user
  const maxQuizzesCompleted = Math.max(
    ...usersWithCourseQuizzes.map((u) => u.courseQuizzes.length),
    0,
  );

  // Check if debt calculation is valid
  const isDebtValid =
    realCourse.showDebt &&
    realCourse.assignmentCount > 0 &&
    maxQuizzesCompleted <= realCourse.assignmentCount;

  // Calculate average rating as weighted average of topic ratings for each user
  const ranking: LeaderboardUserEntry[] = usersWithCourseQuizzes
    .map((user) => {
      let averageRating = 1500; // Default rating

      // Calculate weighted average of topic ratings if available
      if (user.topicRatings.length > 0) {
        let totalRatingSum = 0;
        let totalSubmissions = 0;

        for (const topicRating of user.topicRatings) {
          totalRatingSum +=
            topicRating.rating * topicRating.submissionCount;
          totalSubmissions += topicRating.submissionCount;
        }

        if (totalSubmissions > 0) {
          averageRating = totalRatingSum / totalSubmissions;
        }
      }

      const quizzesCompleted = user.courseQuizzes.length;
      const debt = isDebtValid
        ? Math.max(0, realCourse.assignmentCount - quizzesCompleted)
        : 0;
      const courseCompleted =
        totalCourseQuestions > 0 && quizzesCompleted >= totalCourseQuestions;
      const showStreak = realCourse.showStreak ?? true;
      const streak =
        showStreak && !courseCompleted
          ? calculateCurrentStreak(
              user.courseQuizzes.map((q) => new Date(q.submittedAt)),
            )
          : 0;

      return {
        id: parseInt(user.studentId), // Canvas user ID as number
        name: user.name,
        shortName: user.shortName,
        course: {
          courseId: parseInt(realCourse.id || "0"),
          courseName,
          rating: Math.round(averageRating), // Weighted average rating across all topics
          quizzesCompleted, // Number of completed quizzes
          debt, // Number of assignments not completed
          streak, // Current consecutive active days in this course
          courseCompleted, // True when user has completed every quiz in this course
          quote: realCourse.quote, // Course quote
          quoteAuthor: realCourse.quoteAuthor,
          showDebt: realCourse.showDebt,
          showStreak,
          assignmentCount: realCourse.assignmentCount,
          customRatingThresholds: realCourse.customRatingThresholds || false,
          ratingThresholds: realCourse.customRatingThresholds
            ? realCourse.ratingThresholds || null
            : null,
        },
      };
    })
    .sort((a, b) => b.course.rating - a.course.rating);

  return {
    ranking,
    recentSubmissions: recentSubmissions.map((submission) => ({
      id: submission.id,
      submittedAt: submission.submittedAt,
      userName: submission.userName,
      userShortName: submission.userShortName,
      userId: parseInt(submission.studentId),
      quizName: submission.lesson || submission.quizName,
    })),
  };
}
