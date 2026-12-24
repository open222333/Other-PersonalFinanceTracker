"""帳戶、分類、收支、總覽（對應前端 src/__tests__/mock-api.test.ts）。"""

from decimal import Decimal

import pytest

from tests.conftest import field_errors


@pytest.fixture
def L(seed):
    lid = seed.ledgers["admin"]
    return lambda path="": f"/ledgers/{lid}{path}"


@pytest.fixture
def add(api, L, seed, categories):
    """新增收支：add('expense', '2026-11-19', '現金錢包', '120', category='午餐')"""

    def _add(tx_type, d, account, amount, *, category=None, to=None, to_amount=None, payee="", note="", tags=None):
        body = {
            "type": tx_type,
            "date": d,
            "account_id": seed.accounts[account],
            "amount": amount,
            "payee": payee,
            "note": note,
            "tags": tags or [],
        }
        if category:
            body["category_id"] = categories[category]
        if to:
            body["to_account_id"] = seed.accounts[to]
            body["to_amount"] = to_amount
        r = api.post(L("/transactions"), body)
        assert r.status_code == 201, r.data
        return r.data

    return _add


@pytest.fixture
def sample(add):
    add("income", "2026-11-05", "台新 薪轉戶", "68000", category="薪資", payee="公司")
    add("expense", "2026-11-06", "現金錢包", "120", category="午餐", payee="便當店", tags=["公司"])
    add("expense", "2026-11-07", "國泰 CUBE 卡", "390", category="訂閱", payee="Netflix 100%")
    add("expense", "2026-11-08", "台新 薪轉戶", "18000", category="房租", payee="房東")
    add("transfer", "2026-11-10", "台新 薪轉戶", "32150", to="台新 美元帳戶", to_amount="1000")
    add("transfer", "2026-11-20", "台新 薪轉戶", "8000", to="車貸")
    add("income", "2026-11-25", "台新 美元帳戶", "3.75", category="利息")
    add("expense", "2026-10-15", "現金錢包", "1000", category="早餐")
    add("expense", "2026-10-16", "LINE Pay", "200.5", category="飲料點心")


def all_tx(api, url):
    first = api.get(f"{url}&page_size=100" if "?" in url else f"{url}?page_size=100").data
    return first


class TestAccounts:
    def test_balances_from_opening_and_transactions(self, api, L, sample):
        acc = {a["name"]: a for a in api.get(L("/accounts")).data["items"]}
        assert acc["台新 薪轉戶"]["balance"] == "159850.00"  # 150000 + 68000 - 18000 - 32150 - 8000
        assert acc["台新 美元帳戶"]["balance"] == "2503.75"  # 1500 + 1000 + 3.75（以帳戶幣別）
        assert acc["車貸"]["balance"] == "-312000.00"
        assert acc["國泰 CUBE 卡"]["balance"] == "-390.00"
        assert acc["台新 薪轉戶"]["transaction_count"] == 4
        assert acc["車貸"]["transaction_count"] == 1
        one = api.get(L(f"/accounts/{acc['台新 美元帳戶']['id']}")).data
        assert (one["balance"], one["transaction_count"]) == ("2503.75", 2)

    def test_refuses_delete_or_currency_change_when_in_use(self, api, L, sample, seed):
        bank = seed.accounts["台新 薪轉戶"]
        assert api.delete(L(f"/accounts/{bank}")).status_code == 409
        assert field_errors(api.patch(L(f"/accounts/{bank}"), {"currency": "USD"}).data) == ["currency"]
        created = api.post(L("/accounts"), {"name": "悠遊卡", "type": "e_wallet", "currency": "TWD", "opening_balance": "500", "note": ""})
        assert (created.data["balance"], created.data["transaction_count"]) == ("500.00", 0)
        assert (
            api.post(L("/accounts"), {"name": "悠遊卡", "type": "e_wallet", "currency": "TWD", "opening_balance": "0"}).status_code == 422
        )
        assert api.patch(L(f"/accounts/{created.data['id']}"), {"currency": "USD"}).data["currency"] == "USD"  # 沒有收支可以改
        assert api.delete(L(f"/accounts/{created.data['id']}")).status_code == 204

    def test_archived_hidden_by_default(self, api, L, seed):
        api.patch(L(f"/accounts/{seed.accounts['LINE Pay']}"), {"is_archived": True})
        assert api.get(L("/accounts")).data["total"] == 5
        assert api.get(L("/accounts?include_archived=true")).data["total"] == 6

    def test_name_length_limit(self, api, L):
        r = api.post(L("/accounts"), {"name": "帳" * 51, "type": "cash", "currency": "TWD", "opening_balance": "0"})
        assert field_errors(r.data) == ["name"]


