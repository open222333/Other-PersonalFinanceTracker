"""帳本、成員、邀請（CLAUDE.md §5.1；行為與 src/api/mock/ledgers.ts 相同）。"""

import uuid
from datetime import timedelta

from fastapi import APIRouter, Response
from sqlalchemy import func, select

from app.core.errors import FieldErrors, http, invalid, not_found
from app.deps import DB, CurrentUser, JsonBody, Owner, Viewer
from app.models import Ledger, LedgerInvitation, LedgerMember, User, utcnow
from app.services.ledgers import ROLE_RANK, create_ledger, member_count, owner_count
from app.services.serialize import iso, ledger_out
from app.services.users import find_by_login
from app.services.validation import CURRENCIES, MAX_LEN, Body, max_msg, parse_uuid, s, too_long

router = APIRouter(tags=["ledgers"])

LEDGER_ROLES = ("owner", "editor", "viewer")
INVITE_ROLES = ("editor", "viewer")
INVITE_DAYS = 7


def validate_ledger(b: Body, partial: bool = False) -> FieldErrors:
    errors = FieldErrors()
    if not partial or "name" in b:
        name = s(b.get("name"))
        if not name:
            errors.add("name", "請輸入帳本名稱")
        elif too_long(name, MAX_LEN["ledger_name"]):
            errors.add("name", max_msg(MAX_LEN["ledger_name"]))
    if (not partial or "base_currency" in b) and b.get("base_currency") not in CURRENCIES:
        errors.add("base_currency", "不支援的幣別")
    return errors


def out(db, ledger: Ledger, role: str) -> dict:
    return ledger_out(ledger, role, member_count(db, ledger.id))


# ── 帳本 ──


@router.get("/ledgers")
def list_ledgers(db: DB, user: CurrentUser):
    counts = select(LedgerMember.ledger_id, func.count().label("n")).group_by(LedgerMember.ledger_id).subquery()
    rows = db.execute(
        select(Ledger, LedgerMember.role, counts.c.n)
        .join(LedgerMember, LedgerMember.ledger_id == Ledger.id)
        .join(counts, counts.c.ledger_id == Ledger.id)
        .where(LedgerMember.user_id == user.id)
        .order_by(LedgerMember.joined_at, Ledger.created_at, Ledger.id)
    ).all()
    items = [ledger_out(ledger, role, n) for ledger, role, n in rows]
    return {"items": items, "total": len(items)}


@router.post("/ledgers", status_code=201)
def create(db: DB, user: CurrentUser, body: JsonBody):
    b = {"base_currency": "TWD", **body}
    if errors := validate_ledger(b):
        raise invalid(errors)
    ledger = create_ledger(db, s(b["name"]), b["base_currency"], user.id)
    db.commit()
    return ledger_out(ledger, "owner", 1)


@router.get("/ledgers/{lid}")
def get_ledger(ctx: Viewer):
    return out(ctx.db, ctx.ledger, ctx.member.role)


@router.patch("/ledgers/{lid}")
def update_ledger(ctx: Owner, body: JsonBody):
    if errors := validate_ledger(body, partial=True):
        raise invalid(errors)
    if "name" in body:
        ctx.ledger.name = s(body["name"])
    if "base_currency" in body:
        ctx.ledger.base_currency = body["base_currency"]
    ctx.ledger.updated_at = utcnow()
    ctx.db.commit()
    return out(ctx.db, ctx.ledger, ctx.member.role)


@router.delete("/ledgers/{lid}", status_code=204)
def delete_ledger(ctx: Owner, body: JsonBody):
    if s(body.get("confirm_name")) != ctx.ledger.name:
        raise invalid(_err("confirm_name", "請輸入完整的帳本名稱以確認刪除"))
    # 帳本內的帳戶、分類、收支、成員、邀請都以 ON DELETE CASCADE 一併刪除
    ctx.db.delete(ctx.ledger)
    ctx.db.commit()
    return Response(status_code=204)


def _err(field: str, msg: str) -> FieldErrors:
    e = FieldErrors()
    e.add(field, msg)
    return e


