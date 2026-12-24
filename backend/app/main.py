"""FastAPI 進入點：uvicorn app.main:app。所有端點在 /api/v1 底下（nginx 原樣轉發 /api/）。"""

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.core.config import get_settings
from app.routers import admin, auth, data, finance, ledgers, system

API_PREFIX = "/api/v1"


def create_app() -> FastAPI:
    get_settings()  # 缺少 DATABASE_URL / JWT_SECRET 時在啟動時就失敗
    app = FastAPI(
        title="個人財務 API",
        version="0.1.0",
        # 財務資料私密：正式環境不公開 API 文件
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )

    @app.exception_handler(RequestValidationError)
    async def _validation(_request, exc: RequestValidationError):
        detail = [{"loc": list(e.get("loc", [])), "msg": e.get("msg", ""), "type": e.get("type", "")} for e in exc.errors()]
        return JSONResponse({"detail": detail}, status_code=422)

    for r in (system.router, auth.router, ledgers.router, admin.router, finance.router, data.router):
        app.include_router(r, prefix=API_PREFIX)
    return app


app = create_app()
