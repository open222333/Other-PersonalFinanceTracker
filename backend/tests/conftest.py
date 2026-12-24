"""測試：連真正的 PostgreSQL（TEST_DATABASE_URL），以 Alembic 建立資料表，每個測試前清空資料。

範例資料與 mock（src/api/mock/db.ts）相同的結構：
- admin（管理員）：「我的帳本」（含帳戶與收支）、「家庭共用」的擁有者
- amy：「家庭共用」的編輯者；viewer：「家庭共用」的檢視者；兩人各有空白的「我的帳本」
密碼與帳號相同（只存在於測試）。
"""

import os
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy.engine import make_url

# 一律使用 TEST_DATABASE_URL（測試會清空整個 schema），不沿用 DATABASE_URL，避免誤刪開發或正式資料
TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL", "postgresql+psycopg://postgres@/pft_test?host=/tmp")
if "test" not in (make_url(TEST_DATABASE_URL).database or ""):
    raise RuntimeError("TEST_DATABASE_URL 的資料庫名稱需含 test（測試會清空整個資料庫）")
os.environ["DATABASE_URL"] = TEST_DATABASE_URL
os.environ.setdefault("JWT_SECRET", "test-secret-0123456789abcdef0123456789abcdef")

import pytest  # noqa: E402
from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from alembic import command  # noqa: E402
from app.core.db import get_engine, new_session  # noqa: E402
from app.core.security import create_token  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Account, LedgerMember, User  # noqa: E402
from app.routers import auth as auth_router  # noqa: E402
from app.services.ledgers import create_ledger  # noqa: E402
from app.services.users import create_user  # noqa: E402

BACKEND = os.path.dirname(os.path.dirname(__file__))
TABLES = "transactions, categories, accounts, ledger_invitations, ledger_members, ledgers, users"


@pytest.fixture(scope="session", autouse=True)
def _schema():
    engine = get_engine()
    with engine.begin() as conn:
        conn.execute(text("DROP SCHEMA public CASCADE; CREATE SCHEMA public"))
    cfg = Config(os.path.join(BACKEND, "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(BACKEND, "alembic"))
    cfg.attributes["database_url"] = os.environ["DATABASE_URL"]
    command.upgrade(cfg, "head")
    yield


@pytest.fixture(autouse=True)
def _clean():
    with get_engine().begin() as conn:
        conn.execute(text(f"TRUNCATE {TABLES} CASCADE"))
        conn.execute(text("DELETE FROM fx_rates WHERE source <> 'default'"))
    auth_router.limiter.cache_clear()
    yield


@dataclass
class Seed:
    users: dict[str, str]  # username → id
    ledgers: dict[str, str]  # "admin" / "family" / "amy" / "viewer" → 帳本 id
    accounts: dict[str, str]  # admin 個人帳本的帳戶名稱 → id
    family_accounts: dict[str, str]


@pytest.fixture
def seed() -> Seed:
    with new_session() as db:
        users: dict[str, User] = {}
        personal: dict[str, str] = {}
        for username, name, role in [("admin", "管理員", "admin"), ("amy", "Amy", "member"), ("viewer", "檢視者", "member")]:
            u = create_user(db, username=username, password=username, name=name, email=f"{username}@example.com", role=role)
            users[username] = u
        db.flush()
        for username, u in users.items():
            personal[username] = str(db.query(LedgerMember).filter_by(user_id=u.id).one().ledger_id)
        # 個人帳本先加入，家庭共用晚一天加入：每人預設看到自己的帳本
        family = create_ledger(db, "家庭共用", "TWD", users["admin"].id)
        later = datetime.now(UTC) + timedelta(days=1)
        db.add(LedgerMember(ledger_id=family.id, user_id=users["amy"].id, role="editor", joined_at=later))
        db.add(LedgerMember(ledger_id=family.id, user_id=users["viewer"].id, role="viewer", joined_at=later))
        admin_ledger = uuid.UUID(personal["admin"])
        accounts = {}
        for name, type_, cur, opening in [
            ("台新 薪轉戶", "bank", "TWD", "150000"),
            ("現金錢包", "cash", "TWD", "3000"),
            ("LINE Pay", "e_wallet", "TWD", "800"),
            ("國泰 CUBE 卡", "credit_card", "TWD", "0"),
            ("台新 美元帳戶", "bank", "USD", "1500"),
            ("車貸", "loan", "TWD", "-320000"),
        ]:
            a = Account(ledger_id=admin_ledger, name=name, type=type_, currency=cur, opening_balance=opening)
            db.add(a)
            db.flush()
            accounts[name] = str(a.id)
        family_accounts = {}
        for name in ("家庭共同帳戶", "家用現金"):
            a = Account(ledger_id=family.id, name=name, type="bank" if "帳戶" in name else "cash", currency="TWD", opening_balance="10000")
            db.add(a)
            db.flush()
            family_accounts[name] = str(a.id)
        db.commit()
        return Seed(
            users={k: str(v.id) for k, v in users.items()},
            ledgers={"admin": personal["admin"], "family": str(family.id), "amy": personal["amy"], "viewer": personal["viewer"]},
            accounts=accounts,
            family_accounts=family_accounts,
        )


class Api:
    """以指定會員身分呼叫 API；token 直接簽發（登入流程另有測試）。"""

    def __init__(self, client: TestClient, seed: Seed | None):
        self.client = client
        self.seed = seed
        self._tokens: dict[str, str] = {}

    def token(self, username: str) -> str:
        if username not in self._tokens:
            with new_session() as db:
                u = db.query(User).filter_by(username=username).one()
                self._tokens[username] = create_token(u.id, u.token_version)
        return self._tokens[username]

    def call(self, method: str, url: str, body=None, user: str | None = "admin"):
        headers = {"Authorization": f"Bearer {self.token(user)}"} if user else {}
        res = self.client.request(method, f"/api/v1{url}", json=body, headers=headers)
        ctype = res.headers.get("content-type", "")
        res.data = res.json() if "json" in ctype and res.content else res.text  # type: ignore[attr-defined]
        return res

    def get(self, url: str, user: str | None = "admin"):
        return self.call("GET", url, user=user)

    def post(self, url: str, body=None, user: str | None = "admin"):
        return self.call("POST", url, body, user)

    def patch(self, url: str, body=None, user: str | None = "admin"):
        return self.call("PATCH", url, body, user)

    def delete(self, url: str, body=None, user: str | None = "admin"):
        return self.call("DELETE", url, body, user)


@pytest.fixture
def client() -> TestClient:
    return TestClient(app)


@pytest.fixture
def api(client, seed) -> Api:
    return Api(client, seed)


def field_errors(body) -> list[str]:
    return [d["loc"][-1] for d in body["detail"]]


@pytest.fixture
def categories(api, seed):
    """admin 個人帳本的分類名稱 → id。"""
    items = api.get(f"/ledgers/{seed.ledgers['admin']}/categories").data["items"]
    return {c["name"]: c["id"] for c in items}
