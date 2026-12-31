'use strict';
// Orca 1.4.214 src/main/bots/bot-memory-ops.ts (MIT, Copyright (c) 2026 Lovecast Inc.). See LICENSE.
// Types removed, imports adapted for the bundled CommonJS runtime.
// Tidy-up as operations: the run sees MEMORY.md as numbered, hashed lines and replies with what to do
// to them, which Orca checks one by one against that snapshot. A bad op is skipped, never the run.
const {createHash}=require('node:crypto')
const {parseBotMemoryFacts,botMemoryLineKey}=require('./bot-memory-lines.cjs')
const {isProtectedBotMemoryLine}=require('./bot-memory-line-kinds.cjs')
const {redactSecretLike}=require('./redaction.cjs')
const TIDY_UP_ARCHIVE='archive',TIDY_UP_TOPIC_NAME=/^[a-z0-9][a-z0-9-]{0,39}$/
/** Share of the snapshot's lines that may leave MEMORY.md by retire, replace or merge in one run. */
const TIDY_UP_OPS_MAX_LOSS = 0.25

const hashOf = (raw        )         =>
  createHash('sha256').update(raw.trimEnd()).digest('hex').slice(0, 4)

function memorySnapshot(memory        )                       {
  const lines = memory.split(/\r?\n/)
  // The non-blank line before each line, in one pass.
  const previous                    = []
  let last                = null
  for (const line of lines) {
    previous.push(last)
    last = line.trim() === '' ? last : line
  }
  return parseBotMemoryFacts(memory).map((fact, index) => {
    const raw = lines[fact.line]
    return { ref: `L${index + 1}#${hashOf(raw)}`, raw, fact, after: previous[fact.line] ?? null }
  })
}

/** The snapshot as the prompt shows it; a line `keep` marks gets a note that it stays. */
function memorySnapshotText(
  snapshot                               ,
  keep                                        = () => false
)         {
  return snapshot
    .map((line) => `${line.ref} ${line.raw.trim()}${keep(line) ? KEEP_MARK : ''}`)
    .join('\n')
}

const KEEP_MARK = "  [keep: your owner's decision]"

// Eggist validates the same operation shapes without a runtime dependency on zod.
const OpSchema={safeParse(data){
  const str=v=>typeof v==='string'&&v.length<100
  const refs=a=>Array.isArray(a)&&a.length<=200&&a.every(str)
  const success=data&&(
    data.op==='merge'&&refs(data.lines)&&data.lines.length>=2&&data.lines.length<=8&&str(data.keep)||
    data.op==='retire'&&str(data.line)&&['stale','done','wrong','not-a-lesson'].includes(data.reason)||
    data.op==='demote'&&str(data.topic)&&(!data.range||refs(data.range)&&data.range.length===2)&&(!data.lines||refs(data.lines))
  )
  return {success,data}
}}
const TIDY_UP_KEEP_SKIP = "names a line that reads as your owner's decision, which stays"

const keyOf = (line        )         => botMemoryLineKey({ line, after: null }) ?? line.trim()

/**
 * What the ops do to MEMORY.md as the run read it, as a Tidy-up plan, and why each skipped op was
 * skipped. Owner rules and undated lines, and every copy of them, are never touched: the owner
 * edits those. A line with a negation or modal is never rewritten, only moved or left. No op adds
 * a line: new lines come from the owner and the bot's own turns. Lines leave with every copy.
 */
