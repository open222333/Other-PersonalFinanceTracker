"""匯入匯出與備份（對應前端 src/__tests__/data-io.test.ts）。"""

import json
from pathlib import Path

import pytest

from app.services import data_format as F
from app.services.csv_io import BOM, detect_delimiter, guard_formula, parse_csv, to_csv, unguard_formula
from app.services.data_io import parse_amount, parse_date
from tests.conftest import field_errors

SAMPLE = Path(__file__).resolve().parents[2] / "docs" / "samples" / "transactions-sample.csv"
HEADER = "日期,類型,金額,帳戶,分類,轉入帳戶,轉入金額,對象,備註,標籤"


@pytest.fixture
def L(seed):
    lid = seed.ledgers["admin"]
    return lambda path="": f"/ledgers/{lid}{path}"


@pytest.fixture
def imp(api, L):
    def _imp(content, **opts):
        return api.post(L("/import/transactions"), {"content": content, **opts})

    return _imp


def count(api, L) -> int:
    return api.get(L("/transactions?page_size=1")).data["total"]


class TestCsvHelpers:
    def test_parse(self):
        text = '\ufeff日期,備註\r\n2026-11-19,"含,逗號"\r\n2026-11-20,"多""引號""\n換行"\r\n'
        assert parse_csv(text) == [["日期", "備註"], ["2026-11-19", "含,逗號"], ["2026-11-20", '多"引號"\n換行']]
        assert parse_csv("a\tb\n1\t2") == [["a", "b"], ["1", "2"]]

    def test_detect_delimiter(self):
        bank = "帳號：123-456\n查詢期間：2026/11/01~2026/11/30\n交易日期\t摘要\t支出金額\t存入金額\n2026/11/02\t全聯\t1,234\t\n2026/11/05\t薪資\t\t52,000\n"
        assert detect_delimiter(bank) == "\t"
        assert parse_csv(bank)[-1] == ["2026/11/05", "薪資", "", "52,000"]
        assert detect_delimiter("日期;金額\n2026-11-19;120,5\n") == ";"
        assert detect_delimiter("日期,金額\n2026-11-19,120\n") == ","
        assert detect_delimiter("只有一欄\n") == ","

    def test_round_trip_and_formula_guard(self):
        rows = [["a,b", 'x"y', " lead", "=SUM(A1)"]]
        assert parse_csv(to_csv(rows)) == rows
        assert guard_formula('=HYPERLINK("x")') == '\'=HYPERLINK("x")'
        assert unguard_formula(guard_formula("@cmd")) == "@cmd"
        assert unguard_formula("'normal") == "'normal"

    def test_dates_and_amounts(self):
        assert parse_date("2026/1/5") == "2026-01-05"
        assert parse_date("20261119") == "2026-11-19"
        assert parse_date("115/11/19") == "2026-11-19"  # 民國年
        assert parse_date("2026-02-30") is None
        assert parse_amount("NT$1,234.5") == "1234.5"
        assert parse_amount("(390)") == "-390"
        assert parse_amount("-$12") == "-12"
        assert parse_amount("1.234") is None

    @pytest.mark.skipif(not SAMPLE.exists(), reason="docs/samples 不在（例如只複製 backend/ 時）")
    def test_columns_match_docs_sample(self):
        header = parse_csv(SAMPLE.read_text(encoding="utf-8"))[0]
        assert header == [h for _, h, _ in F.TX_CSV_COLUMNS]


class TestExport:
    def test_csv_with_bom_oldest_first(self, api, L, imp):
        imp(
            f"{HEADER}\n2026-11-21,收入,68000,台新 薪轉戶,薪資,,,公司,,\n2026-11-02,收入,10,現金錢包,利息,,,=cmd,,\n2026-11-03,支出,5,現金錢包,餐飲/午餐,,,,,",
            dry_run=False,
        )
        r = api.client.get(f"/api/v1{L('/export/transactions?type=income')}", headers={"Authorization": f"Bearer {api.token('admin')}"})
        assert "text/csv" in r.headers["content-type"]
        assert r.content[:3] == b"\xef\xbb\xbf"
        header, *rows = parse_csv(r.content.decode("utf-8"))
        assert header[0] == "日期"
        assert [(x[0], x[1], x[2]) for x in rows] == [("2026-11-02", "收入", "10.00"), ("2026-11-21", "收入", "68000.00")]
        assert rows[0][7] == "'=cmd"  # 公式注入防護

    def test_reimport_export_only_duplicates(self, api, L, imp):
        imp(
            f"{HEADER}\n2026-11-21,支出,120,現金錢包,餐飲/午餐,,,便當店,,\n2026-11-22,轉帳,3200,台新 薪轉戶,,台新 美元帳戶,100,,,",
            dry_run=False,
        )
        before = count(api, L)
        csv = api.get(L("/export/transactions")).data
        preview = imp(csv)
        assert preview.status_code == 200
        assert {k: preview.data[k] for k in ("dry_run", "errors", "imported", "created_categories")} == {
            "dry_run": True,
            "errors": 0,
            "imported": 0,
            "created_categories": [],
        }
        assert preview.data["duplicates"] == preview.data["total"] == 2
        assert count(api, L) == before


