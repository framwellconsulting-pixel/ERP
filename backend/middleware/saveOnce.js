// Put around every controller that saves something, so sending the same entry twice saves it once.
import crypto from 'node:crypto';
import { answerOnce } from '../models/savedRequests.js';

export const saveOnce = (controller) => function savesOnce(req, res) {
  const id = req.get('X-Save-Id');
  if (!id) { controller(req, res); return; }
  const asked = crypto.createHash('sha256').update(JSON.stringify([req.method, req.originalUrl, req.body])).digest('hex');
  // The controller must answer at once, without waiting for anything. Its answer goes out after everything is stored.
  res.json(answerOnce({ id, user: req.user.email, asked }, () => {
    let answer;
    controller(req, { json: (data) => { answer = data; } });
    return answer;
  }));
};
