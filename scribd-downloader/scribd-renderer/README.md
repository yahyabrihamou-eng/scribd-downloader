# Scribd PDF Renderer service

This is the separate Python/Playwright worker used by the Cloudflare website. It only renders pages that Scribd already makes visible in its public embed preview. It does not log in, accept cookies/session credentials, unlock documents, bypass subscriptions, or defeat access controls. If Scribd does not show preview pages, the job fails with a clear message.

## Deploy with Docker

1. Deploy this folder as a Docker service on a host that supports Chromium (Render, Railway, a VPS, or your own Docker host).
2. Set `RENDERER_TOKEN` to a long random secret. Set `MAX_PAGES=80`, `PAGE_DELAY=0.8`, `MAX_JOBS=2` if desired.
3. Make a note of the public HTTPS service URL. The health check is `/health`.
4. In the Cloudflare Pages project, set the following secrets:

```bash
npx wrangler pages secret put SCRIBD_RENDERER_URL --project-name scribd-downloader
npx wrangler pages secret put SCRIBD_RENDERER_TOKEN --project-name scribd-downloader
```

Use the renderer's public HTTPS URL for the first value and the exact same token for the second. Redeploy Pages after setting the secrets.

## Local run

```bash
cd scribd-renderer
python -m venv .venv
# Windows: .venv\\Scripts\\activate
# Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
playwright install chromium
# Set RENDERER_TOKEN in your environment before starting
uvicorn main:app --host 0.0.0.0 --port 8000
```

For Docker, build from this directory: `docker build -t scribd-renderer .` and run with `-e RENDERER_TOKEN=... -p 8000:8000`.

The service keeps active job state and generated PDFs in memory and expires old entries after about two hours. Use a single service instance (one replica) unless you add shared job storage. Do not expose the service without HTTPS and a strong token.
