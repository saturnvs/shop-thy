/* Mini App translations. English is the default; add a language by adding a dictionary below. */

export const LANGS = [
  { id: 'en', code: 'EN', name: 'English', locale: 'en-US' },
  { id: 'ru', code: 'RU', name: 'Русский', locale: 'ru-RU' },
  { id: 'pt', code: 'PT', name: 'Português', locale: 'pt-BR' },
] as const
export type Lang = (typeof LANGS)[number]['id']
export const LANG_IDS = LANGS.map((l) => l.id) as readonly Lang[]
export const DEFAULT_LANG: Lang = 'en'

const en = {
  tab_shop: 'Shop', tab_profile: 'Profile',
  settings: 'Settings', close: 'Close', try_again: 'Try again',
  offline: 'The shop is not online right now. Please try again later.',
  // shop
  search: 'Search assets', all: 'All',
  empty_title: 'Nothing here yet', empty_search: 'Try a different search.', empty_default: 'New assets are added regularly. Check back soon.',
  owned: 'Purchased', fav_add: 'Add to favorites', fav_remove: 'Remove from favorites', badge_new: 'NEW', free: 'Free',
  // product
  buy: 'Buy for ⭐ {price}', sending: 'Processing…', send_again: 'Send my files again',
  badge_sale: 'SALE',
  badge_sold_out: 'SOLD OUT', badge_ended: 'ENDED', badge_left: 'Only {n} left', sold_out: 'Sold out', unavailable: 'No longer available', starts_on: 'Available from {date}', ends_on: 'Available until {date}', units_left: '{n} left', order_received: 'Payment received! An admin will process your order shortly.',
  order_in_progress: 'Order in progress', not_for_sale: 'Not for sale yet', pay_failed: 'Payment failed. You were not charged.',
  order_note: 'Paid in Telegram Stars. An admin will process your order and notify you in the bot chat.',
  open_in_tg: 'Open this app inside Telegram to get files.', sent_to_chat: 'Sent to your chat with the bot.',
  // profile
  customer: 'User', stat_downloads: 'Orders',
  view_downloads: 'Orders', view_favorites: 'Favorites',
  st_paid: 'Processing', st_delivering: 'Processing', st_delivered: 'Completed', st_refunded: 'Removed', st_pending: 'Pending',
  no_orders: 'No orders yet', no_orders_hint: 'Your orders will appear here.', download: 'Send again',
  no_favs: 'No favorites yet', no_favs_hint: 'Tap the heart on any item to save it here.',
  contact_support: 'Contact support', or_message: 'Or message @{u}',
  support_ph: 'Describe your issue.', send_message: 'Send message',
  msg_sent: 'Message sent. We will reply in the bot chat.',
  // settings
  language: 'Language', theme: 'Theme', themes_dark: 'Dark themes', themes_light: 'Light themes', font: 'Font',
  prefs_button: 'Language, theme & font', font_sample: 'Aa Бб Çç 123',
  theme_neon: 'Neon Red', theme_cyber: 'Cyber Blue', theme_toxic: 'Toxic Green', theme_gold: 'Royal Gold',
  theme_sakura: 'Sakura', theme_ultraviolet: 'Ultraviolet', theme_sunset: 'Sunset', theme_lava: 'Lava',
  theme_ocean: 'Ocean', theme_vapor: 'Vaporwave', theme_matrix: 'Matrix', theme_amber: 'Amber Terminal',
  theme_forest: 'Forest', theme_midnight: 'Midnight', theme_dracula: 'Dracula', theme_nord: 'Nord',
  theme_rosegold: 'Rose Gold', theme_mono: 'Monochrome', theme_arctic: 'Arctic', theme_paper: 'Paper',
  theme_coffee: 'Coffee', theme_candy: 'Candy', theme_lavender: 'Lavender', theme_mint: 'Mint',
}
export type Key = keyof typeof en

