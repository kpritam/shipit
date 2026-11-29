export const meta = {
  name: 'watch-pr-comments',
  description: 'Read a pull request\'s review comments, triage which ones demand code changes, apply them on the PR branch, push, and reply to each thread',
  phases: [
    { title: 'Collect', detail: 'checkout the PR branch, read every comment thread' },
    { title: 'Triage', detail: 'decide what each comment actually asks for', model: 'opus' },
    { title: 'Address', detail: 'one agent, one branch, serialized' },
    { title: 'Publish', detail: 'push, then reply to each thread' },
  ],
}

/* ------------------------------------------------------------------ *
 * Schemas - inline, because workflow scripts cannot import.
 * ------------------------------------------------------------------ */
const strs = { type: 'array', items: { type: 'string' } }
const obj = (properties, required) => ({ type: 'object', properties, required, additionalProperties: false })
const list = (properties, required) => ({ type: 'array', items: obj(properties, required) })
const S = () => ({ type: 'string' })
const enumOf = values => ({ type: 'string', enum: values })
/* Stall detection keys a gate failure by file+message so two rounds of "the
 * same failure" are recognized even when the tool's own message embeds a
 * changing detail (a line number, a byte count) - raw text equality missed
 * those and burned a full attempt re-discovering a failure already seen. */
const stallKey = (file, what) => `${file ?? ''}|${what ?? ''}`.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim()

const COLLECT = obj({
  on_branch: S(),
  head_sha: S(),
  base_branch: S(),
  tree_clean: { type: 'boolean' },
  pr_state: S(),
  comments: list({
    id: S(), author: S(), body: S(), file: S(), line: { type: 'number' },
    thread: S(), resolved: { type: 'boolean' }, is_review_body: { type: 'boolean' },
  }, ['id', 'author', 'body']),
  blocked_reason: S(),
}, ['on_branch', 'tree_clean', 'comments'])

const TRIAGE = obj({
  items: list({
    id: S(),
    kind: enumOf(['code_change', 'question', 'already_addressed', 'disagree', 'acknowledge']),
    ask: S(),
    file: S(),
    line: { type: 'number' },
    change: S(),
    reply: S(),
    evidence: S(),
  }, ['id', 'kind', 'ask', 'reply']),
  summary: S(),
}, ['items', 'summary'])

const GATE = obj({
  passed: { type: 'boolean' },
  command: S(),
  failures: list({ what: S(), file: S(), line: { type: 'number' }, message: S(), pre_existing: { type: 'boolean' } }, ['what', 'message']),
  log_path: S(),
}, ['passed', 'command', 'failures', 'log_path'])

const FIX = obj({
  resolutions: list({
    id: S(), action: enumOf(['fixed', 'rejected', 'blocked']), detail: S(), evidence: S(),
  }, ['id', 'action', 'detail']),
  changed_files: strs,
  out_of_scope_observations: strs,
}, ['resolutions', 'changed_files'])

const PUBLISH = obj({
  pushed: { type: 'boolean' },
  commit_sha: S(),
  replies_posted: { type: 'number' },
  failures: strs,
}, ['pushed', 'replies_posted'])

/* ------------------------------------------------------------------ *
 * Inputs
 * ------------------------------------------------------------------ */
const a = args ?? {}
const { prNumber, repoPath, runDir, runId, gateCommand, since = null, agentNamespace = '', strongModel = 'opus', startedAt = null } = a
const missingArgs = ['prNumber', 'repoPath', 'runDir', 'gateCommand'].filter(k => !a[k])
if (missingArgs.length) return { status: 'invalid_args', missing: missingArgs }
/* Same contract as task-pipeline.js: '' for a .claude/ copy, 'shipit:' when
 * installed as a plugin, whose agent definitions are scoped by plugin name. */
if (agentNamespace && !/^[A-Za-z0-9._-]+:$/.test(agentNamespace)) return { status: 'invalid_args', reason: `agentNamespace '${agentNamespace}' must look like 'shipit:' or be empty` }
if (typeof strongModel !== 'string' || !strongModel) return { status: 'invalid_args', reason: 'strongModel must be a model alias or id, such as opus or fable' }
const AT = name => `${agentNamespace}${name}`

const MAX_FIX_ATTEMPTS = 2

const xml = (tag, body) => `<${tag}>\n${body}\n</${tag}>\n`
const j = v => JSON.stringify(v, null, 1)
const bullets = (xs, empty = '(none)') => (xs && xs.length ? xs.map(x => `- ${typeof x === 'string' ? x : j(x)}`).join('\n') : empty)

