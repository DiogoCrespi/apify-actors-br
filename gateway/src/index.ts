import { buildServer } from './server.js';
import { InMemoryKeyStore } from './keystore.js';

const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? '0.0.0.0';

async function main(): Promise<void> {
    const keyStore = new InMemoryKeyStore();
    if (keyStore.size() === 0) {
        // Safety net for local dev so the server is usable out of the box.
        if ((process.env.NODE_ENV ?? 'development') !== 'production') {
            keyStore.addKey('dev-local-key:unlimited');
            console.warn('[gateway] No API_KEYS configured; seeded a local dev key "dev-local-key" (development only).');
        } else {
            console.warn('[gateway] WARNING: API_KEYS is empty in production — all /v1 requests will be rejected.');
        }
    }

    const app = await buildServer({ keyStore });
    try {
        await app.listen({ port: PORT, host: HOST });
        app.log.info(`Gateway listening on http://${HOST}:${PORT} — docs at /docs, spec at /openapi.json (${keyStore.size()} key(s) loaded)`);
    } catch (err) {
        app.log.error(err);
        process.exit(1);
    }

    for (const sig of ['SIGINT', 'SIGTERM'] as const) {
        process.on(sig, () => {
            app.log.info(`${sig} received, shutting down`);
            app.close().then(() => process.exit(0));
        });
    }
}

main().catch((err) => {
    console.error('Fatal startup error:', err);
    process.exit(1);
});
