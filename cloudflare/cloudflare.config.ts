import { bindings, defineConfig, exports } from 'cf/config';
import * as entrypoint from './worker.js' with { type: 'cf-worker' };

export default defineConfig({
  worker: {
    name: 'plant-erp',
    entrypoint,
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['nodejs_compat'],
    // The built screens. Every address that is not a file is a page of the app; /api goes to the server.
    assets: { notFoundHandling: 'single-page-application', runWorkerFirst: ['/api/*'] },
    // The QC reports. Private: only the server reads them, for someone who may open the QC page.
    env: { FILES: bindings.r2({ name: 'plant-erp-files' }) },
    exports: { Plant: exports.durableObject({ storage: 'sqlite' }) },
    observability: { enabled: true }
  }
});
