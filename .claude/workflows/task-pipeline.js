export const meta = {
  name: 'task-pipeline',
  description: 'One task end to end: locate, plan, implement, deslop, review panel, judge, fix, verify, PR - every stage writing a durable artifact to a run directory',
  phases: [
    { title: 'Setup', detail: 'run dir, baseline gate, size routing' },
    { title: 'Locate', detail: 'parallel read-only sweeps, one per axis' },
    { title: 'Plan', detail: 'checkable acceptance criteria and seams', model: 'opus' },
    { title: 'Implement', detail: 'bounded attempts, gate after each' },
    { title: 'Deslop', detail: 'deletion-only: code slop, then test slop' },
    { title: 'Review', detail: 'one agent per lens, reports everything' },
    { title: 'Judge', detail: 'the only filtering stage', model: 'opus' },
    { title: 'Fix', detail: 'bounded cycles, re-review named lenses' },
    { title: 'Verify', detail: 'drive the real app, capture evidence' },
    { title: 'PR' },
    { title: 'Archive' },
  ],
}

/* ------------------------------------------------------------------ *
 * Schemas. Kept inline because workflow scripts cannot import.
 * Every object carries additionalProperties:false - structured output
 * rejects open objects, and a stage that can invent fields drifts.
 * Field names are decision-ready (file, line, what, fix) rather than
 * internal ids, because the next stage acts on them directly.
 * ------------------------------------------------------------------ */
const strs = { type: 'array', items: { type: 'string' } }
const obj = (properties, required) => ({ type: 'object', properties, required, additionalProperties: false })
const list = (properties, required) => ({ type: 'array', items: obj(properties, required) })
/* `description` reaches the model as part of the tool schema, so it steers a
 * field at the point of writing it - cheaper and more reliable than restating
 * the same constraint in the prompt. Length limits have to live here as prose:
 * structured output rejects maxLength outright. */
const S = description => (description ? { type: 'string', description } : { type: 'string' })
const enumOf = values => ({ type: 'string', enum: values })

const SETUP = obj({
  run_dir_ready: { type: 'boolean' },
  baseline_passed: { type: 'boolean' },
  baseline_failures: strs,
  baseline_log: S(),
  size: enumOf(['trivial', 'standard']),
  size_reason: S(),
  repo_notes: S(),
  compile_scope_command: S('A cheap, compile-only command covering every source set/module this repo defines - ' +
    'empty string if none could be determined confidently.'),
}, ['run_dir_ready', 'baseline_passed', 'size', 'size_reason'])

const LOCATE = obj({
  axis: S(),
  files: list({ path: S(), why: S() }, ['path', 'why']),
  entrypoints: strs,
  tests: strs,
  gaps: strs,
}, ['axis', 'files'])

/* Task shape follows superpowers:writing-plans - files, an interface block,
 * bite-sized steps, and its own verification. One task is one dispatch: "the
 * smallest unit that carries its own test cycle and is worth a fresh
 * reviewer's gate." `produces` is how a later task learns the names and types
 * an earlier one introduced, without being handed the whole history. */
const PLAN = obj({
  summary: S(),
  /* The PR description's opening paragraph, and the only part of the plan a
   * human reviewer reads. Separate from `summary` because summary is written
   * for the pipeline and grows to whatever length the reasoning needs. */
  pr_summary: S('Two or three sentences for the pull request description: what this change makes possible, ' +
    'and the one design choice a reviewer should know about. No file lists, no acceptance criteria, no ' +
    'plan-file paths or line numbers. Under 400 characters.'),
  commit_subject: S(),
  acceptance_criteria: strs,
  must_not_change: strs,
  tasks: list({
    id: S(), title: S(), files: strs, steps: strs, verification: S(),
    consumes: strs, produces: strs,
  }, ['id', 'title', 'steps', 'verification']),
  seams: list({ seam: S(), sides: strs }, ['seam', 'sides']),
  test_plan: strs,
  decisions: list({ decision: S(), why: S() }, ['decision', 'why']),
  open_questions: strs,
  standards_skills: strs,
  notes: S(),
}, ['summary', 'pr_summary', 'commit_subject', 'acceptance_criteria', 'must_not_change', 'tasks', 'open_questions'])

const IMPLEMENT = obj({
  status: enumOf(['success', 'partial', 'blocked']),
  changed_files: strs,
  diff_summary: S(),
  commit_message: S(),
  interfaces_produced: strs,
  deviations: strs,
  criteria_unmet: strs,
}, ['status', 'changed_files', 'diff_summary', 'commit_message'])

const GATE = obj({
  passed: { type: 'boolean' },
  command: S(),
  failures: list({
    what: S(), file: S(), line: { type: 'number' }, message: S(),
    pre_existing: { type: 'boolean' },
  }, ['what', 'message']),
  total_failures: { type: 'number' },
  log_path: S(),
  /* sha256 of the working tree's full diff right after this gate ran - the
   * trust boundary a resume checks before adopting any mutating stage's
   * cached artifact. Optional: a stage that never resumes never needs it,
   * and a repo without shasum leaves it empty rather than failing the gate. */
  tree_fingerprint: S('sha256 of `git add -A -N && git diff`, computed right after this gate ran'),
}, ['passed', 'command', 'failures', 'log_path'])

const DESLOP = obj({
  removed: list({ file: S(), what: S(), kind: S() }, ['file', 'what']),
  left_alone: list({ file: S(), why: S() }, ['file', 'why']),
  net_lines_delta: { type: 'number' },
  changed_files: strs,
  behavior_preserved: { type: 'boolean' },
}, ['removed', 'changed_files', 'behavior_preserved'])

const TEST_DESLOP = obj({
  removed: list({
    file: S(), test: S('The test class or method deleted'),
    why: S('The defect it could not have caught, or the cheaper test that already covers it'),
    level: enumOf(['unit', 'integration', 'other']),
  }, ['file', 'test', 'why']),
  kept: list({ file: S(), why: S() }, ['file', 'why']),
  renamed: list({ from: S(), to: S(), why: S() }, ['from', 'to', 'why']),
  observations: strs,
  tests_removed: { type: 'number' },
  changed_files: strs,
  gate_still_green: { type: 'boolean' },
}, ['removed', 'kept', 'tests_removed', 'changed_files', 'gate_still_green'])

const REVIEW = obj({
  lens: S(),
  findings: list({
    file: S(), line: { type: 'number' },
    severity: enumOf(['blocker', 'major', 'minor', 'unknown']),
    quote: S(), what: S(), fix: S(),
  }, ['file', 'severity', 'quote', 'what', 'fix']),
  coverage_notes: S(),
}, ['lens', 'findings'])

const JUDGE = obj({
  pass: { type: 'boolean' },
  scores: obj({
    criteria_met: { type: 'number' }, correctness: { type: 'number' },
    fits_codebase: { type: 'number' }, simplicity: { type: 'number' },
    test_value: { type: 'number' },
  }, ['criteria_met', 'correctness', 'fits_codebase', 'simplicity', 'test_value']),
  must_fix: list({ file: S(), change: S(), why: S(), raised_by: strs }, ['file', 'change', 'why']),
  deferred: list({ what: S(), why: S() }, ['what', 'why']),
  dropped: list({ what: S(), why: S() }, ['what', 'why']),
  recheck_lenses: strs,
  rationale: S(),
}, ['pass', 'scores', 'must_fix', 'deferred', 'recheck_lenses', 'rationale'])

const FIX = obj({
  resolutions: list({
    item: S(), action: enumOf(['fixed', 'rejected', 'blocked']),
    detail: S(), evidence: S(),
  }, ['item', 'action', 'detail']),
  out_of_scope_observations: strs,
  changed_files: strs,
}, ['resolutions', 'changed_files'])

const VERIFY = obj({
  passed: { type: 'boolean' },
  doctor_ok: { type: 'boolean' },
  verdicts: list({
    criterion: S(), verdict: enumOf(['proven', 'refuted', 'unproven']),
    evidence_file: S(), observed: S(),
  }, ['criterion', 'verdict', 'observed']),
  evidence_dir: S(),
  notes: S(),
}, ['passed', 'doctor_ok', 'verdicts', 'evidence_dir'])

const PR = obj({
  pr_url: S(), branch: S(), base: S(), title: S(), commit_sha: S(),
}, ['pr_url', 'branch', 'base'])

/* manifest_path is not asked of the agent - finish() sets it deterministically,
 * since it is always `${runDir}/manifest.json` and persist() already wrote it. */
const ARCHIVE = obj({
  symlink_path: S(), artifacts_found: strs, missing_artifacts: strs,
}, ['artifacts_found', 'missing_artifacts'])

const WIP = obj({
  landed: { type: 'boolean' }, pr_url: S(), branch: S(), evidence: S(),
}, ['landed'])

/* ------------------------------------------------------------------ *
 * Inputs
 * ------------------------------------------------------------------ */
const a = args ?? {}
/* standardsSkill is resolved by the caller from the repo's actual stack, not
 * hardcoded here. A pipeline that loads a Java review skill on a TypeScript
 * repo reviews it against rules it does not have; null is the honest default,
 * and the standards lens then reviews against the repo's own conventions. */
const {
  task, specPath = null, planPath = null, runId, runDir, repoPath,
  baseSha = null, baseBranch = 'main', gateCommand, standardsSkill = null,
  resume = false, fromStage = null, stopAfter = null,
  agentNamespace = '', strongModel = 'opus', startedAt = null,
} = a
const missing = ['task', 'runId', 'runDir', 'repoPath', 'gateCommand'].filter(k => !a[k])
if (missing.length) return { status: 'invalid_args', missing }
/* Installed as a plugin, every agent definition is scoped under the plugin
 * name (`shipit:shipit-gate`); copied into .claude/, it is the bare name. The
 * caller knows which install it is running from and passes the prefix - the
 * script cannot see the filesystem to find out. */
if (agentNamespace && !/^[A-Za-z0-9._-]+:$/.test(agentNamespace)) return { status: 'invalid_args', reason: `agentNamespace '${agentNamespace}' must look like 'shipit:' or be empty` }
if (typeof strongModel !== 'string' || !strongModel) return { status: 'invalid_args', reason: 'strongModel must be a model alias or id, such as opus or fable' }
const AT = name => `${agentNamespace}${name}`

/* The order resume and --from/--stop-after reason about. A stage's hydration
 * eligibility, and a manual --from's forced live boundary, are both just
 * positions in this list. */
const STAGE_ORDER = ['setup', 'locate', 'plan', 'implement', 'deslop', 'review', 'judge', 'fix', 'verify', 'pr']
const stageIndex = s => STAGE_ORDER.indexOf(s)
if (fromStage && stageIndex(fromStage) < 0) return { status: 'invalid_args', reason: `unknown stage '${fromStage}' - must be one of ${STAGE_ORDER.join(', ')}` }
if (stopAfter && stageIndex(stopAfter) < 0) return { status: 'invalid_args', reason: `unknown stage '${stopAfter}' - must be one of ${STAGE_ORDER.join(', ')}` }
if (fromStage && stageIndex(fromStage) > 0 && !resume) return { status: 'invalid_args', reason: '--from requires --resume - there is nothing to hydrate the earlier stages from otherwise' }
if (fromStage && stopAfter && stageIndex(fromStage) > stageIndex(stopAfter)) return { status: 'invalid_args', reason: `--from ${fromStage} is after --stop-after ${stopAfter} - nothing would run` }

/* Captured before any agent() call so finish()'s tokens_total is a clean delta
 * for this run alone, not whatever the invoking turn had already spent. */
const tokensAtStart = budget.spent()

const MAX_IMPL_ATTEMPTS = 3
const MAX_FIX_CYCLES = 2
const MAX_VERIFY_CYCLES = 2
const MUST_FIX_CAP = 5
/* Below this many tokens of a caller-set budget, a phase as expensive as
 * Implement/Review/Verify should not even start - agent() throws once
 * budget.spent() reaches budget.total, and that throw is now caught by
 * runPipeline()'s wrapper regardless, but reaching the ceiling mid-gate wastes
 * the tokens already spent on a stage that cannot finish. Checking first
 * turns that into a clean, expected stop instead of an incomplete one. */
const BUDGET_RESERVE = 50_000
const overBudget = () => Boolean(budget.total) && budget.remaining() < BUDGET_RESERVE

/* ------------------------------------------------------------------ *
 * Prompt construction.
 *
 * Long data first, the instruction last: queries at the end measurably
 * improve quality on data-heavy prompts. Variable inputs are wrapped in
 * XML tags so a stage can never mistake injected data for instructions.
 * Roles, standing rules and guardrails live in .claude/agents/*.md - not
 * here. This file only carries per-run state.
 * ------------------------------------------------------------------ */
