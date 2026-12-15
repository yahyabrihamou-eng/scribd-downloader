"""Scribd public-preview renderer for the Scribd Downloader website.

Inspired by the public Playwright-based workflow in coflyn/scribdl-py (MIT):
https://github.com/coflyn/scribdl-py
This service only captures pages already visible in Scribd's public embed preview.
"""
import asyncio
import io
import os
import re
import tempfile
import threading
import time
from pathlib import Path
from urllib.parse import unquote, urlparse

import img2pdf
from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field
from playwright.sync_api import sync_playwright, TimeoutError as PlaywrightTimeoutError

app = FastAPI(title="Scribd PDF Renderer", docs_url=None, redoc_url=None)
TOKEN = os.environ.get("RENDERER_TOKEN", "")
MAX_PAGES = int(os.environ.get("MAX_PAGES", "80"))
PAGE_DELAY = float(os.environ.get("PAGE_DELAY", "0.8"))
MAX_JOBS = int(os.environ.get("MAX_JOBS", "2"))
JOBS = {}
LOCK = threading.Lock()

class JobRequest(BaseModel):
    job_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    url: str = Field(min_length=10, max_length=2048)


def authorize(value):
    if not TOKEN or value != f"Bearer {TOKEN}":
        raise HTTPException(401, "Unauthorized")


def parse_document(url):
    try:
        parsed = urlparse(url)
    except Exception:
        raise ValueError("Invalid URL")
    if parsed.scheme != "https" or (parsed.hostname or "").lower() not in {"scribd.com", "www.scribd.com"}:
        raise ValueError("Only official HTTPS Scribd document links are accepted")
    match = re.match(r"^/(?:document|doc|presentation|book|article)/(\d{3,15})(?:/|$)", parsed.path, re.I)
    if not match:
        raise ValueError("Unsupported Scribd URL type")
    return match.group(1), parsed.path.rstrip("/").split("/")[-1]


def safe_title(value):
    value = re.sub(r"[^\w\- ]+", "", value or "", flags=re.UNICODE).strip()
    return (value or "Scribd_Document")[:120]


def render_document(url, job_id):
    doc_id, slug = parse_document(url)
    embed_url = f"https://www.scribd.com/embeds/{doc_id}/content?start_page=1&view_mode=scroll"
    job = JOBS[job_id]
    with tempfile.TemporaryDirectory(prefix="scribdl_") as tmp:
        image_paths = []
        browser = None
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True, args=["--no-sandbox"])
                context = browser.new_context(viewport={"width": 1400, "height": 1900}, device_scale_factor=1.5)
                page = context.new_page()
                page.goto(embed_url, wait_until="domcontentloaded", timeout=60000)
                title = page.evaluate("""() => {
                  const m = document.querySelector('meta[property=\"og:title\"]')?.content;
                  const t = document.querySelector('.title_text, .doc_title')?.innerText;
                  return m || t || document.title || '';
                }""")
                title = safe_title(title or unquote(slug).replace('-', ' '))
                try:
                    page.wait_for_selector(".outer_page", timeout=15000)
                except PlaywrightTimeoutError:
                    pass
                pages = page.locator(".outer_page")
                total = pages.count()
                if total < 1:
                    raise RuntimeError("No pages are publicly visible in the Scribd embed. The document may require access or may not allow preview.")
                if total > MAX_PAGES:
                    raise RuntimeError(f"This deployment allows up to {MAX_PAGES} visible pages per job.")
                with LOCK:
                    job.update({"status": "running", "progress": 15, "title": title, "pages": total})
                for index in range(total):
                    element = pages.nth(index)
                    element.scroll_into_view_if_needed(timeout=10000)
                    try:
                        element.locator("img, canvas, .absimg").first.wait_for(state="visible", timeout=5000)
                    except PlaywrightTimeoutError:
                        pass
                    time.sleep(PAGE_DELAY)
                    path = os.path.join(tmp, f"page_{index + 1:04d}.png")
                    element.screenshot(path=path, timeout=30000)
                    image_paths.append(path)
                    with LOCK:
                        job["progress"] = 15 + int(((index + 1) / total) * 75)
                pdf = img2pdf.convert(image_paths)
                with LOCK:
                    job.update({"status": "done", "progress": 100, "pdf": pdf, "title": title, "pages": total, "size_bytes": len(pdf), "error": None})
        finally:
            if browser:
                browser.close()


def run_job(url, job_id):
    try:
        render_document(url, job_id)
    except Exception as exc:
        with LOCK:
            JOBS[job_id].update({"status": "failed", "progress": 100, "error": str(exc)[:400]})


@app.get("/health")
def health():
    return {"ok": True, "service": "scribd-renderer"}


@app.post("/jobs", status_code=202)
def create_job(body: JobRequest, authorization: str = Header(default="")):
    authorize(authorization)
    try:
        parse_document(body.url)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    with LOCK:
        cutoff = time.time() - 7200
        for old_id in [key for key, value in JOBS.items() if value.get("created", 0) < cutoff]:
            JOBS.pop(old_id, None)
        if body.job_id in JOBS:
            return {"id": body.job_id, "status": JOBS[body.job_id]["status"]}
        active = sum(1 for item in JOBS.values() if item["status"] in {"queued", "running"})
        if active >= MAX_JOBS:
            raise HTTPException(429, "Renderer is busy. Try again shortly.")
        JOBS[body.job_id] = {"status": "queued", "progress": 2, "title": "", "pages": 0, "pdf": None, "error": None, "created": time.time()}
    thread = threading.Thread(target=run_job, args=(body.url, body.job_id), daemon=True)
    thread.start()
    return {"id": body.job_id, "status": "queued"}


@app.get("/jobs/{job_id}")
def job_status(job_id: str, authorization: str = Header(default="")):
    authorize(authorization)
    if not re.fullmatch(r"[a-f0-9]{32}", job_id):
        raise HTTPException(400, "Invalid job id")
    with LOCK:
        job = JOBS.get(job_id)
        if not job:
            raise HTTPException(404, "Job not found or renderer restarted")
        return {"id": job_id, "status": job["status"], "progress": job["progress"], "title": job["title"], "pages": job["pages"], "size_bytes": len(job["pdf"]) if job.get("pdf") else 0, "error": job["error"]}


@app.get("/jobs/{job_id}/file")
def job_file(job_id: str, authorization: str = Header(default="")):
    authorize(authorization)
    with LOCK:
        job = JOBS.get(job_id)
        if not job or job["status"] != "done" or not job["pdf"]:
            raise HTTPException(404, "PDF is not ready")
        data = job["pdf"]
        title = job["title"]
    return Response(content=data, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{title}.pdf"', "Cache-Control": "no-store"})