/* Same economics as the task pipeline: a turn is charged against the whole
 * conversation so far, so turn count and turn width are the only levers, and a build
 * log pulled into context is re-read on every turn that follows it. */
const DISCIPLINE = xml('working_efficiently', [
  `Batch independent work into one message. Reading six files, or running four greps, is one turn with`,
  `six tool calls - not six turns. Only serialize when a call genuinely needs the previous result.`,
  ``,
  `Never let build or test output into this conversation. A full \`${gateCommand}\` run is tens of thousands`,
  `of tokens and you would then re-read all of it on every remaining turn. Always redirect, then look at`,
  `only the part you need:`,
  `    mkdir -p ${runDir}/logs && <command> > ${runDir}/logs/<name>.log 2>&1; echo "exit=$?"; tail -40 ${runDir}/logs/<name>.log`,
  `Never pipe a build through \`tee\`, and never run one bare. Use \`grep\` against the saved log to answer`,
  `a specific question about it. The log on disk is the evidence; your context is not.`,
].join('\n'))

const CONTEXT = DISCIPLINE + xml('run_context', [
  `repository: ${repoPath}`,
  `pull request: #${prNumber}`,
  `gate_command: ${gateCommand}`,
  `run_dir: ${runDir}`,
].join('\n'))

/* Written into every stage's own instruction as its first directive, so the
 * dashboard can show a stage as "running" the moment it starts, not only once
 * it finishes. Deliberately a line inside the agent's own first turn rather
 * than a second bookkeeping agent() call - a second agent would re-pay the
 * ~38k-token fixed context cost DISCIPLINE above exists to avoid, just to
 * write a progress dot. */
const announce = id => `Before any other action, in one Bash call, mark this stage started - append ` +
  `exactly one line, then continue with the rest of your work:\n\n` +
  `    mkdir -p ${runDir} && printf '{"id":"%s","event":"started","at":"%s"}\\n' '${id}' ` +
  `"$(date -u +%Y-%m-%dT%H:%M:%SZ)" >> ${runDir}/nodes.jsonl\n\n`

/* Null guards: agent() returns null if a subagent dies or is skipped. An
 * unguarded dereference would crash the run and lose every prior stage. */
const trace = []
const keep = (stage, value, meta) => { trace.push({ stage, value, meta }); return value }
const dead = stage => ({ __dead: stage })
const isDead = v => !v || v.__dead

/* Ported from task-pipeline.js's persist(): the orchestrator already holds
 * `value` (the agent's own schema-validated return), so it builds the
 * complete, already-filled-in write command itself and hands a fresh,
 * single-purpose agent nothing to do but run it - no transcription, no
 * recall. This is the exact fix for the bug the old record()-only design
 * had here: every one of this file's four stages asked the SAME agent that
 * had just answered a schema-forced question to also retype that answer
 * into a heredoc, competing with whatever it already treated as "done". */
/* Ported from task-pipeline.js: everything but `at` is built here, so the
 * timeline line is self-describing without asking an agent to compose it. */