class TestCategories:
    def test_tree_rules_and_deletion(self, api, L, categories, add):
        add("expense", "2026-11-06", "現金錢包", "120", category="午餐")
        food = categories["餐飲"]
        assert api.delete(L(f"/categories/{food}")).status_code == 409  # 有子分類
        assert api.delete(L(f"/categories/{categories['午餐']}")).status_code == 409  # 有收支
        child = api.post(L("/categories"), {"name": "宵夜", "kind": "expense", "parent_id": food})
        assert child.status_code == 201
        assert child.data["sort_order"] == 4  # 接在既有子分類後面
        grand = api.post(L("/categories"), {"name": "x", "kind": "expense", "parent_id": child.data["id"]})
        assert field_errors(grand.data) == ["parent_id"]
        assert field_errors(api.post(L("/categories"), {"name": "宵夜", "kind": "expense", "parent_id": food}).data) == ["name"]
        assert api.post(L("/categories"), {"name": "宵夜", "kind": "expense"}).status_code == 201  # 不同層可同名
        assert field_errors(api.post(L("/categories"), {"name": "醫療", "kind": "expense"}).data) == ["name"]
        assert field_errors(api.post(L("/categories"), {"name": "類" * 31, "kind": "expense"}).data) == ["name"]
        assert api.post(L("/categories"), {"name": "🍜" * 30, "kind": "expense"}).status_code == 201  # emoji 算一個字
        assert api.delete(L(f"/categories/{child.data['id']}")).status_code == 204
        counts = {c["name"]: c["transaction_count"] for c in api.get(L("/categories?kind=expense")).data["items"]}
        assert counts["午餐"] == 1 and "薪資" not in counts

    def test_cannot_move_parent_under_another(self, api, L, categories):
        r = api.patch(L(f"/categories/{categories['餐飲']}"), {"parent_id": categories["交通"]})
        assert field_errors(r.data) == ["parent_id"]
        assert api.patch(L(f"/categories/{categories['醫療']}"), {"name": "醫療保健"}).data["name"] == "醫療保健"


