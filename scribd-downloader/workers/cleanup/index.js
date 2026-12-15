// Scheduled Worker: prunes expired job metadata and rate limits every 15 minutes.
import { cleanupExpired } from '../../src/cleanup.js';

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(cleanupExpired(env, 500));
  },
};