const outcomeOf = value => (typeof value?.passed === 'boolean' ? value.passed : typeof value?.pass === 'boolean' ? value.pass : undefined)
function timelineLine(stage, path, value, nodeMeta) {
  const ok = outcomeOf(value)
  const fields = {
    stage, event: 'completed', artifact: path,
    ...(nodeMeta?.type ? { type: nodeMeta.type } : {}),
    ...(nodeMeta?.model ? { model: nodeMeta.model } : {}),
    ...(nodeMeta?.effort ? { effort: nodeMeta.effort } : {}),
    ...(ok === undefined ? {} : { ok }),
  }
  const prefix = JSON.stringify(fields).slice(0, -1).replace(/'/g, '')
  return `printf '%s,"at":"%s"}\\n' '${prefix}' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >> ${runDir}/timeline.jsonl\n`
}

async function persist(path, stage, value, phaseName, nodeMeta) {
  if (value == null) return false
  const dest = `${runDir}/${path}`
  const node = nodeMeta ? { id: stage, artifactPath: path, workflowPhase: phaseName, ...nodeMeta } : null
  const cmd = xml('command',
    `mkdir -p "$(dirname "${dest}")"\n` +
    `cat > ${dest} <<'SHIPIT_EOF'\n${JSON.stringify(value, null, 2)}\nSHIPIT_EOF\n` +
    timelineLine(stage, path, value, nodeMeta) +
    (node ? `cat >> ${runDir}/nodes.jsonl <<'SHIPIT_NODE_EOF'\n${JSON.stringify(node)}\nSHIPIT_NODE_EOF\n` : ``) +
    `test -s ${dest} && echo PERSISTED || echo PERSIST_FAILED`) +
    xml('instruction',
      `Run the command above in exactly one Bash tool call, verbatim - it is already complete, there is ` +
      `nothing in it for you to compute, reformat, or fill in. Reply with the single word it prints.`)
  try {
    const ack = await agent(cmd, { agentType: AT('shipit-recorder'), model: 'haiku', effort: 'low', label: `persist:${stage}`, phase: phaseName })
    const ok = typeof ack === 'string' && ack.includes('PERSISTED')
    if (!ok) log(`⚠️ persist could not confirm ${path} written (stage ${stage})`)
    return ok
  } catch (e) {
    log(`⚠️ persist threw for ${path} (stage ${stage}): ${e?.message ?? e}`)
    return false
  }
}

/* A minimal finish(): this workflow is four short stages with no branching
 * loop deep enough to need task-pipeline.js's tally()/archive-agent split -
 * one deterministic manifest write covers it. */
async function finish(status, extra) {
  const rollup = {
    schema_version: 1, status, run_id: runId, pr: prNumber, repo: repoPath,
    gate_command: gateCommand, stages: trace.map(t => t.stage),
    started_at: startedAt, strong_model: strongModel, ...extra,
  }
  await persist('manifest.json', 'manifest', rollup, 'Publish')
  return { status, runId, runDir, ...extra }
}

/* ------------------------------------------------------------------ *
 * 1. Collect
 *
 * The branch matters more than it looks. A fresh checkout or worktree
 * lands on the DEFAULT branch, not the PR's head - so every later stage
 * would read and edit code the PR does not contain. This stage puts us
 * on the right branch and refuses to continue if it cannot.
 * ------------------------------------------------------------------ */
phase('Collect')
const COLLECT_META = { type: 'setup', model: 'haiku', effort: 'low', parentIds: [] }
const collected = keep('collect', await agent(
  CONTEXT +
  xml('instruction',
    announce('collect') +
    `Prepare the working copy and read the review, in this order.\n\n` +
    `1. Create ${runDir}/{gates,replies}.\n` +
    `2. \`gh pr checkout ${prNumber}\` in ${repoPath}, then confirm with \`git status -sb\` that you are on ` +
    `the PR's head branch and the tree is clean. If the tree is dirty, stop and report tree_clean false with ` +
    `the reason - never stash or discard someone's uncommitted work.\n` +
    `3. Pull every comment on the PR: the review bodies (\`gh pr view ${prNumber} --json ` +
    `reviews,comments,state,headRefName,baseRefName\`) and the inline review comments with their file and ` +
    `line (\`gh api repos/{owner}/{repo}/pulls/${prNumber}/comments --paginate\`). Include both; a blocking ` +
    `objection is as likely to be in the review body as on a line.` +
    (since ? `\n4. Include only comments created after ${since}.` : '') +
    `\n\nCopy each comment body verbatim - do not summarise it. The next stage decides what each one means, ` +
    `and it can only work from the author's actual words. Mark already-resolved threads resolved rather than ` +
    `dropping them.`),
  { model: 'haiku', effort: 'low', schema: COLLECT, label: 'collect', phase: 'Collect' },
), COLLECT_META)

if (isDead(collected)) return await finish('blocked', { reason: 'collect stage returned no result' })
await persist('01-collect.json', 'collect', collected, 'Collect', COLLECT_META)
if (!collected.tree_clean) {
  return await finish('blocked', { reason: `working tree is not clean: ${collected.blocked_reason || 'uncommitted changes present'}` })
}
const actionableComments = (collected.comments ?? []).filter(c => !c.resolved)
if (!actionableComments.length) {
  log(`no unresolved comments on #${prNumber}`)
  return await finish('nothing_to_do', { pr: prNumber, comments_seen: (collected.comments ?? []).length })
}
log(`${actionableComments.length} unresolved comment(s) on #${prNumber}, branch ${collected.on_branch}`)

/* ------------------------------------------------------------------ *
 * 2. Triage
 *
 * Long data first, the ask last. This is the only stage that reads the
 * reviewers' words, so it is also the only place a misreading can turn
 * a question into a code change.
 * ------------------------------------------------------------------ */
phase('Triage')
const TRIAGE_META = { type: 'plan', model: strongModel, effort: 'high', parentIds: ['collect'] }
const triage = keep('triage', await agent(
  xml('comments', j(actionableComments)) +
  CONTEXT +
  xml('instruction',
    announce('triage') +
    `Decide what each comment above actually asks for, then read the code on this branch to check whether ` +
    `it is right.\n\n` +
    `Classify each one:\n` +
    `- \`code_change\` - it identifies a real problem in this PR. Write the specific \`change\` to make.\n` +
    `- \`question\` - it asks something answerable from the code. Answer it in \`reply\`, citing file and line.\n` +
    `- \`already_addressed\` - the branch already does this. Quote the line that does it in \`evidence\`.\n` +
    `- \`disagree\` - the comment is mistaken: it misreads the flow, the API does not exist at this version, ` +
    `the case is unreachable. Put the concrete counter-evidence in \`evidence\` and a courteous explanation ` +
    `in \`reply\`.\n` +
    `- \`acknowledge\` - praise, a note, or a preference with no action.\n\n` +
    `Verify before you classify. A comment being confidently worded is not evidence it is correct, and a ` +
    `reviewer's seniority is not either - open the file. But the reviewer is a human with context you lack, ` +
    `so \`disagree\` needs the same standard of proof you would demand of them.\n\n` +
    `Every comment gets exactly one item and a \`reply\` that will be posted to its thread, so write each ` +
    `reply as a message to its author, not a note to yourself.`),
  { model: strongModel, effort: 'high', schema: TRIAGE, label: 'triage', phase: 'Triage' },
), TRIAGE_META)

if (isDead(triage)) return await finish('blocked', { reason: 'triage stage returned no result' })
await persist('02-triage.json', 'triage', triage, 'Triage', TRIAGE_META)
const toChange = (triage.items ?? []).filter(i => i.kind === 'code_change')
log(`triage: ${toChange.length} code change(s), ${(triage.items ?? []).length - toChange.length} reply-only`)

/* ------------------------------------------------------------------ *
 * 3. Address
 *
 * Deliberately ONE agent, not one per comment. Every fix lands on the
 * same branch and the same files - fanning out would have several
 * agents editing and committing the same checkout concurrently, which
 * produces interleaved edits and a race to push. Serial is correct here,
 * not merely simpler.
 * ------------------------------------------------------------------ */
let fix = null
let gateResult = null
if (toChange.length) {
  phase('Address')
  let prevKey = null
  for (let attempt = 1; attempt <= MAX_FIX_ATTEMPTS; attempt++) {
    const fixId = `address-a${attempt}`
    const fixMeta = { type: 'fix', model: 'sonnet', effort: 'xhigh', agentType: 'shipit-fixer', parentIds: [attempt > 1 ? `address-a${attempt - 1}` : 'triage'] }
    fix = keep(fixId, await agent(
      xml('requested_changes', j(toChange)) +
      xml('triage_summary', triage.summary) +
      (gateResult ? xml('previous_gate_failures', bullets(gateResult.failures) + `\n\nFull log: ${gateResult.log_path}`) : '') +
      CONTEXT +
      xml('load_first',
        `Load \`superpowers:receiving-code-review\` and follow it. This feedback came from humans on a live ` +
        `PR, which is exactly what it is written for: verify each item against the codebase before ` +
        `implementing it, push back with technical reasoning where it is wrong, grep for real usage before ` +
        `building something "properly", and never answer with agreement or thanks in place of a fix.\n\n` +
        `One adaptation. Where it says to stop and ask a human about an unclear item, you cannot - you are ` +
        `a subagent with no channel to the thread. Mark that item \`blocked\` with the specific question, ` +
        `and it reaches the reviewer as a reply asking it.`) +
      xml('instruction',
        announce(fixId) +
        (gateResult
          ? `Your previous attempt left the gate red. Fix the failures above in the existing working tree and ` +
            `change nothing else.`
          : `Apply every requested change above, on the branch you are already on (${collected.on_branch}). ` +
            `Each one came from a human reviewer who has already read this code.`) +
        `\n\nOpen each file and confirm the problem before editing. If a change turns out to be wrong once you ` +
        `see the code, set its action to \`rejected\` with the evidence rather than applying it - a reviewer ` +
        `would rather be shown they were mistaken than have working code broken to satisfy them.\n\n` +
        `Do not commit, push, or touch the remote; a later stage does that. Then run \`${gateCommand}\`, ` +
        `redirected to ${runDir}/logs/address-a${attempt}.log as \`<working_efficiently>\` describes.`),
      { agentType: AT('shipit-fixer'), model: 'sonnet', effort: 'xhigh', schema: FIX, label: fixId, phase: 'Address' },
    ), fixMeta)
    if (isDead(fix)) return await finish('blocked', { reason: 'address stage returned no result', triage })
    await persist(`03-address.a${attempt}.json`, fixId, fix, 'Address', fixMeta)

    const gateId = `gate-a${attempt}`
    const gateMeta = { type: 'gate', model: 'haiku', effort: 'low', agentType: 'shipit-gate', parentIds: [fixId] }
    const g = await agent(
      CONTEXT +
      xml('instruction',
        announce(gateId) +
        `Run exactly this command in ${repoPath}, once, with all output redirected - do not tee it:\n\n` +
        `    mkdir -p ${runDir}/gates && ${gateCommand} > ${runDir}/gates/a${attempt}.log 2>&1; echo "exit=$?"\n\n` +
        `Set \`passed\` from that exit code being zero. If it is zero you are done - do not read the log to ` +
        `confirm a pass. If it is not, grep the log for the tool's failure markers and read only the lines ` +
        `around them.`),
      { agentType: AT('shipit-gate'), model: 'haiku', effort: 'low', schema: GATE, label: gateId, phase: 'Address' },
    )
    gateResult = keep(gateId, g ?? { passed: false, command: gateCommand, log_path: `${runDir}/gates/a${attempt}.log`, failures: [{ what: 'gate agent returned no result', message: 'treat as failed', pre_existing: false }] }, gateMeta)
    await persist(`gates/a${attempt}.json`, gateId, gateResult, 'Address', gateMeta)

    if (gateResult.passed) break
    const key = (gateResult.failures ?? []).map(f => stallKey(f.file, f.what)).sort().join('~')
    if (key && key === prevKey) { log('identical gate failures twice - stopping instead of looping'); break }
    prevKey = key
  }

  if (!gateResult.passed) {
    return await finish('blocked', {
      reason: 'the requested changes left the gate red - nothing was pushed and no replies were posted',
      gate: gateResult, fix, triage,
    })
  }
}

/* ------------------------------------------------------------------ *
 * 4. Publish - push first, then reply, so every reply is already true
 * ------------------------------------------------------------------ */
phase('Publish')
const resolutions = (fix && fix.resolutions) ? fix.resolutions : []
const replyFor = item => {
  const r = resolutions.find(x => x.id === item.id)
  if (!r) return item.reply
  if (r.action === 'fixed') return `${item.reply || 'Done.'}\n\n${r.detail}`
  if (r.action === 'rejected') return `${r.detail}${r.evidence ? `\n\n${r.evidence}` : ''}`
  return `Not addressed in this push — ${r.detail}`
}
const replies = (triage.items ?? []).map(i => ({ id: i.id, thread: i.thread, kind: i.kind, body: replyFor(i) }))

const PUBLISH_META = { type: 'pr', model: 'haiku', effort: 'low', agentType: 'shipit-pr', parentIds: [gateResult ? `gate-a${trace.filter(t => t.stage.startsWith('gate-a')).length}` : 'triage'] }
const publish = keep('publish', await agent(
  xml('replies_verbatim', j(replies)) +
  CONTEXT +
  xml('instruction',
    announce('publish') +
    (toChange.length
      ? `Commit the working tree on ${collected.on_branch} and push it to the PR's existing branch with a plain ` +
        `\`git push\`. Never force-push, amend, or rebase - a reviewer reading this PR has line comments ` +
        `anchored to the commits already on it, and rewriting them detaches every one.\n\n`
      : `There is nothing to push - no code changed. Post replies only.\n\n`) +
    `Then post each reply above to its own thread, body exactly as given. Use ` +
    `\`gh api repos/{owner}/{repo}/pulls/${prNumber}/comments/<id>/replies\` for an inline thread and ` +
    `\`gh pr comment ${prNumber}\` for a review-body comment. Write each body to a file under ` +
    `${runDir}/replies/ and pass it with \`--body-file\` so no shell quoting mangles it.\n\n` +
    `The replies were written by a stage that read the code; you have not. Do not reword, soften, expand, or ` +
    `add a signature. Report \`replies_posted\` as the number of API calls that actually succeeded, and list ` +
    `every failure with its exact error.`),
  { agentType: AT('shipit-pr'), model: 'haiku', effort: 'low', schema: PUBLISH, label: 'publish', phase: 'Publish' },
), PUBLISH_META)
if (!isDead(publish)) await persist('04-publish.json', 'publish', publish, 'Publish', PUBLISH_META)

return await finish('addressed', {
  pr: prNumber,
  branch: collected.on_branch,
  changed: toChange.length,
  replies_intended: replies.length,
  publish: publish ?? { pushed: false, replies_posted: 0, failures: ['publish agent returned no result'] },
  gate: gateResult,
  fix,
  triage,
})
