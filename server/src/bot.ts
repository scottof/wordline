import { Bot, InlineKeyboard } from 'grammy'
import { AppError } from './errors'
import { parseCard, type Store } from './store'
import { formatRecap } from './recap'

const HELP =
  'Wordline shows word cues on Even G2 glasses for people with aphasia.\n\n' +
  '1. Open Wordline on the glasses. It shows a 6-digit code.\n' +
  '2. Send /pair <code> here.\n' +
  '3. Prepare a context card: /card Pharmacy: ibuprofen, prescription, receipt\n' +
  '4. /cards lists your cards so you can switch. /recap repeats the last recap.\n\n' +
  'After each conversation you get a short recap here. No audio is stored.'

function errorText(err: unknown): string {
  return err instanceof AppError ? err.message : 'Something went wrong, please try again.'
}

export function createBot(token: string, store: Store): Bot {
  const bot = new Bot(token)

  bot.command('start', ctx => ctx.reply(HELP))
  bot.command('help', ctx => ctx.reply(HELP))

  bot.command('pair', async ctx => {
    const code = ctx.match.trim()
    if (!/^\d{6}$/.test(code)) return ctx.reply('Send the 6-digit code shown on the glasses: /pair 483912')
    try {
      store.claimPairCode(code, ctx.chat.id, ctx.from?.first_name ?? 'your carer')
      await ctx.reply('Paired. Now send a card, for example:\n/card Pharmacy: ibuprofen, 400 mg, prescription, receipt')
    } catch (err) {
      await ctx.reply(errorText(err))
    }
  })

  bot.command('card', async ctx => {
    const user = store.userForChat(ctx.chat.id)
    if (!user) return ctx.reply('Pair first: open Wordline on the glasses and send /pair <code>.')
    try {
      const card = parseCard(ctx.match)
      store.saveCard(user.id, card)
      await ctx.reply(`Card "${card.name}" saved and active (${card.words.length} words):\n${card.words.join(', ')}`)
    } catch (err) {
      await ctx.reply(errorText(err))
    }
  })

  bot.command('cards', async ctx => {
    const user = store.userForChat(ctx.chat.id)
    if (!user) return ctx.reply('Pair first: open Wordline on the glasses and send /pair <code>.')
    if (user.cards.length === 0) return ctx.reply('No cards yet. Send /card Name: word, word, word')
    const kb = new InlineKeyboard()
    // Index, not name, in callback data: Telegram caps it at 64 bytes.
    user.cards.forEach((c, i) => kb.text(`${c.name === user.activeCard ? '✅ ' : ''}${c.name}`, `card:${i}`).row())
    await ctx.reply('Tap a card to activate it:', { reply_markup: kb })
  })

  bot.command('recap', async ctx => {
    const user = store.userForChat(ctx.chat.id)
    if (!user) return ctx.reply('Pair first: open Wordline on the glasses and send /pair <code>.')
    const session = store.lastEndedSession(user.id)
    if (!session) return ctx.reply('No finished conversation yet.')
    await ctx.reply(formatRecap(session, session.endedAt!, session.summary ?? null))
  })

  bot.callbackQuery(/^card:(\d+)$/, async ctx => {
    const user = ctx.chat ? store.userForChat(ctx.chat.id) : undefined
    const card = user?.cards[Number(ctx.match[1])]
    if (!user || !card) return ctx.answerCallbackQuery({ text: 'Card not found' })
    store.activateCard(user.id, card.name)
    await ctx.answerCallbackQuery({ text: `${card.name} is active` })
    await ctx.reply(`Active card: ${card.name}`)
  })

  bot.catch(err => console.error('bot error', err.message))
  return bot
}
