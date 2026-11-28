"""Customer-facing bot handlers (English UI) + Telegram Stars payment flow."""
import html
import logging

from aiogram import Dispatcher, F, Router
from aiogram.filters import Command, CommandObject, CommandStart
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.fsm.storage.memory import MemoryStorage
from aiogram.types import (CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup, Message, PreCheckoutQuery,
                           WebAppInfo)
from sqlalchemy import select

from . import admin
from . import loyalty
from .rules import parse_ref
from .admin import send_order_ticket
from .botinstance import bot, notify_admins
from .config import settings
from .db import Session
from .models import Order, Product, Ticket, Transaction, User
from .services import (check_pre_checkout, confirm_payment, upsert_user)

log = logging.getLogger("bot")
router = Router()
dp = Dispatcher(storage=MemoryStorage())
dp.include_router(admin.router)   # admin first: its filters only match admins
dp.include_router(router)


class Support(StatesGroup):
    message = State()


def main_kb() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text="🛍 Open shop", web_app=WebAppInfo(url=settings.webapp_url))],
        [InlineKeyboardButton(text="📦 My orders", callback_data="u:orders"),
         InlineKeyboardButton(text="🆘 Support", callback_data="u:support")]])


def ticket_keyboard(ticket_id: int) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(text="💬 Reply", callback_data=f"tk:{ticket_id}")]])


async def _ensure_user_ex(m: Message | CallbackQuery) -> tuple[User, bool]:
    """Returns (user, created_now). created_now is what makes a referral valid."""
    f = m.from_user
    async with Session() as s:
        existed = await s.get(User, f.id) is not None
        u = await upsert_user(s, dict(id=f.id, username=f.username, first_name=f.first_name,
                                      last_name=f.last_name, language_code=f.language_code))
        await s.commit()
    return u, not existed


async def _ensure_user(m: Message | CallbackQuery) -> User:
    return (await _ensure_user_ex(m))[0]


@router.message(CommandStart())
async def start(m: Message, state: FSMContext, command: CommandObject):
    await state.clear()
    u, created = await _ensure_user_ex(m)
    if u.is_banned:
        return await m.answer("Your account is suspended.")
    referrer_id = parse_ref(command.args)
    if referrer_id:
        try:
            async with Session() as s:
                ok = await loyalty.register_referral(s, referrer_id, u.id, created)
                await s.commit()
        except Exception:
            log.exception("referral registration failed")
            ok = False
        if ok:
            if settings.referral_welcome_points > 0:
                await m.answer(f"🎁 Welcome! You received <b>{settings.referral_welcome_points} bonus points</b> for joining through a friend's link.")
            try:
                await bot.send_message(referrer_id, f"🎉 {html.escape(m.from_user.first_name or 'A friend')} joined with your link! "
                                                    f"You'll earn {settings.referral_reward_points} points after their first completed order.")
            except Exception:
                pass
    await m.answer(
        f"🔴 <b>Welcome to {html.escape(settings.shop_name)}</b>\n\n"
        "Premium digital assets and custom work.\n"
        "• Pay securely with Telegram Stars ⭐\n"
        "• After payment our team receives your order and processes it\n"
        "• You are notified here as soon as it is done\n\nTap the button below to browse the shop.",
        reply_markup=main_kb())


@router.message(Command("help"))
async def help_cmd(m: Message):
    await m.answer("/start – open the shop\n/orders – your orders\n/support – contact support\n"
                   "/paysupport – payment & refund help\n/terms – terms of service", reply_markup=main_kb())


@router.message(Command("terms"))
async def terms(m: Message):
    await m.answer(f"<b>Terms of service – {html.escape(settings.shop_name)}</b>\n\n"
                   "• All products are digital goods or services paid exclusively with Telegram Stars (⭐).\n"
                   "• After payment your order is sent to our team, who process it and notify you in this chat.\n"
                   "• Refunds are handled through /paysupport and returned in Stars.\n"
                   "• Accounts abusing the shop (fraud, spam, resale of files) may be suspended.")


@router.message(Command("paysupport"))
async def paysupport(m: Message, state: FSMContext):
    await state.set_state(Support.message)
    await m.answer("💳 <b>Payment support</b>\nDescribe the problem and include your order number (Profile → Orders). "
                   "We'll reply here. Send /cancel to stop.")


@router.callback_query(F.data == "u:support")
async def support_cb(cb: CallbackQuery, state: FSMContext):
    await cb.answer()
    await state.set_state(Support.message)
    await cb.message.answer("🆘 Write your message for support. Send /cancel to stop.")


@router.message(Command("support"))
async def support_cmd(m: Message, state: FSMContext):
    await state.set_state(Support.message)
    await m.answer("🆘 Write your message for support. Send /cancel to stop.")


