import type { LoaderFunctionArgs } from 'react-router';
import page from '../../src/flashcards/climb/page.html?raw';
import { tenantDbFor } from '../../server/db/index';
import { cloudflareCtx } from '../../app/load-context';
import { requireLearner } from '../../server/services/auth';
import * as flashcardsSvc from '../../server/services/flashcards';
import * as curriculaSvc from '../../server/services/vocab-curricula';
import { climbWords, scriptJson } from '../../shared/logic/climb';

/**
 * Team climb: the projector game where teams race up a mountain by answering vocabulary questions.
 *
 * A resource route on purpose, like docs.api.tsx: the game is one standalone document with its own
 * full-screen look, so neither the app shell nor `src/styles/app.css` may reach into it. Link to it
 * with a full page load, never a client navigation. It runs entirely in the browser and records
 * nothing: teams are not students, so there is no result to store.
 *
 * Every deck of the same book travels with the page, so the teacher can mix units in the game's own
 * setup screen. A deck outside any book is sent alone.
 */
export async function loader({ request, context, params }: LoaderFunctionArgs) {
  const env = context.get(cloudflareCtx).env;
  const su = await requireLearner(request, env);
  const db = tenantDbFor(env, su);
  const topic = await flashcardsSvc.getTopicBySlug(db, params.slug!);
  if (!topic) throw new Response('Not found', { status: 404 });

  const units = await curriculaSvc.unitsByTopic(db);
  const book = units[topic.id]?.curriculumId;
  const topics = book ? await flashcardsSvc.listTopics(db) : [];
  const siblings = topics
    .filter((tp) => units[tp.id]?.curriculumId === book)
    .sort((a, b) => units[a.id].unitNo - units[b.id].unitNo);
  const decks = siblings.length ? siblings : [topic];

  const words = await Promise.all(decks.map((d) => flashcardsSvc.listWords(db, d.id)));
  const data = {
    book: book ?? topic.id,
    current: topic.id,
    exit: `/vocabulary/${encodeURIComponent(topic.slug ?? topic.id)}`,
    decks: decks
      .map((d, i) => ({
        id: d.id,
        no: units[d.id]?.unitNo ?? null,
        name: d.name,
        words: climbWords(words[i]),
      }))
      .filter((d) => d.words.length > 0 || d.id === topic.id),
  };
  // A function replacer: `$&` in a word must not be read as a replacement pattern.
  return new Response(
    page.replace('/*CLIMB_DATA*/ null', () => scriptJson(data)),
    {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' },
    },
  );
}
