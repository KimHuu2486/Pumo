"""Create the FastAPI service and initialize its local dependencies during startup."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from pumi.api.internal import router
from pumi.graphs.recognition import build_graph
from pumi.providers.gemini import Gemini
from pumi.settings import Settings


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Initialize app resources once, with no database or provider connections.

    Returns: The lifespan context for this application.
    """
    app.state.settings = Settings.from_environment()
    async with httpx.AsyncClient(trust_env=False, follow_redirects=False) as client:
        app.state.graph = build_graph(Gemini(client, app.state.settings))
        try:
            yield
        finally:
            del app.state.graph
            del app.state.settings


async def live() -> dict[str, str]:
    """Report that the HTTP process is alive even during configuration problems.

    Returns: A static probe result.
    """
    return {"status": "ok"}


async def ready(request: Request) -> JSONResponse:
    """Check local startup resources on the application serving request.

    Returns: 200 when configured and compiled, otherwise 503 without secret details.
    """
    state = request.app.state
    if getattr(state, "graph", None) is None or not state.settings.configured:
        return JSONResponse({"status": "not_ready"}, 503)
    return JSONResponse({"status": "ok"})


def create_app() -> FastAPI:
    """Create a service instance without exposing interactive schema pages.

    Returns: The configured ASGI application.
    """
    api = FastAPI(lifespan=lifespan, openapi_url=None, redirect_slashes=False)
    api.add_api_route("/health/live", live, methods=["GET"])
    api.add_api_route("/health/ready", ready, methods=["GET"])
    api.include_router(router)
    return api


app = create_app()