function checkTidyUpOps(
  memory        ,
  ops                    ,
  /** Lines that read as the owner deciding: no op touches them, as with owner rules. */
  exempt                            = () => false
)                                          {
  const snapshot = memorySnapshot(memory)
  const byRef = new Map(snapshot.map((line) => [line.ref, line]))
  const groups = new Map                              ()
  for (const line of snapshot) {
    const group = groups.get(keyOf(line.raw))
    if (group) {
      group.push(line)
    } else {
      groups.set(keyOf(line.raw), [line])
    }
  }
  const groupOf = (line                    )                       =>
    groups.get(keyOf(line.raw)) ?? [line]
  const ownerOnly = ({ fact }                    )          =>
    fact.date === null || isProtectedBotMemoryLine(fact.text)
  const ownerFixed = (line                    )          => groupOf(line).some(ownerOnly)
  const fixed = (line                    )          =>
    groupOf(line).some((member) => ownerOnly(member) || exempt(member.fact.text))
  const used = new Set        ()
  const removed                       = []
  const plan             = {
    change: { added: [], removed: [] },
    kept: new Map(),
    topics: new Map(),
    filed: new Set(),
    replaced: new Set(),
    merged: new Set(),
    retired: new Map(),
    // Ops never learn a line; the summary reads this to count none.
    learned: new Set(),
    merges: 0
  }
  const skipped           = []
  const lossCap = Math.max(1, Math.floor(snapshot.length * TIDY_UP_OPS_MAX_LOSS))
  let lost = 0
  const keeps                       = []
  // History can't keep a secret-looking line, or the line it sits under, for Undo.
  const secretish = ({ raw, after }                    )          =>
    redactSecretLike(raw) !== raw || (after !== null && redactSecretLike(after) !== after)
  const take = (lines                      )       => {
    for (const line of lines) {
      used.add(line.ref)
      removed.push(line)
    }
  }
  const apply = (op    )                => {
    const named = (refs                   )                                => {
      const unique = [...new Set(refs.map((ref) => ref.trim()))]
      const picked = unique.flatMap((ref) => byRef.get(ref) ?? [])
      if (unique.length < refs.length) {
        return 'names a line twice'
      }
      if (picked.length < unique.length) {
        return 'names a line MEMORY.md no longer has'
      }
      const found = [...new Set(picked.flatMap(groupOf))]
      if (found.some((line) => used.has(line.ref))) {
        return 'names a line an earlier op took'
      }
      if (found.some((line) => groupOf(line).some(({ fact }) => exempt(fact.text)))) {
        return TIDY_UP_KEEP_SKIP
      }
      if (found.some(fixed)) {
        return "names your owner's rule or an undated line, which only your owner changes"
      }
      if (picked.some((line) => groupOf(line).length > 1)) {
        return 'names a line MEMORY.md states more than once; only your owner tidies those'
      }
      return found.some(secretish)
        ? 'names a line that looks like a secret, or sits under one; only your owner moves it'
        : found
    }
    if (op.op === 'demote') {
      const topic = op.topic.trim()
      if (topic === TIDY_UP_ARCHIVE || !TIDY_UP_TOPIC_NAME.test(topic)) {
        return 'names a topic Orca can\u2019t write'
      }
      let lines
      if (op.range) {
        const [from, to] = op.range.map((ref) => snapshot.findIndex((line) => line.ref === ref))
        if (from === -1 || to === -1 || to < from) {
          return 'names a range MEMORY.md no longer has'
        }
        // Lines an earlier op took and the owner's own lines stay where they are.
        const movable = (stays                                       )                       => {
          const inRange = snapshot
            .slice(from, to + 1)
            .filter((line) => !stays(line) && groupOf(line).length === 1 && !secretish(line))
          return [...new Set(inRange.flatMap(groupOf))].filter((line) => !used.has(line.ref))
        }
        lines = movable(fixed)
        // A range emptied only by the owner's decisions is the guard working, not an empty op.
        if (lines.length === 0 && movable(ownerFixed).length > 0) {
          return TIDY_UP_KEEP_SKIP
        }
      } else {
        const found = named(op.lines ?? [])
        if (typeof found === 'string') {
          return found
        }
        lines = found
      }
      if (lines.length === 0) {
        return 'moves nothing'
      }
      take(lines)
      plan.topics.set(topic, [
        ...(plan.topics.get(topic) ?? []),
        ...lines.map(({ raw }) => raw.trimEnd())
      ])
      lines.forEach(({ raw }) => plan.filed.add(keyOf(raw)))
      return null
    }
    const found = named(op.op === 'merge' ? op.lines : [op.line])
    if (typeof found === 'string') {
      return found
    }
    if (op.op === 'retire') {
      if (lost + found.length > lossCap) {
        return 'takes out more lines than one tidy-up may'
      }
      take(found)
      found.forEach(({ raw }) => plan.retired .set(keyOf(raw), op.reason))
      lost += found.length
      return null
    }
    // A merge writes nothing new: the line it keeps stays word for word, the rest are archived.
    const kept = byRef.get(op.keep.trim())
    if (!kept || !op.lines.some((ref) => ref.trim() === kept.ref)) {
      return 'keeps a line it doesn\u2019t name'
    }
    const going = found.filter(({ raw }) => keyOf(raw) !== keyOf(kept.raw))
    if (going.length === 0) {
      return 'merges fewer than two different lines'
    }
    if (lost + going.length > lossCap) {
      return 'takes out more lines than one tidy-up may'
    }
    // The kept line must still be there as it was, and no later op may take it.
    keeps.push(...groupOf(kept))
    groupOf(kept).forEach(({ ref }) => used.add(ref))
    take(going)
    lost += going.length
    going.forEach(({ raw }) => plan.merged .add(keyOf(raw)))
    plan.merges  += 1
    return null
  }
  ops.forEach((raw, index) => {
    const parsed = OpSchema.safeParse(raw)
    const why = parsed.success ? apply(parsed.data) : 'is not an op Orca knows'
    if (why) {
      const name = parsed.success ? parsed.data.op : 'op'
      skipped.push(`${name} ${index + 1}: ${why}`)
    }
  })
  plan.change = { added: [], removed: removed.map(changeLine) }
  // Lines leave by their words: the apply checks the live file still has exactly these copies.
  plan.groups = lineGroups([...removed, ...keeps].map(({ raw }) => raw))
  return { plan, skipped }
}

/** The lines stating each fact `lines` holds, by its words, exactly as written: the apply checks
 *  the live file still has exactly these, so a copy rewritten or added since (say, undated by the
 *  owner) is never taken with them. */
function lineGroups(lines                   )                        {
  const groups = new Map                  ()
  for (const line of lines) {
    const group = groups.get(keyOf(line))
    if (group) {
      group.push(line.trimEnd())
    } else {
      groups.set(keyOf(line), [line.trimEnd()])
    }
  }
  return new Map([...groups].map(([key, group]) => [key, group.toSorted()]))
}

const changeLine = ({ raw, after }                    )                => ({ line: raw, after })

module.exports={TIDY_UP_OPS_MAX_LOSS,memorySnapshot,memorySnapshotText,TIDY_UP_KEEP_SKIP,checkTidyUpOps,lineGroups};
