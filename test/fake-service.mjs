// A fake sign-in and a fake study progress service for the study page's saved progress. They follow the contract in
// ~/docs/life-in-the-uk/optional-sync-plan.md, and can be told to refuse the next call with a given status.
import { randomUUID } from 'node:crypto';

export const SIGN_IN = 'https://auth.amoraide.dev';
export const PROGRESS = 'https://lituk-service.amoraide.dev';
const PAGE = 'http://127.0.0.1';
const MAX_BODY = 32 * 1024;

export class Fake {
  constructor() {
    this.user = null; // {id, username} for the signed-in person, or null
    this.accounts = new Map(); // account id -> {generation, marks: Map(question id -> count)}
    this.refuse = []; // next progress-service answers to give instead: {status, json?}
    this.down = null; // while set, every progress-service call gets this: {status, json} or {abort: true}
    this.calls = []; // every call that reached the fakes: {host, method, path, body}
    this.origin = PAGE;
  }

  signIn(id, username = 'test-person') {
    this.user = { id, username };
  }

  signOut() {
    this.user = null;
  }

  account(id) {
    if (!this.accounts.has(id)) this.accounts.set(id, { generation: null, marks: new Map() });
    return this.accounts.get(id);
  }

  /** Marks the study progress service holds for an account, as an object of question id to count. */
  saved(id) {
    return Object.fromEntries(this.account(id).marks);
  }

  progressCalls() {
    return this.calls.filter((call) => call.host === 'progress');
  }

  /** Answers one request to a fake host. `origin` is the page's origin, which the answers must allow. */
  async handle(route, origin) {
    const request = route.request();
    const url = new URL(request.url());
    const host = url.origin === SIGN_IN ? 'sign-in' : url.origin === PROGRESS ? 'progress' : null;
    const cors = {
      'access-control-allow-origin': origin,
      'access-control-allow-credentials': 'true',
      vary: 'Origin',
    };
    if (request.method() === 'OPTIONS') {
      return route.fulfill({
        status: 204,
        headers: {
          ...cors,
          'access-control-allow-methods': 'GET, POST, DELETE',
          'access-control-allow-headers': 'authorization, content-type',
        },
      });
    }
    const raw = request.postData();
    this.calls.push({ host, method: request.method(), path: url.pathname, body: raw ?? null });
    if (host === 'sign-in' && url.pathname === '/me') {
      const body = this.user ? { signedIn: true, id: this.user.id, username: this.user.username } : { signedIn: false };
      return route.fulfill({ status: 200, headers: cors, json: body });
    }
    if (host === 'sign-in' && url.pathname === '/ticket' && request.method() === 'POST') {
      if (!this.user) return route.fulfill({ status: 401, headers: cors, json: { error: 'signed-out' } });
      return route.fulfill({ status: 200, headers: cors, json: { ticket: `ticket:${this.user.id}`, seconds: 300 } });
    }
    if (host === 'progress' && url.pathname === '/study/marks') {
      const answer = this.#progress(request, raw);
      if (answer.abort) return route.abort('connectionrefused');
      return route.fulfill({
        status: answer.status,
        headers: answer.status === 204 ? cors : { ...cors, 'content-type': 'application/json' },
        ...(answer.status === 204 ? {} : { body: answer.raw ?? JSON.stringify(answer.json) }),
      });
    }
    return route.fulfill({ status: 404, headers: cors, json: { error: 'not-found' } });
  }

  #progress(request, raw) {
    if (this.down) return this.down;
    if (this.refuse.length) return this.refuse.shift();
    const match = /^Bearer ticket:(.+)$/.exec(request.headers().authorization ?? '');
    if (!match) return { status: 401, json: { error: 'ticket' } };
    const id = match[1];
    const acc = this.account(id);
    if (request.method() === 'GET') {
      return { status: 200, json: { account: id, generation: acc.generation, marks: Object.fromEntries(acc.marks) } };
    }
    if (raw && raw.length > MAX_BODY) return { status: 413, json: { error: 'too-large' } };
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return { status: 400, json: { error: 'bad-request' } };
    }
    if (request.method() === 'DELETE') {
      if (body?.account !== id) return { status: 409, json: { error: 'account' } };
      acc.generation = null;
      acc.marks.clear();
      return { status: 204 };
    }
    if (request.method() !== 'POST') return { status: 405, json: { error: 'method' } };
    if (body?.account !== id) return { status: 409, json: { error: 'account' } };
    if (!body.marks || typeof body.marks !== 'object') return { status: 400, json: { error: 'bad-request' } };
    if (body.generation === null) {
      if (acc.generation !== null) return { status: 409, json: { error: 'generation' } };
      acc.generation = randomUUID();
    } else if (body.generation !== acc.generation) {
      return { status: 409, json: { error: 'generation' } };
    }
    for (const count of Object.values(body.marks)) {
      if (count !== null && !(Number.isInteger(count) && count >= 0 && count <= 5)) {
        return { status: 400, json: { error: 'bad-request' } };
      }
    }
    for (const [question, count] of Object.entries(body.marks)) {
      if (count === null) acc.marks.delete(question);
      else acc.marks.set(question, count);
    }
    return { status: 200, json: { generation: acc.generation } };
  }
}
