"""帳本隔離與角色、帳本、成員、邀請、會員管理（對應前端 src/__tests__/ledgers.test.ts）。"""

import re
import uuid

import pytest

from tests.conftest import field_errors

MISSING = str(uuid.uuid4())
UUID_RE = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")


def ledger_endpoints(seed):
    """帳本內的每個端點與最低角色；用來檢查隔離與權限（新增端點時一併加入）。"""
    acc = seed.family_accounts["家庭共同帳戶"]
    return [
        ("GET", "", "viewer", None),
        ("PATCH", "", "owner", {"name": "x"}),
        ("DELETE", "", "owner", {"confirm_name": "x"}),
        ("POST", "/leave", "viewer", None),
        ("POST", "/transfer-ownership", "owner", {"user_id": "x"}),
        ("GET", "/members", "viewer", None),
        ("PATCH", f"/members/{seed.users['admin']}", "owner", {"role": "owner"}),
        ("DELETE", f"/members/{MISSING}", "owner", None),
        ("GET", "/invitations", "owner", None),
        ("POST", "/invitations", "owner", {"invitee": "x", "role": "viewer"}),
        ("DELETE", f"/invitations/{MISSING}", "owner", None),
        ("GET", "/accounts", "viewer", None),
        ("GET", f"/accounts/{acc}", "viewer", None),
        ("POST", "/accounts", "editor", {}),
        ("PATCH", f"/accounts/{acc}", "editor", {}),
        ("DELETE", f"/accounts/{MISSING}", "editor", None),
        ("GET", "/categories", "viewer", None),
        ("POST", "/categories", "editor", {}),
        ("PATCH", f"/categories/{MISSING}", "editor", {}),
        ("DELETE", f"/categories/{MISSING}", "editor", None),
        ("GET", "/transactions", "viewer", None),
        ("GET", f"/transactions/{MISSING}", "viewer", None),
        ("POST", "/transactions", "editor", {}),
        ("PATCH", f"/transactions/{MISSING}", "editor", {}),
        ("DELETE", f"/transactions/{MISSING}", "editor", None),
        ("POST", "/transactions/bulk-delete", "editor", {"ids": []}),
        ("GET", "/dashboard/summary", "viewer", None),
        ("GET", "/export/transactions", "viewer", None),
        ("GET", "/export/backup", "viewer", None),
        ("POST", "/import/transactions", "editor", {"content": "x"}),
        ("POST", "/import/backup", "owner", {"backup": {}}),
    ]


RANK = {"viewer": 0, "editor": 1, "owner": 2}


class TestIsolation:
    def test_every_ledger_route_is_covered(self, seed):
        """app 裡每個 /ledgers/{lid}/… 路由都要在上面的清單中（避免新增端點時漏掉隔離測試）。"""
        from app.main import app

        prefix = "/api/v1/ledgers/{lid}"
        routes = {
            (m, re.sub(r"\{\w+\}", "{id}", r.path.removeprefix(prefix)))
            for r in app.routes
            if getattr(r, "path", "").startswith(prefix)
            for m in r.methods
        }
        listed = {(m, UUID_RE.sub("{id}", p)) for m, p, _, _ in ledger_endpoints(seed)}
        assert routes - listed == set()

    def test_non_members_get_404_everywhere(self, api, seed):
        # amy 不是 admin 個人帳本的成員；用 admin 帳本裡真實存在的 id 也一樣 404
        admin_ledger = seed.ledgers["admin"]
        for method, path, _, body in ledger_endpoints(seed):
            path = path.replace(seed.family_accounts["家庭共同帳戶"], seed.accounts["現金錢包"])
            r = api.call(method, f"/ledgers/{admin_ledger}{path}", body, user="amy")
            assert r.status_code == 404, (method, path, r.data)
            assert r.data["detail"] == "找不到帳本"
        assert api.get(f"/ledgers/{MISSING}/accounts").status_code == 404
        assert api.get("/ledgers/not-a-uuid/accounts").status_code == 404

    def test_requires_login(self, api, seed):
        for path in ("/ledgers", f"/ledgers/{seed.ledgers['admin']}/accounts", "/auth/me", "/me/invitations"):
            r = api.get(path, user=None)
            assert r.status_code == 401
            assert r.data["detail"] == "未登入或登入已過期"
        r = api.client.get(f"/api/v1/ledgers/{seed.ledgers['admin']}/accounts", headers={"Authorization": "Bearer garbage"})
        assert r.status_code == 401

    @pytest.mark.parametrize(("user", "role"), [("viewer", "viewer"), ("amy", "editor")])
    def test_roles_on_shared_ledger(self, api, seed, user, role):
        family = seed.ledgers["family"]
        for method, path, min_role, body in ledger_endpoints(seed):
            if path == "/leave":
                continue  # 退出會真的離開帳本，另外測試
            r = api.call(method, f"/ledgers/{family}{path}", body, user=user)
            if RANK[role] < RANK[min_role]:
                assert r.status_code == 403, (user, method, path, r.data)
            else:
                assert r.status_code != 403, (user, method, path, r.data)
                assert r.status_code != 404 or path.endswith(MISSING) or "/members/" in path, (user, method, path, r.data)

    def test_ids_from_other_ledgers_are_not_found(self, api, seed):
        """帳本 A 的成員不能以帳本 A 的網址操作帳本 B 的資料。"""
        family = seed.ledgers["family"]
        mine = seed.accounts["現金錢包"]  # admin 個人帳本的帳戶
        assert api.get(f"/ledgers/{family}/accounts/{mine}", user="amy").status_code == 404
        assert api.patch(f"/ledgers/{family}/accounts/{mine}", {"name": "x"}, user="amy").status_code == 404
        cats = api.get(f"/ledgers/{family}/categories", user="amy").data["items"]
        lunch = next(c["id"] for c in cats if c["name"] == "午餐")
        r = api.post(
            f"/ledgers/{family}/transactions",
            {"type": "expense", "date": "2026-11-19", "account_id": mine, "amount": "10", "category_id": lunch},
            user="amy",
        )
        assert r.status_code == 422
        assert field_errors(r.data) == ["account_id"]

    def test_records_who_created_and_updated(self, api, seed):
        family = seed.ledgers["family"]
        cats = api.get(f"/ledgers/{family}/categories", user="amy").data["items"]
        lunch = next(c["id"] for c in cats if c["name"] == "午餐")
        created = api.post(
            f"/ledgers/{family}/transactions",
            {
                "type": "expense",
                "date": "2026-11-19",
                "account_id": seed.family_accounts["家用現金"],
                "amount": "80",
                "category_id": lunch,
                "created_by": seed.users["admin"],
            },
            user="amy",
        ).data
        assert created["created_by"] == seed.users["amy"] == created["updated_by"]  # 不信任請求中的 created_by
        edited = api.patch(f"/ledgers/{family}/transactions/{created['id']}", {"amount": "90"}).data
        assert (edited["created_by"], edited["updated_by"], edited["amount"]) == (seed.users["amy"], seed.users["admin"], "90.00")


