import { expect, test } from "bun:test";
import { replayRatings } from "../src/utils/ratingHistory.js";

function quiz(id: number, score: number, types: string[] = ["A"]) {
  return {
    id,
    score,
    maxScore: 10,
    submittedAt: new Date(Date.UTC(2026, 11, 21, 0, id)),
    question: { types, quizName: "Quiz " + id, lesson: null },
  };
}

test("30 quizzes across four topics produce 30 chronological ratings", () => {
  const quizzes = Array.from({ length: 30 }, (_, i) =>
    quiz(i, 10, [String(i % 4)]),
  );
  const { history } = replayRatings(quizzes.reverse());
  expect(history).toHaveLength(30);
  expect(history[0]).toMatchObject({
    quizName: "Quiz 0",
    rating: 1550,
    change: 50,
  });
  expect(history.at(-1)?.rating).toBe(Math.round((1850 * 14 + 1900 * 16) / 30));
});

test("weights repeated topics by count and emits one point for a multi-topic quiz", () => {
  const { history } = replayRatings([
    quiz(1, 10),
    quiz(2, 10),
    quiz(3, 0, ["A", "B"]),
  ]);
  expect(history.map((p) => p.rating)).toEqual([1550, 1600, 1525]);
  expect(history.map((p) => p.change)).toEqual([50, 50, -75]);
});

test("ties use quiz row ID, and unchanged ratings still appear", () => {
  const first = quiz(1, 0);
  const second = { ...quiz(2, 5), submittedAt: first.submittedAt };
  const { history } = replayRatings([second, first]);
  expect(history.map((p) => p.change)).toEqual([-50, 0]);
  expect(replayRatings([]).history).toEqual([]);
});
