// Scheduled Worker: deletes expired files from R2 and prunes old rows every 15 minutes.
import { cleanupExpired } from '../../src/cleanup.js';

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(cleanupExpired(env, 500));
  },
};