class TestLedgers:
    def test_lists_my_ledgers_with_role_and_member_count(self, api, seed):
        items = api.get("/ledgers", user="amy").data["items"]
        assert [(x["id"], x["role"], x["member_count"]) for x in items] == [
            (seed.ledgers["amy"], "owner", 1),
            (seed.ledgers["family"], "editor", 3),
        ]

    def test_create_rename_delete(self, api, seed):
        created = api.post("/ledgers", {"name": "旅行基金", "base_currency": "JPY"}, user="viewer")
        assert created.status_code == 201
        assert {k: created.data[k] for k in ("name", "base_currency", "role", "member_count")} == {
            "name": "旅行基金",
            "base_currency": "JPY",
            "role": "owner",
            "member_count": 1,
        }
        lid = created.data["id"]
        assert api.get(f"/ledgers/{lid}/dashboard/summary", user="viewer").data["base_currency"] == "JPY"
        assert len(api.get(f"/ledgers/{lid}/categories", user="viewer").data["items"]) > 10  # 預設分類
        assert api.post("/ledgers", {"name": "", "base_currency": "XXX"}).status_code == 422

        assert api.patch(f"/ledgers/{lid}", {"name": "日本旅行"}, user="viewer").data["name"] == "日本旅行"
        wrong = api.delete(f"/ledgers/{lid}", {"confirm_name": "旅行基金"}, user="viewer")
        assert field_errors(wrong.data) == ["confirm_name"]
        assert api.delete(f"/ledgers/{lid}", {"confirm_name": "日本旅行"}, user="viewer").status_code == 204
        assert api.get(f"/ledgers/{lid}", user="viewer").status_code == 404

    def test_delete_ledger_removes_all_its_data(self, api, seed, categories):
        lid = seed.ledgers["admin"]
        api.post(
            f"/ledgers/{lid}/transactions",
            {
                "type": "expense",
                "date": "2026-11-19",
                "account_id": seed.accounts["現金錢包"],
                "amount": "1",
                "category_id": categories["午餐"],
            },
        )
        assert api.delete(f"/ledgers/{lid}", {"confirm_name": "我的帳本"}).status_code == 204
        from sqlalchemy import func, select

        from app.core.db import new_session
        from app.models import Account, Transaction

        with new_session() as db:
            assert db.scalar(select(func.count()).select_from(Transaction).where(Transaction.ledger_id == uuid.UUID(lid))) == 0
            assert db.scalar(select(func.count()).select_from(Account).where(Account.ledger_id == uuid.UUID(lid))) == 0

    def test_converts_to_ledger_base_currency(self, api, seed):
        lid = seed.ledgers["admin"]
        api.patch(f"/ledgers/{lid}", {"base_currency": "USD"})
        s = api.get(f"/ledgers/{lid}/dashboard/summary?month=2026-11").data
        assert s["base_currency"] == "USD"
        assert [r["currency"] for r in s["fx_rates"]] == ["TWD"]
        assert s["fx_rates"][0]["rate"] == "0.03125"  # 1 TWD = 1/32 USD

    def test_leave_requires_remaining_owner_and_transfer(self, api, seed):
        family = seed.ledgers["family"]
        assert api.post(f"/ledgers/{family}/leave").status_code == 409
        moved = api.post(f"/ledgers/{family}/transfer-ownership", {"user_id": seed.users["amy"]})
        assert moved.data["role"] == "editor"
        assert api.post(f"/ledgers/{family}/leave").status_code == 204
        assert api.get(f"/ledgers/{family}").status_code == 404
        members = api.get(f"/ledgers/{family}/members", user="amy").data["items"]
        assert [(m["username"], m["role"]) for m in members] == [("amy", "owner"), ("viewer", "viewer")]

    def test_member_roles_keep_one_owner(self, api, seed):
        family = seed.ledgers["family"]
        assert api.patch(f"/ledgers/{family}/members/{seed.users['admin']}", {"role": "editor"}).status_code == 409
        assert api.patch(f"/ledgers/{family}/members/{seed.users['viewer']}", {"role": "editor"}).data["role"] == "editor"
        assert api.delete(f"/ledgers/{family}/members/{seed.users['admin']}").status_code == 409  # 自己要用退出
        assert api.delete(f"/ledgers/{family}/members/{seed.users['viewer']}").status_code == 204
        assert api.get(f"/ledgers/{family}/accounts", user="viewer").status_code == 404


