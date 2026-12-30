import { describe, it, expect } from 'vitest';
import {
  ChangePasswordInput,
  FormBool,
  InviteInput,
  NewPassword,
  RedeemInviteInput,
  StudentCreateInput,
  MaterialInput,
  AssessmentTypeInput,
  BehaviorTypeInput,
  NotifPrefsInput,
  QuestionInput,
  QuestionInputBase,
  ReviewSettingsInput,
  TestInput,
  parsePatch,
} from '../shared/schemas';

describe('FormBool', () => {
  it("reads 'false' as false, not as a truthy string", () => {
    expect(FormBool.parse('false')).toBe(false);
  });

  it('reads the other wire spellings of false', () => {
    for (const v of ['0', 'off', 'no', '', 'False', ' FALSE ']) {
      expect(FormBool.parse(v)).toBe(false);
    }
  });

  it("reads 'true' and checkbox 'on' as true", () => {
    for (const v of ['true', 'on', 'yes', '1', 'True']) {
      expect(FormBool.parse(v)).toBe(true);
    }
  });

  it('passes real booleans through — the JSON API sends those', () => {
    expect(FormBool.parse(true)).toBe(true);
    expect(FormBool.parse(false)).toBe(false);
  });

  it('rejects values that are neither a boolean nor a string', () => {
    expect(FormBool.safeParse({}).success).toBe(false);
    expect(FormBool.safeParse(null).success).toBe(false);
  });
});

describe('InviteInput', () => {
  // A freshly generated invite posts used='false'. Coercing that to `true` made
  // the code arrive already spent: struck through in the list, and rejected by
  // redemption because it filters on !used.
  it('keeps a newly generated invite unused', () => {
    const parsed = InviteInput.parse({
      code: 'ABC-123',
      role: 'Student',
      createdAt: '2026-07-28',
      used: 'false',
    });
    expect(parsed.used).toBe(false);
  });

  it('still honours used=true', () => {
    expect(InviteInput.parse({ code: 'ABC-123', role: 'Staff', used: 'true' }).used).toBe(true);
  });

  it('defaults to unused when the field is absent', () => {
    expect(InviteInput.parse({ code: 'ABC-123', role: 'Parent' }).used).toBe(false);
  });
});

describe('StudentCreateInput', () => {
  // The parent section is optional: leaving it blank must still add the student, and the
  // action decides whether to create a parent by whether parentName came back non-empty.
  it('accepts a student with no parent entered', () => {
    const parsed = StudentCreateInput.parse({ name: 'Solo', classIds: [] });
    expect(parsed.name).toBe('Solo');
    expect(parsed.parentName ?? null).toBeNull();
  });

  it('carries the inline parent fields through', () => {
    const parsed = StudentCreateInput.parse({
      name: 'With Parent',
      grade: '9',
      classIds: [],
      parentName: '  Mai Nguyễn  ',
      parentRelation: 'Mother',
      parentPhone: '0900000000',
    });
    expect(parsed.parentName).toBe('Mai Nguyễn');
    expect(parsed.parentRelation).toBe('Mother');
    expect(parsed.parentPhone).toBe('0900000000');
  });

  it('carries an existing parent id for the sibling case', () => {
    const parsed = StudentCreateInput.parse({
      name: 'Sibling',
      classIds: [],
      parentId: 'parent-uuid',
    });
    expect(parsed.parentId).toBe('parent-uuid');
    expect(parsed.parentName ?? null).toBeNull();
  });

  // It extends StudentInput, so /api/students keeps working for shipped mobile builds.
  it('still accepts the legacy guardian string', () => {
    expect(
      StudentCreateInput.parse({ name: 'Old', guardian: 'Bố Nam', classIds: [] }).guardian,
    ).toBe('Bố Nam');
  });
});