const xml = (tag, body) => `<${tag}>\n${body}\n</${tag}>\n`
const j = v => JSON.stringify(v, null, 1)
const bullets = (xs, empty = '(none)') => (xs && xs.length ? xs.map(x => `- ${typeof x === 'string' ? x : j(x)}`).join('\n') : empty)
/* Stall detection keys a gate failure by file+message so two rounds of "the
 * same failure" are recognized even when the tool's own message embeds a
 * changing detail (a line number, a byte count) - raw text equality missed
 * those and burned a full attempt re-discovering a failure already seen. */
const stallKey = (file, what) => `${file ?? ''}|${what ?? ''}`.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim()

/* PR-body hygiene. The first run shipped a 26KB description that pasted every
 * acceptance criterion twice and leaked three absolute paths off the author's
 * laptop. Both are handled here in JS rather than by asking an agent to be
 * brief and to remember not to print $HOME - a clamp always holds, a prompt
 * mostly holds. */
const clip = (s, n) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim()
  return t.length <= n ? t : `${t.slice(0, n - 1).replace(/[\s,;:.-]+$/, '')}…`
}
/* Anything rooted at the run dir or the checkout is a path only this machine
 * has. Run-dir files become plain relative names (the trace is attached to the
 * run, not the PR); repo paths become repo-relative, which every reader shares. */
const rel = s => String(s ?? '')
  .split(`${runDir}/`).join('')
  .split(runDir).join('the run trace')
  .split(`${repoPath}/`).join('')
  .split(repoPath).join('the repository')
const capped = (xs, n, render) => {
  const all = xs ?? []
  const shown = all.slice(0, n).map(render)
  return all.length > n
    ? [...shown, `- …and ${all.length - n} more, in \`${runId}\`'s trace`].join('\n')
    : (shown.join('\n') || '(none)')
}

/* Measured on run 1: every turn re-reads the whole context, and the fixed part
 * of that - system prompt, tool schemas, project instructions - is ~38k tokens
 * before this pipeline's own prompt (under 1k) is added. So a turn costs real
 * money before it does anything, and 71% of that run's $26 was context
 * transport rather than generation. Both rules below buy back turns and the
 * width of each one, which is the only lever an agent controls. Folded into
 * CONTEXT so no stage can be added without them. */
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
  `base_branch: ${baseBranch}`,
  `base_sha: ${baseSha ?? '(unknown)'}`,
  `gate_command: ${gateCommand}`,
  `run_dir: ${runDir}`,
  `the change is UNCOMMITTED in the working tree, and most of it may be UNTRACKED files`,
  `plain \`git diff\` HIDES untracked files and will read as an empty change. Always stage intent first:`,
  `    git -C ${repoPath} add -A -N && git -C ${repoPath} diff`,
  `that is the full change, new files included. \`git status --porcelain\` lists it.`,
].join('\n'))

const TASK = xml('task', task) + (specPath ? xml('spec', `Read the full specification at ${specPath} before deciding anything.`) : '')

/* archive() is the one remaining caller: everything else persists via persist()
 * below, which writes from a value the orchestrator already holds. archive.json
 * itself (a short files-found/missing-artifacts list) has no orchestrator-held
 * value to hand it - the agent computes it by listing a directory - so it still
 * self-writes, the same lower-stakes case this pattern was always fine for. */
const record = (path, stage) => xml('record',
  `Your last action is to save your complete JSON result. Run exactly this, substituting your result ` +
  `for the placeholder:\n\n` +
  `    mkdir -p ${runDir}/$(dirname ${path}) ${runDir}\n` +
  `    cat > ${runDir}/${path} <<'SHIPIT_EOF'\n    {...your complete JSON result...}\n    SHIPIT_EOF\n` +
  `    printf '{"stage":"%s","at":"%s"}\\n' '${stage ?? path}' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >> ${runDir}/timeline.jsonl\n\n` +
  `Quote the heredoc delimiter exactly as shown so the shell expands nothing. This is the run's durable ` +
  `trace - it is read later to improve these prompts, so save the real result, never a summary of it. ` +
  `A stage with no file archived is a stage nobody can audit.`)

/* Computed here instead of asked of the archive agent: a URL is a value to
 * parse deterministically, not a judgment call, and the org/repo path can
 * nest arbitrarily (github.com/o/r vs an enterprise host's /Org/Team/repo). */
const prAlias = url => {
  const m = /\/([^/]+)\/pull\/(\d+)/.exec(String(url ?? ''))
  return m ? `${m[1]}#${m[2]}` : null
}

const snapshot = path => `Then snapshot the full change, untracked files included: ` +
  `\`mkdir -p ${runDir}/diff && git -C ${repoPath} add -A -N && git -C ${repoPath} diff > ${runDir}/diff/${path}\`. ` +
  `Plain \`git diff\` would write an empty patch here; check the file is non-empty before you finish.`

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

/* One timeline.jsonl line per completed stage. Everything but `at` is known
 * here, so it is built in JS and only the timestamp comes from the shell - the
 * script itself may not read the clock (the runtime makes it throw, so a
 * relaunch can replay it). `ok` is the stage's own boolean verdict where it
 * has one (gate and verify `passed`, judge `pass`). Older lines carry only
 * stage and at, and every field added here is optional to a reader. */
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

/* record() asked the SAME agent that already answered a schema-forced question
 * to also, as a trailing instruction, recall and retype that answer into a Bash
 * heredoc - competing with whatever the agent already treated as "done", and
 * losing that competition on every review lens and both verify attempts in a
 * real run. persist() removes the competition: the orchestrator already holds
 * `value` in memory, so it builds the complete, already-filled-in shell command
 * itself and hands a fresh, single-purpose agent nothing to do but run it - no
 * transcription, no recall, nothing to deprioritize. Never allowed to fail the
 * run: the real result already lives in `trace` regardless of whether this
 * write lands; only the on-disk audit copy is at risk, so this only logs and
 * returns false on any failure. */
async function persist(path, stage, value, phaseName, nodeMeta) {
  if (value == null) return false
  const dest = `${runDir}/${path}`
  /* nodes.jsonl is a table of contents, not a data dump: identity and
   * relationship facts only (id/type/model/effort/parentIds/...) - never the
   * artifact body, which stays exactly where it already lives, at `path`.
   * Absent when a call site passes no nodeMeta, so this stays fully additive. */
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
    /* shipit-recorder carries only Bash and skips CLAUDE.md: persist runs
     * after nearly every stage, and each call otherwise re-pays the full tool
     * list and project instructions to run one prepared command. */
    const ack = await agent(cmd, { agentType: AT('shipit-recorder'), model: 'haiku', effort: 'low', label: `persist:${stage}`, phase: phaseName })
    const ok = typeof ack === 'string' && ack.includes('PERSISTED')
    if (!ok) log(`⚠️ persist could not confirm ${path} written (stage ${stage}) - archive will show it missing`)
    return ok
  } catch (e) {
    log(`⚠️ persist threw for ${path} (stage ${stage}): ${e?.message ?? e}`)
    return false
  }
}

/* ------------------------------------------------------------------ *
 * Stages
 * ------------------------------------------------------------------ */
let gateSeq = 0
/* Hoisted so gate() - defined here, outside runPipeline() - can close over it;
 * the Setup stage assigns it (never re-declares it) once the run body starts. */
let setup = null
/* Hoisted for the same reason: finish() - also outside runPipeline() - reports
 * which stages actually hydrated from cache, for the manifest's resumed_from. */
const hydratedStages = []
async function gate(label, phaseName, target = label) {
  const n = String(++gateSeq).padStart(2, '0')
  const logPath = `${runDir}/gates/${n}-${label}.log`
  /* Setup discovered a compile-only command covering every source set gate_command
   * itself might skip (a common Gradle pattern keeps integrationTest out of `check`
   * for fast local iteration). Running it here, on every gate call, is what turns a
   * lint/compile break in that source set into a same-attempt failure instead of one
   * that only surfaces at a slower or later check this run never performs. */
  const compileScope = setup?.compile_scope_command
  /* Printed directly, not redirected into the log - it's one line, not build
   * output, and a resumed run needs to read it off the agent's own turn. This
   * is the trust boundary hydrate() checks: the latest gate's fingerprint has
   * to equal the current tree's for any mutating stage's cache to be trusted. */
  const fingerprintLine = `    git -C ${repoPath} add -A -N && git -C ${repoPath} diff | shasum -a 256 | cut -d' ' -f1\n`
  const runBlock = compileScope
    ? `    mkdir -p ${runDir}/gates\n` +
      `    (${compileScope}) > ${logPath} 2>&1; c1=$?; echo "compile-scope exit=$c1"\n` +
      `    if [ "$c1" -eq 0 ]; then ${gateCommand} >> ${logPath} 2>&1; echo "gate exit=$?"; fi\n` +
      fingerprintLine
    : `    mkdir -p ${runDir}/gates && ${gateCommand} > ${logPath} 2>&1; echo "exit=$?"\n` +
      fingerprintLine
  const g = await agent(
    CONTEXT +
    xml('instruction',
      /* This stage exists to turn a build into a small structured verdict. Teeing
       * defeats that: a real `check` run is tens of thousands of tokens, and every one
       * of this agent's remaining turns would then re-read all of them to answer a
       * question the exit code already answered. The log on disk is the evidence. */
      announce(`gate-${label}`) +
      `Run exactly this in ${repoPath}, once, creating the gates directory first - do not tee any of it ` +
      `and do not run any part of it bare:\n\n${runBlock}\n` +
      (compileScope
        ? `Set \`passed\` from both exit codes being zero - if compile-scope's own exit is non-zero, ` +
          `gate_command never ran and passed is false regardless. If compile-scope failed, that is the ` +
          `only failure to report: a compile break there is the same break gate_command would eventually ` +
          `hit, and you have already proven it. Otherwise read the log for gate_command's own failures. `
        : `Set \`passed\` from that exit code being zero. `) +
      `If everything is zero you are done - do not read the log to confirm a pass. If not, find the ` +
      `failures by searching the log rather than reading it whole: grep for the tool's own failure ` +
      `markers, then read only the surrounding lines you need. Report every distinct failure, quoting ` +
      `the tool's own message, and mark any that predate this change as pre_existing.\n\n` +
      `The last line the block above printed is a hash, not log output - copy it verbatim into ` +
      `tree_fingerprint. If it produced nothing, leave tree_fingerprint empty.`),
    { agentType: AT('shipit-gate'), model: 'haiku', effort: 'low', schema: GATE, label: `gate:${label}`, phase: phaseName },
  )
  const nodeMeta = { type: 'gate', model: 'haiku', effort: 'low', agentType: 'shipit-gate', target, parentIds: [target] }
  const result = keep(`gate-${label}`, g ?? {
    passed: false, command: gateCommand, log_path: logPath, total_failures: 1,
    failures: [{ what: 'gate agent returned no result', message: 'subagent died or was skipped - treat as a failed gate, never as a pass', pre_existing: false }],
  }, nodeMeta)
  await persist(`gates/${n}-${label}.json`, `gate-${label}`, result, phaseName, nodeMeta)
  return result
}

/* Bounded attempt loop shared by Implement and Fix. Escalates the final
 * attempt to the strong model (opus unless the caller passed strongModel),
 * and exits early when two rounds produce byte-identical gate failures - the
 * signal that the loop is spinning, not converging. */
async function gatedLoop({ label, phaseName, max, agentType, schema, build, artifact, nodeMeta }) {
  let result = null, lastGate = null, prevKey = null
  for (let n = 1; n <= max; n++) {
    const finalTry = n === max && max > 1
    if (finalTry) log(`${label}: final attempt - escalating to ${strongModel}`)
    const model = finalTry ? strongModel : 'sonnet'
    result = await agent(build(n, lastGate), {
      agentType: AT(agentType), schema, effort: 'xhigh',
      model,
      label: `${label}-a${n}`, phase: phaseName,
    })
    const meta = { model, effort: 'xhigh', agentType, ...(nodeMeta ? nodeMeta(n) : {}) }
    keep(`${label}-a${n}`, result, meta)
    /* persist and gate are independent - the gate re-runs the real build,
     * persist just archives the JSON already in hand - so run them
     * concurrently instead of adding persist's wall clock on top of gate's. */
    const [, g] = await Promise.all([
      persist(artifact(n), `${label}-a${n}`, result, phaseName, meta),
      gate(`${label}-a${n}`, phaseName),
    ])
    lastGate = g
    if (lastGate.passed) return { result, gate: lastGate, attempts: n }
    const key = (lastGate.failures ?? []).map(f => stallKey(f.file, f.what)).sort().join('~')
    if (key && key === prevKey) {
      log(`${label}: two consecutive rounds with identical failures - stopping instead of looping`)
      return { result, gate: lastGate, attempts: n, stalled: true }
    }
    prevKey = key
  }
  return { result, gate: lastGate, attempts: max }
}

