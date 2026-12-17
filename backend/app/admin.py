"""Private admin panel living inside the Telegram bot (/admin). Only IDs in ADMIN_IDS can use it."""
import html
import logging
import re
from datetime import datetime, timedelta, timezone

from aiogram import F, Router
from aiogram.exceptions import TelegramBadRequest
from aiogram.filters import BaseFilter, Command
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.types import CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup, Message
from sqlalchemy import func, select

from .botinstance import bot
from .config import settings
from .db import Session
from .models import Category, Order, Product, PromoCode, Reward, Ticket, User, WheelPrize, utcnow
from .services import (LIVE, ShopError, apply_percent, availability, complete_order, effective_price, get_stats,
                       refund_order, resend_order, units_taken)

log = logging.getLogger("admin")
router = Router()
PAGE = 8


class IsAdmin(BaseFilter):
    async def __call__(self, event) -> bool:
        ok = event.from_user is not None and event.from_user.id in settings.admin_id_list
        if not ok and getattr(event, "text", "") and event.text.startswith("/admin"):
            log.warning("Unauthorized /admin attempt by %s", event.from_user.id)
        return ok


router.message.filter(IsAdmin())
router.callback_query.filter(IsAdmin())


class AddProduct(StatesGroup):
    title = State(); desc = State(); price = State(); media = State(); file = State(); text = State()


class Edit(StatesGroup):
    value = State()


class Form(StatesGroup):
    category = State(); category_rename = State(); promo = State(); reward = State()
    order_find = State(); user_find = State(); reply = State(); msg_customer = State(); wheel_weight = State()


# ---------- helpers ----------
def kb(*rows):
    return InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(text=t, callback_data=d) for t, d in r] for r in rows])


MENU = kb([("📦 Products", "pr:l:0"), ("🗂 Categories", "ct:l")],
          [("🧾 Downloads", "od:l:0"), ("👥 Users", "us:find")],
          [("🏷 Promo codes", "pm:l"), ("🎁 Rewards", "rw:l")], [("🎡 Lucky Wheel", "wh:l"), ("📊 Stats", "a:stats")])
BACK = [("⬅️ Menu", "a:menu")]


async def show(ev, text: str, markup=None):
    try:
        if isinstance(ev, CallbackQuery):
            await ev.answer()
            await ev.message.edit_text(text, reply_markup=markup)
        else:
            await ev.answer(text, reply_markup=markup)
    except TelegramBadRequest:
        pass


def to_int(v: str, lo=1, hi=10**7) -> int:
    try:
        n = int(v)
    except ValueError:
        raise ValueError("Please send a whole number.")
    if not lo <= n <= hi:
        raise ValueError(f"Number must be between {lo} and {hi}.")
    return n


