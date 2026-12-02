import { afterEach } from 'vitest';
import { verifyTrackedFakeFetches } from './fake-fetch.js';

afterEach(() => {
  verifyTrackedFakeFetches();
});