const LENSES = [
  {
    key: 'standards',
    skill: standardsSkill,
    focus: 'Conventions, layer boundaries, framework idioms, and language-level choices for THIS repo. ' +
      'Where a standards skill is loaded, follow its routing table - it decides which standards apply to ' +
      'which changed file. Where none is, derive the conventions from the repo itself: read AGENTS.md / ' +
      'CLAUDE.md and the nearest existing file of the same kind, and review against those. Never review ' +
      'against conventions from another language or framework.',
  },
  {
    key: 'criteria',
    skill: null,
    focus: 'Acceptance-criteria conformance ONLY. For each criterion, and each must-not-change invariant, ' +
      'find the code that satisfies it and quote the line, or report that nothing does. Ignore style, ' +
      'naming, and structure entirely - other lenses own those. An unmet criterion is always a blocker.',
  },
  {
    key: 'correctness',
    skill: null,
    focus: 'Behavior under inputs nobody tested: null, empty, absent, duplicate, concurrent, oversized, ' +
      'malformed. Error paths, resource leaks, off-by-one, swallowed exceptions, and every caller of a ' +
      'signature this diff changed. Ignore style and architecture.\n\n' +
      'Two checks belong to you specifically, because the acceptance criteria cannot express them and so ' +
      'nothing else in the pipeline looks:\n' +
      '1. EXHAUSTIVENESS. Where new logic branches on an enum, a sealed type, or a fixed set of kinds, ' +
      'walk every member - not the ones the tests happen to name. A member that reaches a branch written ' +
      'for a different member is a live crash, and it will not show up as a failing test, because the ' +
      'test list was written by the same reasoning that missed the case.\n' +
      '2. DUPLICATED LOGIC. Before accepting a computation as correct, grep for the same computation ' +
      'elsewhere in the repo. Two implementations of one rule means one of them is already wrong or will ' +
      'drift; report it with both locations, and say which one handles more cases.',
  },
]
const SECURITY_LENS = {
  key: 'security',
  skill: 'security-review',
  focus: 'Injection, authn/authz gaps, secret handling, unsafe deserialization, and data exposure in logs or errors.',
}
const SECURITY_SIGNALS = /auth|token|secret|password|credential|crypt|jwt|cors|sql|principal|role|permission|sanitiz|escape|upload|deserial/i

/* `cycle` is in the filename because the re-review after a fix runs the same
 * lenses again. Without it the second round overwrote the first, and the first
 * run lost the standards and correctness findings that drove its only fix. */
async function reviewLens(lens, plan, phaseName, cycle = 0, parentId = 'deslop-tests') {
  const id = `review-${lens.key}-c${cycle}`
  const r = await agent(
    xml('acceptance_criteria', bullets(plan.acceptance_criteria)) +
    xml('must_not_change', bullets(plan.must_not_change)) +
    xml('seams_this_change_touches', bullets(plan.seams)) +
    CONTEXT +
    xml('your_lens', `${lens.key}\n\n${lens.focus}`) +
    (lens.skill ? xml('load_first', `Load the \`${lens.skill}\` skill and apply its rules. Cite it in each finding it supports.`) : '') +
    xml('instruction',
      /* Three lenses each re-deriving the same diff is three copies of the same
       * read, and re-deriving it costs several turns before the review starts.
       * The snapshot already on disk is the same bytes for one Read. */
      announce(id) +
      `The change is already snapshotted as a patch at ${runDir}/diff/. Read the newest patch there first ` +
      `to get the whole change in one step - do not re-derive it file by file. Then open only the files ` +
      `you need to settle a specific finding, and review through your lens and no other. ` +
      `Quote the line each finding is about, taken from the code you read. ` +
      `Report every finding you can support - do not filter, rank, or suppress. A later stage does that, ` +
      `and it can only weigh findings you actually wrote down. Use severity \`unknown\` when you have ` +
      `grounds for suspicion but cannot settle it from what you can see.`),
    { agentType: AT('shipit-reviewer'), model: 'sonnet', effort: 'high', schema: REVIEW, label: `review:${lens.key}`, phase: phaseName },
  )
  const meta = {
    type: 'review', model: 'sonnet', effort: 'high', agentType: 'shipit-reviewer', cycle,
    groupId: `review-c${cycle}`, parentIds: [parentId],
  }
  const result = keep(id, r ?? { lens: lens.key, findings: [], coverage_notes: 'LENS DID NOT RUN - subagent returned no result. This lens is uncovered.' }, meta)
  await persist(`05-review.c${cycle}.${lens.key}.json`, id, result, phaseName, meta)
  return result
}

/* Written for the human who has to approve this, who wants to know what changed,
 * what proves it, and what is still wrong - in that order, on one screen. The
 * acceptance criteria, the per-criterion evidence, the judge's reasoning and the
 * full deslop ledger are all in the run trace; repeating them here just buries
 * the one section a reviewer must not skip, which is Known gaps. */
function prBody(plan, impl, deslop, judge, verify, gateResult, testDeslop, verifyFixConcerns) {
  const verdicts = verify.verdicts ?? []
  const unproven = verdicts.filter(v => v.verdict !== 'proven')
  const gaps = judge.deferred ?? []
  const cuts = (deslop?.removed?.length ?? 0) + (testDeslop?.removed?.length ?? 0)
  const s = judge.scores ?? {}

  return [
    clip(rel(plan.pr_summary || plan.summary), 400),
    '',
    '## What proves it',
    `- \`${gateCommand}\` — ${gateResult.passed ? '**green**' : '**RED**'}`,
    `- ${verdicts.length - unproven.length}/${verdicts.length} acceptance criteria proven against the running service` +
      `${verify.doctor_ok === false ? ' — ⚠️ doctor check FAILED' : ''}`,
    ...(unproven.length ? [`- ⚠️ not proven: ${unproven.map(v => clip(rel(v.criterion), 90)).join('; ')}`] : []),
    ...(cuts ? [`- cleanup passes removed ${cuts} item${cuts === 1 ? '' : 's'} before review`] : []),
    `- judge scores — criteria ${s.criteria_met ?? '?'} · correctness ${s.correctness ?? '?'}` +
      ` · fit ${s.fits_codebase ?? '?'} · simplicity ${s.simplicity ?? '?'} · tests ${s.test_value ?? '?'}`,
    '',
    /* A verify-fix edits code after the judge already passed the diff, and
     * nothing downstream re-judges that edit the way the panel did the rest -
     * this is the one place that gap becomes visible to a human, rather than
     * this PR reading identically to one the full panel actually cleared. */
    ...((verifyFixConcerns ?? []).length ? [
      '## ⚠️ A late fix was not re-judged',
      '',
      `Fixing a refuted acceptance criterion edited code after the judge already passed. The criteria and ` +
      `correctness lenses re-checked that specific edit and found:`,
      '',
      capped(verifyFixConcerns, 5, f => `- \`${rel(f.file)}\`${f.line ? `:${f.line}` : ''} — ${clip(rel(f.what), 160)}`),
      '',
    ] : []),
    /* The section that earns the PR body its place. Everything else a reviewer
     * could re-derive from the diff; this is knowledge only the run has. */
    `## Known gaps${gaps.length ? '' : ' — none'}`,
    ...(gaps.length ? [
      'Raised in review, deliberately not fixed here. Each needs a human call, not a bigger diff.',
      '',
      capped(gaps, 6, g => `- ${clip(rel(g.what), 180)}${g.why ? `  \n  *why deferred:* ${clip(rel(g.why), 110)}` : ''}`),
    ] : []),
    '',
    ...(plan.decisions?.length ? [
      '<details><summary>Decisions taken without asking</summary>', '',
      capped(plan.decisions, 5, d => `- ${clip(rel(d.decision), 120)} — ${clip(rel(d.why), 90)}`),
      '', '</details>', '',
    ] : []),
    ...(impl.deviations?.length ? [
      '<details><summary>Deviations from the plan</summary>', '',
      capped(impl.deviations, 5, d => `- ${clip(rel(d), 140)}`),
      '', '</details>', '',
    ] : []),
    `---\n🚀 shipit run \`${runId}\``,
  ].join('\n')
}

/* Every number in the manifest is computed here, from the values the stages
 * actually returned. The first run let the archive agent tally them instead and
 * it reported `security: findings 0` for a lens that had filed two - including
 * the authorization gap. An agent asked to summarize will summarize; the only
 * fix is to leave it nothing to summarize. */
function tally(extra) {
  const e = extra ?? {}
  const findings = (e.reviews ?? []).flatMap(r => r.findings ?? [])
  const sev = k => findings.filter(f => f.severity === k).length
  /* A lens can appear more than once: a recheck round re-runs it. Sum, do not
   * overwrite - the second round's two findings do not erase the first's five. */
  const byLens = {}
  for (const r of e.reviews ?? []) byLens[r.lens] = (byLens[r.lens] ?? 0) + (r.findings ?? []).length
  return {
    lenses_run: Object.keys(byLens),
    findings_total: findings.length,
    findings_by_severity: { blocker: sev('blocker'), major: sev('major'), minor: sev('minor'), unknown: sev('unknown') },
    findings_by_lens: byLens,
    must_fix: (e.judge?.must_fix ?? []).length,
    deferred: (e.judge?.deferred ?? []).length,
    dropped: (e.judge?.dropped ?? []).length,
    fix_cycles: (e.fixes ?? []).length,
    slop_removed: (e.deslop?.removed ?? []).length,
    tests_removed: e.testDeslop?.tests_removed ?? 0,
    tasks_implemented: (e.impl?.tasks ?? []).length,
    criteria_total: (e.plan?.acceptance_criteria ?? []).length,
    criteria_proven: (e.verify?.verdicts ?? []).filter(v => v.verdict === 'proven').length,
  }
}

/* Every status a run can stop with that has NOT already opened a PR and is
 * not itself the intentional "stop early, on purpose" outcomes - those two
 * (stopped_early, needs_input) are successful stops with nothing to rescue:
 * the run dir is the checkpoint, and needs_input halts before any code
 * exists. baseline_red and invalid_args precede any change entirely.
 * needs_review is deliberately absent: this run's only source for it already
 * has an open pr_url, so landWorkIfAny's own pr_url guard makes it a no-op
 * there anyway - omitted rather than implying a generality that isn't true. */
const LANDABLE_STATUSES = new Set(['blocked', 'pr_failed', 'crashed', 'budget_exhausted'])

function wipBody(status, extra) {
  const e = extra ?? {}
  const gaps = (e.judge?.must_fix ?? []).slice(0, MUST_FIX_CAP)
  return [
    `This run stopped before opening a pull request (status: \`${status}\`).`,
    '',
    `**Why:** ${clip(rel(e.reason || '(no reason recorded)'), 400)}`,
    '',
    ...(gaps.length ? [
      '**Outstanding must-fix items the judge raised:**', '',
      ...gaps.map(m => `- ${clip(rel(m.change), 140)}`), '',
    ] : []),
    `Opened as a draft so the work is not discarded. Full trace: \`${runId}\`.`,
    '',
    `---\n🚀 shipit run \`${runId}\` (unfinished)`,
  ].join('\n')
}

/* 12 of the pipeline's exits used to fire with a green gate and real code in
 * the working tree, then discard all of it: a `blocked` return meant "this
 * never happened" even when the change scored 0.9+ on every judge dimension
 * and proved every acceptance criterion but one. This is the fix - always
 * try to land whatever exists, as a draft PR, before the run's state is lost
 * to whatever process invoked it next. */
async function landWorkIfAny(status, extra) {
  if (!LANDABLE_STATUSES.has(status) || extra?.pr?.pr_url) return null
  const wip = await agent(
    CONTEXT +
    xml('instruction',
      `This run is stopping without an open pull request. Check both: \`git -C ${repoPath} status --porcelain\` ` +
      `for uncommitted changes, and \`git -C ${repoPath} log ${baseBranch}..HEAD --oneline\` for commits ` +
      `already made on top of the base branch. If both are empty, report landed:false and stop - there is ` +
      `nothing to preserve.\n\n` +
      `Otherwise commit anything uncommitted, push the current state to a new branch \`shipit/wip/${runId}\`, ` +
      `and open a DRAFT pull request against ${baseBranch}. Write the body below to a file and pass it with ` +
      `\`--body-file\` exactly as given.\n\n` +
      xml('wip_body_verbatim', wipBody(status, extra))),
    { agentType: AT('shipit-pr'), model: 'haiku', effort: 'low', schema: WIP, label: 'land-wip', phase: 'Archive' },
  )
  if (wip?.landed) log(`stopped work landed as a draft: ${wip.pr_url ?? wip.branch}`)
  return wip
}

