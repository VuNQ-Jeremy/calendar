import { and, asc, desc, eq, exists, isNull, sql, type SQL } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import {
  curriculumUnits,
  flashcardTopics,
  flashcardWords,
  scoreRecords,
  unitTests,
  vocabCurricula,
  vocabWordTopics,
} from '../db/schema';
import { chunk, rowsPerStatement, type TenantDb } from '../db/index';
import type {
  CurriculumUnitInput,
  VocabCurriculumInput,
  VocabImportUnit,
} from '../../shared/schemas';
import { record, recordCreate } from './audit';

/**
 * Curricula — the books a grade is taught from, and the units inside them.
 *
 * Two-tier, exactly like `flashcardTopics`: `tenant_id NULL` is the platform library that every
 * school reads through `db.pool()`, and a non-null value is that school's own private book. Reads use
 * `pool`, writes check ownership first, because "can see it" and "may edit it" are different
 * questions — a library row is visible to everyone and editable only by a platform admin.
 *
 * A unit is a row of its own (`curriculumUnits`, since 0058) and decks hang off it through
 * `flashcardTopics.unitId`. Everything downstream — games, homework, garden, mastery, the mobile
 * bundle — still keys on the deck's id and knows nothing about units.
 */

export type VocabCurriculumRow = {
  id: string;
  /** NULL means the shared platform library. */
  tenantId: string | null;
  gradeLevelId: string | null;
  name: string;
  slug: string;
  publisher: string | null;
  description: string | null;
  active: boolean;
  sortOrder: number;
  createdAt: string | null;
  /** Units filed under it that this school can see. */
  unitCount: number;
};

/** Thrown as a Response so a route can hand it straight back. */
const fail = (error: string, status: number) => Response.json({ error }, { status });

function slugify(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'curriculum';
}

/**
 * Append -2, -3… until the slug is free across the READABLE POOL.
 *
 * `pool`, not `own`, for the same reason `flashcardTopics.uniqueSlug` uses it: a school slug that
 * collided with a library one would make that URL ambiguous rather than merely duplicated. This is
 * also why the migration puts a plain index on `slug` and not a UNIQUE one — a UNIQUE index would
 * fail the insert instead of letting us pick the next free suffix.
 */
