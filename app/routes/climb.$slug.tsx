import { redirect, type LoaderFunctionArgs } from 'react-router';
import page from '../../src/flashcards/climb/page.html?raw';
import inspector from '../../src/flashcards/climb/inspector.html?raw';
import { tenantDbFor } from '../../server/db/index';
import { cloudflareCtx } from '../../app/load-context';
import { requireLearner } from '../../server/services/auth';
import * as flashcardsSvc from '../../server/services/flashcards';
import * as curriculaSvc from '../../server/services/vocab-curricula';
import { climbWords, scriptJson } from '../../shared/logic/climb';
import { DEV_ACCOUNT_EMAIL } from '../../shared/dev-account';

/**
 * Team climb: the projector game where teams race up a mountain by answering vocabulary questions.
 *
 * A resource route on purpose, like docs.api.tsx: the game is one standalone document with its own
 * full-screen look, so neither the app shell nor `src/styles/app.css` may reach into it. Link to it
 * with a full page load, never a client navigation. It runs entirely in the browser and records
 * nothing: teams are not students, so there is no result to store.
 *
 * Units are chosen inside the game. `/climb` opens on a whole book, `/climb/:slug` on that deck's
 * book with the deck already picked, and `?book=` switches book from the game's setup screen. Decks
 * outside any book form a group of their own.
 *
 * The page itself carries only the names of the books. `/climb?units=<book id>` gives the decks of one
 * book, asked for when that book is opened, and `/climb?words=<deck id>` the words of one deck, asked
 * for when the deck is picked. Nothing is prepared before it is needed: a whole book in one request
 * used over a second of CPU, and the Workers Free plan allows 10 ms.
 */
export async function loader({ request, context, params }: LoaderFunctionArgs) {
  const env = context.get(cloudflareCtx).env;
  const su = await requireLearner(request, env);
  const db = tenantDbFor(env, su);

  const query = new URL(request.url).searchParams;
  const fresh = { headers: { 'Cache-Control': 'private, no-store' } };

  const wanted = query.get('words');
  if (wanted) {
    const deck = await flashcardsSvc.getTopicBySlug(db, wanted);
    if (!deck) throw new Response('Not found', { status: 404 });
    return Response.json(climbWords(await flashcardsSvc.listWords(db, deck.id)), fresh);
  }

  const opened = query.get('units');
  if (opened) return Response.json(await curriculaSvc.playableDecks(db, opened), fresh);

  const topic = params.slug ? await flashcardsSvc.getTopicBySlug(db, params.slug) : null;
  if (params.slug && !topic) throw new Response('Not found', { status: 404 });

  const [books, asked] = await Promise.all([
    curriculaSvc.playableBooks(db),
    topic ? curriculaSvc.bookOfDeck(db, topic.id) : query.get('book'),
  ]);
  const book = books.find((b) => b.id === asked)?.id ?? books[0]?.id;
  if (!book) return redirect('/vocabulary');

  const data = {
    book,
    books,
    current: topic?.id ?? null,
    exit: topic ? `/vocabulary/${encodeURIComponent(topic.slug ?? topic.id)}` : '/vocabulary',
  };
  // The app shell's Alt+hover inspector cannot reach a standalone document, so it gets its own copy.
  const html =
    su.account.email === DEV_ACCOUNT_EMAIL
      ? page.replace('</body>', () => `${inspector}</body>`)
      : page;
  // A function replacer: `$&` in a word must not be read as a replacement pattern.
  return new Response(
    html.replace('/*CLIMB_DATA*/ null', () => scriptJson(data)),
    {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' },
    },
  );
}
