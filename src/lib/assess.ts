/**
 * Assessment vocabulary and score/behaviour maths.
 *
 * The implementation moved to shared/logic/assess.ts in phase 5 so the mobile app runs the
 * identical bucketing and statistics — the same treatment `dates`, `recurrence` and `flashcards`
 * already had. This file stays as the web's import path; the logic has no second copy.
 */
export {
  ATTENDANCE_META,
  ATTENDANCE_STATUSES,
  BEHAVIOR_META,
  BEHAVIOR_TYPES,
  DEFAULT_BEHAVIOR_TYPES,
  PROTECTED_BEHAVIOR_KEYS,
  ALWAYS_ACTIVE_BEHAVIOR_KEYS,
  behaviorPoints,
  behaviorView,
  incidentTypeKeys,
  offeredTypeKeys,
  SCORE_BANDS,
  bucketBehaviorByWeek,
  bucketBehaviorByWeekInMonth,
  classTestAverages,
  inOrder,
  moveId,
  monthWeekStarts,
  parsePastedColumn,
  parseQuestionCount,
  scoreBandId,
  scoreColorId,
  scoreStats,
  scoreStatsByClass,
  unitGroups,
  nextTestName,
  scoresForTest,
  TEST_KINDS,
  weekStart,
} from '../../shared/logic/assess';

export type {
  AttendanceStatusId,
  BehaviorTypeId,
  BehaviorTypeLike,
  ClassScoreLike,
  ClassScoreSummary,
  ScoreBook,
  ScoreUnit,
  ScoreTest,
  ScoreTestKind,
  ScoreBandId,
  ScoreColorId,
  ScoreStats,
  WeekBucket,
} from '../../shared/logic/assess';
