"""錯誤回應：格式比照 FastAPI（CLAUDE.md §7），前端 adapters.ts 依此顯示與回填欄位。

- 422 欄位錯誤：{ detail: [{ loc: ['body', 欄位], msg, type }] }
- 其他錯誤：{ detail: '訊息' }
"""

from dataclasses import dataclass

from fastapi import HTTPException


@dataclass
class FieldError:
    field: str
    msg: str


class FieldErrors(list[FieldError]):
    def add(self, field: str, msg: str) -> None:
        self.append(FieldError(field, msg))


def invalid(errors: list[FieldError]) -> HTTPException:
    return HTTPException(422, [{"loc": ["body", e.field], "msg": e.msg, "type": "value_error"} for e in errors])


def http(status: int, detail: str) -> HTTPException:
    return HTTPException(status, detail)


def not_found(what: str) -> HTTPException:
    return HTTPException(404, f"找不到{what}")


class ValidationFailed(Exception):
    """服務層的欄位驗證失敗；router 轉成 422。"""

    def __init__(self, errors: list[FieldError]):
        super().__init__("; ".join(f"{e.field}: {e.msg}" for e in errors))
        self.errors = errors