const ru: Record<Key, string> = {
  tab_shop: 'Магазин', tab_profile: 'Профиль',
  settings: 'Настройки', close: 'Закрыть', try_again: 'Повторить',
  offline: 'Магазин сейчас недоступен. Попробуйте позже.',
  search: 'Поиск', all: 'Все',
  empty_title: 'Здесь пока пусто', empty_search: 'Попробуйте другой запрос.', empty_default: 'Новое появляется регулярно. Загляните позже.',
  owned: 'Куплено', fav_add: 'Добавить в избранное', fav_remove: 'Удалить из избранного', badge_new: 'НОВИНКА', free: 'Бесплатно',
  buy: 'Купить за ⭐ {price}', sending: 'Обработка…', send_again: 'Отправить файлы ещё раз',
  badge_sale: 'СКИДКА',
  badge_sold_out: 'РАСПРОДАНО', badge_ended: 'ЗАВЕРШЕНО', badge_left: 'Осталось {n}', sold_out: 'Распродано', unavailable: 'Больше недоступно', starts_on: 'Доступно с {date}', ends_on: 'Доступно до {date}', units_left: 'Осталось: {n}', order_received: 'Оплата получена! Администратор скоро обработает ваш заказ.',
  order_in_progress: 'Заказ в обработке', not_for_sale: 'Пока не продаётся', pay_failed: 'Оплата не прошла. Средства не списаны.',
  order_note: 'Оплата в Telegram Stars. Администратор обработает заказ и уведомит вас в чате с ботом.',
  open_in_tg: 'Откройте приложение в Telegram, чтобы получать файлы.', sent_to_chat: 'Отправлено в чат с ботом.',
  customer: 'Пользователь', stat_downloads: 'Заказы',
  view_downloads: 'Заказы', view_favorites: 'Избранное',
  st_paid: 'В обработке', st_delivering: 'В обработке', st_delivered: 'Выполнен', st_refunded: 'Удалено', st_pending: 'Ожидает',
  no_orders: 'Заказов пока нет', no_orders_hint: 'Здесь появятся ваши заказы.', download: 'Отправить снова',
  no_favs: 'В избранном пусто', no_favs_hint: 'Нажмите на сердечко, чтобы сохранить здесь.',
  contact_support: 'Написать в поддержку', or_message: 'Или напишите @{u}',
  support_ph: 'Опишите проблему.', send_message: 'Отправить',
  msg_sent: 'Сообщение отправлено. Мы ответим в чате с ботом.',
  language: 'Язык', theme: 'Тема', themes_dark: 'Тёмные темы', themes_light: 'Светлые темы', font: 'Шрифт',
  prefs_button: 'Язык, тема и шрифт', font_sample: 'Aa Бб Çç 123',
  theme_neon: 'Неоновый красный', theme_cyber: 'Кибер-синий', theme_toxic: 'Токсичный зелёный', theme_gold: 'Королевское золото',
  theme_sakura: 'Сакура', theme_ultraviolet: 'Ультрафиолет', theme_sunset: 'Закат', theme_lava: 'Лава',
  theme_ocean: 'Океан', theme_vapor: 'Вейпорвейв', theme_matrix: 'Матрица', theme_amber: 'Янтарный терминал',
  theme_forest: 'Лес', theme_midnight: 'Полночь', theme_dracula: 'Дракула', theme_nord: 'Север',
  theme_rosegold: 'Розовое золото', theme_mono: 'Монохром', theme_arctic: 'Арктика', theme_paper: 'Бумага',
  theme_coffee: 'Кофе', theme_candy: 'Конфета', theme_lavender: 'Лаванда', theme_mint: 'Мята',
}

