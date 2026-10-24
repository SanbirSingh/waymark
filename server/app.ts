// Hono app: mounts /api and turns thrown errors into JSON. Kept separate from index.ts so tests can import it.
import { Hono } from 'hono';
import { logger } from 'hono/logger';
import type { ApiError } from '../shared/api.ts';
import { HttpError } from './errors.ts';
import { api } from './routes/index.ts';

export const app = new Hono();

if (process.env.NODE_ENV !== 'test') app.use('/api/*', logger());

app.route('/api', api);

app.notFound((c) => c.json<ApiError>({ error: 'Not found' }, 404));

app.onError((err, c) => {
  if (err instanceof HttpError) return c.json<ApiError>({ error: err.message }, err.status);
  console.error(err);
  return c.json<ApiError>({ error: 'Something went wrong' }, 500);
});