class TestInvitations:
    def test_accept_joins_with_invited_role(self, api, seed):
        lid = seed.ledgers["admin"]
        inv = api.post(f"/ledgers/{lid}/invitations", {"invitee": "AMY@example.com", "role": "viewer"})
        assert inv.status_code == 201
        assert inv.data["role"] == "viewer"
        assert inv.data["invitee"]["username"] == "amy"
        assert inv.data["ledger"]["id"] == lid
        assert api.get(f"/ledgers/{lid}/accounts", user="amy").status_code == 404  # 接受前看不到
        mine = api.get("/me/invitations", user="amy").data["items"]
        assert len(mine) == 1
        assert (mine[0]["ledger"]["name"], mine[0]["invited_by"]) == ("我的帳本", "管理員")
        assert api.post(f"/me/invitations/{inv.data['id']}/accept", user="viewer").status_code == 404  # 別人不能代為接受

        accepted = api.post(f"/me/invitations/{inv.data['id']}/accept", user="amy").data
        assert (accepted["id"], accepted["role"], accepted["member_count"]) == (lid, "viewer", 2)
        assert api.get(f"/ledgers/{lid}/accounts", user="amy").status_code == 200
        assert api.post(f"/ledgers/{lid}/accounts", {}, user="amy").status_code == 403
        assert api.get("/me/invitations", user="amy").data["items"] == []

    def test_validation_decline_revoke(self, api, seed):
        family, mine = seed.ledgers["family"], seed.ledgers["admin"]

        def bad(body):
            return field_errors(api.post(f"/ledgers/{family}/invitations", body).data)

        assert bad({"invitee": "nobody", "role": "viewer"}) == ["invitee"]
        assert bad({"invitee": "admin", "role": "viewer"}) == ["invitee"]
        assert bad({"invitee": "amy", "role": "viewer"}) == ["invitee"]  # 已是成員
        assert bad({"invitee": "x", "role": "owner"}) == ["role", "invitee"]

        a = api.post(f"/ledgers/{mine}/invitations", {"invitee": "viewer", "role": "editor"}).data
        assert field_errors(api.post(f"/ledgers/{mine}/invitations", {"invitee": "viewer", "role": "editor"}).data) == ["invitee"]
        assert api.post(f"/me/invitations/{a['id']}/decline", user="viewer").status_code == 204
        assert api.post(f"/me/invitations/{a['id']}/accept", user="viewer").status_code == 404

        b = api.post(f"/ledgers/{mine}/invitations", {"invitee": "viewer", "role": "editor"}).data
        assert len(api.get(f"/ledgers/{mine}/invitations").data["items"]) == 1
        assert api.delete(f"/ledgers/{mine}/invitations/{b['id']}").status_code == 204
        assert api.get("/me/invitations", user="viewer").data["items"] == []

    def test_expired_invitations(self, api, seed):
        from datetime import timedelta

        from app.core.db import new_session
        from app.models import LedgerInvitation, utcnow

        lid = seed.ledgers["admin"]
        inv = api.post(f"/ledgers/{lid}/invitations", {"invitee": "amy", "role": "viewer"}).data
        with new_session() as db:
            db.get(LedgerInvitation, uuid.UUID(inv["id"])).expires_at = utcnow() - timedelta(minutes=1)
            db.commit()
        assert api.get("/me/invitations", user="amy").data["items"] == []
        assert api.post(f"/me/invitations/{inv['id']}/accept", user="amy").status_code == 409
        # 過期後可以重新邀請
        assert api.post(f"/ledgers/{lid}/invitations", {"invitee": "amy", "role": "viewer"}).status_code == 201