const pt: Record<Key, string> = {
  tab_shop: 'Loja', tab_profile: 'Perfil',
  settings: 'Configurações', close: 'Fechar', try_again: 'Tentar novamente',
  offline: 'A loja está fora do ar no momento. Tente novamente mais tarde.',
  search: 'Buscar itens', all: 'Todos',
  empty_title: 'Nada por aqui ainda', empty_search: 'Tente outra busca.', empty_default: 'Novos itens são adicionados com frequência. Volte em breve.',
  owned: 'Comprado', fav_add: 'Adicionar aos favoritos', fav_remove: 'Remover dos favoritos', badge_new: 'NOVO', free: 'Grátis',
  buy: 'Comprar por ⭐ {price}', sending: 'Processando…', send_again: 'Enviar meus arquivos de novo',
  badge_sale: 'PROMO',
  badge_sold_out: 'ESGOTADO', badge_ended: 'ENCERRADO', badge_left: 'Restam {n}', sold_out: 'Esgotado', unavailable: 'Não está mais disponível', starts_on: 'Disponível a partir de {date}', ends_on: 'Disponível até {date}', units_left: 'Restam {n}', order_received: 'Pagamento recebido! Um administrador vai processar seu pedido em breve.',
  order_in_progress: 'Pedido em andamento', not_for_sale: 'Ainda não está à venda', pay_failed: 'Falha no pagamento. Você não foi cobrado.',
  order_note: 'Pagamento em Telegram Stars. Um administrador vai processar seu pedido e avisar você no chat com o bot.',
  open_in_tg: 'Abra este app no Telegram para receber os arquivos.', sent_to_chat: 'Enviado para o seu chat com o bot.',
  customer: 'Usuário', stat_downloads: 'Pedidos',
  view_downloads: 'Pedidos', view_favorites: 'Favoritos',
  st_paid: 'Em processamento', st_delivering: 'Em processamento', st_delivered: 'Concluído', st_refunded: 'Removido', st_pending: 'Pendente',
  no_orders: 'Nenhum pedido ainda', no_orders_hint: 'Seus pedidos aparecerão aqui.', download: 'Enviar de novo',
  no_favs: 'Nenhum favorito ainda', no_favs_hint: 'Toque no coração de um item para salvá-lo aqui.',
  contact_support: 'Falar com o suporte', or_message: 'Ou mande mensagem para @{u}',
  support_ph: 'Descreva o seu problema.', send_message: 'Enviar mensagem',
  msg_sent: 'Mensagem enviada. Responderemos no chat com o bot.',
  language: 'Idioma', theme: 'Tema', themes_dark: 'Temas escuros', themes_light: 'Temas claros', font: 'Fonte',
  prefs_button: 'Idioma, tema e fonte', font_sample: 'Aa Бб Çç 123',
  theme_neon: 'Vermelho Neon', theme_cyber: 'Azul Cyber', theme_toxic: 'Verde Tóxico', theme_gold: 'Ouro Real',
  theme_sakura: 'Sakura', theme_ultraviolet: 'Ultravioleta', theme_sunset: 'Pôr do sol', theme_lava: 'Lava',
  theme_ocean: 'Oceano', theme_vapor: 'Vaporwave', theme_matrix: 'Matrix', theme_amber: 'Terminal Âmbar',
  theme_forest: 'Floresta', theme_midnight: 'Meia-noite', theme_dracula: 'Drácula', theme_nord: 'Nórdico',
  theme_rosegold: 'Ouro Rosé', theme_mono: 'Monocromático', theme_arctic: 'Ártico', theme_paper: 'Papel',
  theme_coffee: 'Café', theme_candy: 'Doce', theme_lavender: 'Lavanda', theme_mint: 'Menta',
}

const DICTS: Record<Lang, Record<Key, string>> = { en, ru, pt }

/** Look up a text and fill in {placeholders}. Falls back to English. */
export function translate(lang: Lang, key: Key, vars?: Record<string, string | number>): string {
  let s = DICTS[lang]?.[key] ?? en[key] ?? key
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v))
  return s
}

