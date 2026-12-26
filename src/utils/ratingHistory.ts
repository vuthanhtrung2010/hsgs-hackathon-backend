import type { Course } from "../types.js";

export function topicRatingChange(accuracy: number) {
  return Math.round((accuracy - 0.5) * 100);
}

interface RatedQuiz {
  id: number;
  submittedAt: Date;
  score: number;
  maxScore: number;
  question: { types: string[]; quizName: string; lesson: string | null };
}

// Topic rows are mutable snapshots. Replay the same updates as sync in
// submission order, weighting each topic by its count at that point in time.
export function replayRatings(quizzes: RatedQuiz[]) {
  const topics = new Map<string, { rating: number; count: number }>();
  let weightedSum = 0;
  let totalCount = 0;
  let rating = 1500;

  const history: Course["ratingChanges"] = [...quizzes]
    .sort(
      (a, b) =>
        a.submittedAt.getTime() - b.submittedAt.getTime() || a.id - b.id,
    )
    .map(({ submittedAt, question, score, maxScore }) => {
      const previous = rating;
      const accuracy = score / maxScore;
      if (maxScore > 0 && Number.isFinite(accuracy)) {
        const delta = topicRatingChange(accuracy);
        for (const topic of question.types) {
          const state = topics.get(topic) ?? { rating: 1500, count: 0 };
          weightedSum -= state.rating * state.count;
          state.rating += delta;
          state.count++;
          weightedSum += state.rating * state.count;
          totalCount++;
          topics.set(topic, state);
        }
      }
      if (totalCount) rating = Math.round(weightedSum / totalCount);
      return {
        date: submittedAt.toISOString(),
        quizName: question.lesson || question.quizName,
        rating,
        change: rating - previous,
      };
    });
  return { history, topics };
}