@router.message(Command("cancel"))
async def cancel(m: Message, state: FSMContext):
    await state.clear()
    await m.answer("Cancelled.", reply_markup=main_kb())


@router.message(Support.message, F.text)
async def support_message(m: Message, state: FSMContext):
    await state.clear()
    u = await _ensure_user(m)
    async with Session() as s:
        t = Ticket(user_id=u.id, message=m.text[:1500])
        s.add(t)
        await s.commit()
    for aid in settings.admin_id_list:
        try:
            await bot.send_message(aid, f"🆘 <b>Ticket #{t.id}</b> from {u.id} (@{u.username or '-'})\n\n{html.escape(t.message)}",
                                   reply_markup=ticket_keyboard(t.id))
        except Exception:
            log.warning("Could not notify admin %s", aid)
    await m.answer("✅ Message received. We'll answer here as soon as possible.")


async def _orders_text(user_id: int) -> str:
    async with Session() as s:
        rows = (await s.execute(select(Order, Product.title).join(Product, Product.id == Order.product_id)
                                .where(Order.user_id == user_id, Order.status.in_(("paid", "delivering", "delivered", "refunded")))
                                .order_by(Order.id.desc()).limit(10))).all()
    if not rows:
        return "You have no orders yet. Open the shop to get started."
    return "📦 <b>Your recent orders</b>\n" + "\n".join(
        f"#{o.id} · {html.escape(t)} · ⭐{o.price_paid} · {o.status}" for o, t in rows)


@router.message(Command("orders"))
async def orders_cmd(m: Message):
    await m.answer(await _orders_text(m.from_user.id), reply_markup=main_kb())


@router.callback_query(F.data == "u:orders")
async def orders_cb(cb: CallbackQuery):
    await cb.answer()
    await cb.message.answer(await _orders_text(cb.from_user.id), reply_markup=main_kb())


# ---------- Telegram Stars payments ----------
def _order_id(payload: str) -> int | None:
    try:
        kind, oid = payload.split(":")
        return int(oid) if kind == "order" else None
    except Exception:
        return None


@router.pre_checkout_query()
async def pre_checkout(q: PreCheckoutQuery):
    oid = _order_id(q.invoice_payload)
    err = "Invalid order." if oid is None else None
    if oid is not None:
        try:
            async with Session() as s:
                u = await s.get(User, q.from_user.id)
                err = "Your account is suspended." if u and u.is_banned else await check_pre_checkout(
                    s, oid, q.from_user.id, q.total_amount, q.currency)
        except Exception:
            log.exception("pre_checkout failure")
            err = "Temporary error. Please try again."
    await q.answer(ok=err is None, error_message=err)


@router.message(F.successful_payment)
async def successful_payment(m: Message):
    sp = m.successful_payment
    oid = _order_id(sp.invoice_payload)
    charge = sp.telegram_payment_charge_id
    log.info("Payment received user=%s amount=%s charge=%s payload=%s", m.from_user.id, sp.total_amount, charge, sp.invoice_payload)
    try:
        async with Session() as s:
            status, order = await confirm_payment(s, oid or 0, m.from_user.id, sp.total_amount, sp.currency, charge)
            await s.commit()
    except Exception:
        log.exception("confirm_payment crashed charge=%s", charge)
        await notify_admins(f"🚨 Payment {charge} (⭐{sp.total_amount}, user {m.from_user.id}) could not be recorded. Check logs.")
        return await m.answer("We received your payment but hit a problem. Support has been alerted and will fix it quickly.")
    if status == "duplicate":
        return
    if status == "invalid":
        # Never keep Stars for an order we can't fulfil: refund automatically.
        try:
            await bot.refund_star_payment(user_id=m.from_user.id, telegram_payment_charge_id=charge)
            async with Session() as s:
                s.add(Transaction(order_id=order.id if order else None, user_id=m.from_user.id, kind="refund",
                                  amount=sp.total_amount, charge_id=charge))
                await s.commit()
            await m.answer("↩️ This payment couldn't be matched to an active order, so it was refunded automatically.")
        except Exception:
            log.exception("auto refund failed %s", charge)
            await m.answer("This payment couldn't be matched to an order. Support has been alerted.")
        await notify_admins(f"⚠️ Invalid payment handled: charge <code>{charge}</code>, user {m.from_user.id}, ⭐{sp.total_amount}.")
        return
    await m.answer(f"🎉 Payment confirmed — thank you!\nYour order #{order.id} was sent to our team. "
                   "We'll process it as soon as possible and notify you here.")
    await send_order_ticket(order.id)