async function uniqueSlug(db: TenantDb, base: string, excludeId?: string): Promise<string> {
  const rows = await db.raw
    .select({ id: vocabCurricula.id, slug: vocabCurricula.slug })
    .from(vocabCurricula)
    .where(db.pool(vocabCurricula));
  const taken = new Set(rows.filter((r) => r.id !== excludeId).map((r) => r.slug));
  taken.add('new');
  taken.add('import');
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/** Everything this school may read: its own books plus the shared library. */
export async function list(db: TenantDb): Promise<VocabCurriculumRow[]> {
  const rows = await db.raw
    .select({
      id: vocabCurricula.id,
      tenantId: vocabCurricula.tenantId,
      gradeLevelId: vocabCurricula.gradeLevelId,
      name: vocabCurricula.name,
      slug: vocabCurricula.slug,
      publisher: vocabCurricula.publisher,
      description: vocabCurricula.description,
      active: vocabCurricula.active,
      sortOrder: vocabCurricula.sortOrder,
      createdAt: vocabCurricula.createdAt,
      unitCount: sql<number>`count(${curriculumUnits.id})`,
    })
    .from(vocabCurricula)
    // A LEFT JOIN so a book with no units yet still lists. The unit side is pool-fenced too: a
    // library curriculum must not report another school's units in its count.
    .leftJoin(
      curriculumUnits,
      and(eq(curriculumUnits.curriculumId, vocabCurricula.id), db.pool(curriculumUnits)),
    )
    .where(db.pool(vocabCurricula))
    .groupBy(vocabCurricula.id)
    .orderBy(asc(vocabCurricula.sortOrder), asc(vocabCurricula.name));
  return rows.map((r) => ({ ...r, active: Boolean(r.active), unitCount: Number(r.unitCount) }));
}

/**
 * Refuse a write this caller may not make.
 *
 * A library row (`tenantId IS NULL`) is editable only by a platform admin; another school's row must
 * look like it does not exist, which is what `pool` returning nothing achieves.
 */
async function assertWritable(
  db: TenantDb,
  id: string,
  isPlatformAdmin: boolean,
): Promise<{ tenantId: string | null }> {
  const rows = await db.raw
    .select({ tenantId: vocabCurricula.tenantId })
    .from(vocabCurricula)
    .where(db.pool(vocabCurricula, eq(vocabCurricula.id, id)))
    .limit(1);
  const row = rows[0];
  if (!row) throw fail('not_found', 404);
  if (row.tenantId === null && !isPlatformAdmin) throw fail('library_read_only', 403);
  return row;
}

export async function create(
  db: TenantDb,
  input: VocabCurriculumInput,
  opts: { intoLibrary?: boolean; isPlatformAdmin: boolean },
): Promise<VocabCurriculumRow> {
  if (opts.intoLibrary && !opts.isPlatformAdmin) throw fail('library_read_only', 403);
  const id = crypto.randomUUID();
  const slug = await uniqueSlug(db, slugify(input.name));
  const values = {
    id,
    gradeLevelId: input.gradeLevelId ?? null,
    name: input.name,
    slug,
    publisher: input.publisher ?? null,
    description: input.description ?? null,
    active: input.active,
    sortOrder: input.sortOrder ?? 0,
    createdAt: new Date().toISOString(),
  };
  if (opts.intoLibrary) {
    // tenant-unscoped: a platform-library row is deliberately tenant_id NULL, which `db.insert`
    // cannot express because it stamps the acting school on every row.
    await db.raw.insert(vocabCurricula).values({ ...values, tenantId: null });
  } else {
    await db.insert(vocabCurricula).values(values);
  }
  recordCreate('vocab_curriculum', id, {
    ...values,
    tenantId: opts.intoLibrary ? null : db.tenantId,
  });
  const rows = await list(db);
  return rows.find((r) => r.id === id)!;
}

export async function update(
  db: TenantDb,
  id: string,
  patch: Partial<VocabCurriculumInput>,
  opts: { isPlatformAdmin: boolean },
): Promise<void> {
  await assertWritable(db, id, opts.isPlatformAdmin);
  const set: Partial<typeof vocabCurricula.$inferInsert> = {};
  if (patch.name !== undefined) {
    set.name = patch.name;
    set.slug = await uniqueSlug(db, slugify(patch.name), id);
  }
  if (patch.gradeLevelId !== undefined) set.gradeLevelId = patch.gradeLevelId ?? null;
  if (patch.publisher !== undefined) set.publisher = patch.publisher ?? null;
  if (patch.description !== undefined) set.description = patch.description ?? null;
  if (patch.active !== undefined) set.active = patch.active;
  if (patch.sortOrder !== undefined && patch.sortOrder != null) set.sortOrder = patch.sortOrder;
  if (!Object.keys(set).length) return;
  // `db.raw`, fenced by the id the ownership check above already resolved through `pool`: a library
  // row has no tenant_id to match, so `db.update` would silently update nothing.
  // tenant-unscoped: two-tier pool row; `assertWritable` is the fence.
  await db.raw.update(vocabCurricula).set(set).where(eq(vocabCurricula.id, id));
  record({ action: 'update', entityType: 'vocab_curriculum', entityId: id, after: set });
}

/** 409 when these units have any score: a unit test's, or one from the whole-class sheet. */
async function assertNoScores(db: TenantDb, units: SQL): Promise<void> {
  // tenant-unscoped: a shared unit can hold ANOTHER school's scores, and those must block it too.
  // Only the fact that a row exists is used; nothing about it leaves this function.
  const rows = await db.raw
    .select({ id: unitTests.id })
    .from(unitTests)
    .innerJoin(curriculumUnits, eq(curriculumUnits.id, unitTests.unitId))
    .where(units)
    .limit(1);
  // tenant-unscoped: as above.
  const sheet = await db.raw
    .select({ id: scoreRecords.id })
    .from(scoreRecords)
    .innerJoin(curriculumUnits, eq(curriculumUnits.id, scoreRecords.unitId))
    .where(units)
    .limit(1);
  if (rows[0] || sheet[0]) throw fail('unit_has_scores', 409);
}

export async function remove(
  db: TenantDb,
  id: string,
  opts: { isPlatformAdmin: boolean },
): Promise<void> {
  await assertWritable(db, id, opts.isPlatformAdmin);
  await assertNoScores(db, eq(curriculumUnits.curriculumId, id));
  record({ action: 'delete', entityType: 'vocab_curriculum', entityId: id });
  // The book's units cascade away; their decks survive with `unit_id` set to NULL by the FK and
  // become free-standing again, which is far kinder than cascading a book's worth of words.
  // tenant-unscoped: two-tier pool row; `assertWritable` is the fence.
  await db.raw.delete(vocabCurricula).where(eq(vocabCurricula.id, id));
}

export type CurriculumUnitRow = {
  id: string;
  /** NULL means a shared library unit. */
  tenantId: string | null;
  curriculumId: string;
  unitNo: number;
  name: string;
  /** Decks attached to it that this school can see. Zero is normal: a grammar-only unit. */
  deckCount: number;
};

/** Every unit this school may read, across all its books, in teaching order. */
export async function listUnits(db: TenantDb): Promise<CurriculumUnitRow[]> {
  const rows = await db.raw
    .select({
      id: curriculumUnits.id,
      tenantId: curriculumUnits.tenantId,
      curriculumId: curriculumUnits.curriculumId,
      unitNo: curriculumUnits.unitNo,
      name: curriculumUnits.name,
      deckCount: sql<number>`count(${flashcardTopics.id})`,
    })
    .from(curriculumUnits)
    .leftJoin(
      flashcardTopics,
      and(eq(flashcardTopics.unitId, curriculumUnits.id), db.pool(flashcardTopics)),
    )
    .where(db.pool(curriculumUnits))
    .groupBy(curriculumUnits.id)
    .orderBy(asc(curriculumUnits.unitNo), asc(curriculumUnits.name));
  return rows.map((r) => ({ ...r, deckCount: Number(r.deckCount) }));
}

/** 409 when this school already sees a unit with that number in the book. */
async function assertUnitNoFree(
  db: TenantDb,
  curriculumId: string,
  unitNo: number,
  excludeId?: string,
): Promise<void> {
  const rows = await db.raw
    .select({ id: curriculumUnits.id })
    .from(curriculumUnits)
    .where(
      db.pool(
        curriculumUnits,
        eq(curriculumUnits.curriculumId, curriculumId),
        eq(curriculumUnits.unitNo, unitNo),
      ),
    );
  if (rows.some((r) => r.id !== excludeId)) throw fail('unit_exists', 409);
}

/** The unit, if this caller may change it. Same two-tier rule as `assertWritable`. */
async function writableUnit(db: TenantDb, id: string, isPlatformAdmin: boolean) {
  const rows = await db.raw
    .select()
    .from(curriculumUnits)
    .where(db.pool(curriculumUnits, eq(curriculumUnits.id, id)))
    .limit(1);
  const row = rows[0];
  if (!row) throw fail('not_found', 404);
  if (row.tenantId === null && !isPlatformAdmin) throw fail('library_read_only', 403);
  return row;
}

/**
 * Add a unit to a book. A school may add its own units to a shared book; only a platform admin may
 * add a SHARED one, and only to a shared book — a private book has no other readers.
 */
export async function createUnit(
  db: TenantDb,
  input: CurriculumUnitInput,
  opts: { intoLibrary?: boolean; isPlatformAdmin: boolean },
): Promise<string> {
  const book = await db.raw
    .select({ tenantId: vocabCurricula.tenantId })
    .from(vocabCurricula)
    .where(db.pool(vocabCurricula, eq(vocabCurricula.id, input.curriculumId)))
    .limit(1);
  if (!book[0]) throw fail('curriculum_not_found', 404);
  if (opts.intoLibrary && (!opts.isPlatformAdmin || book[0].tenantId !== null)) {
    throw fail('library_read_only', 403);
  }
  await assertUnitNoFree(db, input.curriculumId, input.unitNo);
  const id = crypto.randomUUID();
  const values = { id, ...input, createdAt: new Date().toISOString() };
  if (opts.intoLibrary) {
    // tenant-unscoped: a library unit is deliberately tenant_id NULL.
    await db.raw.insert(curriculumUnits).values({ ...values, tenantId: null });
  } else {
    await db.insert(curriculumUnits).values(values);
  }
  recordCreate('curriculum_unit', id, values);
  return id;
}

/** Rename or renumber. Decks point at the unit's id, so renumbering moves nothing else. */
export async function updateUnit(
  db: TenantDb,
  id: string,
  input: { unitNo: number; name: string },
  opts: { isPlatformAdmin: boolean },
): Promise<void> {
  const before = await writableUnit(db, id, opts.isPlatformAdmin);
  await assertUnitNoFree(db, before.curriculumId, input.unitNo, id);
  const set = { unitNo: input.unitNo, name: input.name };
  // tenant-unscoped: two-tier pool row; `writableUnit` is the fence.
  await db.raw.update(curriculumUnits).set(set).where(eq(curriculumUnits.id, id));
  record({ action: 'update', entityType: 'curriculum_unit', entityId: id, before, after: set });
}

/** Delete a unit. Its decks survive as free-standing decks (FK ON DELETE SET NULL). */
export async function removeUnit(
  db: TenantDb,
  id: string,
  opts: { isPlatformAdmin: boolean },
): Promise<void> {
  const before = await writableUnit(db, id, opts.isPlatformAdmin);
  await assertNoScores(db, eq(curriculumUnits.id, id));
  // tenant-unscoped: two-tier pool row; `writableUnit` is the fence.
  await db.raw.delete(curriculumUnits).where(eq(curriculumUnits.id, id));
  record({ action: 'delete', entityType: 'curriculum_unit', entityId: id, before });
}

/** Put a deck in a unit, or take it out with null. */
export async function setUnit(
  db: TenantDb,
  topicId: string,
  unitId: string | null,
  opts: { isPlatformAdmin: boolean },
): Promise<void> {
  const decks = await db.raw
    .select({ tenantId: flashcardTopics.tenantId })
    .from(flashcardTopics)
    .where(db.pool(flashcardTopics, eq(flashcardTopics.id, topicId)))
    .limit(1);
  const deck = decks[0];
  if (!deck) throw fail('not_found', 404);
  if (deck.tenantId === null && !opts.isPlatformAdmin) throw fail('library_read_only', 403);
  if (unitId) {
    // Readable is enough for a school's own deck: adding it to a shared unit is the normal case. A
    // shared deck needs a shared unit, or every other school would see it point at nothing.
    const found = await db.raw
      .select({ tenantId: curriculumUnits.tenantId })
      .from(curriculumUnits)
      .where(db.pool(curriculumUnits, eq(curriculumUnits.id, unitId)))
      .limit(1);
    if (!found[0]) throw fail('unit_not_found', 404);
    if (deck.tenantId === null && found[0].tenantId !== null) throw fail('unit_not_shared', 409);
  }
  // tenant-unscoped: two-tier pool row; the ownership check above is the fence.
  await db.raw.update(flashcardTopics).set({ unitId }).where(eq(flashcardTopics.id, topicId));
  record({
    action: 'update',
    entityType: 'flashcard_topic',
    entityId: topicId,
    after: { unitId },
  });
}

/**
 * Create or extend the decks of a curriculum from a parsed workbook.
 *
 * A unit already numbered `unitNo` is EXTENDED, not replaced: re-importing a corrected file must not
 * orphan the mastery rows and results already pointing at those decks. Words already in the unit are
 * skipped by headword, so the operation is idempotent and a teacher can re-upload after fixing three
 * rows.
 *
 * Import always writes into THIS SCHOOL's tier, even when the curriculum is a shared one — a school
 * adding its own words to a shared book is normal, and letting an import mutate the library would
 * make one school's typo everybody's.
 */
export async function importUnits(
  db: TenantDb,
  curriculumId: string,
  units: VocabImportUnit[],
  opts: { isPlatformAdmin: boolean; intoLibrary?: boolean },
): Promise<{ units: number; words: number }> {
  if (opts.intoLibrary && !opts.isPlatformAdmin) throw fail('library_read_only', 403);
  const visible = await db.raw
    .select({ id: vocabCurricula.id, tenantId: vocabCurricula.tenantId })
    .from(vocabCurricula)
    .where(db.pool(vocabCurricula, eq(vocabCurricula.id, curriculumId)))
    .limit(1);
  if (!visible[0]) throw fail('curriculum_not_found', 404);

  // A shared unit inside a private book would be readable by schools that cannot see the book.
  if (opts.intoLibrary && visible[0].tenantId !== null) throw fail('library_read_only', 403);

  // Units already in the book, by number, and this tier's first deck in each. A school's import
  // lands in the shared unit when there is one, but always in the school's OWN deck.
  const inTier = opts.intoLibrary
    ? // tenant-unscoped: matching library rows, which by definition have tenant_id NULL.
      isNull(curriculumUnits.tenantId)
    : db.pool(curriculumUnits);
  const known = await db.raw
    .select({ id: curriculumUnits.id, unitNo: curriculumUnits.unitNo })
    .from(curriculumUnits)
    .where(and(eq(curriculumUnits.curriculumId, curriculumId), inTier));
  const unitIdByNo = new Map(known.map((r) => [r.unitNo, r.id]));
  const decks = await db.raw
    .select({ id: flashcardTopics.id, unitNo: curriculumUnits.unitNo })
    .from(flashcardTopics)
    .innerJoin(curriculumUnits, eq(curriculumUnits.id, flashcardTopics.unitId))
    .where(
      and(
        eq(curriculumUnits.curriculumId, curriculumId),
        opts.intoLibrary ? isNull(flashcardTopics.tenantId) : db.own(flashcardTopics),
      ),
    )
    .orderBy(asc(flashcardTopics.createdAt));
  const byNo = new Map<number, string>();
  for (const d of decks) if (!byNo.has(d.unitNo)) byNo.set(d.unitNo, d.id);

  const slugs = new Set<string>();
  let unitsTouched = 0;
  let wordsAdded = 0;

  for (const unit of units) {
    let topicId = byNo.get(unit.unitNo);
    if (!topicId) {
      let unitId = unitIdByNo.get(unit.unitNo);
      if (!unitId) {
        unitId = await createUnit(db, { curriculumId, unitNo: unit.unitNo, name: unit.name }, opts);
        unitIdByNo.set(unit.unitNo, unitId);
      }
      topicId = crypto.randomUUID();
      let slug = await uniqueSlug(db, slugify(`unit-${unit.unitNo}-${unit.name}`));
      // `uniqueSlug` reads committed rows, so two new units in one import could agree on a slug.
      while (slugs.has(slug)) slug = `${slug}-2`;
      slugs.add(slug);
      const topicValues = {
        id: topicId,
        name: unit.name,
        slug,
        description: null,
        color: 'violet',
        unitId,
        createdAt: new Date().toISOString(),
      };
      if (opts.intoLibrary) {
        // tenant-unscoped: a library deck is deliberately tenant_id NULL.
        await db.raw.insert(flashcardTopics).values({ ...topicValues, tenantId: null });
      } else {
        await db.insert(flashcardTopics).values(topicValues);
      }
      unitsTouched++;
    }

    // What is already in this unit, so a re-import adds nothing. Compared case-insensitively on the
    // headword, which is how a teacher would judge "already there".
    const present = await db.raw
      .select({ word: flashcardWords.word, sortOrder: flashcardWords.sortOrder })
      .from(flashcardWords)
      .where(eq(flashcardWords.topicId, topicId));
    const seen = new Set(present.map((r) => r.word.trim().toLowerCase()));
    let next = present.reduce((max, r) => Math.max(max, r.sortOrder), 0);

    const fresh = unit.words.filter((w) => {
      const key = w.word.trim().toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (!fresh.length) continue;
    // A pre-existing unit counts as touched only once it actually gains a word; a newly created one
    // was already counted when it was created.
    if (byNo.has(unit.unitNo)) unitsTouched++;

    const now = new Date().toISOString();
    const ops: BatchItem<'sqlite'>[] = [];
    for (const w of fresh) {
      const id = crypto.randomUUID();
      next += 1;
      // `sortOrder` is computed here rather than with the `nextIndex` SQL expression because this
      // loop already knows the running maximum, and an explicit value keeps the whole unit's
      // numbering contiguous even when a re-import interleaves with a concurrent single-word add.
      // tenant-unscoped: `flashcard_words` has no tenant_id; its deck is the fence, checked above.
      ops.push(
        db.raw.insert(flashcardWords).values({
          id,
          topicId,
          sortOrder: next,
          word: w.word,
          meaningVi: w.meaningVi,
          definitionEn: w.definitionEn ?? null,
          ipa: w.ipa ?? null,
          partOfSpeech: w.partOfSpeech ?? null,
          exampleEn: w.exampleEn ?? null,
          exampleAnswer: w.exampleAnswer ?? null,
          audioUrl: null,
          imageKey: null,
          createdAt: now,
        }),
      );
      const tags = (w.topicIds ?? []).slice(0, 5);
      if (tags.length) {
        ops.push(
          db.raw
            .insert(vocabWordTopics)
            .values(tags.map((vocabTopicId) => ({ wordId: id, vocabTopicId }))),
        );
      }
      wordsAdded++;
    }
    // Chunked so no single batch grows unbounded on a 90-word unit; each statement is a single-row
    // insert of ~12 columns, well inside D1's 100-parameter ceiling.
    for (const part of chunk(ops, rowsPerStatement(1))) {
      await db.batch(part as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]);
    }
  }

  // One event for the whole import, not N per word — the precedent `questionsSvc.createMany` sets.
  record({
    action: 'create',
    entityType: 'vocab_curriculum',
    entityId: curriculumId,
    meta: { importedUnits: unitsTouched, importedWords: wordsAdded },
  });
  return { units: unitsTouched, words: wordsAdded };
}

/**
 * Which book and unit each visible deck belongs to, as `topicId -> {unitId, curriculumId, unitNo}`.
 *
 * One query for the whole screen, so the rail can filter and every card can show its `Bài N` badge
 * without the loader fetching per deck.
 */
export async function unitsByTopic(
  db: TenantDb,
): Promise<Record<string, { unitId: string; curriculumId: string; unitNo: number }>> {
  const rows = await db.raw
    .select({
      id: flashcardTopics.id,
      unitId: curriculumUnits.id,
      curriculumId: curriculumUnits.curriculumId,
      unitNo: curriculumUnits.unitNo,
    })
    .from(flashcardTopics)
    .innerJoin(curriculumUnits, eq(curriculumUnits.id, flashcardTopics.unitId))
    .where(db.pool(flashcardTopics));
  return Object.fromEntries(rows.map(({ id, ...u }) => [id, u]));
}

/** Stands for "decks filed under no unit" wherever a book id is expected. */
export const LOOSE_BOOK = 'loose';

/**
 * The books that have at least one deck with words, in menu order, `LOOSE_BOOK` last with no name.
 *
 * Team climb opens on this. It asks only whether a deck has a word, so the cost follows the number
 * of decks and not the number of words.
 */
export async function playableBooks(db: TenantDb): Promise<{ id: string; name: string }[]> {
  const [used, books] = await Promise.all([
    db.raw
      .selectDistinct({ curriculumId: curriculumUnits.curriculumId })
      .from(flashcardTopics)
      .leftJoin(curriculumUnits, eq(curriculumUnits.id, flashcardTopics.unitId))
      .where(
        db.pool(
          flashcardTopics,
          exists(
            db.raw
              .select({ one: sql`1` })
              .from(flashcardWords)
              .where(eq(flashcardWords.topicId, flashcardTopics.id)),
          ),
        ),
      ),
    db.raw
      .select({ id: vocabCurricula.id, name: vocabCurricula.name })
      .from(vocabCurricula)
      .where(db.pool(vocabCurricula))
      .orderBy(asc(vocabCurricula.sortOrder), asc(vocabCurricula.name)),
  ]);
  const ids = new Set(used.map((u) => u.curriculumId ?? LOOSE_BOOK));
  return [...books, { id: LOOSE_BOOK, name: '' }].filter((b) => ids.has(b.id));
}

/** The decks of one book that have words, in unit order. Reads no other book. */
export async function playableDecks(
  db: TenantDb,
  bookId: string,
): Promise<{ id: string; no: number | null; name: string; count: number }[]> {
  const rows = await db.raw
    .select({
      id: flashcardTopics.id,
      no: curriculumUnits.unitNo,
      name: flashcardTopics.name,
      count: sql<number>`count(${flashcardWords.id})`,
    })
    .from(flashcardTopics)
    .leftJoin(curriculumUnits, eq(curriculumUnits.id, flashcardTopics.unitId))
    .innerJoin(flashcardWords, eq(flashcardWords.topicId, flashcardTopics.id))
    .where(
      db.pool(
        flashcardTopics,
        bookId === LOOSE_BOOK
          ? isNull(curriculumUnits.id)
          : eq(curriculumUnits.curriculumId, bookId),
      ),
    )
    .groupBy(flashcardTopics.id)
    .orderBy(asc(curriculumUnits.unitNo), desc(flashcardTopics.createdAt));
  return rows.map((r) => ({ ...r, count: Number(r.count) }));
}

/** The book a deck belongs to. */
export async function bookOfDeck(db: TenantDb, topicId: string): Promise<string> {
  const rows = await db.raw
    .select({ curriculumId: curriculumUnits.curriculumId })
    .from(flashcardTopics)
    .innerJoin(curriculumUnits, eq(curriculumUnits.id, flashcardTopics.unitId))
    .where(db.pool(flashcardTopics, eq(flashcardTopics.id, topicId)))
    .limit(1);
  return rows[0]?.curriculumId ?? LOOSE_BOOK;
}