/* Attempt and gate counts, from the labels of what actually ran - a hydrated
 * stage counts too, since it ran in an earlier invocation of this run. The
 * difference between an attempt count and its task count is the retries. */
function attemptCounts() {
  const n = re => trace.filter(t => re.test(t.stage)).length
  const gates = trace.filter(t => t.stage.startsWith('gate-'))
  return {
    gate_runs: gates.length,
    gates_failed: gates.filter(g => g.value?.passed === false).length,
    implement_attempts: n(/^implement-.+-a\d+$/),
    fix_attempts: n(/^fix-.+-a\d+$/),
    verify_attempts: n(/^verify-a\d+$/),
  }
}

/* One flat record per stage that declared its identity, in run order - the
 * same facts nodes.jsonl carries, rolled into the manifest so a reader of one
 * file can see which model and effort every stage ran on and whether it
 * passed. Token and cost figures are not here: the script has no per-agent
 * usage to read, and the honest source for them is Claude Code's own
 * OpenTelemetry events (see README, Observability). */
function stageRecords() {
  return trace.filter(t => t.meta).map(t => {
    const ok = outcomeOf(t.value)
    return {
      stage: t.stage,
      type: t.meta.type ?? null,
      model: t.meta.model ?? null,
      effort: t.meta.effort ?? null,
      agent_type: t.meta.agentType ?? null,
      ...(t.meta.taskId ? { task_id: t.meta.taskId } : {}),
      ...(t.meta.cycle != null ? { cycle: t.meta.cycle } : {}),
      ...(ok === undefined ? {} : { ok }),
    }
  })
}

async function finish(status, extra) {
  phase('Archive')
  const wip = await landWorkIfAny(status, extra)
  const rollup = {
    schema_version: 1,
    status, run_id: runId, task, repo: repoPath, base_sha: baseSha,
    gate_command: gateCommand, stages: trace.map(t => t.stage),
    counts: { ...tally(extra), ...attemptCounts() },
    /* Supplied by the caller: the script may not read the clock itself. */
    started_at: startedAt,
    strong_model: strongModel,
    budget_total: budget.total || null,
    stage_records: stageRecords(),
    resumed_from: resume ? runDir : null,
    hydrated_stages: hydratedStages,
    /* budget.spent() is a shared, turn-wide counter, not attributable to any one
     * agent() call - wrong to split per stage while locate/review run concurrently
     * under parallel(), their deltas would multi-count each other's tokens. This is
     * the one honest number obtainable here: the whole run's own consumption within
     * its invoking turn, assuming (as today's actual usage is) one Workflow() call
     * per pipeline run. */
    tokens_total: budget.spent() - tokensAtStart,
    ...extra,
    ...(wip ? { wip } : {}),
  }
  /* Derived from what actually ran, so the check is exact rather than a glob the
   * agent has to interpret. This is what catches a stage that reported a result
   * but never archived it - the failure the first run had and did not notice. */
  const expected = trace
    .map(t => t.stage)
    .filter(s => !s.startsWith('gate-'))
    .map(s => s.replace(/[^A-Za-z0-9.-]/g, '-'))

  /* manifest.json goes through persist(), not the archive agent's own retyping -
   * the exact fix persist() already applies to every other stage. Run 1's
   * archive.json didn't match the ARCHIVE schema at all because the old
   * record()-based archive asked one agent to both compute a summary AND
   * transcribe it faithfully, and it did neither reliably. The archive agent
   * below now only does what an LLM is actually needed for: listing a
   * directory and diffing it against a list, never retyping a number. */
  const archiveMeta = { type: 'archive', model: 'haiku', effort: 'low', parentIds: trace.length ? [trace[trace.length - 1].stage] : [] }
  await persist('manifest.json', 'manifest', rollup, 'Archive', archiveMeta)

  const alias = prAlias(extra?.pr?.pr_url ?? wip?.pr_url)
  const arch = await agent(
    xml('stages_that_ran', bullets(expected)) +
    CONTEXT +
    xml('instruction',
      announce('archive') +
      `manifest.json is already written and correct - your job is bookkeeping on top of it, not analysis.\n\n` +
      `1. List ${runDir} recursively. Report every file you find in artifacts_found. Then, for each stage in ` +
      `stages_that_ran, check that a matching \`*.json\` artifact exists and put the stage name in ` +
      `missing_artifacts if it does not. Report what the filesystem says. If a stage has no file, that is ` +
      `the finding - never explain it away, never mark it present "from the manifest".\n\n` +
      (alias
        ? `2. Create a stable alias: \`mkdir -p ${runDir}/../by-pr\` then symlink ` +
          `${runDir}/../by-pr/${alias} to ${runDir} exactly - that name is already derived from the PR url, ` +
          `do not recompute it. Symlink - never rename ${runDir}, because its path is recorded inside the logs already.`
        : `2. There is no PR for this run, so create no alias.`) +
      `\n\nCount nothing, total nothing, summarize nothing - manifest_path is always \`${runDir}/manifest.json\` ` +
      `and every number a reader needs is already in it.`) +
    record('archive.json', 'archive'),
    { model: 'haiku', effort: 'low', schema: ARCHIVE, label: 'archive', phase: 'Archive' },
  )
  const archive = arch ?? { manifest_path: `${runDir}/manifest.json`, missing_artifacts: ['archive agent returned no result'] }
  archive.manifest_path = `${runDir}/manifest.json`
  if (archive.missing_artifacts?.length) {
    log(`⚠️ ${archive.missing_artifacts.length} stage(s) left no artifact: ${archive.missing_artifacts.join(', ')}`)
  }
  return { status, runId, runDir, archive, counts: rollup.counts, ...extra, ...(wip ? { wip } : {}) }
}

/* Everything from here to the end of the file is one sequential run, wrapped
 * so a thrown error - an unsatisfiable schema, a harness fault, the budget
 * ceiling agent() enforces once budget.spent() reaches budget.total - still
 * reaches finish() instead of losing every prior stage's trace. Before this,
 * a throw anywhere skipped finish() entirely: no manifest, no archive, no
 * missing_artifacts report - exactly what happened to the run that was
 * re-invoked mid-flight and left no rollup at all. */