class TestTransactions:
    def test_filters(self, api, L, sample, categories, seed):
        nov = api.get(L("/transactions?type=expense&date_from=2026-11-01&date_to=2026-11-30")).data
        assert nov["total"] == 3
        assert all(x["type"] == "expense" and x["date"].startswith("2026-11") for x in nov["items"])
        # 上層分類包含子分類
        food = api.get(L(f"/transactions?category_id={categories['餐飲']}")).data
        assert sorted(x["amount"] for x in food["items"]) == ["1000.00", "120.00", "200.50"]
        # 帳戶篩選包含轉入方
        loan = api.get(L(f"/transactions?account_id={seed.accounts['車貸']}")).data
        assert [x["to_account_id"] for x in loan["items"]] == [seed.accounts["車貸"]]
        multi = api.get(L(f"/transactions?account_id={seed.accounts['車貸']},{seed.accounts['LINE Pay']}")).data
        assert multi["total"] == 2
        assert api.get(L("/transactions?account_id=not-a-uuid")).data["total"] == 0
        assert api.get(L("/transactions?type=income,transfer")).data["total"] == 4

    def test_search(self, api, L, sample):
        def q(text):
            return [x["payee"] for x in api.get(L(f"/transactions?q={text}")).data["items"]]

        assert q("便當") == ["便當店"]
        assert q("公司") == ["便當店", "公司"]  # 標籤與對象
        assert q("房租") == ["房東"]  # 分類名稱
        assert q("100%25") == ["Netflix 100%"]  # % 不當萬用字元
        assert q("_") == []

    def test_summary_excludes_transfers_and_converts_currency(self, api, L, sample):
        s = api.get(L("/transactions?date_from=2026-11-01&date_to=2026-11-30")).data["summary"]
        # 收入 68000 + 3.75 USD × 32 = 68120；支出 120 + 390 + 18000
        assert s == {"base_currency": "TWD", "income": "68120.00", "expense": "18510.00", "net": "49610.00"}
        only = api.get(L("/transactions?type=income&date_from=2026-11-01&date_to=2026-11-30")).data["summary"]
        assert (only["income"], only["expense"]) == ("68120.00", "0.00")

    def test_sort_by_amount_and_paginate(self, api, L, sample):
        page1 = api.get(L("/transactions?sort=amount&order=desc&page=1&page_size=4")).data
        page2 = api.get(L("/transactions?sort=amount&order=desc&page=2&page_size=4")).data
        amounts = [Decimal(x["amount"]) for x in page1["items"] + page2["items"]]
        assert amounts == sorted(amounts, reverse=True)
        assert (page2["page"], page2["page_size"], page2["total"], len(page2["items"])) == (2, 4, 9, 4)
        dates = [x["date"] for x in api.get(L("/transactions?order=asc")).data["items"]]
        assert dates == sorted(dates)
        assert api.get(L("/transactions?page_size=1000")).data["page_size"] == 100

    def test_validation_and_normalization(self, api, L, seed, categories):
        cash, bank, usd = seed.accounts["現金錢包"], seed.accounts["台新 薪轉戶"], seed.accounts["台新 美元帳戶"]
        r = api.post(
            L("/transactions"),
            {"type": "expense", "date": "2026-11-19", "account_id": cash, "amount": "100", "category_id": categories["薪資"]},
        )
        assert field_errors(r.data) == ["category_id"]
        r = api.post(L("/transactions"), {"type": "transfer", "date": "19/11", "account_id": bank, "to_account_id": bank, "amount": "-5"})
        assert sorted(field_errors(r.data)) == ["amount", "date", "to_account_id"]
        r = api.post(
            L("/transactions"), {"type": "transfer", "date": "2026-11-19", "account_id": bank, "to_account_id": usd, "amount": "3200"}
        )
        assert field_errors(r.data) == ["to_amount"]
        assert field_errors(
            api.post(
                L("/transactions"),
                {"type": "expense", "date": "2026-02-30", "account_id": cash, "amount": "1", "category_id": categories["午餐"]},
            ).data
        ) == ["date"]
        assert field_errors(
            api.post(
                L("/transactions"),
                {"type": "expense", "date": "2026-11-19", "account_id": cash, "amount": "1.234", "category_id": categories["午餐"]},
            ).data
        ) == ["amount"]

        ok = api.post(
            L("/transactions"),
            {
                "type": "expense",
                "date": "2026-11-19",
                "account_id": cash,
                "amount": "120.5",
                "category_id": categories["午餐"],
                "to_account_id": bank,  # 非轉帳時忽略
                "tags": ["公司", " 公司 ", ""],
            },
        )
        assert ok.status_code == 201
        assert (ok.data["amount"], ok.data["to_account_id"], ok.data["tags"]) == ("120.50", None, ["公司"])
        big = api.post(
            L("/transactions"),
            {"type": "expense", "date": "2026-11-19", "account_id": cash, "amount": "99999999999999.99", "category_id": categories["午餐"]},
        )
        assert big.data["amount"] == "99999999999999.99"  # Decimal：16 位有效數字不失真

        too_long = api.post(
            L("/transactions"),
            {
                "type": "expense",
                "date": "2026-11-19",
                "account_id": cash,
                "amount": "1",
                "category_id": categories["午餐"],
                "payee": "店" * 101,
                "note": "字" * 501,
                "tags": ["標籤" * 101],
            },
        )
        assert sorted(field_errors(too_long.data)) == ["note", "payee", "tags"]

        before = api.get(L(f"/accounts/{cash}")).data["balance"]
        assert api.delete(L(f"/transactions/{ok.data['id']}")).status_code == 204
        after = api.get(L(f"/accounts/{cash}")).data["balance"]
        assert Decimal(after) - Decimal(before) == Decimal("120.50")

    def test_archived_account_rules(self, api, L, seed, categories, add):
        t = add("expense", "2026-11-06", "LINE Pay", "50", category="午餐")
        api.patch(L(f"/accounts/{seed.accounts['LINE Pay']}"), {"is_archived": True})
        r = api.post(
            L("/transactions"),
            {
                "type": "expense",
                "date": "2026-11-19",
                "account_id": seed.accounts["LINE Pay"],
                "amount": "1",
                "category_id": categories["午餐"],
            },
        )
        assert field_errors(r.data) == ["account_id"]
        assert api.patch(L(f"/transactions/{t['id']}"), {"amount": "60"}).status_code == 200  # 既有收支仍可修改

    def test_bulk_delete(self, api, L, add, seed):
        a = add("expense", "2026-11-06", "現金錢包", "1", category="午餐")
        b = add("expense", "2026-11-06", "現金錢包", "2", category="午餐")
        other = api.get(f"/ledgers/{seed.ledgers['family']}/transactions").data["total"]
        r = api.post(L("/transactions/bulk-delete"), {"ids": [a["id"], b["id"], "garbage"]})
        assert r.data == {"deleted": 2}
        assert api.get(f"/ledgers/{seed.ledgers['family']}/transactions").data["total"] == other