/* ---- Messages written by the server (English) translated on the client ---- */
const SERVER: Record<Exclude<Lang, 'en'>, Record<string, string>> = {
  ru: {
    'Open this app from Telegram.': 'Откройте приложение из Telegram.',
    'Invalid Telegram session. Reopen the app.': 'Сессия Telegram недействительна. Откройте приложение заново.',
    'Your account is suspended.': 'Ваш аккаунт заблокирован.',
    'Product not found.': 'Товар не найден.',
    'Too many attempts. Please wait a few minutes.': 'Слишком много попыток. Подождите несколько минут.',
    "Couldn't send the file. Start the bot chat first, then try again.": 'Не удалось отправить файл. Сначала запустите чат с ботом, затем повторите.',
    'Too many messages. Please wait.': 'Слишком много сообщений. Подождите.',
    'This product is not available.': 'Этот товар недоступен.',
    'This product is not ready for sale yet.': 'Этот товар ещё не готов к продаже.',
    'You already own this product. Find it in Profile → Orders.': 'У вас уже есть этот товар. Он в разделе Профиль → Заказы.',
    'This product is not ready yet.': 'Этот товар ещё не готов.',
    'Order not found.': 'Заказ не найден.',
    'This product is sold out.': 'Этот товар распродан.',
    'This product is no longer available.': 'Этот товар больше недоступен.',
    'This product is not on sale yet.': 'Этот товар ещё не в продаже.',
    'Your order is still being processed. An admin will complete it soon.': 'Ваш заказ ещё обрабатывается. Администратор скоро его выполнит.',
    'This order has no file to send.': 'У этого заказа нет файла для отправки.',
    'This product is not for sale yet.': 'Этот товар пока не продаётся.',
    'Download limit reached. Contact support.': 'Достигнут лимит загрузок. Обратитесь в поддержку.',
    'This order cannot be refunded.': 'Этот заказ нельзя вернуть.',
    'Not Found': 'Не найдено.',
  },
  pt: {
    'Open this app from Telegram.': 'Abra este app pelo Telegram.',
    'Invalid Telegram session. Reopen the app.': 'Sessão do Telegram inválida. Abra o app novamente.',
    'Your account is suspended.': 'Sua conta está suspensa.',
    'Product not found.': 'Produto não encontrado.',
    'Too many attempts. Please wait a few minutes.': 'Muitas tentativas. Aguarde alguns minutos.',
    "Couldn't send the file. Start the bot chat first, then try again.": 'Não foi possível enviar o arquivo. Inicie o chat com o bot e tente novamente.',
    'Too many messages. Please wait.': 'Muitas mensagens. Aguarde um pouco.',
    'This product is not available.': 'Este produto não está disponível.',
    'This product is not ready for sale yet.': 'Este produto ainda não está pronto para venda.',
    'You already own this product. Find it in Profile → Orders.': 'Você já tem este produto. Encontre-o em Perfil → Pedidos.',
    'This product is not ready yet.': 'Este item ainda não está pronto.',
    'Order not found.': 'Pedido não encontrado.',
    'This product is sold out.': 'Este produto está esgotado.',
    'This product is no longer available.': 'Este produto não está mais disponível.',
    'This product is not on sale yet.': 'Este produto ainda não está à venda.',
    'Your order is still being processed. An admin will complete it soon.': 'Seu pedido ainda está em processamento. Um administrador vai concluí-lo em breve.',
    'This order has no file to send.': 'Este pedido não tem arquivo para enviar.',
    'This product is not for sale yet.': 'Este produto ainda não está à venda.',
    'Download limit reached. Contact support.': 'Limite de downloads atingido. Fale com o suporte.',
    'This order cannot be refunded.': 'Este pedido não pode ser reembolsado.',
    'Not Found': 'Não encontrado.',
  },
}

/** Translate an English message coming from the server; unknown text is returned unchanged. */
export function translateServer(lang: Lang, msg: string): string {
  if (lang === 'en') return msg
  const exact = SERVER[lang][msg]
  if (exact) return exact
  return msg
}

/* Current language for code outside React (API errors, date formatting). Kept in sync by PrefsProvider. */
let current: Lang = DEFAULT_LANG
export const setCurrentLang = (l: Lang) => { current = l }
export const getCurrentLang = () => current
export const localeOf = (l: Lang) => LANGS.find((x) => x.id === l)?.locale ?? 'en-US'