class TestImport:
    CSV = "\n".join(
        [
            HEADER,
            '2026/11/21,支出,"1,234",現金錢包,餐飲/午餐,,,新便當店,,"公司、報帳"',
            "2026-11-21,,-80,LINE Pay,寵物/飼料,,,寵物店,類型由負數判斷,",
            "2026-11-21,轉帳,3200,台新 薪轉戶,,台新 美元帳戶,100,,換匯,",
            "2026-11-21,支出,50,不存在的帳戶,餐飲,,,,,",
            "2026-13-01,收入,abc,現金錢包,薪資,,,,,",
            ",,,,,,,,,",
        ]
    )

    def test_preview_then_import(self, api, L, imp):
        before = count(api, L)
        p = imp(self.CSV).data
        assert {k: p[k] for k in ("dry_run", "total", "imported", "errors", "created_categories")} == {
            "dry_run": True,
            "total": 5,
            "imported": 3,
            "errors": 2,
            "created_categories": ["寵物", "寵物/飼料"],
        }
        assert [r["status"] for r in p["rows"]] == ["ok", "ok", "ok", "error", "error"]
        assert p["rows"][3]["row"] == 5
        assert p["rows"][3]["messages"] == ["找不到帳戶「不存在的帳戶」，請先在「帳戶」頁建立"]
        assert [r["data"]["currency"] for r in p["rows"]] == ["TWD"] * 5
        assert p["rows"][4]["messages"] == ["日期「2026-13-01」無法辨識", "金額「abc」格式不正確"]
        assert (p["rows"][4]["data"]["date"], p["rows"][4]["data"]["amount"]) == ("2026-13-01", "abc")
        assert count(api, L) == before  # 預覽不寫入

        done = imp(self.CSV, dry_run=False).data
        assert (done["dry_run"], done["imported"]) == (False, 3)
        assert count(api, L) == before + 3
        item = api.get(L("/transactions?q=新便當店")).data["items"][0]
        assert (item["date"], item["amount"], item["tags"], item["created_by"]) == (
            "2026-11-21",
            "1234.00",
            ["公司", "報帳"],
            api.seed.users["admin"],
        )
        cats = api.get(L("/categories")).data["items"]
        assert any(c["name"] == "飼料" for c in cats)

        again = imp(self.CSV, dry_run=False).data
        assert (again["imported"], again["duplicates"]) == (0, 3)

    def test_english_headers_unknown_columns_and_no_autocreate(self, imp):
        r = imp("Date,Amount,Account,Category,Extra\n2026-11-21,-10,現金錢包,不存在,x\n", create_categories=False).data
        assert r["warnings"] == ["忽略未知欄位「Extra」"]
        assert r["rows"][0]["messages"] == ["找不到支出分類「不存在」"]

    def test_file_level_errors_and_roles(self, api, imp, seed):
        r = imp("日期,備註\n2026-11-21,x\n")
        assert r.status_code == 422
        assert "找不到標題列" in r.data["detail"]
        assert "檔案沒有「帳戶」欄位" in imp("日期,金額\n2026-11-21,-10\n").data["detail"]
        assert "檔案是空的" in imp("\n\n").data["detail"]
        assert "檔案沒有資料列" in imp(HEADER).data["detail"]
        assert api.post(f"/ledgers/{seed.ledgers['family']}/import/transactions", {"content": "x"}, user="viewer").status_code == 403
        assert api.post(f"/ledgers/{seed.ledgers['admin']}/import/transactions", {"content": "x"}, user="viewer").status_code == 404
        assert api.post(f"/ledgers/{seed.ledgers['admin']}/import/transactions", {}).status_code == 422

    def test_preview_in_account_currency(self, imp):
        r = imp(f"{HEADER}\n2026-11-21,收入,3.75,台新 美元帳戶,利息,,,,,").data
        assert (r["rows"][0]["data"]["amount"], r["rows"][0]["data"]["currency"]) == ("3.75", "USD")

    def test_cross_currency_transfer_requires_to_amount(self, imp):
        r = imp(f"{HEADER}\n2026-11-21,轉帳,3200,台新 薪轉戶,,台新 美元帳戶,,,,\n").data
        assert r["rows"][0]["messages"] == ["跨幣別轉帳請輸入轉入金額（USD）"]