class TestDashboard:
    def test_summary(self, api, L, sample, add):
        # 本月支出分類超過 6 個時，其餘併入「其他」
        for cat in ("加油", "日用品", "電影", "醫療", "保險", "其他支出"):
            add("expense", "2026-11-12", "現金錢包", "10", category=cat)
        s = api.get(L("/dashboard/summary?month=2026-11")).data
        assert s["base_currency"] == "TWD"
        assert Decimal(s["net_worth"]) == Decimal(s["assets"]) - Decimal(s["liabilities"])
        assert len(s["monthly"]) == 6
        assert s["monthly"][-1] == {"month": "2026-11", "income": s["month_income"], "expense": s["month_expense"], "net": s["month_net"]}
        assert (s["prev_month_income"], s["prev_month_expense"]) == ("0.00", "1200.50")

        listed = api.get(L("/transactions?date_from=2026-11-01&date_to=2026-11-30")).data["summary"]
        assert (s["month_income"], s["month_expense"]) == (listed["income"], listed["expense"])
        assert sum(Decimal(c["amount"]) for c in s["expense_by_category"]) == Decimal(s["month_expense"])
        assert len(s["expense_by_category"]) == 7 and s["expense_by_category"][-1]["name"] == "其他"
        assert s["expense_by_category"][0]["name"] == "居住"  # 房租歸到第一層分類
        assert sum(Decimal(a["amount"]) for a in s["assets_by_type"]) == Decimal(s["assets"])
        assert s["fx_rates"] == [{"currency": "USD", "rate": "32"}]
        # 美元帳戶 2503.75 × 32 計入資產
        bank = next(a for a in s["assets_by_type"] if a["type"] == "bank")
        assert Decimal(bank["amount"]) == Decimal("159850") + Decimal("2503.75") * 32

    def test_rejects_bad_month(self, api, L):
        assert api.get(L("/dashboard/summary?month=2026-13")).status_code == 422
