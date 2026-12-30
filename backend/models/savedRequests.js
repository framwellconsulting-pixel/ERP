// Remembers what every save answered. When the connection breaks after a save, the browser sends the same entry again
// with the same id: it then gets the first answer, and nothing is saved twice.
import { row, run, transaction } from '../storage/db.js';

const KEEP_MS = 7 * 86400000;

/** Runs save() once for this id. The answer is stored together with the entry: either both are there, or neither. */
export function answerOnce({ id, user, asked }, save) {
  if (!/^[\w-]{16,64}$/.test(id)) throw new Error('This page is out of date. Load it again, then save.');
  return transaction(() => {
    const before = row('SELECT * FROM saved_requests WHERE id = ?', [id]);
    if (before) {
      const answer = JSON.parse(before.answer);
      if (before.user_email === user && before.asked === asked) return answer;
      const no = Object.entries([answer].flat()[0] || {}).find(([field, value]) => /No$/.test(field) && value)?.[1];
      throw new Error(`Your earlier try was saved after all${no ? `, as ${no}` : ''}. What is on the screen now was not saved. Look at the saved entry first, and save again only if you need a second one.`);
    }
    const answer = save();
    run('DELETE FROM saved_requests WHERE saved_at < ?', [Date.now() - KEEP_MS]);
    run('INSERT INTO saved_requests (id, user_email, asked, answer, saved_at) VALUES (?,?,?,?,?)', [id, user, asked, JSON.stringify(answer ?? null), Date.now()]);
    return answer;
  });
}
