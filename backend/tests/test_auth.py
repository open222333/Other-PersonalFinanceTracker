"""登入、註冊、修改密碼、登入失敗限制、會員管理。"""

import pytest

from app.core.config import get_settings
from tests.conftest import field_errors


def login(client, username, password):
    return client.post("/api/v1/auth/login", json={"username": username, "password": password})


class TestLogin:
    def test_login_by_username_or_email(self, client, seed):
        r = login(client, "admin", "admin")
        assert r.status_code == 200
        body = r.json()
        assert body["user"]["username"] == "admin"
        assert "password" not in body["user"] and "password_hash" not in body["user"]
        me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {body['access_token']}"})
        assert me.json()["role"] == "admin"
        assert login(client, "ADMIN@example.com", "admin").status_code == 200
        assert login(client, "admin", "wrong").json()["detail"] == "帳號或密碼錯誤"
        assert login(client, "nobody", "x").status_code == 401

    def test_locks_after_repeated_failures(self, client, seed):
        for _ in range(get_settings().login_max_failures):
            assert login(client, "amy", "wrong").status_code == 401
        r = login(client, "amy", "amy")  # 密碼正確也暫時拒絕
        assert r.status_code == 429
        assert "登入失敗次數過多" in r.json()["detail"]
        assert login(client, "admin", "admin").status_code == 200  # 其他帳號不受影響

    def test_change_password_invalidates_old_tokens(self, api, client, seed):
        old = api.token("amy")
        wrong = api.post("/auth/change-password", {"current_password": "x", "new_password": "short"}, user="amy")
        assert field_errors(wrong.data) == ["current_password", "new_password"]
        r = api.post("/auth/change-password", {"current_password": "amy", "new_password": "new-password-1"}, user="amy")
        assert r.status_code == 200
        new = r.data["access_token"]
        assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {old}"}).status_code == 401
        assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {new}"}).status_code == 200
        assert login(client, "amy", "amy").status_code == 401
        assert login(client, "amy@example.com", "new-password-1").status_code == 200


class TestRegistration:
    def test_closed_by_default(self, client, seed):
        r = client.post("/api/v1/auth/register", json={"username": "bob", "password": "password1"})
        assert r.status_code == 403

    def test_open_creates_personal_ledger(self, client, seed, monkeypatch):
        monkeypatch.setattr(get_settings(), "allow_registration", True)
        r = client.post("/api/v1/auth/register", json={"username": "bob", "password": "password1"})
        assert r.status_code == 201
        token = r.json()["access_token"]
        ledgers = client.get("/api/v1/ledgers", headers={"Authorization": f"Bearer {token}"}).json()["items"]
        assert [(x["name"], x["role"]) for x in ledgers] == [("我的帳本", "owner")]
        dup = client.post("/api/v1/auth/register", json={"username": "BOB", "password": "password1"})
        assert [d["loc"][-1] for d in dup.json()["detail"]] == ["username"]


class TestAdmin:
    def test_manage_users_without_reading_ledgers(self, api, client, seed):
        assert api.get("/admin/users", user="amy").status_code == 403
        created = api.post("/admin/users", {"username": "carol", "name": "Carol", "password": "password1"})
        assert created.status_code == 201
        assert (created.data["username"], created.data["role"], created.data["ledger_count"]) == ("carol", "member", 1)
        assert "password_hash" not in created.data
        assert field_errors(api.post("/admin/users", {"username": "CAROL", "password": "x"}).data) == ["username", "password"]

        carol_token = login(client, "carol", "password1").json()["access_token"]
        carol = {"Authorization": f"Bearer {carol_token}"}
        carol_ledger = client.get("/api/v1/ledgers", headers=carol).json()["items"][0]["id"]
        assert api.get(f"/ledgers/{carol_ledger}/transactions").status_code == 404  # admin 看不到

        api.patch(f"/admin/users/{created.data['id']}", {"is_active": False})
        assert client.get("/api/v1/auth/me", headers=carol).status_code == 401  # 停用後既有 token 立即失效
        assert login(client, "carol", "password1").status_code == 401
        me = seed.users["admin"]
        assert field_errors(api.patch(f"/admin/users/{me}", {"is_active": False, "role": "member"}).data) == ["role", "is_active"]

    def test_reset_password_logs_out_user(self, api, client, seed):
        old = api.token("amy")
        r = api.patch(f"/admin/users/{seed.users['amy']}", {"password": "reset-pass-1"})
        assert r.status_code == 200
        assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {old}"}).status_code == 401
        assert login(client, "amy", "reset-pass-1").status_code == 200


def test_requires_strong_jwt_secret(monkeypatch):
    from pydantic import ValidationError

    from app.core.config import Settings

    monkeypatch.setenv("JWT_SECRET", "short")
    with pytest.raises(ValidationError):
        Settings()
    monkeypatch.setenv("JWT_SECRET", "change-me-change-me-change-me-change-me")
    with pytest.raises(ValidationError):
        Settings()
    monkeypatch.delenv("JWT_SECRET")
    with pytest.raises(ValidationError):
        Settings(_env_file=None)


def test_health(client):
    assert client.get("/api/v1/health").json() == {"status": "ok"}


def test_fx_rates_admin_only(api, seed):
    assert api.call("PUT", "/fx-rates", {"rates": {"USD": "31.5"}}, user="amy").status_code == 403
    r = api.call("PUT", "/fx-rates", {"date": "2026-12-01", "rates": {"USD": "31.5"}})
    assert r.status_code == 200
    usd = next(x for x in r.data["items"] if x["base"] == "USD")
    assert (usd["rate"], usd["date"], usd["source"]) == ("31.5", "2026-12-01", "manual")
    s = api.get(f"/ledgers/{seed.ledgers['admin']}/dashboard/summary").data
    assert s["fx_rates"] == [{"currency": "USD", "rate": "31.5"}]
    assert field_errors(api.call("PUT", "/fx-rates", {"rates": {"XYZ": "1", "USD": "-1"}}).data) == ["rates", "rates"]