def to_date(v: str, end=False) -> datetime:
    try:
        d = datetime.strptime(v, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    except ValueError:
        raise ValueError("Dates use the format YYYY-MM-DD.")
    return d + timedelta(hours=23, minutes=59) if end else d


def extract_media(m: Message):
    if m.photo:
        return "photo", m.photo[-1].file_id, m.photo[-1].file_unique_id
    if m.video:
        return "video", m.video.file_id, m.video.file_unique_id
    if m.animation:
        return "video", m.animation.file_id, m.animation.file_unique_id
    return None


def extract_file(m: Message):
    for kind in ("document", "video", "audio"):
        obj = getattr(m, kind)
        if obj:
            return kind, obj.file_id, getattr(obj, "file_name", None) or kind
    if m.photo:
        return "photo", m.photo[-1].file_id, "photo"
    return None


def price_text(p: Product) -> str:
    price, lst, sale = effective_price(p)
    return f"<s>⭐{lst}</s> ⭐{price}" if sale else f"⭐{price}"


# ---------- entry ----------
@router.message(Command("admin"))
async def admin_cmd(m: Message, state: FSMContext):
    await state.clear()
    await show(m, f"🔧 <b>{html.escape(settings.shop_name)} · Admin</b>\nChoose a section. /cancel stops any running action.", MENU)


@router.message(Command("cancel"))
async def cancel_cmd(m: Message, state: FSMContext):
    await state.clear()
    await show(m, "Cancelled.", kb(BACK))


@router.callback_query(F.data == "a:menu")
async def menu_cb(cb: CallbackQuery, state: FSMContext):
    await state.clear()
    await show(cb, f"🔧 <b>{html.escape(settings.shop_name)} · Admin</b>", MENU)


# ---------- products ----------
@router.callback_query(F.data.startswith("pr:l:"))
async def prod_list(cb: CallbackQuery, state: FSMContext):
    await state.clear()
    page = int(cb.data.split(":")[2])
    async with Session() as s:
        rows = list(await s.scalars(select(Product).where(~Product.deleted).order_by(Product.id.desc())
                                    .offset(page * PAGE).limit(PAGE + 1)))
    btn = [[(f"{'🟢' if p.active else '⚪'} #{p.id} {p.title[:30]}", f"pr:v:{p.id}")] for p in rows[:PAGE]]
    nav = ([("◀️", f"pr:l:{page - 1}")] if page else []) + ([("▶️", f"pr:l:{page + 1}")] if len(rows) > PAGE else [])
    await show(cb, "📦 <b>Products</b>", kb(*btn, *([nav] if nav else []), [("➕ Add product", "pr:add")], BACK))


async def product_view(ev, pid: int):
    async with Session() as s:
        p = await s.get(Product, pid)
        cat = await s.get(Category, p.category_id) if p and p.category_id else None
        taken = (await units_taken(s, [pid])).get(pid, 0) if p else 0
    if not p or p.deleted:
        return await show(ev, "Product not found.", kb(BACK))
    state, left = availability(p, taken)
    window = f"{p.available_from:%Y-%m-%d} → " if p.available_from else "→ "
    window += f"{p.available_until:%Y-%m-%d}" if p.available_until else "no end"
    text = (f"<b>#{p.id} {html.escape(p.title)}</b>\n{'🟢 Active' if p.active else '⚪ Disabled'}\n"
            f"Price: {price_text(p)}\n"
            f"Units: {'unlimited' if left is None else f'{left} left ({taken} sold)'}"
            f" · Dates: {window if (p.available_from or p.available_until) else 'always'}"
            f"{'' if state == 'ok' else f' · ⛔ {state}'}\n"
            f"Category: {html.escape(cat.name) if cat else '—'}\n"
            f"Media: {p.media_type or '—'} · File: {html.escape(p.file_name) if p.file_id else '—'} · "
            f"Text: {'yes' if p.delivery_text else '—'}\n\n{html.escape((p.description or '')[:600])}")
    i = p.id
    await show(ev, text, kb(
        [("🔴 Disable" if p.active else "🟢 Enable", f"pr:t:{i}"), ("🗑 Delete", f"pr:d:{i}")],
        [("✏️ Title", f"pr:e:{i}:title"), ("📝 Description", f"pr:e:{i}:description")],
        [("🗂 Category", f"pr:e:{i}:category"), ("🖼 Media", f"pr:e:{i}:media"), ("📎 File", f"pr:e:{i}:file")],
        [("💬 Delivery text", f"pr:e:{i}:text"), ("⭐ Price", f"pr:e:{i}:price")],
        [("🏷 Set sale", f"pr:e:{i}:sale"), ("❌ Clear sale", f"pr:cs:{i}")],
        [("📦 Stock", f"pr:e:{i}:stock"), ("🗓 Dates", f"pr:e:{i}:window")],
        [("⬅️ Products", "pr:l:0")]))


@router.callback_query(F.data.startswith("pr:v:"))
async def prod_view_cb(cb: CallbackQuery, state: FSMContext):
    await state.clear()
    await product_view(cb, int(cb.data.split(":")[2]))


@router.callback_query(F.data.regexp(r"^pr:(t|cs|dc):\d+$"))
async def prod_quick(cb: CallbackQuery):
    _, act, pid = cb.data.split(":")
    async with Session() as s:
        p = await s.get(Product, int(pid))
        if act == "t":
            p.active = not p.active
        elif act == "cs":
            p.sale_price = p.sale_starts_at = p.sale_ends_at = None
        else:
            p.deleted, p.active = True, False
        await s.commit()
    if act == "dc":
        return await show(cb, "🗑 Product deleted (order history is kept).", kb([("⬅️ Products", "pr:l:0")]))
    await product_view(cb, int(pid))


@router.callback_query(F.data.regexp(r"^pr:d:\d+$"))
async def prod_delete_ask(cb: CallbackQuery):
    pid = cb.data.split(":")[2]
    await show(cb, "Delete this product? People who already got it keep their files.",
               kb([("✅ Yes, delete", f"pr:dc:{pid}"), ("Cancel", f"pr:v:{pid}")]))


PROMPTS = {
    "title": "Send the new title.", "description": "Send the new description (or - to clear).",
    "price": "Send the new price in ⭐ (whole number).", "media": "Send a photo or video preview (or - to remove).",
    "file": "Send the file to deliver. Send it as a <b>File/Document</b> so quality isn't compressed.",
    "text": "Send the text delivered with the product, e.g. a key or link (or - to clear).",
    "stock": "How many units are available from now on? Send a number (e.g. <code>20</code>) or <code>-</code> for "
             "<b>unlimited</b>. Sold units are not counted again.",
    "window": "Send the availability dates (UTC, YYYY-MM-DD): <code>START END</code>, e.g. "
              "<code>2026-12-01 2026-12-31</code>. Use <code>-</code> to skip one side "
              "(<code>- 2026-12-31</code> = only an end date) or <code>-</code> alone to remove the limits.",
    "sale": "Send the sale: <code>20%</code> or a price like <code>150</code>.\nOptional: days <code>20% 7</code> or dates "
            "<code>20% 2026-12-01 2026-12-31</code>.",
}


@router.callback_query(F.data.startswith("pr:e:"))
async def prod_edit_start(cb: CallbackQuery, state: FSMContext):
    _, _, pid, field = cb.data.split(":")
    if field == "category":
        async with Session() as s:
            cats = list(await s.scalars(select(Category).order_by(Category.position, Category.id)))
        return await show(cb, "Pick a category:", kb(*[[(c.name, f"pr:sc:{pid}:{c.id}")] for c in cats],
                                                      [("— None —", f"pr:sc:{pid}:0")], [("Cancel", f"pr:v:{pid}")]))
    await state.set_state(Edit.value)
    await state.update_data(pid=int(pid), field=field)
    await show(cb, PROMPTS[field] + "\n\n/cancel to abort.")


@router.callback_query(F.data.startswith("pr:sc:"))
async def prod_set_cat(cb: CallbackQuery):
    _, _, pid, cid = cb.data.split(":")
    async with Session() as s:
        p = await s.get(Product, int(pid))
        p.category_id = int(cid) or None
        await s.commit()
    await product_view(cb, int(pid))


@router.message(Edit.value)
async def prod_edit_value(m: Message, state: FSMContext):
    d = await state.get_data()
    field, txt = d["field"], (m.text or "").strip()
    try:
        async with Session() as s:
            p = await s.get(Product, d["pid"])
            if field == "title":
                if not 1 <= len(txt) <= 120:
                    raise ValueError("Title must be 1–120 characters.")
                p.title = txt
            elif field == "description":
                p.description = "" if txt == "-" else txt[:1500]
            elif field == "price":
                p.price = to_int(txt, 1, 100000)
                p.sale_price = None if p.sale_price and p.sale_price >= p.price else p.sale_price
            elif field == "text":
                p.delivery_text = None if txt == "-" else txt[:3500]
            elif field == "media":
                if txt == "-":
                    p.media_file_id = p.media_unique_id = p.media_type = None
                else:
                    med = extract_media(m)
                    if not med:
                        raise ValueError("Please send a photo or a video.")
                    p.media_type, p.media_file_id, p.media_unique_id = med
            elif field == "file":
                f = extract_file(m)
                if not f:
                    raise ValueError("Please send a file.")
                p.file_kind, p.file_id, p.file_name = f
            elif field == "sale":
                parse_sale(p, txt)
            elif field == "stock":
                if txt == "-":
                    p.stock = None
                else:  # "N units from now on" = already sold/reserved units + N
                    p.stock = (await units_taken(s, [p.id])).get(p.id, 0) + to_int(txt, 0, 10**6)
            elif field == "window":
                parse_window(p, txt)
            await s.commit()
    except ValueError as e:
        return await m.answer(f"⚠️ {e}\nTry again or /cancel.")
    await state.clear()
    await m.answer("✅ Saved.", reply_markup=kb([("⬅️ Product", f"pr:v:{d['pid']}")]))


def parse_window(p: Product, txt: str):
    if txt == "-":
        p.available_from = p.available_until = None
        return
    parts = txt.split()
    if len(parts) != 2:
        raise ValueError("Send START END, e.g. 2026-12-01 2026-12-31 (use - to skip one side, or - alone to remove).")
    start = None if parts[0] == "-" else to_date(parts[0])
    end = None if parts[1] == "-" else to_date(parts[1], end=True)
    if start and end and end < start:
        raise ValueError("The end date must be after the start date.")
    p.available_from, p.available_until = start, end


def parse_sale(p: Product, txt: str):
    parts = txt.split()
    if not parts:
        raise ValueError("Format: 20% [days]  or  150 [days]  or  20% 2026-12-01 2026-12-31")
    if parts[0].endswith("%"):
        price = apply_percent(p.price, to_int(parts[0][:-1], 1, 95))
    else:
        price = to_int(parts[0], 1, 10**6)
    if price >= p.price:
        raise ValueError("The sale price must be lower than the regular price.")
    start, end, rest = utcnow(), None, parts[1:]
    if len(rest) == 1:
        end = start + timedelta(days=to_int(rest[0], 1, 3650))
    elif len(rest) == 2:
        start, end = to_date(rest[0]), to_date(rest[1], end=True)
    elif rest:
        raise ValueError("Too many values.")
    p.sale_price, p.sale_starts_at, p.sale_ends_at = price, start, end


# ----- add product wizard -----
@router.callback_query(F.data == "pr:add")
async def add_start(cb: CallbackQuery, state: FSMContext):
    await state.clear()
    async with Session() as s:
        cats = list(await s.scalars(select(Category).order_by(Category.position, Category.id)))
    await show(cb, "➕ <b>New product</b>\nStep 1/7 · Pick a category:",
               kb(*[[(c.name, f"pr:ac:{c.id}")] for c in cats], [("— None —", "pr:ac:0")], BACK))


@router.callback_query(F.data.startswith("pr:ac:"))
async def add_category(cb: CallbackQuery, state: FSMContext):
    await state.update_data(category_id=int(cb.data.split(":")[2]) or None)
    await state.set_state(AddProduct.title)
    await show(cb, "Step 2/7 · Send the product <b>title</b>.")


@router.message(AddProduct.title)
async def add_title(m: Message, state: FSMContext):
    if not m.text or not 1 <= len(m.text) <= 120:
        return await m.answer("Title must be text, 1–120 characters.")
    await state.update_data(title=m.text.strip())
    await state.set_state(AddProduct.desc)
    await m.answer("Step 3/7 · Send the <b>description</b> (or - for none).")


@router.message(AddProduct.desc)
async def add_desc(m: Message, state: FSMContext):
    await state.update_data(description="" if (m.text or "-").strip() == "-" else m.text.strip()[:1500])
    await state.set_state(AddProduct.price)
    await m.answer("Step 4/7 · Send the <b>price in ⭐ Stars</b> (whole number, e.g. 150).")


@router.message(AddProduct.price)
async def add_price(m: Message, state: FSMContext):
    try:
        price = to_int((m.text or "").strip(), 1, 100000)
    except ValueError as e:
        return await m.answer(f"⚠️ {e}")
    await state.update_data(price=price)
    await state.set_state(AddProduct.media)
    await m.answer("Step 5/7 · Send a <b>photo or video preview</b> (or - to skip).")


@router.message(AddProduct.media)
async def add_media(m: Message, state: FSMContext):
    if (m.text or "").strip() != "-":
        med = extract_media(m)
        if not med:
            return await m.answer("Send a photo/video, or - to skip.")
        await state.update_data(media=med)
    await state.set_state(AddProduct.file)
    await m.answer("Step 6/7 · Send a <b>file</b> to attach to the order (as File/Document), or - to skip. You can also fulfil orders by hand.")


@router.message(AddProduct.file)
async def add_file(m: Message, state: FSMContext):
    if (m.text or "").strip() != "-":
        f = extract_file(m)
        if not f:
            return await m.answer("Send a file, or - to skip.")
        await state.update_data(file=f)
    await state.set_state(AddProduct.text)
    await m.answer("Step 7/7 · Send an optional <b>delivery text</b> (key, link, instructions) or - for none.")


@router.message(AddProduct.text)
async def add_text(m: Message, state: FSMContext):
    d = await state.get_data()
    txt = (m.text or "").strip()
    txt = None if txt in ("", "-") else txt[:3500]
    p = Product(category_id=d.get("category_id"), title=d["title"], description=d["description"], price=d["price"],
                delivery_text=txt)
    if d.get("media"):
        p.media_type, p.media_file_id, p.media_unique_id = d["media"]
    if d.get("file"):
        p.file_kind, p.file_id, p.file_name = d["file"]
    async with Session() as s:
        s.add(p)
        await s.commit()
    await state.clear()
    await m.answer(f"✅ Product #{p.id} created and live in the shop.", reply_markup=kb([("Open product", f"pr:v:{p.id}")], BACK))


# ---------- categories ----------
@router.callback_query(F.data == "ct:l")
async def cat_list(cb: CallbackQuery, state: FSMContext):
    await state.clear()
    async with Session() as s:
        cats = list(await s.scalars(select(Category).order_by(Category.position, Category.id)))
    await show(cb, "🗂 <b>Categories</b>", kb(*[[(f"{'🟢' if c.active else '⚪'} {c.name}", f"ct:v:{c.id}")] for c in cats],
                                              [("➕ Add category", "ct:add")], BACK))


@router.callback_query(F.data.startswith("ct:v:"))
async def cat_view(cb: CallbackQuery):
    cid = int(cb.data.split(":")[2])
    async with Session() as s:
        c = await s.get(Category, cid)
        n = await s.scalar(select(func.count()).select_from(Product).where(Product.category_id == cid, ~Product.deleted))
    if not c:
        return await show(cb, "Not found.", kb([("⬅️ Categories", "ct:l")]))
    await show(cb, f"<b>{html.escape(c.name)}</b> · {n} product(s)", kb(
        [("⬆️", f"ct:m:{cid}:up"), ("⬇️", f"ct:m:{cid}:down"), ("✏️ Rename", f"ct:r:{cid}")],
        [("🔴 Hide" if c.active else "🟢 Show", f"ct:t:{cid}"), ("🗑 Delete", f"ct:d:{cid}")], [("⬅️ Categories", "ct:l")]))


@router.callback_query(F.data.regexp(r"^ct:(m|t|d):"))
async def cat_actions(cb: CallbackQuery):
    parts = cb.data.split(":")
    act, cid = parts[1], int(parts[2])
    async with Session() as s:
        cats = list(await s.scalars(select(Category).order_by(Category.position, Category.id)))
        for i, c in enumerate(cats):
            c.position = i
        c = next((x for x in cats if x.id == cid), None)
        if c and act == "m":
            i = cats.index(c)
            j = i - 1 if parts[3] == "up" else i + 1
            if 0 <= j < len(cats):
                cats[i].position, cats[j].position = cats[j].position, cats[i].position
        elif c and act == "t":
            c.active = not c.active
        elif c and act == "d":
            await s.execute(Product.__table__.update().where(Product.category_id == cid).values(category_id=None))
            await s.delete(c)
        await s.commit()
    if act == "d":
        return await show(cb, "🗑 Category deleted.", kb([("⬅️ Categories", "ct:l")]))
    await cat_view(cb)


@router.callback_query(F.data == "ct:add")
async def cat_add(cb: CallbackQuery, state: FSMContext):
    await state.set_state(Form.category)
    await show(cb, "Send the new category name.")


@router.message(Form.category)
async def cat_add_name(m: Message, state: FSMContext):
    name = (m.text or "").strip()[:64]
    if not name:
        return await m.answer("Send a text name.")
    async with Session() as s:
        n = await s.scalar(select(func.count()).select_from(Category))
        s.add(Category(name=name, position=n))
        await s.commit()
    await state.clear()
    await m.answer("✅ Category added.", reply_markup=kb([("⬅️ Categories", "ct:l")]))


@router.callback_query(F.data.startswith("ct:r:"))
async def cat_rename(cb: CallbackQuery, state: FSMContext):
    await state.set_state(Form.category_rename)
    await state.update_data(cid=int(cb.data.split(":")[2]))
    await show(cb, "Send the new name.")


@router.message(Form.category_rename)
async def cat_rename_name(m: Message, state: FSMContext):
    d = await state.get_data()
    async with Session() as s:
        c = await s.get(Category, d["cid"])
        c.name = (m.text or c.name).strip()[:64]
        await s.commit()
    await state.clear()
    await m.answer("✅ Renamed.", reply_markup=kb([("⬅️ Categories", "ct:l")]))


# ---------- promo codes ----------
PROMO_HELP = ("Send: <code>CODE PERCENT [MAX_USES] [END] [START]</code>\n"
              "Examples:\n<code>BLACKFRIDAY 30</code>\n<code>VIP20 20 100 2026-12-31</code>\n"
              "<code>SPRING 15 - 2026-04-30 2026-04-01</code>  (- = unlimited / none)\n\n"
              "Optional words at the end: <code>public</code> shows the code in the app's Promo Codes tab, "
              "<code>peruser=1</code> limits uses per customer.\n"
              "Example: <code>VIP20 20 100 2026-12-31 - public peruser=1</code>")


@router.callback_query(F.data == "pm:l")
async def promo_list(cb: CallbackQuery, state: FSMContext):
    await state.clear()
    async with Session() as s:
        rows = list(await s.scalars(select(PromoCode).where(PromoCode.owner_user_id.is_(None)).order_by(PromoCode.id.desc()).limit(15)))
    await show(cb, "🏷 <b>Promo codes</b>", kb(*[[(f"{'🟢' if c.active else '⚪'} {c.code} -{c.percent}% ({c.uses}/{c.max_uses or '∞'})", f"pm:v:{c.id}")] for c in rows],
                                               [("➕ New code", "pm:add")], BACK))


@router.callback_query(F.data.startswith("pm:v:"))
async def promo_view(cb: CallbackQuery):
    cid = int(cb.data.split(":")[2])
    async with Session() as s:
        c = await s.get(PromoCode, cid)
    if not c:
        return await show(cb, "Not found.", kb([("⬅️ Back", "pm:l")]))
    text = (f"<b>{c.code}</b> · -{c.percent}%\nUses: {c.uses}/{c.max_uses or '∞'}"
            f"\nShown in the app: {'yes' if c.listed else 'no'}"
            + (f"\nPer customer: {c.max_uses_per_user}" if c.max_uses_per_user else ""))
    if c.starts_at:
        text += f"\nStarts: {c.starts_at:%Y-%m-%d}"
    if c.ends_at:
        text += f"\nEnds: {c.ends_at:%Y-%m-%d}"
    await show(cb, text, kb([("🔴 Disable" if c.active else "🟢 Enable", f"pm:t:{cid}"), ("🗑 Delete", f"pm:d:{cid}")],
                            [("🙈 Hide from app" if c.listed else "👁 Show in app", f"pm:s:{cid}")], [("⬅️ Back", "pm:l")]))


@router.callback_query(F.data.regexp(r"^pm:s:\d+$"))
async def promo_listed(cb: CallbackQuery):
    cid = int(cb.data.split(":")[2])
    async with Session() as s:
        c = await s.get(PromoCode, cid)
        c.listed = not c.listed
        await s.commit()
    await promo_view(cb)


@router.callback_query(F.data.regexp(r"^pm:(t|d):\d+$"))
async def promo_actions(cb: CallbackQuery):
    _, act, cid = cb.data.split(":")
    async with Session() as s:
        c = await s.get(PromoCode, int(cid))
        if act == "t":
            c.active = not c.active
        else:
            await s.delete(c)
        await s.commit()
    await (promo_view(cb) if act == "t" else show(cb, "🗑 Deleted.", kb([("⬅️ Back", "pm:l")])))


@router.callback_query(F.data == "pm:add")
async def promo_add(cb: CallbackQuery, state: FSMContext):
    await state.set_state(Form.promo)
    await show(cb, PROMO_HELP)


@router.message(Form.promo)
async def promo_add_value(m: Message, state: FSMContext):
    t = (m.text or "").split()
    try:
        if len(t) < 2 or not re.fullmatch(r"[A-Za-z0-9_-]{3,30}", t[0]):
            raise ValueError("Code must be 3–30 letters/digits.\n" + PROMO_HELP)
        pc = PromoCode(code=t[0].upper(), percent=to_int(t[1], 1, 100))
        if len(t) > 2 and t[2] not in ("-", "0"):
            pc.max_uses = to_int(t[2])
        if len(t) > 3 and t[3] != "-":
            pc.ends_at = to_date(t[3], end=True)
        if len(t) > 4 and t[4] != "-":
            pc.starts_at = to_date(t[4])
        for word in t[5:]:
            if word.lower() == "public":
                pc.listed = True
            elif word.lower().startswith("peruser="):
                pc.max_uses_per_user = to_int(word.split("=", 1)[1], 1, 1000)
            else:
                raise ValueError(f"Unknown option: {word}\n" + PROMO_HELP)
        async with Session() as s:
            if await s.scalar(select(PromoCode.id).where(PromoCode.code == pc.code)):
                raise ValueError("This code already exists.")
            s.add(pc)
            await s.commit()
    except ValueError as e:
        return await m.answer(f"⚠️ {e}", )
    await state.clear()
    await m.answer(f"✅ Code <b>{pc.code}</b> created.", reply_markup=kb([("⬅️ Promo codes", "pm:l")]))


# ---------- rewards ----------
@router.callback_query(F.data == "rw:l")
async def reward_list(cb: CallbackQuery, state: FSMContext):
    await state.clear()
    async with Session() as s:
        rows = list(await s.scalars(select(Reward).order_by(Reward.cost_points)))
    await show(cb, "🎁 <b>Rewards</b> (customers redeem points for a personal discount code)",
               kb(*[[(f"{'🟢' if r.active else '⚪'} {r.name} · {r.cost_points} pts → -{r.percent}%", f"rw:v:{r.id}")] for r in rows],
                  [("➕ New reward", "rw:add")], BACK))


@router.callback_query(F.data.regexp(r"^rw:(v|t|d):\d+$"))
async def reward_actions(cb: CallbackQuery):
    _, act, rid = cb.data.split(":")
    async with Session() as s:
        r = await s.get(Reward, int(rid))
        if act == "t":
            r.active = not r.active
            await s.commit()
        elif act == "d":
            await s.delete(r)
            await s.commit()
            return await show(cb, "🗑 Deleted.", kb([("⬅️ Rewards", "rw:l")]))
    await show(cb, f"<b>{html.escape(r.name)}</b>\n{r.cost_points} points → -{r.percent}% code\n{html.escape(r.description)}",
               kb([("🔴 Disable" if r.active else "🟢 Enable", f"rw:t:{rid}"), ("🗑 Delete", f"rw:d:{rid}")], [("⬅️ Rewards", "rw:l")]))


@router.callback_query(F.data == "rw:add")
async def reward_add(cb: CallbackQuery, state: FSMContext):
    await state.set_state(Form.reward)
    await show(cb, "Send: <code>NAME | COST_POINTS | PERCENT | DESCRIPTION</code>\nExample:\n"
                   "<code>10% off | 100 | 10 | A discount code valid 30 days</code>")


@router.message(Form.reward)
async def reward_add_value(m: Message, state: FSMContext):
    parts = [x.strip() for x in (m.text or "").split("|")]
    try:
        if len(parts) < 3:
            raise ValueError("Use: NAME | COST_POINTS | PERCENT | DESCRIPTION")
        r = Reward(name=parts[0][:80], cost_points=to_int(parts[1]), percent=to_int(parts[2], 1, 100),
                   description=parts[3][:300] if len(parts) > 3 else "")
    except ValueError as e:
        return await m.answer(f"⚠️ {e}")
    async with Session() as s:
        s.add(r)
        await s.commit()
    await state.clear()
    await m.answer("✅ Reward created.", reply_markup=kb([("⬅️ Rewards", "rw:l")]))


# ---------- orders ----------
LABEL = {"paid": "to process", "delivered": "completed"}
ICON = {"pending": "⏳", "paid": "💳", "delivering": "📤", "delivered": "✅", "refunded": "↩️", "expired": "⌛"}


async def orders_page(ev, page: int, user_id: int | None = None):
    async with Session() as s:
        stmt = select(Order, Product.title).join(Product, Product.id == Order.product_id).where(Order.status != "expired")
        if user_id:
            stmt = stmt.where(Order.user_id == user_id)
        rows = (await s.execute(stmt.order_by(Order.id.desc()).offset(page * PAGE).limit(PAGE + 1))).all()
    btn = [[(f"{ICON[o.status]} #{o.id} {t[:20]} ⭐{o.price_paid}", f"od:v:{o.id}")] for o, t in rows[:PAGE]]
    base = f"od:u:{user_id}:" if user_id else "od:l:"
    nav = ([("◀️", f"{base}{page - 1}")] if page else []) + ([("▶️", f"{base}{page + 1}")] if len(rows) > PAGE else [])
    await show(ev, "🧾 <b>Orders</b>" + (f" of user {user_id}" if user_id else ""),
               kb(*btn, *([nav] if nav else []), [("🔎 Find", "od:find")], BACK))


@router.callback_query(F.data.startswith("od:l:"))
async def order_list(cb: CallbackQuery, state: FSMContext):
    await state.clear()
    await orders_page(cb, int(cb.data.split(":")[2]))


@router.callback_query(F.data.startswith("od:u:"))
async def order_list_user(cb: CallbackQuery):
    _, _, uid, page = cb.data.split(":")
    await orders_page(cb, int(page), int(uid))


async def order_view(ev, oid: int):
    async with Session() as s:
        o = await s.get(Order, oid)
        p = await s.get(Product, o.product_id) if o else None
        u = await s.get(User, o.user_id) if o else None
    if not o:
        return await show(ev, "Order not found.", kb(BACK))
    text = (f"<b>Order #{o.id}</b> {ICON[o.status]} {LABEL.get(o.status, o.status)}\nProduct: {html.escape(p.title)}\n"
            f"Customer: <code>{u.id}</code> @{u.username or '-'}\nPaid: ⭐{o.price_paid} (list ⭐{o.list_price})\n"
            f"Created: {o.created_at:%Y-%m-%d %H:%M} UTC\nCharge: <code>{o.charge_id or '-'}</code>\nDeliveries: {o.delivery_count}")
    rows = []
    if o.status == "paid":
        rows.append([("✅ Mark as done", f"od:ok:{o.id}")])
        if p.file_id or p.delivery_text:
            rows.append([("📤 Send file & done", f"od:sf:{o.id}")])
    if o.status in LIVE:
        rows.append([("💬 Message customer", f"od:msg:{o.id}"), ("↩️ Refund", f"od:rf:{o.id}")])
    if o.status == "delivered" and (p.file_id or p.delivery_text):
        rows.append([("📤 Re-send file", f"od:rs:{o.id}")])
    rows.append([("👤 Customer", f"us:v:{u.id}"), ("⬅️ Orders", "od:l:0")])
    await show(ev, text, kb(*rows))


@router.callback_query(F.data.startswith("od:v:"))
async def order_view_cb(cb: CallbackQuery):
    await order_view(cb, int(cb.data.split(":")[2]))


@router.callback_query(F.data.startswith("od:rf:"))
async def order_refund_ask(cb: CallbackQuery):
    oid = cb.data.split(":")[2]
    await show(cb, f"Refund order #{oid}? The Stars go back to the customer and access is revoked in your records.",
               kb([("✅ Refund", f"od:rc:{oid}"), ("Cancel", f"od:v:{oid}")]))


@router.callback_query(F.data.startswith("od:rc:"))
async def order_refund(cb: CallbackQuery):
    oid = int(cb.data.split(":")[2])
    try:
        await refund_order(bot, oid)
    except ShopError as e:
        return await show(cb, f"⚠️ {e}", kb([("⬅️ Order", f"od:v:{oid}")]))
    except Exception as e:
        log.exception("Refund failed")
        return await show(cb, f"⚠️ Telegram refused the refund: {html.escape(str(e))}", kb([("⬅️ Order", f"od:v:{oid}")]))
    await order_view(cb, oid)


@router.callback_query(F.data.startswith("od:rs:"))
async def order_resend(cb: CallbackQuery):
    oid = int(cb.data.split(":")[2])
    async with Session() as s:
        o = await s.get(Order, oid)
        try:
            await resend_order(bot, s, o.user_id, oid)
            await cb.answer("Sent to the customer.", show_alert=True)
        except Exception as e:
            await cb.answer(f"Failed: {e}"[:190], show_alert=True)


@router.callback_query(F.data == "od:find")
async def order_find(cb: CallbackQuery, state: FSMContext):
    await state.set_state(Form.order_find)
    await show(cb, "Send an order number like <code>#123</code> or a customer's Telegram ID.")


@router.message(Form.order_find)
async def order_find_value(m: Message, state: FSMContext):
    t = (m.text or "").strip()
    await state.clear()
    if t.startswith("#") and t[1:].isdigit():
        return await order_view(m, int(t[1:]))
    if t.isdigit():
        return await orders_page(m, 0, int(t))
    await m.answer("Not understood. Use #123 or a numeric Telegram ID.")


async def send_order_ticket(oid: int):
    """After a confirmed payment every admin receives a ticket to fulfil the order by hand."""
    async with Session() as s:
        o = await s.get(Order, oid)
        p = await s.get(Product, o.product_id)
        u = await s.get(User, o.user_id)
        promo = await s.get(PromoCode, o.promo_id) if o.promo_id else None
    name = " ".join(x for x in (u.first_name, u.last_name) if x) or "-"
    units = ""
    if p.stock is not None:
        async with Session() as s2:
            left = max(0, p.stock - (await units_taken(s2, [p.id])).get(p.id, 0))
        units = f"\n📦 Units left: {left}" + (" ⚠️ SOLD OUT" if left == 0 else "")
    text = (f"🧾 <b>New order #{o.id}</b> · to process\n\n📦 {html.escape(p.title)}\n"
            f"💰 ⭐{o.price_paid}" + (f" (code {promo.code})" if promo else "") + units + "\n"
            f"👤 {html.escape(name)} · @{u.username or '-'} · <code>{u.id}</code>\n"
            f'💬 <a href="tg://user?id={u.id}">Open chat</a>\n🕒 {o.paid_at:%Y-%m-%d %H:%M} UTC')
    rows = [[("✅ Mark as done", f"od:ok:{o.id}")]]
    if p.file_id or p.delivery_text:
        rows.append([("📤 Send file & done", f"od:sf:{o.id}")])
    rows.append([("💬 Message customer", f"od:msg:{o.id}"), ("↩️ Refund", f"od:rf:{o.id}")])
    for aid in settings.admin_id_list:
        try:
            await bot.send_message(aid, text, reply_markup=kb(*rows))
        except Exception:
            log.warning("Could not send the order ticket to admin %s", aid)


@router.callback_query(F.data.regexp(r"^od:(ok|sf):\d+$"))
async def order_complete(cb: CallbackQuery):
    _, act, oid = cb.data.split(":")
    try:
        await complete_order(bot, int(oid), send_file=(act == "sf"))
    except ShopError as e:
        return await cb.answer(str(e), show_alert=True)
    except Exception as e:
        log.exception("complete_order failed")
        return await cb.answer(f"Failed: {e}"[:190], show_alert=True)
    await cb.answer("Done. The customer was notified.")
    try:
        await cb.message.edit_text(f"{cb.message.html_text}\n\n✅ <b>Completed</b> by {html.escape(cb.from_user.full_name)}",
                                   reply_markup=kb([("↩️ Refund", f"od:rf:{oid}")]))
    except TelegramBadRequest:
        pass


@router.callback_query(F.data.regexp(r"^od:msg:\d+$"))
async def order_message_start(cb: CallbackQuery, state: FSMContext):
    await state.set_state(Form.msg_customer)
    await state.update_data(oid=int(cb.data.split(":")[2]))
    await cb.answer()
    await cb.message.answer("Send the message for the customer (/cancel to abort).")


@router.message(Form.msg_customer)
async def order_message_send(m: Message, state: FSMContext):
    d = await state.get_data()
    async with Session() as s:
        o = await s.get(Order, d["oid"])
    await state.clear()
    try:
        await bot.send_message(o.user_id, f"💬 <b>About your order #{o.id}</b>\n\n{html.escape(m.text or '')}")
        await m.answer("✅ Message sent.")
    except Exception:
        await m.answer("⚠️ Couldn't reach the customer (they may have blocked the bot).")


# ---------- users ----------
@router.callback_query(F.data == "us:find")
async def user_find(cb: CallbackQuery, state: FSMContext):
    await state.set_state(Form.user_find)
    await show(cb, "Send a Telegram ID or @username.")


async def user_view(ev, uid: int):
    async with Session() as s:
        u = await s.get(User, uid)
        n, spent = (await s.execute(select(func.count(Order.id), func.coalesce(func.sum(Order.price_paid), 0))
                                    .where(Order.user_id == uid, Order.status.in_(LIVE)))).one() if u else (0, 0)
    if not u:
        return await show(ev, "User not found.", kb(BACK))
    await show(ev, f"<b>{html.escape(u.first_name or '')}</b> @{u.username or '-'}\nID: <code>{u.id}</code>\n"
                   f"Orders: {n} · Spent: ⭐{spent} · Points: {u.points}\nJoined: {u.created_at:%Y-%m-%d}\n"
                   f"Status: {'🚫 banned' if u.is_banned else '✅ ok'}",
               kb([("🧾 Orders", f"od:u:{uid}:0"), ("✅ Unban" if u.is_banned else "🚫 Ban", f"us:b:{uid}")], BACK))


@router.message(Form.user_find)
async def user_find_value(m: Message, state: FSMContext):
    t = (m.text or "").strip().lstrip("@")
    await state.clear()
    async with Session() as s:
        u = await s.get(User, int(t)) if t.isdigit() else await s.scalar(select(User).where(func.lower(User.username) == t.lower()))
    await (user_view(m, u.id) if u else m.answer("User not found."))


@router.callback_query(F.data.startswith("us:v:"))
async def user_view_cb(cb: CallbackQuery):
    await user_view(cb, int(cb.data.split(":")[2]))


@router.callback_query(F.data.startswith("us:b:"))
async def user_ban(cb: CallbackQuery):
    uid = int(cb.data.split(":")[2])
    async with Session() as s:
        u = await s.get(User, uid)
        u.is_banned = not u.is_banned
        await s.commit()
    await user_view(cb, uid)


# ---------- stats ----------
@router.callback_query(F.data == "a:stats")
async def stats(cb: CallbackQuery):
    async with Session() as s:
        st = await get_stats(s)
    top = "\n".join(f"• {html.escape(t)} — {n}" for t, n in st["top"]) or "—"
    daily = "\n".join(f"{d:%m-%d}: {n} sales · ⭐{rev}" for d, n, rev in st["daily"]) or "—"
    await show(cb, f"📊 <b>Stats</b>\nCustomers: {st['users']}\nOrders: {st['orders']}\n"
                   f"Revenue: ⭐{st['revenue']}  (refunded ⭐{st['refunded']})\n\n<b>Top products</b>\n{top}\n\n"
                   f"<b>Last 14 days</b>\n{daily}", kb([("🔄 Refresh", "a:stats")], BACK))


# ---------- support tickets ----------
@router.callback_query(F.data.startswith("tk:"))
async def ticket_reply_start(cb: CallbackQuery, state: FSMContext):
    await state.set_state(Form.reply)
    await state.update_data(tid=int(cb.data.split(":")[1]))
    await cb.answer()
    await cb.message.answer("Send your reply to the customer (/cancel to abort).")


@router.message(Form.reply)
async def ticket_reply_send(m: Message, state: FSMContext):
    d = await state.get_data()
    async with Session() as s:
        t = await s.get(Ticket, d["tid"])
        t.status = "closed"
        await s.commit()
    await state.clear()
    try:
        await bot.send_message(t.user_id, f"💬 <b>Support reply</b>\n\n{html.escape(m.text or '')}")
        await m.answer("✅ Reply sent.")
    except Exception:
        await m.answer("⚠️ Couldn't reach the customer (they may have blocked the bot).")


# ---------- Lucky Wheel (probabilities) ----------
@router.callback_query(F.data == "wh:l")
async def wheel_list(cb: CallbackQuery, state: FSMContext):
    await state.clear()
    async with Session() as s:
        rows = list(await s.scalars(select(WheelPrize).order_by(WheelPrize.position, WheelPrize.id)))
    total = sum(p.weight for p in rows if p.active) or 1
    def label(p):
        return f"{p.value}% off" if p.kind == "discount" else f"{p.value} points"
    btn = [[(f"{'🟢' if p.active else '⚪'} {label(p)} · {p.weight} ({p.weight * 100 / total:.1f}%)" if p.active
             else f"⚪ {label(p)} · off", f"wh:v:{p.id}")] for p in rows]
    await show(cb, "🎡 <b>Lucky Wheel</b>\nChance of a prize = its weight / total weight of active prizes.", kb(*btn, BACK))


@router.callback_query(F.data.regexp(r"^wh:(v|t):\d+$"))
async def wheel_view(cb: CallbackQuery):
    _, act, pid = cb.data.split(":")
    async with Session() as s:
        p = await s.get(WheelPrize, int(pid))
        if act == "t":
            p.active = not p.active
            await s.commit()
    label = f"{p.value}% off" if p.kind == "discount" else f"{p.value} points"
    await show(cb, f"<b>{label}</b>\nWeight: {p.weight}\nStatus: {'active' if p.active else 'off'}",
               kb([("✏️ Weight", f"wh:w:{pid}"), ("🔴 Disable" if p.active else "🟢 Enable", f"wh:t:{pid}")], [("⬅️ Wheel", "wh:l")]))


@router.callback_query(F.data.regexp(r"^wh:w:\d+$"))
async def wheel_weight_ask(cb: CallbackQuery, state: FSMContext):
    await state.set_state(Form.wheel_weight)
    await state.update_data(pid=int(cb.data.split(":")[2]))
    await show(cb, "Send the new weight (0–1000). Higher = more likely. 0 = never.\n\n/cancel to abort.")


@router.message(Form.wheel_weight)
async def wheel_weight_set(m: Message, state: FSMContext):
    d = await state.get_data()
    try:
        w = to_int((m.text or "").strip(), 0, 1000)
    except ValueError as e:
        return await m.answer(f"⚠️ {e}")
    async with Session() as s:
        p = await s.get(WheelPrize, d["pid"])
        p.weight = w
        await s.commit()
    await state.clear()
    await m.answer("✅ Saved.", reply_markup=kb([("⬅️ Wheel", "wh:l")]))