class TestBankStatements:
    @pytest.fixture
    def defaults(self, seed, categories):
        return {
            "default_account_id": seed.accounts["台新 薪轉戶"],
            "default_expense_category_id": categories["其他支出"],
            "default_income_category_id": categories["其他收入"],
        }

    def test_ctbc_like(self, api, L, imp, defaults):
        csv = "\r\n".join(
            [
                "中國信託 臺幣存款交易明細",
                "帳號：0000-****-1234,查詢期間：2026/11/01~2026/11/21",
                "",
                "日期,交易時間,摘要,扣款金額,轉入／匯款金額,帳戶餘額,支票號碼,備註",
                '2026/11/03,09:12:00,跨行轉帳,"1,200",,98800,,房租分攤',
                '2026/11/05,08:00:00,薪資入帳,,"68,000",166800,,',
                "115/11/06,12:00:00,ATM提款,3000,,163800,,",
                "2026/11/07,10:00:00,錯誤列,100,200,163700,,",
                '合計,,,"4,300","68,000",,,',
            ]
        )
        r = imp(csv, **defaults)
        assert r.status_code == 200
        d = r.data
        assert (d["header_row"], d["detected_format"]["id"], d["detected_format"]["verified"], d["imported"], d["errors"]) == (
            4,
            "ctbc",
            False,
            3,
            2,
        )
        assert d["warnings"][0] == "略過檔案開頭 3 列說明文字，第 4 列為標題"
        assert not any("帳戶餘額" in w for w in d["warnings"])
        a, b, c, e1, e2 = d["rows"]
        assert (a["row"], a["status"]) == (5, "ok")
        assert {k: a["data"][k] for k in ("type", "amount", "account", "category", "payee")} == {
            "type": "expense",
            "amount": "1200.00",
            "account": "台新 薪轉戶",
            "category": "其他支出",
            "payee": "跨行轉帳",
        }
        assert (b["data"]["type"], b["data"]["amount"], b["data"]["category"]) == ("income", "68000.00", "其他收入")
        assert (c["data"]["date"], c["data"]["type"]) == ("2026-11-06", "expense")
        assert e1["messages"] == ["支出與存入同時有金額"]
        assert e2["messages"][0] == "日期「合計」無法辨識"

        imp(csv, **defaults, dry_run=False)
        item = api.get(L("/transactions?q=房租分攤")).data["items"][0]
        assert (item["amount"], item["payee"], item["note"]) == ("1200.00", "跨行轉帳", "房租分攤")

    def test_esun_like_merges_notes(self, api, L, imp, defaults):
        csv = "交易日期,摘要,提,存,帳戶餘額,存摺備註,轉帳留言\n2026/11/10,轉帳,,500,1500,王小明,還午餐錢"
        r = imp(csv, **defaults, dry_run=False).data
        assert (r["detected_format"]["id"], r["imported"], r["warnings"]) == ("esun", 1, [])
        item = api.get(L("/transactions?q=還午餐錢")).data["items"][0]
        assert (item["type"], item["amount"], item["note"]) == ("income", "500.00", "王小明 / 還午餐錢")

    def test_generic_headers_missing_defaults(self, imp, defaults):
        r = imp("交易日期,摘要,支出金額,存入金額\n2026-11-11,繳費,250,\n", default_account_id=defaults["default_account_id"]).data
        assert r["detected_format"] is None
        assert r["rows"][0]["messages"] == ["收入、支出需填分類（或在匯入選項設定預設分類）"]

    def test_default_account_must_be_in_ledger(self, imp, seed):
        r = imp("交易日期,摘要,支出金額\n2026-11-11,繳費,250\n", default_account_id=seed.family_accounts["家用現金"])
        assert r.status_code == 422
        assert r.data["detail"] == "選擇的帳戶不存在"