async function runPipeline() {

/* ------------------------------------------------------------------ *
 * Resume - hydrate prior artifacts from runDir. The script has no
 * filesystem access, so this is one Bash call that cats every artifact
 * between markers and computes the tree's current fingerprint, then
 * replies with that output verbatim - a transcription task, not a recall
 * task, the same principle that justifies persist() over the old record().
 * JS parses the reply deterministically; no LLM is asked to recall or
 * reformat JSON content.
 * ------------------------------------------------------------------ */
function parseHydrate(text) {
  const files = {}
  const re = /===SHIPIT_ARTIFACT:(.+?)===\n([\s\S]*?)(?=\n===SHIPIT_ARTIFACT:|\n===SHIPIT_CURRENT_FINGERPRINT===|$)/g
  for (const m of String(text ?? '').matchAll(re)) {
    try { files[m[1].trim()] = JSON.parse(m[2]) } catch { /* corrupt or partial write - treated as missing */ }
  }
  const fp = /===SHIPIT_CURRENT_FINGERPRINT===\n(\S+)/.exec(text ?? '')
  return { files, currentFingerprint: fp ? fp[1] : null }
}

let H = { files: {}, currentFingerprint: null }
if (resume) {
  const raw = await agent(
    CONTEXT +
    xml('instruction',
      `Run exactly this in one Bash call - it discovers and dumps this run's prior artifacts verbatim, then ` +
      `computes the current tree's fingerprint:\n\n` +
      `    cd ${runDir}\n` +
      `    { find . -maxdepth 1 -name '*.json'; find gates -maxdepth 1 -name '*.json' 2>/dev/null; } | LC_ALL=C sort | while read -r f; do\n` +
      `      printf '===SHIPIT_ARTIFACT:%s===\\n' "\${f#./}"; cat "$f"; echo\n` +
      `    done\n` +
      `    printf '===SHIPIT_CURRENT_FINGERPRINT===\\n'\n` +
      `    git -C ${repoPath} add -A -N && git -C ${repoPath} diff | shasum -a 256 | cut -d' ' -f1\n\n` +
      `Reply with exactly that output, character for character - no commentary, no code fences, no ` +
      `summarizing. This is a transcription task: copy what the shell printed, do not interpret it.`),
    { agentType: AT('shipit-recorder'), model: 'haiku', effort: 'low', label: 'hydrate', phase: 'Setup' },
  )
  H = parseHydrate(raw)
  keep('hydrate', { files_found: Object.keys(H.files).length, current_fingerprint: H.currentFingerprint })
}

/* The latest gate artifact's own fingerprint is the trust boundary: only if
 * it equals the tree's CURRENT fingerprint can a mutating stage's cache be
 * trusted at all - the direct fix for the run that was re-invoked mid-flight
 * and overwrote an earlier attempt's gate log with data from a tree that had
 * already moved past it. Setup/Locate/Plan predate any mutation, so they are
 * exempt from this check entirely (see readCache below). */
const gateEntries = Object.entries(H.files)
  .map(([k, v]) => { const m = /^gates\/(\d+)-/.exec(k); return m ? { n: parseInt(m[1], 10), path: k, value: v } : null })
  .filter(Boolean)
  .sort((x, y) => y.n - x.n)
const latestGate = gateEntries[0] ?? null
const treeMatches = Boolean(resume && latestGate?.value?.tree_fingerprint && latestGate.value.tree_fingerprint === H.currentFingerprint)
gateSeq = gateEntries.length ? Math.max(...gateEntries.map(g => g.n)) : 0
if (resume) {
  log(latestGate
    ? `resume: tree fingerprint ${treeMatches ? 'matches' : 'does NOT match'} the latest cached gate (${latestGate.path})`
    : 'resume: no prior gate found on disk - only setup/locate/plan can hydrate')
}

const forceLiveAt = fromStage ? stageIndex(fromStage) : Infinity
/* Setup/Locate/Plan hydrate independently, purely on the artifact's own
 * presence and --from's forced boundary - a missing locate axis does not
 * poison Plan's separately cached result, since Plan's artifact already
 * incorporates whatever locate gave it when it was first written. */
const readCache = (stage, path) => (resume && stageIndex(stage) < forceLiveAt) ? (H.files[path] ?? null) : null

/* Implement onward mutates the tree, so trust is all-or-nothing past the
 * first miss: liveFromHere starts false only when resuming onto a tree that
 * still matches the latest gate, and flips permanently true the moment a
 * stage can't be hydrated - it never flips back. A partial-trust model is
 * exactly what let the corrupted run overwrite its own earlier evidence. */
let liveFromHere = !resume || !treeMatches
const readMutatingCache = (stage, path) => {
  if (liveFromHere) return null
  if (stageIndex(stage) >= forceLiveAt) { liveFromHere = true; return null }
  const v = H.files[path]
  if (v == null) { liveFromHere = true; return null }
  return v
}

/* ------------------------------------------------------------------ *
 * 0. Setup - run dir, baseline gate, size routing
 * ------------------------------------------------------------------ */
phase('Setup')
const SETUP_META = { type: 'setup', model: 'haiku', effort: 'low', parentIds: [] }
const cachedSetup = readCache('setup', '00-setup.json')
if (cachedSetup) {
  log('resume: setup hydrated from cache - skipping the baseline gate')
  hydratedStages.push('setup')
  setup = keep('setup', cachedSetup, SETUP_META)
} else {
setup = keep('setup', await agent(
  TASK + CONTEXT +
  xml('instruction',
    announce('setup') +
    `Do three things, in order.\n\n` +
    `1. Create the run directory tree: ${runDir}/{gates,diff,verify,logs}.\n\n` +
    /* Redirect, never tee: the baseline build is the single largest block of text in
     * the run and teeing it would put all of it in this conversation, where every
     * later turn pays to re-read it. The exit code is the answer; the log is evidence. */
    `2. Establish the baseline. Run \`${gateCommand}\` in ${repoPath} on the UNMODIFIED tree, redirecting ` +
    `output to ${runDir}/gates/00-baseline.log. Report whether it passed from the exit code. This decides ` +
    `whether any later failure can be attributed to the change at all, so do not skip it or substitute a ` +
    `faster command.\n\n` +
    `3. Classify the task's size. \`trivial\` means a single-file change with no new observable behavior ` +
    `and no seam - a typo, a constant, a log line, a one-line guard. Everything else is \`standard\`. ` +
    `When you are not certain, answer \`standard\`: under-planning a real change is far more expensive ` +
    `than over-planning a small one. Give your reason either way.\n\n` +
    `4. Determine a compile-scope command: one cheap command that compiles every source set or module this ` +
    `repo defines - production code, unit tests, integration tests, contract tests, whatever exists - ` +
    `without running any tests, linters, or other slow work. This matters because gate_command above may ` +
    `deliberately skip a slower source set (a common Gradle pattern keeps \`integrationTest\` out of \`check\` ` +
    `for fast local iteration); a compile-only command that covers what gate_command does not is what lets ` +
    `every later gate catch a compile or lint break in that source set within seconds, instead of only at ` +
    `whatever slower or later check this run never performs. For Gradle, list every \`compile*Java\`/` +
    `\`compile*Kotlin\` task across all source sets (\`./gradlew tasks --all -q | grep -oE 'compile[A-Za-z0-9]*` +
    `(Java|Kotlin)'\`) and join them into one invocation; for Maven, \`mvn -q -o compile test-compile\` usually ` +
    `covers it. Confirm the command you pick actually runs cleanly before reporting it. If you cannot ` +
    `determine one confidently for this repo's build tool, leave compile_scope_command empty - every later ` +
    `gate will just run gate_command alone, as before.\n\n` +
    `Also note in repo_notes anything from AGENTS.md or CLAUDE.md that later stages must respect.`),
  { model: 'haiku', effort: 'low', schema: SETUP, label: 'setup', phase: 'Setup' },
), SETUP_META)
}

if (isDead(setup)) return await finish('blocked', { reason: 'setup stage returned no result' })
if (!cachedSetup) await persist('00-setup.json', 'setup', setup, 'Setup', SETUP_META)
if (!setup.baseline_passed) {
  log('baseline gate is red before any change - stopping')
  return await finish('baseline_red', { reason: 'the repository did not pass its own gate before the run; nothing was changed', setup })
}
const trivial = setup.size === 'trivial'
log(`size: ${setup.size} (${setup.size_reason})`)
if (stopAfter === 'setup') return await finish('stopped_early', { stage: 'setup', setup })

/* ------------------------------------------------------------------ *
 * 1. Locate - parallel read-only sweeps, skipped for trivial tasks
 * ------------------------------------------------------------------ */
const AXES = [
  { key: 'symbols', brief: 'Types, methods, fields, and annotations named or implied by the task. Search identifiers and their usages.' },
  { key: 'surface', brief: 'The externally reachable surface: routes, CLI commands, message handlers, scheduled jobs, config keys, migrations.' },
  { key: 'tests', brief: 'Existing tests, fixtures, and test base classes covering this area - including the ones that will break.' },
]
let located = []
let locatedKeys = []
if (!trivial) {
  phase('Locate')
  located = (await parallel(AXES.map((axis, i) => async () => {
    const meta = { type: 'locate', model: 'haiku', effort: 'low', agentType: 'shipit-locator', groupId: 'locate', parentIds: ['setup'] }
    /* Each axis hydrates independently - a missing 'symbols' cache does not
     * force 'tests' to re-run, since the planner reads whatever axes exist. */
    const cached = readCache('locate', `01-locate.${axis.key}.json`)
    if (cached) {
      log(`resume: locate:${axis.key} hydrated from cache`)
      hydratedStages.push(`locate:${axis.key}`)
      keep(`locate-${axis.key}`, cached, meta)
      locatedKeys.push(axis.key)
      return cached
    }
    const r = await agent(
      TASK + CONTEXT +
      xml('your_axis', `${axis.key}\n\n${axis.brief}`) +
      xml('instruction',
        announce(`locate-${axis.key}`) +
        `Sweep ${repoPath} along your axis only and list the files a planner will need. ` +
        `Confirm every path exists before listing it, and give a one-clause \`why\` naming the symbol, route, ` +
        `table, or annotation you matched. If your axis has no matches, return an empty list and say why in gaps.`),
      { agentType: AT('shipit-locator'), model: 'haiku', effort: 'low', schema: LOCATE, label: `locate:${axis.key}`, phase: 'Locate' },
    )
    /* A dead locator used to just vanish from locatedKeys - the loop below only
     * warns when EVERY axis fails, so one axis dying silently was invisible in
     * both the log and the trace. Stub-and-persist mirrors gate()'s and
     * reviewLens()'s existing null handling: the dashboard's gap texture needs
     * a node to render as failed, not an absence. */
    const result = r ?? { axis: axis.key, files: [], entrypoints: [], tests: [], gaps: ['locator returned no result - this axis is uncovered'] }
    keep(`locate-${axis.key}`, result, meta)
    await persist(`01-locate.${axis.key}.json`, `locate-${axis.key}`, result, 'Locate', meta)
    locatedKeys.push(axis.key)
    if (!r) log(`locate:${axis.key} returned no result - this axis is uncovered`)
    return result
  })))
  keep('locate', located.map(l => l.axis))
  /* `located` now always has one entry per axis (failures stub in, never
   * vanish) - the meaningful signal is whether ANY of them actually found
   * something, not whether the array is non-empty. */
  if (!located.some(l => (l.files ?? []).length)) log('all locators returned nothing - the planner will search unaided')
}
if (stopAfter === 'locate') return await finish('stopped_early', { stage: 'locate', setup, located })

/* ------------------------------------------------------------------ *
 * 2. Plan - the highest-propagation stage, so the strongest model
 * ------------------------------------------------------------------ */
/* Two modes. Without a plan file, the planner writes the plan - the
 * highest-propagation stage in the run, so the strongest model. With one, the
 * thinking is already done: the stage becomes the pre-flight conflict scan
 * superpowers:subagent-driven-development runs before dispatching Task 1, and
 * sonnet is enough. Either way the output is one schema, so everything
 * downstream is identical and the artifact is comparable across runs. */
const TASK_SHAPE =
  `Break the work into ordered tasks. A task is the smallest unit that carries its own test cycle and ` +
  `is worth a fresh reviewer's gate - split only where a reviewer could reject one task while approving ` +
  `its neighbour, and fold setup, config, and docs into the task whose deliverable needs them. Merge ` +
  `several small same-shape edits (the same one-line change across files) into ONE task; each task costs ` +
  `a full agent and a full gate run.\n\n` +
  `Each task is implemented by a different agent that sees only that task. So \`produces\` must name the ` +
  `exact signatures, types, and constants later tasks depend on, and \`consumes\` must name what it needs ` +
  `from earlier ones. An interface you leave out is one an agent has to guess.\n\n` +
  `\`verification\` is the command or assertion that proves that task alone - it is run before the next ` +
  `task starts, so a red gate names the task that broke it.`

phase('Plan')
const PLAN_META = {
  type: 'plan', model: (planPath || trivial) ? 'sonnet' : strongModel, effort: 'xhigh', agentType: 'shipit-planner',
  parentIds: locatedKeys.length ? locatedKeys.map(k => `locate-${k}`) : ['setup'],
}
const cachedPlan = readCache('plan', '02-plan.json')
const plan = cachedPlan ? keep('plan', cachedPlan, PLAN_META) : keep('plan', await agent(
  (planPath ? xml('existing_plan', `A plan already exists at ${planPath}. Read it in full, along with any spec it references.`) : '') +
  (located.length ? xml('locator_findings', j(located)) : '') +
  xml('repo_notes', setup.repo_notes || '(none recorded)') +
  TASK + CONTEXT +
  xml('instruction', announce('plan') + (planPath
    ? `The plan above was already written and approved. Do not redesign it.\n\n` +
      `Your job is the pre-flight scan: read it against the actual code and transcribe it into this ` +
      `schema, carrying exact values verbatim - signatures, magic strings, versions, test cases. ` +
      `A value you paraphrase is a value an implementer gets wrong.\n\n` +
      `While transcribing, look for conflicts: a step that contradicts another, a file or symbol the plan ` +
      `names that does not exist, an interface two tasks describe differently, a constraint the codebase ` +
      `already violates. Rule on each one yourself and record the ruling in decisions. Escalate to ` +
      `open_questions only where the plan is ambiguous in a way a user or calling service could observe - ` +
      `that halts the run and pages a human.\n\n` +
      `Derive acceptance_criteria and must_not_change from the plan and its spec even if they are not ` +
      `labelled as such; the rest of the pipeline judges against them and cannot read the plan file.\n\n` +
      TASK_SHAPE
    : `Decide what "done" means for this task, then how to get there in the smallest correct change.\n\n` +
      `Write acceptance_criteria that someone who did not write the code can check, each naming the ` +
      `command, request, or assertion that decides it. Include at least one must_not_change invariant - ` +
      `regressions are what this pipeline exists to catch, and an unstated invariant is not protected.\n\n` +
      `Name every seam the change creates and both of its sides. Resolve ordinary ambiguity yourself and ` +
      `record it in decisions. Reserve open_questions for a choice where two reasonable implementations ` +
      `would differ in a way a user or calling service could observe - anything there halts the run and ` +
      `pages a human.\n\n` +
      TASK_SHAPE + `\n\n` +
      `List in standards_skills the skills a reviewer will apply to this diff, so the implementer works ` +
      `to the same rules it will be judged by.`)),
  { agentType: AT('shipit-planner'), model: (planPath || trivial) ? 'sonnet' : strongModel, effort: 'xhigh', schema: PLAN, label: 'plan', phase: 'Plan' },
), PLAN_META)

if (cachedPlan) { log('resume: plan hydrated from cache'); hydratedStages.push('plan') }
if (isDead(plan)) return await finish('blocked', { reason: 'plan stage returned no result', setup })
if (!cachedPlan) await persist('02-plan.json', 'plan', plan, 'Plan', PLAN_META)
if (plan.open_questions && plan.open_questions.length) {
  log(`plan has ${plan.open_questions.length} blocking question(s) - stopping for human input`)
  return await finish('needs_input', { open_questions: plan.open_questions, plan })
}
/* The cheapest, highest-value stop: see the plan and acceptance criteria
 * before committing to implement/review/verify's wall-clock and cost. */
if (stopAfter === 'plan') return await finish('stopped_early', { stage: 'plan', setup, plan })

/* ------------------------------------------------------------------ *
 * 3. Implement
 * ------------------------------------------------------------------ */
/* One fresh agent per task, in order, gated after each.
 *
 * A single agent implementing a whole plan accumulates its own earlier work in
 * context and drifts; superpowers:subagent-driven-development exists because a
 * fresh implementer per task measurably beats that. This loop is that pattern,
 * driven by the script rather than by a model: the bounds are deterministic,
 * every task's report lands in the run directory, and a red gate names the task
 * that broke it instead of one 400-line diff.
 *
 * What is deliberately NOT copied from that skill: its per-task review and its
 * five model-driven fix rounds. This pipeline reviews the whole diff once,
 * through several lenses, with an opus judge - stronger per token than four
 * single-reviewer passes, and it catches the cross-task defects a per-task
 * reviewer structurally cannot see.
 */
phase('Implement')
if (overBudget()) return await finish('budget_exhausted', { reason: `stopping before Implement - ${budget.remaining()} tokens left of the ${budget.total} target`, plan })
const planTasks = (plan.tasks && plan.tasks.length)
  ? plan.tasks
  : [{ id: 't1', title: plan.summary, files: [], steps: [], verification: gateCommand, consumes: [], produces: [] }]
if (!plan.tasks || !plan.tasks.length) log('plan has no task breakdown - implementing as a single task')
else log(`implementing ${planTasks.length} task(s), one agent each`)

const implParts = []
const interfaces = []   // only what earlier tasks PRODUCED, never their history
const implAttemptsByTask = {}
let lastImplGate = null

/* Finds task `taskId`'s latest cached attempt and its paired gate, by the
 * exact filenames implement/gate already use - `03-implement.<id>.a<n>.json`
 * and `gates/<seq>-implement-<id>-a<n>.json`. Only a PASSED gate counts:
 * an incomplete or failed attempt is not a state worth resuming onto. */
function cachedGateFor(label) {
  const re = new RegExp(`^gates/\\d+-${label}\\.json$`)
  const path = Object.keys(H.files).find(k => re.test(k))
  return path ? H.files[path] : null
}

function latestCachedTask(taskId) {
  const implRe = new RegExp(`^03-implement\\.${taskId}\\.a(\\d+)\\.json$`)
  const attempts = Object.keys(H.files)
    .map(k => { const m = implRe.exec(k); return m ? { n: parseInt(m[1], 10), path: k } : null })
    .filter(Boolean)
    .sort((x, y) => y.n - x.n)
  if (!attempts.length) return null
  const latest = attempts[0]
  const gateRe = new RegExp(`^gates/\\d+-implement-${taskId}-a${latest.n}\\.json$`)
  const gatePath = Object.keys(H.files).find(k => gateRe.test(k))
  const gate = gatePath ? H.files[gatePath] : null
  if (!gate || !gate.passed) return null
  return { impl: H.files[latest.path], gate, attempt: latest.n }
}

/* Per-task, walking forward - stops (and goes live for good, via the shared
 * liveFromHere flag) at the first task with no complete cached record, or at
 * --from's forced boundary. Implement gets this granularity, unlike the
 * whole-unit checks later in the run, because it is both where the bulk of a
 * run's wall-clock lives and where the corrupted resume actually happened. */
let resumeUpToTaskIndex = 0
if (!liveFromHere) {
  for (const t of planTasks) {
    if (stageIndex('implement') >= forceLiveAt) break
    const cached = latestCachedTask(t.id)
    if (!cached) break
    implParts.push({ task: t.id, ...cached.impl })
    interfaces.push(...(cached.impl.interfaces_produced ?? []))
    implAttemptsByTask[t.id] = cached.attempt
    lastImplGate = cached.gate
    keep(`implement-${t.id}-a${cached.attempt}`, cached.impl)
    keep(`gate-implement-${t.id}-a${cached.attempt}`, cached.gate)
    resumeUpToTaskIndex++
  }
  if (resumeUpToTaskIndex > 0) {
    log(`resume: implement hydrated ${resumeUpToTaskIndex}/${planTasks.length} task(s) from cache`)
    hydratedStages.push(...planTasks.slice(0, resumeUpToTaskIndex).map(t => `implement:${t.id}`))
  }
  if (resumeUpToTaskIndex < planTasks.length) liveFromHere = true
}

for (const [i, t] of planTasks.entries()) {
  if (i < resumeUpToTaskIndex) continue
  const prevTask = i > 0 ? planTasks[i - 1] : null
  const run = await gatedLoop({
    label: `implement-${t.id}`, phaseName: 'Implement', max: MAX_IMPL_ATTEMPTS,
    agentType: 'shipit-implementer', schema: IMPLEMENT,
    artifact: n => `03-implement.${t.id}.a${n}.json`,
    nodeMeta: n => ({
      type: 'implement', taskId: t.id,
      parentIds: [n > 1
        ? `implement-${t.id}-a${n - 1}`
        : (prevTask ? `implement-${prevTask.id}-a${implAttemptsByTask[prevTask.id]}` : 'plan')],
    }),
    build: (n, prevGate) =>
      xml('your_task', j(t)) +
      xml('acceptance_criteria', bullets(plan.acceptance_criteria)) +
      xml('must_not_change', bullets(plan.must_not_change)) +
      (interfaces.length ? xml('interfaces_from_earlier_tasks',
        `Use these exactly as written - they already exist in the working tree.\n\n` + bullets(interfaces)) : '') +
      (plan.standards_skills && plan.standards_skills.length
        ? xml('load_first', `Load these skills and work to them; a reviewer will apply the same ones to your diff: ` +
            plan.standards_skills.join(', ')) : '') +
      (prevGate ? xml('previous_gate_failures',
        `Attempt ${n - 1} left the gate red. Fix these, and change nothing else.\n\n` +
        bullets(prevGate.failures) + `\n\nFull log: ${prevGate.log_path}`) : '') +
      CONTEXT +
      xml('instruction',
        announce(`implement-${t.id}-a${n}`) +
        `You are implementing task ${i + 1} of ${planTasks.length}: ${t.title}.` +
        (i > 0 ? ` Tasks 1-${i} are already done and committed to the working tree - read the code, do not redo it.` : '') +
        `\n\n` +
        (prevGate
          ? `Fix the gate failures above in the existing working tree. Do not restart the task and do not ` +
            `widen its scope. If a failure is pre-existing and unrelated, say so in deviations and leave it.`
          : `Work through your task's steps in order. The values in it are exact - copy signatures, ` +
            `strings, and test cases verbatim rather than inventing equivalents.\n\n` +
            `Write a failing test first wherever the change has observable behavior, then make it pass.`) +
        `\n\nStay inside this task. The other tasks have their own agents; work you do here that belongs ` +
        `to task ${i + 2} is work that gets reviewed against the wrong criteria.\n\n` +
        `Run \`${gateCommand}\` yourself before reporting, and set status from what it actually did. ` +
        `List in interfaces_produced every signature, type, and constant a later task will need - that ` +
        `list is the only thing the next agent learns from you. Record anything you changed that the task ` +
        `did not ask for, or asked for and you did not do, in deviations.`) +
      xml('then', snapshot(`${t.id}-a${n}.patch`)),
  })
  implAttemptsByTask[t.id] = run.attempts
  lastImplGate = run.gate

  if (isDead(run.result)) {
    return await finish('blocked', { reason: `task ${t.id} (${t.title}) returned no result`, plan, implParts, setup })
  }
  implParts.push({ task: t.id, ...run.result })
  if (run.result.status === 'blocked') {
    return await finish('blocked', {
      reason: `task ${t.id} (${t.title}) stopped: ${run.result.diff_summary}`,
      plan, implParts, gate: run.gate,
    })
  }
  if (!run.gate.passed) {
    return await finish('blocked', {
      reason: `gate red after task ${t.id} (${t.title}), ${run.attempts} attempt(s)${run.stalled ? ' - stalled, identical failures twice' : ''}`,
      plan, implParts, gate: run.gate,
    })
  }
  interfaces.push(...(run.result.interfaces_produced ?? []))
}

/* Collapse the per-task reports into the one shape the rest of the pipeline
 * reads. Reviewers see a whole diff, not a sequence of tasks. */
const impl = {
  status: implParts.every(p => p.status === 'success') ? 'success' : 'partial',
  changed_files: [...new Set(implParts.flatMap(p => p.changed_files ?? []))],
  diff_summary: implParts.map(p => `${p.task}: ${p.diff_summary}`).join('\n'),
  commit_message: plan.commit_subject || (implParts[0] && implParts[0].commit_message) || plan.summary,
  deviations: implParts.flatMap(p => (p.deviations ?? []).map(d => `[${p.task}] ${d}`)),
  criteria_unmet: implParts.flatMap(p => p.criteria_unmet ?? []),
  tasks: implParts,
}
keep('implement', { tasks: implParts.length, status: impl.status })
if (stopAfter === 'implement') return await finish('stopped_early', { stage: 'implement', setup, plan, impl })

/* ------------------------------------------------------------------ *
 * 4. Deslop - before review, so reviewers see what actually ships
 * ------------------------------------------------------------------ */
phase('Deslop')
const lastTask = planTasks[planTasks.length - 1]
const DESLOP_META = {
  type: 'deslop', model: 'sonnet', effort: 'medium', agentType: 'shipit-deslop',
  parentIds: [`implement-${lastTask.id}-a${implAttemptsByTask[lastTask.id]}`],
}
const cachedDeslop = readMutatingCache('deslop', '04-deslop.json')
const deslop = cachedDeslop ? keep('deslop', cachedDeslop, DESLOP_META) : keep('deslop', await agent(
  xml('acceptance_criteria', bullets(plan.acceptance_criteria)) +
  xml('changed_files', bullets(impl.changed_files)) +
  CONTEXT +
  xml('load_first',
    `Load the \`deslop\` skill and apply it. It is the authority on what counts as slop in this codebase - ` +
    `its Cut list and its Never-cut list both bind you, and it is more specific than anything in this ` +
    `prompt. Its scope rule resolves to \`git diff\` here, because the change is uncommitted.`) +
  xml('instruction',
    announce('deslop') +
    `Strip the slop the skill names from this change, and nothing else.\n\n` +
    `Two additions to the skill, from this pipeline's position: anything an acceptance criterion above asks ` +
    `for stays, however over-built it looks to you - you cannot see the requirement that put it there. And ` +
    `where the skill would raise a missing invariant rather than fix it, put it in left_alone; a later ` +
    `stage decides.\n\n` +
    `Report per the schema rather than the skill's prose format, and report the same content: one line per ` +
    `cut, the net line delta, and anything deferred. Then run \`${gateCommand}\` and confirm the result is ` +
    `unchanged from before your pass.`) +
  xml('then', snapshot('deslop.patch')),
  { agentType: AT('shipit-deslop'), model: 'sonnet', effort: 'medium', schema: DESLOP, label: 'deslop', phase: 'Deslop' },
), DESLOP_META)
/* The last implement gate was green or the run would have stopped, so that is
 * the state of the tree until something changes it. A pass that deleted nothing
 * cannot have broken anything, and the gate is the most expensive thing in the
 * run by wall clock - run 1 spent 4h38m of wall time against 1h53m of API time,
 * almost all of the difference inside eight full builds. */
let currentGate = lastImplGate
if (cachedDeslop) {
  log('resume: deslop hydrated from cache')
  hydratedStages.push('deslop')
  const cachedGate = cachedGateFor('post-deslop')
  if (cachedGate) currentGate = keep('gate-post-deslop', cachedGate)
} else {
  const persistDeslop = deslop ? persist('04-deslop.json', 'deslop', deslop, 'Deslop', DESLOP_META) : null
  /* Keyed on changed_files, not removed.length: a pass that only renamed a test
   * class (deslop's own documented exception) edits the tree and must gate, even
   * though it removed nothing - removed.length > 0 let that slip through and the
   * PR body then claimed a "green" gate that predated the rename. */
  if (deslop && (deslop.changed_files ?? []).length > 0) {
    const [, g] = await Promise.all([persistDeslop ?? Promise.resolve(false), gate('post-deslop', 'Deslop', 'deslop')])
    currentGate = g
    if (!currentGate.passed) {
      return await finish('blocked', {
        reason: 'the cleanup pass broke the gate - it deleted something load-bearing',
        plan, impl, deslop, gate: currentGate,
      })
    }
  } else {
    if (persistDeslop) await persistDeslop
    log('cleanup pass removed nothing - skipping its gate')
  }
}

/* 4b. Test deslop - a separate agent, and separate on purpose. The code pass
 * judges whether a line earns its place; this one judges whether a test can
 * fail for a real bug, and whether it needs a container to prove it. Those are
 * different questions, and the deslop skill answers only the first - run one
 * agent on both and the tests get a glance after the real work is done. It runs
 * after the code pass so that code it deleted has already taken its dead tests
 * with it, and before review so reviewers score the suite that actually ships. */
phase('Deslop')
const DESLOP_TESTS_META = {
  type: 'deslop-tests', model: 'sonnet', effort: 'high', agentType: 'shipit-test-deslop', parentIds: ['deslop'],
}
const cachedTestDeslop = readMutatingCache('deslop-tests', '04b-deslop-tests.json')
const testDeslop = cachedTestDeslop ? keep('deslop-tests', cachedTestDeslop, DESLOP_TESTS_META) : keep('deslop-tests', await agent(
  xml('acceptance_criteria', bullets(plan.acceptance_criteria)) +
  xml('test_plan', bullets(plan.test_plan)) +
  xml('tests_named_by_the_plan',
    `Every test class or method named in the acceptance criteria or test plan above is load-bearing and ` +
    `off limits. Extract that list before you read any test file.`) +
  CONTEXT +
  xml('instruction',
    announce('deslop-tests') +
    `Delete the tests in this change that cannot fail for a real bug, and the integration tests that ` +
    `re-prove what a unit test in this same change already covers.\n\n` +
    `Follow the test pyramid: an integration test earns its container start by proving wiring - the real ` +
    `database, the real HTTP stack, a real transaction boundary - and nothing else. Business rules, ` +
    `validation branches and error mapping belong in unit tests, and once they are there an integration ` +
    `test walking the same branch is pure cost. Integration tests are not for enumerating cases.\n\n` +
    `Deletion only, plus the scaffolding your deletions leave dead. One exception: if a test class's ` +
    `subject narrowed because of what you cut, rename the class to what it now tests.\n\n` +
    `Then run \`${gateCommand}\` and confirm it is still green with zero failures. If a cut turns the ` +
    `gate red, that test was load-bearing - revert it and record it under \`kept\`.`) +
  xml('then', snapshot('deslop-tests.patch')),
  { agentType: AT('shipit-test-deslop'), model: 'sonnet', effort: 'high', schema: TEST_DESLOP, label: 'deslop-tests', phase: 'Deslop' },
), DESLOP_TESTS_META)
if (cachedTestDeslop) {
  log('resume: deslop-tests hydrated from cache')
  hydratedStages.push('deslop-tests')
  const cachedGate = cachedGateFor('post-test-deslop')
  if (cachedGate) currentGate = keep('gate-post-test-deslop', cachedGate)
} else {
  const persistTestDeslop = testDeslop ? persist('04b-deslop-tests.json', 'deslop-tests', testDeslop, 'Deslop', DESLOP_TESTS_META) : null
  if (testDeslop && (testDeslop.changed_files ?? []).length > 0) {
    const [, g] = await Promise.all([persistTestDeslop ?? Promise.resolve(false), gate('post-test-deslop', 'Deslop', 'deslop-tests')])
    currentGate = g
    if (!currentGate.passed) {
      return await finish('blocked', {
        reason: `the test cleanup pass broke the gate after removing ${testDeslop.tests_removed} test(s)`,
        plan, impl, deslop, testDeslop, gate: currentGate,
      })
    }
  } else if (persistTestDeslop) {
    await persistTestDeslop
  }
}
if (stopAfter === 'deslop') return await finish('stopped_early', { stage: 'deslop', setup, plan, impl, deslop, testDeslop })

/* ------------------------------------------------------------------ *
 * 5-8. Review -> Judge -> Fix, bounded
 * ------------------------------------------------------------------ */
const securityRelevant = SECURITY_SIGNALS.test(
  [...(impl.changed_files ?? []), impl.diff_summary ?? '', plan.summary ?? ''].join(' '))
if (securityRelevant) log('security-relevant surface detected - adding the security lens')
/* Trivial drops `standards`, not `correctness`: a one-line guard change is
 * exactly where a null/empty/off-by-one slip is most likely and least likely
 * to be caught by a human skimming a small diff, while a repo-convention
 * mismatch on one line is the least likely thing worth a whole lens. */
let panel = trivial ? [LENSES[1], LENSES[2]] : LENSES.slice()
if (securityRelevant) panel = panel.concat([SECURITY_LENS])
if (trivial) log('trivial task - running 2 lenses instead of 3')

phase('Review')

/* Whole-unit, not per-cycle: the escalation/recheck-lens logic in the loop
 * below is intricate enough that partial resume inside it is a deliberate
 * follow-up, not part of this pass. This covers the review panel's own
 * initial pass too - hydrating the judge but still re-running every lens
 * live would spend the tokens this exists to save. Skip the ENTIRE loop only
 * if the latest judge cycle on disk already passed clean; any other cached
 * state (a judge that asked for more fixes, a cycle with no matching pass)
 * reruns cycle 0 in full, panel included. */
function tryHydrateReviewLoop() {
  if (liveFromHere || stageIndex('review') >= forceLiveAt) return null
  const cycles = Object.keys(H.files)
    .map(k => { const m = /^06-judge\.c(\d+)\.json$/.exec(k); return m ? { n: parseInt(m[1], 10), path: k } : null })
    .filter(Boolean)
  if (!cycles.length) return null
  const latest = cycles.sort((a, b) => b.n - a.n)[0]
  const j = H.files[latest.path]
  if (!j?.pass || (j.must_fix ?? []).length > 0) return null
  const revs = Object.keys(H.files)
    .filter(k => /^05-review\.c\d+\..+\.json$/.test(k))
    .map(k => H.files[k])
  const fx = []
  for (let c = 0; c < latest.n; c++) {
    const fixKeys = Object.keys(H.files).filter(k => new RegExp(`^07-fix\\.c${c}\\.a\\d+\\.json$`).test(k)).sort()
    if (fixKeys.length) fx.push(H.files[fixKeys[fixKeys.length - 1]])
  }
  return { judge: j, reviews: revs, fixes: fx, cycle: latest.n, judgeId: `judge-c${latest.n}` }
}
const hydratedLoop = tryHydrateReviewLoop()

let reviews, reviewKeys, allReviews, judge = null, fixes = [], lastJudgeId = null
if (hydratedLoop) {
  log(`resume: review/judge/fix hydrated from cache (passed at cycle ${hydratedLoop.cycle})`)
  hydratedStages.push('review', 'judge', 'fix')
  reviews = hydratedLoop.reviews
  reviewKeys = panel.map(l => l.key)
  allReviews = hydratedLoop.reviews.slice()
  judge = keep(hydratedLoop.judgeId, hydratedLoop.judge)
  fixes = hydratedLoop.fixes
  lastJudgeId = hydratedLoop.judgeId
} else {
if (overBudget()) return await finish('budget_exhausted', { reason: `stopping before Review - ${budget.remaining()} tokens left of the ${budget.total} target`, plan, impl, deslop, testDeslop })
reviews = (await parallel(panel.map(lens => () => reviewLens(lens, plan, 'Review')))).filter(Boolean)
/* Tracked by position, not by the agent-reported `review.lens` field - reviewLens()
 * never returns null (it falls back to a stub object), so `parallel()`'s result order
 * always matches `panel`'s/`toRun`'s own order, which is a fact the orchestrator
 * already knows and should not re-derive from a free-text field an agent might
 * paraphrase. */
reviewKeys = panel.map(l => l.key)
/* `reviews` is replaced by each recheck round, because the judge should weigh the
 * current state of the code. The rollup wants the whole history, so it is kept
 * separately - a finding raised in round 0 and fixed still happened. */
allReviews = reviews.slice()

for (let cycle = 0; cycle <= MAX_FIX_CYCLES; cycle++) {
  phase('Judge')
  const judgeId = `judge-c${cycle}`
  lastJudgeId = judgeId
  const judgeEscalate = cycle === 0 || (fixes[fixes.length - 1]?.resolutions ?? []).some(r => r.action !== 'fixed')
  const judgeMeta = {
    type: 'judge', model: judgeEscalate ? strongModel : 'sonnet', effort: judgeEscalate ? 'max' : 'high',
    agentType: 'shipit-judge', cycle, parentIds: reviewKeys.map(k => `review-${k}-c${cycle}`),
  }
  judge = keep(judgeId, await agent(
    xml('lens_findings', j(reviews)) +
    xml('acceptance_criteria', bullets(plan.acceptance_criteria)) +
    xml('must_not_change', bullets(plan.must_not_change)) +
    xml('plan_decisions', bullets(plan.decisions)) +
    xml('implementer_deviations', bullets(impl.deviations)) +
    (fixes.length ? xml('previous_fix_cycle', j(fixes[fixes.length - 1])) : '') +
    CONTEXT +
    xml('instruction',
      announce(judgeId) +
      `Adjudicate the findings above against the code. The reviewers were told to report everything they ` +
      `could support, so filtering is yours alone and nothing downstream will do it.\n\n` +
      `Open the files. Where lenses disagree, or a finding looks wrong, settle it yourself rather than ` +
      `siding with whoever sounded more certain. Resolve every \`unknown\` finding by promoting or ` +
      `dropping it, and record what you dropped and why.\n\n` +
      `Judge the final state, not the route: a change that reaches the criteria by an unplanned path is ` +
      `fine. Score each dimension 0.0-1.0. Take at most ${MUST_FIX_CAP} must_fix entries, ranked by what ` +
      `goes wrong if we ship without them - if the answer is "nothing, it is just nicer", it is deferred. ` +
      `Zero must_fix is the right answer for a sound change.\n\n` +
      /* `dropped` is invisible to everyone downstream: it does not reach the
       * fixer, the PR body, or the reviewer. So dropping is the one action here
       * with no appeal, and the first run used it on "the new write endpoints
       * have no authorization" - reasoned as pre-existing, since the sibling
       * endpoints had none either. An external reviewer then called that
       * unmergeable. The asymmetry is the lesson: a wrongly-deferred finding
       * costs a line in the PR body, a wrongly-dropped one ships. */
      `**On dropping.** \`dropped\` is seen by nobody - not the fixer, not the pull request, not a human. ` +
      `Use it only for findings that are factually wrong: the code does not say what the reviewer read, ` +
      `or the concern is impossible on this path. A finding that is true but not worth fixing now is ` +
      `\`deferred\`, and deferred reaches a human. When you are unsure which, defer.\n\n` +
      `Two things you may never drop, however defensible the reasoning:\n` +
      `- **A missing control on a surface this change introduces.** A new endpoint, listener, or public ` +
      `entry point without authorization, input bounds, or a rate limit is a new hole even where its ` +
      `neighbours have the same hole. "Pre-existing pattern" explains why it is not this task's job to ` +
      `fix; it does not make it untrue, and the human merging this is the one entitled to decide. Defer it.\n` +
      `- **A finding that only your own untested reasoning refutes.** If refuting it required you to ` +
      `predict runtime behavior you did not actually run, defer instead and say what you could not settle.\n\n` +
      `Name in recheck_lenses only the lenses whose findings the fixer will touch; each one costs a full ` +
      `re-review, and omitting one that mattered lets a blocker through.` +
      (cycle === 0 ? '' :
        `\n\nThis is a recheck, not a fresh adjudication. Cycle ${cycle - 1} already judged the rest of ` +
        `this change and you should not revisit it. Two questions only: did the fixer actually do what ` +
        `cycle ${cycle - 1} asked, and did the re-reviewed lenses raise anything new? Carry the earlier ` +
        `deferred list forward unchanged. If both answers are clean, pass.`)),
    /* Opus/max is for the adjudication, which happens once. A recheck asks
     * whether two named fixes landed and whether the re-run lenses - themselves
     * sonnet - found anything new; run 1 spent a third of its opus bill on a
     * recheck that confirmed two fixes and passed. Escalate back to opus only
     * when the fixer pushed back, because a rejected finding is a real
     * disagreement and that is exactly what the strongest model is for. */
    judgeEscalate
      ? { agentType: AT('shipit-judge'), model: strongModel, effort: 'max', schema: JUDGE, label: `judge-c${cycle}`, phase: 'Judge' }
      : { agentType: AT('shipit-judge'), model: 'sonnet', effort: 'high', schema: JUDGE, label: `judge-c${cycle}`, phase: 'Judge' },
  ), judgeMeta)

  if (isDead(judge)) return await finish('blocked', { reason: 'judge returned no result', plan, impl, deslop, testDeslop, reviews: allReviews })
  /* MUST_FIX_CAP is stated in the judge's own prompt, but a clamp always holds
   * and a prompt mostly holds - the same principle prBody()'s clip()/capped()
   * already apply to output. Overflow moves to deferred, never silently drops:
   * deferred reaches a human, and the judge already knows a true-but-not-urgent
   * finding belongs there. */
  if ((judge.must_fix ?? []).length > MUST_FIX_CAP) {
    const overflow = judge.must_fix.slice(MUST_FIX_CAP)
    judge.must_fix = judge.must_fix.slice(0, MUST_FIX_CAP)
    judge.deferred = [...(judge.deferred ?? []), ...overflow.map(m => ({ what: m.change, why: `${m.why} (must_fix exceeded the cap of ${MUST_FIX_CAP} - deferred rather than dropped)` }))]
    log(`judge-c${cycle}: must_fix exceeded ${MUST_FIX_CAP} - clamped, ${overflow.length} moved to deferred`)
  }
  await persist(`06-judge.c${cycle}.json`, judgeId, judge, 'Judge', judgeMeta)
  if (judge.pass && !(judge.must_fix ?? []).length) break
  if (cycle === MAX_FIX_CYCLES) {
    log(`judge still requesting changes after ${MAX_FIX_CYCLES} fix cycle(s) - stopping`)
    return await finish('blocked', { reason: `judge did not pass after ${MAX_FIX_CYCLES} fix cycle(s)`, plan, impl, deslop, testDeslop, reviews: allReviews, judge, fixes })
  }

  phase('Fix')
  const fixRun = await gatedLoop({
    label: `fix-c${cycle}`, phaseName: 'Fix', max: 2,
    agentType: 'shipit-fixer', schema: FIX,
    artifact: n => `07-fix.c${cycle}.a${n}.json`,
    nodeMeta: n => ({
      type: 'fix', cycle,
      parentIds: [n > 1 ? `fix-c${cycle}-a${n - 1}` : judgeId],
    }),
    build: (n, prevGate) =>
      xml('must_fix', j(judge.must_fix)) +
      xml('judge_rationale', judge.rationale) +
      xml('acceptance_criteria', bullets(plan.acceptance_criteria)) +
      (prevGate ? xml('previous_gate_failures', bullets(prevGate.failures) + `\n\nFull log: ${prevGate.log_path}`) : '') +
      CONTEXT +
      xml('instruction',
        announce(`fix-c${cycle}-a${n}`) +
        `Work every must_fix item above and change nothing else. For each one, open the code and confirm ` +
        `the finding is real before editing.\n\n` +
        `If an item is wrong - the reviewer misread the flow, the guard is unreachable, the suggested API ` +
        `does not exist here - set its action to \`rejected\`, give the concrete evidence, and leave the ` +
        `code alone. Do not implement a fix you believe is wrong; the judge cannot catch that, because it ` +
        `asked for it.\n\n` +
        `**There is no human to ask.** This runs unattended, so an item you cannot understand or cannot ` +
        `satisfy is reported as \`blocked\` with the specific reason - that is a useful answer and it ends ` +
        `this run cleanly. Guessing at an unclear item is the failure mode here, and so is stalling.\n\n` +
        `Every item gets exactly one resolution entry. Then run \`${gateCommand}\`.`) +
      xml('then', snapshot(`fix-c${cycle}-a${n}.patch`)),
  })
  fixes.push(fixRun.result)
  currentGate = fixRun.gate
  if (!currentGate.passed) {
    return await finish('blocked', { reason: `gate red after fix cycle ${cycle}`, plan, impl, deslop, testDeslop, reviews: allReviews, judge, fixes, gate: currentGate })
  }

  const recheck = panel.filter(l => (judge.recheck_lenses ?? []).includes(l.key))
  const toRun = recheck.length ? recheck : panel
  if (!recheck.length) log('judge named no lenses to recheck - re-running the full panel to be safe')
  const fixId = `fix-c${cycle}-a${fixRun.attempts}`
  reviews = (await parallel(toRun.map(lens => () => reviewLens(lens, plan, 'Review', cycle + 1, fixId)))).filter(Boolean)
  reviewKeys = toRun.map(l => l.key)
  allReviews.push(...reviews)
}
} // end else (live review/judge/fix loop)
/* review/judge/fix share one checkpoint: the loop above interleaves all
 * three per cycle (judge first, then fix, then a targeted re-review), so
 * there is no clean "after review but before judge" point to stop at
 * without partially resuming inside the loop - the same simplification the
 * whole-unit hydration check above already makes for this region. */
if (['review', 'judge', 'fix'].includes(stopAfter)) {
  return await finish('stopped_early', { stage: stopAfter, setup, plan, impl, deslop, testDeslop, reviews: allReviews, judge, fixes })
}

/* ------------------------------------------------------------------ *
 * 9. Verify - the only stage whose output is not an opinion
 * ------------------------------------------------------------------ */
phase('Verify')
/* Whole-unit: only trustworthy if nothing upstream went live, and only a
 * PASSED verify counts - an unproven or refuted one needs the real fix loop
 * this pass deliberately does not resume into either. */
function cachedPassedVerify() {
  if (liveFromHere || stageIndex('verify') >= forceLiveAt) return null
  const attempts = Object.keys(H.files)
    .map(k => { const m = /^08-verify\.a(\d+)\.json$/.exec(k); return m ? { n: parseInt(m[1], 10), path: k } : null })
    .filter(Boolean).sort((a, b) => b.n - a.n)
  const latest = attempts[0]
  if (!latest) return null
  const v = H.files[latest.path]
  return v?.passed ? { verify: v, id: `verify-a${latest.n}` } : null
}
const cachedVerify = cachedPassedVerify()
let verify = null
let lastVerifyFixAttempts = null
let lastVerifyId = null
/* A verify-fix edits code after the judge already passed it, and nothing
 * downstream re-reviews that edit - the evaluator-optimizer gap this fills:
 * the criteria+correctness lenses look at the delta, read-only, no further
 * fix/judge loop. A blocker here downgrades the final status to
 * needs_review instead of shipping a verify-fix nothing else ever saw. */
let verifyFixConcerns = []
if (cachedVerify) {
  log('resume: verify hydrated from cache (already proven)')
  hydratedStages.push('verify')
  verify = keep(cachedVerify.id, cachedVerify.verify)
  lastVerifyId = cachedVerify.id
} else {
if (overBudget()) return await finish('budget_exhausted', { reason: `stopping before Verify - ${budget.remaining()} tokens left of the ${budget.total} target`, plan, impl, deslop, testDeslop, reviews: allReviews, judge, fixes })
for (let attempt = 1; attempt <= MAX_VERIFY_CYCLES; attempt++) {
  const verifyId = `verify-a${attempt}`
  lastVerifyId = verifyId
  const verifyMeta = {
    type: 'verify', model: 'sonnet', effort: 'high', agentType: 'shipit-verifier',
    parentIds: [attempt > 1 ? `fix-verify-a${attempt - 1}-a${lastVerifyFixAttempts}` : lastJudgeId],
  }
  verify = keep(verifyId, await agent(
    xml('acceptance_criteria', bullets(plan.acceptance_criteria)) +
    xml('must_not_change', bullets(plan.must_not_change)) +
    xml('test_plan', bullets(plan.test_plan)) +
    CONTEXT +
    xml('instruction',
      announce(verifyId) +
      `Prove or refute each acceptance criterion above by driving the real running application, then ` +
      `capture the evidence under ${runDir}/verify/.\n\n` +
      `Load this repo's \`verify-*\` skill from .claude/skills and follow it - it holds the actual launch ` +
      `commands, ready signals, endpoints and payloads. Run its Doctor check before driving anything: a ` +
      `process answering on the port is not evidence the build is current, and a stale one will serve old ` +
      `routes and produce a confident false result.\n\n` +
      `Use the real caller-facing path, not an internal setter or a test-only hook, and check the side ` +
      `effect as well as the response - a 201 proves the controller answered, not that a row was ` +
      `committed. Report \`unproven\` with the reason for anything you could not drive; passed is true ` +
      `only when every criterion is proven.`),
    { agentType: AT('shipit-verifier'), model: 'sonnet', effort: 'high', schema: VERIFY, label: `verify-a${attempt}`, phase: 'Verify' },
  ), verifyMeta)

  if (isDead(verify)) return await finish('blocked', { reason: 'verify stage returned no result', plan, impl, deslop, testDeslop, reviews: allReviews, judge, fixes })
  await persist(`08-verify.a${attempt}.json`, verifyId, verify, 'Verify', verifyMeta)
  if (verify.passed) break
  if (attempt === MAX_VERIFY_CYCLES) break

  const refuted = (verify.verdicts ?? []).filter(v => v.verdict === 'refuted')
  if (!refuted.length) {
    log('verification did not pass but refuted nothing - the gap needs a human, not another attempt')
    break
  }
  phase('Fix')
  const vfix = await gatedLoop({
    label: `fix-verify-a${attempt}`, phaseName: 'Fix', max: 2,
    agentType: 'shipit-fixer', schema: FIX,
    artifact: n => `07-fix.verify-a${attempt}.a${n}.json`,
    nodeMeta: n => ({
      type: 'fix',
      parentIds: [n > 1 ? `fix-verify-a${attempt}-a${n - 1}` : verifyId],
    }),
    build: (n, prevGate) =>
      xml('refuted_criteria', j(refuted)) +
      xml('verifier_notes', verify.notes || '(none)') +
      xml('evidence_dir', verify.evidence_dir || '(none)') +
      (prevGate ? xml('previous_gate_failures', bullets(prevGate.failures)) : '') +
      CONTEXT +
      xml('instruction',
        announce(`fix-verify-a${attempt}-a${n}`) +
        `Each criterion above was driven against the running application and produced the wrong result. ` +
        `The observed output is quoted - this is ground truth, not an opinion, so do not argue with it.\n\n` +
        `Read the evidence files, find why the real behavior differs, and fix the cause. Do not change ` +
        `the criterion, do not special-case the verifier's request, and do not touch anything unrelated. ` +
        `Then run \`${gateCommand}\`.`) +
      xml('then', snapshot(`fix-verify-a${attempt}.patch`)),
  })
  fixes.push(vfix.result)
  lastVerifyFixAttempts = vfix.attempts
  currentGate = vfix.gate
  if (!currentGate.passed) {
    return await finish('blocked', { reason: 'gate red after a verification fix', plan, impl, deslop, testDeslop, reviews: allReviews, judge, fixes, verify, gate: currentGate })
  }
  const fixId = `fix-verify-a${attempt}-a${vfix.attempts}`
  const deltaReviews = (await parallel(
    [LENSES[1], LENSES[2]].map(lens => () => reviewLens(lens, plan, 'Verify', `verify-a${attempt}`, fixId)),
  )).filter(Boolean)
  allReviews.push(...deltaReviews)
  const deltaBlockers = deltaReviews.flatMap(r => (r.findings ?? []).filter(f => f.severity === 'blocker'))
  if (deltaBlockers.length) {
    log(`verify-fix a${attempt}: ${deltaBlockers.length} blocker(s) in the delta nothing else re-judged`)
    verifyFixConcerns.push(...deltaBlockers.map(f => ({ ...f, attempt })))
  }
}
} // end else (live verify loop)

if (!verify.passed) {
  return await finish('blocked', {
    reason: 'acceptance criteria were not proven against the running application',
    unproven: (verify.verdicts ?? []).filter(v => v.verdict !== 'proven'),
    plan, impl, deslop, testDeslop, reviews: allReviews, judge, fixes, verify,
  })
}
if (stopAfter === 'verify') {
  return await finish('stopped_early', { stage: 'verify', setup, plan, impl, deslop, testDeslop, reviews: allReviews, judge, fixes, verify })
}

/* ------------------------------------------------------------------ *
 * 10. PR - body assembled here from recorded evidence, not generated
 * ------------------------------------------------------------------ */
phase('PR')
/* Reached only if setup/locate/plan/implement/deslop/review/judge/fix/verify
 * all hydrated with nothing live in between: this run already completed in
 * full in a prior invocation, and re-opening a PR for it would be a
 * duplicate. Anything less than the full chain and pr.pr_url is not on disk
 * (a run only reaches 09-pr.json by getting all the way here itself). */
const cachedPr = readMutatingCache('pr', '09-pr.json')
const body = prBody(plan, impl, deslop, judge, verify, currentGate, testDeslop, verifyFixConcerns)
const PR_META = { type: 'pr', model: 'haiku', effort: 'low', agentType: 'shipit-pr', parentIds: [lastVerifyId] }
const pr = cachedPr ? keep('pr', cachedPr, PR_META) : keep('pr', await agent(
  xml('pr_body_verbatim', body) +
  CONTEXT +
  xml('instruction',
    announce('pr') +
    `Commit the working tree, push a new branch from ${baseBranch}, and open a pull request.\n\n` +
    `Title: ${impl.commit_message}\n` +
    `Commit message: ${impl.commit_message}\n\n` +
    `Write pr_body_verbatim above to a file and pass it with \`--body-file\`. Write it exactly as given - ` +
    `every claim in it is traceable to a recorded artifact, so anything you add or reword is not. ` +
    `Then confirm the PR with \`gh pr view --json url,baseRefName,headRefName\` and report what that ` +
    `command actually returned.`),
  { agentType: AT('shipit-pr'), model: 'haiku', effort: 'low', schema: PR, label: 'open-pr', phase: 'PR' },
), PR_META)

if (cachedPr) { log(`resume: this run already opened ${cachedPr.pr_url} - not opening a duplicate`); hydratedStages.push('pr') }
if (!cachedPr && !isDead(pr)) await persist('09-pr.json', 'pr', pr, 'PR', PR_META)
if (isDead(pr) || !pr.pr_url) {
  /* Distinct from `blocked`: the change is done, gated, judged, and verified -
   * everything the pipeline can control succeeded. What's left (gh not
   * authenticated, a branch protection rule, a network blip) is an environment
   * problem on the machine running this, not a defect in the change. Telling
   * the two apart is the difference between "go run `gh auth login`, your
   * branch is already pushed" and "something in the diff is wrong". */
  return await finish('pr_failed', { reason: 'the change is complete and verified, but the PR could not be opened', plan, impl, deslop, testDeslop, reviews: allReviews, judge, fixes, verify })
}

/* A verify-fix's delta review found something nothing else ever judged - the
 * PR still opened (the fix landed and gated clean), but the status says so
 * rather than reading identically to a change the full panel actually cleared. */
return await finish(verifyFixConcerns.length ? 'needs_review' : 'pr_opened',
  { pr, plan, impl, deslop, testDeslop, reviews: allReviews, judge, fixes, verify, scores: judge.scores, verify_fix_concerns: verifyFixConcerns })

} // end runPipeline()

try {
  return await runPipeline()
} catch (e) {
  log(`pipeline crashed: ${e?.message ?? e}`)
  return await finish('crashed', { reason: String(e?.message ?? e) })
}
