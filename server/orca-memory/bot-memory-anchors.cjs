'use strict';
// Orca 1.4.214 src/shared/bot-memory-anchors.ts (MIT, Copyright (c) 2026 Lovecast Inc.). See LICENSE.
// Types removed, imports adapted for the bundled CommonJS runtime.
// Where a fact put back into MEMORY.md goes: after the line it followed, never inside a code fence.
const { botMemoryFenceOpeners, insertBotMemoryNonFenceLine }=require('./bot-memory-fences.cjs');

/** Whether a fact can come right after line `index`: no fence opener and no line inside a fence,
 *  since the place after either is in the fence. `openers` (botMemoryFenceOpeners) is null for a
 *  file with no fence. */
function isAnchorLine(openers                          , index        )          {
  return openers === null || openers[index + 1] === -1
}

/**
 * Puts facts back into `lines`, in place and one by one: after the last copy of the line it
 * followed (`after`; null: the top) that is no fence opener and no line inside a fence, else at
 * the end; above a fence that place is in.
 */
function botMemoryPutBack(lines          )                                               {
  const found = botMemoryFenceOpeners(lines)
  // A fact line is no fence, so a file with none keeps none and needs no tracking.
  const openers = found.some((opener) => opener !== -1) ? found : null
  const place = (after               )         => {
    if (after === null) {
      return 0
    }
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      if (lines[index] === after && isAnchorLine(openers, index)) {
        return index + 1
      }
    }
    return lines.findLastIndex((raw) => raw.trim() !== '') + 1
  }
  return (line, after) => {
    const wanted = place(after)
    const at = openers === null || openers[wanted] === -1 ? wanted : openers[wanted]
    lines.splice(at, 0, line)
    if (openers !== null) {
      insertBotMemoryNonFenceLine(openers, at)
    }
  }
}

module.exports={botMemoryPutBack};
