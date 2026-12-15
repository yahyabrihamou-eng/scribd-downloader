// Cloudflare Pages Function: every request under /api/* is handled by src/router.js
import { handle } from '../../src/router.js';

export const onRequest = (context) => handle(context.request, context.env, context);
