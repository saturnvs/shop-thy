from aiogram import Bot
from aiogram.client.default import DefaultBotProperties
from aiogram.enums import ParseMode

from .config import settings

bot = Bot(settings.bot_token, default=DefaultBotProperties(parse_mode=ParseMode.HTML))


async def notify_admins(text: str, reply_markup=None):
    for aid in settings.admin_id_list:
        try:
            await bot.send_message(aid, text, reply_markup=reply_markup)
        except Exception:
            pass
