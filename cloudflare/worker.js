// The ERP on Cloudflare. The rules, addresses and screens are those of backend/ and frontend/; only the four files in
// storage/ here replace the ones in backend/storage/ (see vite.config.js).
// The database starts empty, with the six demo accounts. Their password is public: no real data in here.
import { handleAsNodeRequest } from 'cloudflare:node';
import { DurableObject } from 'cloudflare:workers';
import { createApp } from '../backend/app.js';
import { prepareUsers } from '../backend/models/users.js';
import { openDatabase } from '../backend/storage/db.js';
import { openFiles } from '../backend/storage/files.js';
import { prepareDatabase } from '../backend/storage/prepare.js';

const PORT = 8080; // only a name for the server inside the Worker
const SAMPLE_PLANT = import.meta.env.MODE === 'demo'; // for checks on this computer, never for a deployment

// Started once for as long as this program is in memory. Cloudflare puts the plant to sleep after a few seconds without
// visitors and makes a new Plant for the next one, often in the same program: that one only opens the database again.
const app = createApp({ demo: SAMPLE_PLANT });
app.set('trust proxy', true); // the two headers set below
app.listen(PORT);

/** The one server of the plant, with its database. Cloudflare runs exactly one, so two saves never cross. */
export class Plant extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      openDatabase(ctx.storage);
      openFiles(env.FILES);
      prepareDatabase({ demo: SAMPLE_PLANT });
      await prepareUsers({ demo: true });
    });
  }

  fetch(request) {
    return handleAsNodeRequest(PORT, request);
  }
}

export default {
  fetch(request, env, ctx) {
    const headers = new Headers(request.headers);
    // Always replaced, so a visitor cannot send their own. Used for the limit on failed sign-ins and the secure cookie.
    headers.set('X-Forwarded-For', request.headers.get('CF-Connecting-IP') || '127.0.0.1');
    headers.set('X-Forwarded-Proto', new URL(request.url).protocol.slice(0, -1));
    return ctx.exports.Plant.getByName('plant').fetch(new Request(request, { headers }));
  }
};
