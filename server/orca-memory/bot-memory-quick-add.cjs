'use strict';
// Orca 1.4.214 src/shared/bot-memory-quick-add.ts (MIT, Copyright (c) 2026 Lovecast Inc.). See LICENSE.
// Types removed, imports adapted for the bundled CommonJS runtime.
// An owner's Quick add, as Settings and the phone make it.

const {
  addBotMemoryFact,

  botMemoryChange,
  isEmptyBotMemoryChange,
  parseBotMemoryFacts
}=require('./bot-memory-lines.cjs');

/** Why a Quick add with no fact's words in it was refused. */
const BOT_MEMORY_NO_FACT = 'bot_memory_no_fact'

/** Whether `text` has a fact's words once written as Quick add writes it: not blank, and not only a
 *  bullet or separator ("-", ":", "–"), which would leave a fact Forget can't find. */
function botMemoryFactHasWords(text        )          {
  // Any date reads the same: the line is "- <date> <text>".
  const written = addBotMemoryFact('', text, '2000-01-01')
  return text.trim() !== '' && Boolean(parseBotMemoryFacts(written)[0]?.text)
}

/** What an owner's Quick add of `fact` asks of MEMORY.md (`file`): the new line, and whether the
 *  file already states the fact (`stated`), when it asks nothing. Throws when the add has no
 *  words (BOT_MEMORY_NO_FACT) or would save nothing. */
function quickAddBotMemoryChange(
  file        ,
  fact        ,
  date
)                                               {
  if (!botMemoryFactHasWords(fact)) {
    throw new Error(BOT_MEMORY_NO_FACT)
  }
  const next = addBotMemoryFact(file, fact, date)
  if (next === file) {
    return { change: { added: [], removed: [] }, stated: true }
  }
  const added = botMemoryChange(file, next)
  // Any other add that adds nothing would say it saved a fact it dropped.
  if (isEmptyBotMemoryChange(added)) {
    throw new Error('Could not add that to MEMORY.md; nothing was saved.')
  }
  return { change: added, stated: false }
}

module.exports={BOT_MEMORY_NO_FACT,botMemoryFactHasWords,quickAddBotMemoryChange};
