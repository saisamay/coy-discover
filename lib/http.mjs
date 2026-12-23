import { randomUUID } from 'node:crypto';
import { getDiscoverStore } from './db.mjs';

function session(request) {
  if (process.env.COY_PUBLIC_DEMO !== '1') return { actor: 'demo-user' };
  const raw = request?.headers?.get('cookie') || '';
  const value = raw.split(';').map(x => x.trim()).find(x => x.startsWith('coy_demo='))?.slice(9);
  const valid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value || '');
  const id = valid ? value : randomUUID();
  const secure = process.env.COY_COOKIE_SECURE === '0' ? '' : '; Secure';
  return { actor: 'visitor-' + id, cookie: valid ? null : 'coy_demo=' + id + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400' + secure };
}
function json(body, status = 200, sess) {
  const headers = { 'Cache-Control': 'no-store' };
  if (sess?.cookie) headers['Set-Cookie'] = sess.cookie;
  return Response.json(body, { status, headers });
}
async function parseBody(request) {
  if (!request.body) throw new Error('Missing body');
  const reader = request.body.getReader();
  let bytes = 0, chunks = [];
  try {
    while (true) {
      const {value,done} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 4096) { await reader.cancel(); throw new Error('Body too large'); }
      chunks.push(value);
    }
  } finally {reader.releaseLock();}
  return JSON.parse(new TextDecoder().decode(Buffer.concat(chunks)));
}
export function handleFeed(request) {
  const sess = session(request);
  return json({ profiles: getDiscoverStore().getFeed(sess.actor) }, 200, sess);
}
export function handleMatches(request) {
  const sess = session(request);
  return json({ matches: getDiscoverStore().getMatches(sess.actor) }, 200, sess);
}
export async function handleSwipe(request) {
  const sess = session(request);
  if (process.env.COY_PUBLIC_DEMO === '1' && request.headers.get('sec-fetch-site') === 'cross-site')
    return json({ error: 'Cross-site swipes are not allowed.' }, 403, sess);
  let body;
  try { body = await parseBody(request); }
  catch { return json({ error: 'Send a valid JSON request under 4 KB.' }, 400, sess); }
  const { profileId, decision } = body ?? {};
  if (typeof profileId !== 'string' || !/^profile-\d{2}$/.test(profileId)
      || (decision !== 'like' && decision !== 'pass')) {
    return json({ error: 'A valid profileId and a like or pass decision are required.' }, 400, sess);
  }
  try {
    const result = getDiscoverStore().swipe(profileId, decision, sess.actor);
    return result ? json(result, 200, sess) : json({ error: 'Profile not found.' }, 404, sess);
  } catch (error) {
    if (error.code === 'DEMO_CAPACITY') return json({ error: error.message }, 503, sess);
    throw error;
  }
}
