"""建立管理員帳號（正式環境沒有任何預設帳密）。

    docker compose exec api python -m app.scripts.create_admin --username tom --email tom@example.com

密碼會在終端機詢問（不顯示、不留在 shell 歷史）；非互動環境可用環境變數 ADMIN_PASSWORD。
"""

import argparse
import getpass
import os
import sys

from app.core.db import new_session
from app.services.users import create_user, validate_new_user


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="建立管理員帳號")
    p.add_argument("--username", required=True)
    p.add_argument("--email", default="")
    p.add_argument("--name", default="")
    args = p.parse_args(argv)

    password = os.environ.get("ADMIN_PASSWORD") or ""
    if not password:
        password = getpass.getpass("密碼（至少 8 個字元）：")
        if password != getpass.getpass("再輸入一次："):
            print("兩次輸入的密碼不同", file=sys.stderr)
            return 1

    with new_session() as db:
        errors, username, email = validate_new_user(
            db, {"username": args.username, "email": args.email, "name": args.name, "password": password}
        )
        if errors:
            for e in errors:
                print(f"{e.field}：{e.msg}", file=sys.stderr)
            return 1
        user = create_user(db, username=username, password=password, name=args.name, email=email, role="admin")
        db.commit()
        print(f"已建立管理員 {user.username}（含個人帳本「我的帳本」）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