@router.post("/ledgers/{lid}/leave", status_code=204)
def leave(ctx: Viewer):
    if ctx.member.role == "owner" and owner_count(ctx.db, ctx.ledger.id) == 1:
        raise http(409, "你是唯一的擁有者：請先把擁有者移交給其他成員，或刪除帳本")
    ctx.db.delete(ctx.member)
    ctx.db.commit()
    return Response(status_code=204)


@router.post("/ledgers/{lid}/transfer-ownership")
def transfer_ownership(ctx: Owner, body: JsonBody):
    target_id = parse_uuid(body.get("user_id"))
    target = ctx.db.get(LedgerMember, (ctx.ledger.id, target_id)) if target_id and target_id != ctx.user.id else None
    if target is None:
        raise invalid(_err("user_id", "請選擇其他成員"))
    target.role = "owner"
    ctx.member.role = "editor"
    ctx.db.commit()
    return out(ctx.db, ctx.ledger, ctx.member.role)


# ── 成員 ──


def member_out(m: LedgerMember, u: User, me: User) -> dict:
    return {
        "user_id": str(u.id),
        "username": u.username,
        "name": u.name,
        "role": m.role,
        "joined_at": iso(m.joined_at),
        "is_me": u.id == me.id,
    }


@router.get("/ledgers/{lid}/members")
def list_members(ctx: Viewer):
    rows = ctx.db.execute(
        select(LedgerMember, User).join(User, User.id == LedgerMember.user_id).where(LedgerMember.ledger_id == ctx.ledger.id)
    ).all()
    rows.sort(key=lambda r: (-ROLE_RANK[r[0].role], r[0].joined_at))
    items = [member_out(m, u, ctx.user) for m, u in rows]
    return {"items": items, "total": len(items)}


def _target_member(ctx, uid: str) -> tuple[LedgerMember, User]:
    user_id = parse_uuid(uid)
    m = ctx.db.get(LedgerMember, (ctx.ledger.id, user_id)) if user_id else None
    if m is None:
        raise not_found("成員")
    return m, ctx.db.get(User, m.user_id)


@router.patch("/ledgers/{lid}/members/{uid}")
def update_member(ctx: Owner, uid: str, body: JsonBody):
    target, u = _target_member(ctx, uid)
    role = body.get("role")
    if role not in LEDGER_ROLES:
        raise invalid(_err("role", "角色不正確"))
    if target.role == "owner" and role != "owner" and owner_count(ctx.db, ctx.ledger.id) == 1:
        raise http(409, "帳本至少要有一位擁有者")
    target.role = role
    ctx.db.commit()
    return member_out(target, u, ctx.user)


@router.delete("/ledgers/{lid}/members/{uid}", status_code=204)
def remove_member(ctx: Owner, uid: str):
    if parse_uuid(uid) == ctx.user.id:
        raise http(409, "要離開帳本請使用「退出帳本」")
    target, _ = _target_member(ctx, uid)
    ctx.db.delete(target)
    ctx.db.commit()
    return Response(status_code=204)


# ── 邀請（擁有者發出，被邀請者接受後才加入）──


def _active_invites():
    return select(LedgerInvitation).where(LedgerInvitation.status == "pending", LedgerInvitation.expires_at > utcnow())


def invitation_out(db, inv: LedgerInvitation) -> dict:
    ledger = db.get(Ledger, inv.ledger_id)
    invitee = db.get(User, inv.invitee_user_id)
    inviter = db.get(User, inv.invited_by) if inv.invited_by else None
    return {
        "id": str(inv.id),
        "ledger": {"id": str(ledger.id), "name": ledger.name} if ledger else None,
        "invitee": {"user_id": str(invitee.id), "username": invitee.username, "name": invitee.name} if invitee else None,
        "role": inv.role,
        "invited_by": inviter.name if inviter else "",
        "status": inv.status,
        "created_at": iso(inv.created_at),
        "expires_at": iso(inv.expires_at),
    }