class TestBackup:
    @pytest.fixture
    def data(self, imp):
        imp(TestImport.CSV, dry_run=False)

    def test_restore_round_trip(self, api, L, data, seed):
        backup = api.get(L("/export/backup")).data
        assert (backup["format"], backup["version"], backup["ledger_name"]) == ("pft-backup", 1, "我的帳本")
        assert backup["counts"]["transactions"] == 3

        api.delete(L(f"/transactions/{backup['transactions'][0]['id']}"))
        api.patch(L(f"/accounts/{backup['accounts'][1]['id']}"), {"is_archived": True})
        preview = api.post(L("/import/backup"), {"backup": backup}).data
        assert (preview["dry_run"], preview["backup"]) == (True, backup["counts"])
        assert preview["current"]["transactions"] == 2

        done = api.post(L("/import/backup"), {"backup": backup, "dry_run": False})
        assert done.status_code == 200
        after = api.get(L("/export/backup")).data

        # id 會重新產生；比對內容
        def strip(rows, refs=()):
            return [{k: v for k, v in r.items() if k not in ("id", *refs)} for r in rows]

        assert strip(after["accounts"]) == strip(backup["accounts"])
        assert sorted(json.dumps(x, sort_keys=True) for x in strip(after["categories"], ("parent_id",))) == sorted(
            json.dumps(x, sort_keys=True) for x in strip(backup["categories"], ("parent_id",))
        )
        refs = ("account_id", "to_account_id", "category_id")
        assert strip(after["transactions"], refs) == strip(backup["transactions"], refs)
        names = {a["id"]: a["name"] for a in after["accounts"]}
        old_names = {a["id"]: a["name"] for a in backup["accounts"]}
        assert [names[t["account_id"]] for t in after["transactions"]] == [old_names[t["account_id"]] for t in backup["transactions"]]
        assert all(t["created_by"] == seed.users["admin"] for t in after["transactions"])

    def test_restore_into_another_ledger(self, api, L, data, seed):
        """主鍵是全域 UUID：備份可還原到另一個帳本（id 重新產生），原帳本不受影響。"""
        backup = api.get(L("/export/backup")).data
        family = seed.ledgers["family"]
        r = api.post(f"/ledgers/{family}/import/backup", {"backup": backup, "dry_run": False})
        assert r.status_code == 200, r.data
        assert api.get(f"/ledgers/{family}/transactions").data["total"] == 3
        assert api.get(L("/transactions")).data["total"] == 3
        fam_accounts = {a["name"] for a in api.get(f"/ledgers/{family}/accounts?include_archived=true").data["items"]}
        assert fam_accounts == {a["name"] for a in backup["accounts"]}
        # 記帳人：admin 也是家庭共用的成員，保留；不是成員的清為 null
        assert {t["created_by"] for t in api.get(f"/ledgers/{family}/transactions").data["items"]} == {seed.users["admin"]}
        amy_backup = {**backup, "transactions": [{**t, "created_by": seed.users["amy"]} for t in backup["transactions"]]}
        api.post(f"/ledgers/{seed.ledgers['viewer']}/import/backup", {"backup": amy_backup, "dry_run": False}, user="viewer")
        assert {t["created_by"] for t in api.get(f"/ledgers/{seed.ledgers['viewer']}/transactions", user="viewer").data["items"]} == {None}

    def test_rejects_broken_backups(self, api, L, data):
        backup = api.get(L("/export/backup")).data
        before = count(api, L)
        broken = {**backup, "transactions": [*backup["transactions"], {**backup["transactions"][0]}, {"id": "x", "account_id": "nope"}]}
        r = api.post(L("/import/backup"), {"backup": broken, "dry_run": False})
        assert r.status_code == 422
        assert f"id「{backup['transactions'][0]['id']}」重複" in r.data["detail"]
        assert "請選擇帳戶" in r.data["detail"]
        assert count(api, L) == before
        assert api.post(L("/import/backup"), {"backup": {"format": "other"}}).status_code == 422
        assert api.post(L("/import/backup"), {"backup": {**backup, "version": 99}}).status_code == 422
        assert api.post(L("/import/backup"), {"backup": {**backup, "accounts": None}}).status_code == 422

    def test_owner_only(self, api, seed):
        assert api.post(f"/ledgers/{seed.ledgers['family']}/import/backup", {"backup": {}}, user="amy").status_code == 403


def test_field_errors_helper_shape(api, seed):
    r = api.post(f"/ledgers/{seed.ledgers['admin']}/accounts", {})
    assert set(field_errors(r.data)) == {"name", "type", "currency", "opening_balance"}
    assert r.data["detail"][0]["loc"][0] == "body"


def test_bom_constant():
    assert BOM == "\ufeff"