describe('form toggles can be switched off', () => {
  it('un-favorites a material', () => {
    expect(MaterialInput.parse({ title: 'Notes', favorite: 'false' }).favorite).toBe(false);
    expect(parsePatch(MaterialInput, { favorite: 'false' }).data).toEqual({ favorite: false });
  });

  it('deactivates an assessment type', () => {
    expect(AssessmentTypeInput.parse({ name: 'Quiz', active: 'false' }).active).toBe(false);
  });

  it('turns notification prefs off', () => {
    const parsed = NotifPrefsInput.parse({
      classReminders: 'false',
      studyNudges: 'false',
    });
    expect(parsed).toMatchObject({
      classReminders: false,
      studyNudges: false,
    });
  });
});

describe('QuestionInput', () => {
  const opts = [
    { id: 'a', text: 'Hà Nội' },
    { id: 'b', text: 'Huế' },
  ];

  it('accepts one question of each type', () => {
    expect(
      QuestionInput.safeParse({ type: 'mcq', prompt: 'Capital?', options: opts, answerKey: 'a' })
        .success,
    ).toBe(true);
    expect(
      QuestionInput.safeParse({
        type: 'multi',
        prompt: 'Which are cities?',
        options: opts,
        answerKey: ['a', 'b'],
      }).success,
    ).toBe(true);
    expect(
      QuestionInput.safeParse({ type: 'text', prompt: 'Capital?', answerKey: ['Hà Nội', 'Ha Noi'] })
        .success,
    ).toBe(true);
    expect(QuestionInput.safeParse({ type: 'essay', prompt: 'Discuss the river.' }).success).toBe(
      true,
    );
  });

  it('rejects an mcq answer key that is not one of the options', () => {
    const r = QuestionInput.safeParse({
      type: 'mcq',
      prompt: 'Capital?',
      options: opts,
      answerKey: 'z',
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].path).toEqual(['answerKey']);
  });

  it('rejects an mcq with a single option', () => {
    const r = QuestionInput.safeParse({
      type: 'mcq',
      prompt: 'Capital?',
      options: [opts[0]],
      answerKey: 'a',
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].path).toEqual(['options']);
  });

  it('rejects a multi with no correct answers', () => {
    expect(
      QuestionInput.safeParse({ type: 'multi', prompt: 'Pick', options: opts, answerKey: [] })
        .success,
    ).toBe(false);
  });

  it('rejects a multi key that is not an option', () => {
    expect(
      QuestionInput.safeParse({
        type: 'multi',
        prompt: 'Pick',
        options: opts,
        answerKey: ['a', 'z'],
      }).success,
    ).toBe(false);
  });

  it('rejects a text question carrying options', () => {
    const r = QuestionInput.safeParse({
      type: 'text',
      prompt: 'Capital?',
      options: opts,
      answerKey: ['Hà Nội'],
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues.some((i) => i.path[0] === 'options')).toBe(true);
  });

  it('rejects a text question with no accepted answers', () => {
    expect(
      QuestionInput.safeParse({ type: 'text', prompt: 'Capital?', answerKey: [] }).success,
    ).toBe(false);
  });

  it('rejects an essay with an answer key or options', () => {
    expect(
      QuestionInput.safeParse({ type: 'essay', prompt: 'Discuss', answerKey: 'anything' }).success,
    ).toBe(false);
    expect(
      QuestionInput.safeParse({ type: 'essay', prompt: 'Discuss', options: opts }).success,
    ).toBe(false);
  });

  // Patches parse the unrefined base: a prompt-only edit carries no type, so the per-type
  // answer-key rules cannot be evaluated. See the comment on QuestionInputBase.
  it('patches a prompt on its own', () => {
    expect(parsePatch(QuestionInputBase, { prompt: 'Capital of Vietnam?' }).data).toEqual({
      prompt: 'Capital of Vietnam?',
    });
  });
});

describe('TestInput', () => {
  // A blank time-limit field must clear the limit, not be silently dropped from the patch,
  // or a teacher could never remove a limit once saved. null has to survive parsePatch.
  it('accepts a null time limit and keeps it through a patch', () => {
    expect(TestInput.safeParse({ title: 'Kiểm tra 15 phút', timeLimitMinutes: null }).success).toBe(
      true,
    );
    expect(parsePatch(TestInput, { timeLimitMinutes: null }).data).toEqual({
      timeLimitMinutes: null,
    });
  });

  it('rejects a zero or out-of-range time limit', () => {
    expect(TestInput.safeParse({ title: 'T', timeLimitMinutes: 0 }).success).toBe(false);
    expect(TestInput.safeParse({ title: 'T', timeLimitMinutes: 301 }).success).toBe(false);
  });
});

describe('ReviewSettingsInput', () => {
  // The admin builds the ladder row by row, so the form posts one comma-separated field: a
  // FormData's repeated keys would collapse to a single value on the way into the route.
  it('reads the ladder out of one comma-separated field', () => {
    expect(ReviewSettingsInput.parse({ intervals: '3,5,7,14,30' })).toEqual({
      intervals: [3, 5, 7, 14, 30],
    });
  });

  it('takes a ladder of any length the form can build, including one rung', () => {
    expect(ReviewSettingsInput.parse({ intervals: '4' })).toEqual({ intervals: [4] });
    expect(ReviewSettingsInput.parse({ intervals: [1, 2, 3, 4, 5, 6, 7] }).intervals).toHaveLength(
      7,
    );
  });

  it('refuses an empty ladder and one past the length ceiling', () => {
    expect(ReviewSettingsInput.safeParse({ intervals: '' }).success).toBe(false);
    expect(ReviewSettingsInput.safeParse({ intervals: '1,1,1,1,1,1,1,1,1,1,1,1,1' }).success).toBe(
      false,
    );
  });

  it('refuses a ladder that shortens as it climbs, whatever its length', () => {
    expect(ReviewSettingsInput.safeParse({ intervals: '3,5,4' }).success).toBe(false);
  });

  // Zero is legal on purpose: it means "due again today", the only way to walk a whole cycle
  // without waiting three real days.
  it('allows a same-day first rung but no negatives or anything past a year', () => {
    expect(ReviewSettingsInput.safeParse({ intervals: '0,5,7' }).success).toBe(true);
    expect(ReviewSettingsInput.safeParse({ intervals: '-1,5,7' }).success).toBe(false);
    expect(ReviewSettingsInput.safeParse({ intervals: '3,5,366' }).success).toBe(false);
  });
});

describe('NewPassword', () => {
  it('rejects anything under 8 characters', () => {
    expect(NewPassword.safeParse('short7x').success).toBe(false);
    expect(NewPassword.safeParse('a').success).toBe(false);
    expect(NewPassword.safeParse('').success).toBe(false);
  });

  it('accepts 8 characters and the seeded test password', () => {
    expect(NewPassword.safeParse('12345678').success).toBe(true);
    expect(NewPassword.safeParse('mochi123').success).toBe(true);
    expect(NewPassword.safeParse('e2e-pass-123').success).toBe(true);
  });

  it('is the rule RedeemInviteInput and ChangePasswordInput both use', () => {
    expect(
      RedeemInviteInput.safeParse({ code: 'ABC-123', name: 'A', password: 'short' }).success,
    ).toBe(false);
    expect(
      ChangePasswordInput.safeParse({ currentPassword: 'x', newPassword: 'short' }).success,
    ).toBe(false);
  });
});

describe('BehaviorTypeInput points', () => {
  const parse = (points: unknown) =>
    BehaviorTypeInput.safeParse({ name: 'x', points, color: 'blue' }).success;

  it('accepts -10 to 10 with one decimal, as a number or a string', () => {
    for (const v of [-10, 10, 0.3, '-2.5']) expect(parse(v)).toBe(true);
  });

  it('refuses out of range, two decimals, blank and text', () => {
    for (const v of [10.1, -10.1, 0.25, '', 'abc']) expect(parse(v)).toBe(false);
  });

  it('leaves active out of a patch that did not send it', () => {
    const r = parsePatch(BehaviorTypeInput, { name: 'x' });
    expect(r.success).toBe(true);
    expect(r.data).not.toHaveProperty('active');
  });
});