@router.get("/ledgers/{lid}/invitations")
def list_invitations(ctx: Owner):
    rows = ctx.db.scalars(_active_invites().where(LedgerInvitation.ledger_id == ctx.ledger.id).order_by(LedgerInvitation.created_at))
    items = [invitation_out(ctx.db, i) for i in rows]
    return {"items": items, "total": len(items)}


@router.post("/ledgers/{lid}/invitations", status_code=201)
def invite(ctx: Owner, body: JsonBody):
    db = ctx.db
    errors = FieldErrors()
    key = s(body.get("invitee"))
    role = body.get("role")
    if role not in INVITE_ROLES:
        errors.add("role", "請選擇編輯者或檢視者")
    invitee = find_by_login(db, key) if key else None
    if invitee is not None and not invitee.is_active:
        invitee = None
    if not key:
        errors.add("invitee", "請輸入對方的帳號或 Email")
    elif invitee is None:
        errors.add("invitee", "找不到這個帳號或 Email")
    elif invitee.id == ctx.user.id:
        errors.add("invitee", "不能邀請自己")
    elif db.get(LedgerMember, (ctx.ledger.id, invitee.id)) is not None:
        errors.add("invitee", "對方已是帳本成員")
    elif db.scalar(_active_invites().where(LedgerInvitation.ledger_id == ctx.ledger.id, LedgerInvitation.invitee_user_id == invitee.id)):
        errors.add("invitee", "已有待接受的邀請")
    if errors:
        raise invalid(errors)
    assert invitee is not None
    now = utcnow()
    inv = LedgerInvitation(
        id=uuid.uuid4(),
        ledger_id=ctx.ledger.id,
        invitee_user_id=invitee.id,
        role=role,
        invited_by=ctx.user.id,
        status="pending",
        created_at=now,
        expires_at=now + timedelta(days=INVITE_DAYS),
    )
    db.add(inv)
    db.commit()
    return invitation_out(db, inv)


@router.delete("/ledgers/{lid}/invitations/{inv_id}", status_code=204)
def revoke_invitation(ctx: Owner, inv_id: str):
    iid = parse_uuid(inv_id)
    inv = ctx.db.get(LedgerInvitation, iid) if iid else None
    if inv is None or inv.ledger_id != ctx.ledger.id or inv.status != "pending":
        raise not_found("邀請")
    inv.status = "revoked"
    inv.responded_at = utcnow()
    ctx.db.commit()
    return Response(status_code=204)


# 被邀請者


def _my_invitation(db, user: User, inv_id: str) -> LedgerInvitation:
    iid = parse_uuid(inv_id)
    inv = db.get(LedgerInvitation, iid) if iid else None
    if inv is None or inv.invitee_user_id != user.id or inv.status != "pending":
        raise not_found("邀請")
    return inv


@router.get("/me/invitations")
def my_invitations(db: DB, user: CurrentUser):
    rows = db.scalars(_active_invites().where(LedgerInvitation.invitee_user_id == user.id).order_by(LedgerInvitation.created_at))
    items = [invitation_out(db, i) for i in rows]
    return {"items": items, "total": len(items)}


@router.post("/me/invitations/{inv_id}/accept")
def accept_invitation(db: DB, user: CurrentUser, inv_id: str):
    inv = _my_invitation(db, user, inv_id)
    if inv.expires_at <= utcnow():
        raise http(409, "邀請已過期，請請對方重新邀請")
    ledger = db.get(Ledger, inv.ledger_id)
    inv.status = "accepted"
    inv.responded_at = utcnow()
    member = db.get(LedgerMember, (ledger.id, user.id))
    if member is None:
        member = LedgerMember(ledger_id=ledger.id, user_id=user.id, role=inv.role, joined_at=utcnow())
        db.add(member)
    db.commit()
    return out(db, ledger, member.role)


@router.post("/me/invitations/{inv_id}/decline", status_code=204)
def decline_invitation(db: DB, user: CurrentUser, inv_id: str):
    inv = _my_invitation(db, user, inv_id)
    inv.status = "declined"
    inv.responded_at = utcnow()
    db.commit()
    return Response(status_code=204)
