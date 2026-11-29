#!/usr/bin/env node
/**
 * Control-flow tests for the Shipit workflow scripts.
 *
 * A workflow script is plain JavaScript with a handful of injected globals, so
 * it can be executed with those globals stubbed. That turns every branch in the
 * pipeline into something checkable in milliseconds for zero tokens - the
 * routing, the attempt bounds, the model escalation, the early exits, and the
 * guarantee that a run always archives itself.
 *
 * Run: node tests/pipeline-flow.test.mjs
 */
import { readFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
const GLOBALS = ['agent', 'parallel', 'pipeline', 'phase', 'log', 'args', 'budget', 'workflow']

function load(name) {
  const path = new URL(`../.claude/workflows/${name}`, import.meta.url)
  const src = readFileSync(path, 'utf8').replace(/^export const meta/m, 'const meta')
  return { src, fn: new AsyncFunction(...GLOBALS, src), raw: readFileSync(path, 'utf8') }
}

/** Build a default result satisfying every property a schema declares, not just
 * the required ones - a branch gated on an optional field (compile_scope_command,
 * tree_fingerprint) must be exercisable without every test overriding every call. */
function fill(schema) {
  if (!schema) return 'stub'
  if (schema.enum) return schema.enum[0]
  switch (schema.type) {
    case 'object': {
      const out = {}
      for (const k of Object.keys(schema.properties ?? {})) out[k] = fill(schema.properties[k])
      return out
    }
    case 'array': return []
    case 'boolean': return true
    case 'number': return 1
    default: return 'stub'
  }
}

const SCHEMA_KEYWORDS_STRUCTURED_OUTPUT_REJECTS =
  ['minLength', 'maxLength', 'minimum', 'maximum', 'pattern', 'maxItems', 'format', '$ref', 'oneOf', 'anyOf', 'allOf']

function auditSchema(schema, where, problems) {
  if (!schema || typeof schema !== 'object') return
  for (const kw of SCHEMA_KEYWORDS_STRUCTURED_OUTPUT_REJECTS) {
    if (kw in schema) problems.push(`${where}: uses unsupported keyword \`${kw}\``)
  }
  if ('minItems' in schema && schema.minItems !== 0 && schema.minItems !== 1) {
    problems.push(`${where}: minItems must be 0 or 1, got ${schema.minItems}`)
  }
  if (schema.type === 'object') {
    if (schema.additionalProperties !== false) problems.push(`${where}: object without additionalProperties:false`)
    for (const [k, v] of Object.entries(schema.properties ?? {})) auditSchema(v, `${where}.${k}`, problems)
    for (const k of schema.required ?? []) {
      if (!(schema.properties ?? {})[k]) problems.push(`${where}: required \`${k}\` is not in properties`)
    }
  }
  if (schema.type === 'array') auditSchema(schema.items, `${where}[]`, problems)
}

/**
 * Drive a script with stubbed globals.
 * `overrides` is an ordered list of [labelPattern, value|fn] - the first match wins.
 */
async function drive(script, args, overrides = [], budgetOverride = null) {
  const calls = []
  const logs = []
  const phases = []
  const schemaProblems = []

  const agent = async (prompt, opts = {}) => {
    const call = { label: opts.label, model: opts.model, effort: opts.effort, agentType: opts.agentType, phase: opts.phase, prompt }
    calls.push(call)
    if (opts.schema) auditSchema(opts.schema, opts.label ?? 'anon', schemaProblems)
    for (const [pattern, value] of overrides) {
      if (new RegExp(pattern).test(opts.label ?? '')) {
        return typeof value === 'function' ? value({ calls, opts }) : value
      }
    }
    /* persist() and hydrate have no schema (they return raw text, not a
     * structured result) and check for a literal marker in that text - a bare
     * fill(undefined) of 'stub' makes every persist call read as a failure and
     * a hydrate call read as an empty transcript, which is not what a real run
     * does and would leave both untestable without an override on every call. */
    if (/^persist:/.test(opts.label ?? '')) return 'PERSISTED'
    if (opts.label === 'hydrate') return ''
    return fill(opts.schema)
  }

  const result = await script.fn(
    agent,
    async thunks => Promise.all(thunks.map(t => t())),
    async (items, ...stages) => Promise.all(items.map(async (item, i) => {
      let acc = item
      for (const s of stages) acc = await s(acc, item, i)
      return acc
    })),
    t => phases.push(t),
    m => logs.push(m),
    args,
    budgetOverride ?? { total: null, spent: () => 0, remaining: () => Infinity },
    async () => { throw new Error('workflow() should not be used here') },
  )

  return { result, calls, logs, phases, schemaProblems, labels: calls.map(c => c.label) }
}

/* ------------------------------------------------------------------ */

const pipelineScript = load('task-pipeline.js')
const watchScript = load('watch-pr-comments.js')

const ARGS = {
  task: 'Add a rate limit to the domains endpoint',
  runId: '20260902-101500-rate-limit',
  runDir: '/tmp/runs/20260902-101500-rate-limit',
  repoPath: '/repo',
  baseSha: 'abc1234',
  baseBranch: 'main',
  gateCommand: 'just check',
}

const STANDARD_SETUP = ['^setup$', { run_dir_ready: true, baseline_passed: true, size: 'standard', size_reason: 'new endpoint behavior', repo_notes: 'gradle', baseline_log: '/tmp/base.log', baseline_failures: [] }]

const tests = []
const test = (name, fn) => tests.push({ name, fn })
const has = (labels, re) => labels.filter(l => new RegExp(re).test(l ?? ''))

/* --- happy path --------------------------------------------------- */

test('happy path opens a PR and runs every stage in order', async () => {
  const { result, labels, schemaProblems } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^open-pr$', { pr_url: 'https://github.com/o/r/pull/42', branch: 'feat/rl', base: 'main', title: 't', commit_sha: 'def' }],
  ])
  assert.equal(schemaProblems.length, 0, schemaProblems.join('\n'))
  assert.equal(result.status, 'pr_opened')
  /* No `gate:post-deslop` or `gate:post-test-deslop`: both stubbed cleanup
   * passes leave changed_files empty (the array default), so the pipeline
   * correctly declines to re-run a build that cannot have changed. Each real
   * stage is followed by its own `persist:<stage>` call - a second, generic
   * agent whose only job is writing that stage's artifact to disk. */
  const expected = ['setup', 'persist:setup',
    'locate:symbols', 'locate:surface', 'locate:tests',
    'persist:locate-symbols', 'persist:locate-surface', 'persist:locate-tests',
    'plan', 'persist:plan',
    'implement-t1-a1', 'persist:implement-t1-a1', 'gate:implement-t1-a1', 'persist:gate-implement-t1-a1',
    'deslop', 'persist:deslop',
    'deslop-tests', 'persist:deslop-tests',
    'review:standards', 'review:criteria', 'review:correctness',
    'persist:review-standards-c0', 'persist:review-criteria-c0', 'persist:review-correctness-c0',
    'judge-c0', 'persist:judge-c0',
    'verify-a1', 'persist:verify-a1',
    'open-pr', 'persist:pr',
    'persist:manifest', 'archive']
  assert.deepEqual(labels, expected)
})

test('the strongest models sit on plan and judge, the cheapest on mechanics', async () => {
  const { calls } = await drive(pipelineScript, ARGS, [STANDARD_SETUP,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  const by = l => calls.find(c => c.label === l)
  assert.equal(by('plan').model, 'opus')
  assert.equal(by('judge-c0').model, 'opus')
  assert.equal(by('judge-c0').effort, 'max')
  assert.equal(by('locate:symbols').model, 'haiku')
  assert.equal(by('gate:implement-t1-a1').model, 'haiku')
  assert.equal(by('open-pr').model, 'haiku')
  assert.equal(by('implement-t1-a1').model, 'sonnet')
  /* Verify runs at `high`, not `xhigh`. Its work is driving a real process and
   * reading what came back, not reasoning its way to an answer - run 1's verifier
   * reasoned hard enough to prove 16 of 16 criteria on code that still crashed,
   * which was a gap in the criteria, not in its effort budget. */
  assert.equal(by('verify-a1').effort, 'high')
})

test('every stage is given a named agent definition except the two generic ones', async () => {
  const { calls } = await drive(pipelineScript, ARGS, [STANDARD_SETUP,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  const generic = calls.filter(c => !c.agentType && !c.label.startsWith('persist:')).map(c => c.label)
  assert.deepEqual(generic, ['setup', 'archive'])
  assert.equal(calls.find(c => c.label === 'review:standards').agentType, 'shipit-reviewer')
  assert.equal(calls.find(c => c.label === 'verify-a1').agentType, 'shipit-verifier')
})

/* --- routing ------------------------------------------------------ */

test('a trivial task skips the locators, plans on sonnet, and runs two lenses', async () => {
  const { result, labels, calls, logs } = await drive(pipelineScript, ARGS, [
    ['^setup$', { run_dir_ready: true, baseline_passed: true, size: 'trivial', size_reason: 'one log line' }],
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }],
  ])
  assert.equal(result.status, 'pr_opened')
  assert.equal(has(labels, '^locate:').length, 0)
  assert.equal(calls.find(c => c.label === 'plan').model, 'sonnet')
  assert.deepEqual(has(labels, '^review:'), ['review:criteria', 'review:correctness'])
  assert.ok(logs.some(l => /trivial/.test(l)))
})

test('a security-relevant diff adds the security lens', async () => {
  const { labels, calls } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^implement-', { status: 'success', changed_files: ['src/main/java/AuthTokenFilter.java'], diff_summary: 'filter', commit_message: 'add filter' }],
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }],
  ])
  assert.ok(has(labels, '^review:security$').length === 1, 'security lens should be added')
  assert.equal(calls.find(c => c.label === 'review:security').agentType, 'shipit-reviewer')
})

test('an unrelated diff does not pay for the security lens', async () => {
  const { labels } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^implement-', { status: 'success', changed_files: ['src/main/java/DomainMapper.java'], diff_summary: 'rename a field', commit_message: 'rename' }],
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }],
  ])
  assert.equal(has(labels, '^review:security$').length, 0)
})

/* --- hard stops --------------------------------------------------- */

test('a red baseline stops before anything is changed, and still archives', async () => {
  const { result, labels } = await drive(pipelineScript, ARGS, [
    ['^setup$', { run_dir_ready: true, baseline_passed: false, size: 'standard', size_reason: 'x', baseline_failures: ['3 tests already failing'] }],
  ])
  assert.equal(result.status, 'baseline_red')
  assert.deepEqual(labels, ['setup', 'persist:setup', 'persist:manifest', 'archive'])
})

test('an open question halts for a human before any code is written', async () => {
  const { result, labels } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^plan$', { summary: 's', acceptance_criteria: ['a'], must_not_change: ['b'], files_to_change: [], open_questions: ['Should the limit be per-tenant or global?'] }],
  ])
  assert.equal(result.status, 'needs_input')
  assert.deepEqual(result.open_questions, ['Should the limit be per-tenant or global?'])
  assert.equal(has(labels, 'implement').length, 0)
  assert.ok(labels.includes('archive'))
})

test('a dead subagent blocks the run instead of crashing it', async () => {
  const { result, labels } = await drive(pipelineScript, ARGS, [STANDARD_SETUP, ['^plan$', null]])
  assert.equal(result.status, 'blocked')
  assert.match(result.reason, /plan stage returned no result/)
  assert.ok(labels.includes('archive'), 'the run must archive even when a stage dies')
})

test('a blocked implementer is reported, not worked around', async () => {
  const { result, labels } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^implement-', { status: 'blocked', changed_files: [], diff_summary: 'the plan targets a class that does not exist', commit_message: '' }],
  ])
  assert.equal(result.status, 'blocked')
  assert.match(result.reason, /does not exist/)
  assert.equal(has(labels, '^deslop$').length, 0)
})

/* --- attempt bounds and escalation -------------------------------- */

test('implement gets three attempts and the last one escalates to opus', async () => {
  /* Genuinely distinct failures, not just an incrementing suffix - the stall
   * key normalizes digits away specifically so "line 42" vs "line 57" of the
   * same failure still collapses, so a fixture proving three real attempts
   * needs failures that differ in something other than a number. */
  const kinds = ['NullPointerException', 'ArrayIndexOutOfBoundsException', 'ClassCastException']
  let n = 0
  const { result, calls, labels } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^gate:implement', () => ({ passed: false, command: 'just check', log_path: '/l', failures: [{ what: kinds[n++], message: 'boom', pre_existing: false }] })],
  ])
  assert.deepEqual(has(labels, '^implement-'), ['implement-t1-a1', 'implement-t1-a2', 'implement-t1-a3'])
  assert.equal(calls.find(c => c.label === 'implement-t1-a3').model, 'opus')
  assert.equal(calls.find(c => c.label === 'implement-t1-a2').model, 'sonnet')
  assert.equal(result.status, 'blocked')
  assert.match(result.reason, /gate red after task t1 .*3 attempt/)
})

test('identical gate failures twice stop the loop early instead of burning the third attempt', async () => {
  const { result, labels, logs } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^gate:implement', { passed: false, command: 'just check', log_path: '/l', failures: [{ what: 'same', message: 'boom', pre_existing: false }] }],
  ])
  assert.deepEqual(has(labels, '^implement-'), ['implement-t1-a1', 'implement-t1-a2'])
  assert.ok(logs.some(l => /identical failures/.test(l)))
  assert.match(result.reason, /stalled/)
})

test('a retry is told what failed last time', async () => {
  let n = 0
  const { calls } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^gate:implement', () => ({ passed: false, command: 'just check', log_path: '/logs/gate.log', failures: [{ what: `CheckstyleViolation-${++n}`, message: 'line too long', pre_existing: false }] })],
  ])
  const second = calls.find(c => c.label === 'implement-t1-a2').prompt
  assert.match(second, /<previous_gate_failures>/)
  assert.match(second, /CheckstyleViolation-1/)
  assert.match(second, /\/logs\/gate\.log/)
  assert.doesNotMatch(calls.find(c => c.label === 'implement-t1-a1').prompt, /previous_gate_failures/)
})

const DESLOP_CUT_SOMETHING = ['^deslop$', { removed: [{ file: 'A.java', what: 'a comment restating the line below it' }], left_alone: [], net_lines_delta: -4, changed_files: ['A.java'], behavior_preserved: true }]

test('a cleanup pass that breaks the gate blocks the run', async () => {
  const { result, labels } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    DESLOP_CUT_SOMETHING,
    ['^gate:post-deslop$', { passed: false, command: 'just check', log_path: '/l', failures: [{ what: 'NoSuchMethod', message: 'deleted a used helper', pre_existing: false }] }],
  ])
  assert.equal(result.status, 'blocked')
  assert.match(result.reason, /load-bearing/)
  assert.equal(has(labels, '^review:').length, 0, 'do not spend a review panel on a broken tree')
})

/* The gate is the most expensive thing in the run by wall clock. Two of the
 * eight full builds in run 1 followed a pass that had changed nothing. */
test('a cleanup pass that cut nothing does not pay for a gate', async () => {
  const skipped = await drive(pipelineScript, ARGS, [STANDARD_SETUP,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  assert.ok(!skipped.labels.includes('gate:post-deslop'))
  assert.match(skipped.logs.join('\n'), /removed nothing - skipping its gate/, 'a skipped gate must be visible, not silent')
  assert.equal(skipped.result.status, 'pr_opened')

  const run = await drive(pipelineScript, ARGS, [STANDARD_SETUP, DESLOP_CUT_SOMETHING,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  assert.ok(run.labels.includes('gate:post-deslop'), 'a pass that deleted code must be gated')
})

/* --- per-task implementation -------------------------------------- */

const THREE_TASK_PLAN = ['^plan$', {
  summary: 'Rate-limit the domains endpoint.',
  commit_subject: 'feat(domains): rate-limit writes per tenant',
  acceptance_criteria: ['POST 101 times returns 429'],
  must_not_change: ['the first request still returns 201'],
  open_questions: [], decisions: [], seams: [], test_plan: [], standards_skills: ['spring-boot-standards:web'],
  tasks: [
    { id: 't1', title: 'add the TokenBucket', files: ['TokenBucket.java'], steps: ['write the test', 'implement'], verification: 'gradle test --tests TokenBucketTest', consumes: [], produces: ['TokenBucket.tryAcquire(String tenant): boolean'] },
    { id: 't2', title: 'wire the filter', files: ['RateLimitFilter.java'], steps: ['write the test', 'implement'], verification: 'gradle test --tests RateLimitFilterTest', consumes: ['TokenBucket.tryAcquire'], produces: ['RateLimitFilter'] },
    { id: 't3', title: 'register the filter', files: ['WebConfig.java'], steps: ['register'], verification: 'gradle test', consumes: ['RateLimitFilter'], produces: [] },
  ],
}]

test('each plan task gets its own agent and its own gate', async () => {
  const { result, labels, logs } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP, THREE_TASK_PLAN,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }],
  ])
  assert.equal(result.status, 'pr_opened')
  assert.deepEqual(has(labels, '^implement-'), ['implement-t1-a1', 'implement-t2-a1', 'implement-t3-a1'])
  assert.deepEqual(has(labels, '^gate:implement'), ['gate:implement-t1-a1', 'gate:implement-t2-a1', 'gate:implement-t3-a1'])
  assert.ok(logs.some(l => /implementing 3 task/.test(l)))
})

test('a task is given its own text, not the whole plan', async () => {
  const { calls } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP, THREE_TASK_PLAN,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }],
  ])
  const t2 = calls.find(c => c.label === 'implement-t2-a1').prompt
  assert.match(t2, /wire the filter/)
  assert.match(t2, /task 2 of 3/)
  assert.doesNotMatch(t2, /register the filter/, 'task 2 must not be handed task 3')
  assert.doesNotMatch(t2, /add the TokenBucket/, 'task 2 must not be handed task 1\'s text')
  assert.match(t2, /spring-boot-standards:web/, 'it must load the same standards the reviewers will apply')
})

test('interfaces produced by one task are threaded to the next, and nothing else is', async () => {
  const { calls } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP, THREE_TASK_PLAN,
    ['^implement-t1', { status: 'success', changed_files: ['TokenBucket.java'], diff_summary: 'added the bucket', commit_message: 'wip', interfaces_produced: ['TokenBucket.tryAcquire(String tenant): boolean'], deviations: ['used Guava, already a dependency'] }],
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }],
  ])
  const t1 = calls.find(c => c.label === 'implement-t1-a1').prompt
  const t2 = calls.find(c => c.label === 'implement-t2-a1').prompt
  assert.doesNotMatch(t1, /interfaces_from_earlier_tasks/, 'the first task has no predecessor')
  assert.match(t2, /<interfaces_from_earlier_tasks>/)
  assert.match(t2, /TokenBucket\.tryAcquire\(String tenant\): boolean/)
  assert.doesNotMatch(t2, /added the bucket/, 'a predecessor\'s narrative is context pollution, not an interface')
  assert.doesNotMatch(t2, /used Guava/, 'deviations go to the judge, not to the next implementer')
})

test('a blocked task stops before the later tasks spend anything', async () => {
  const { result, labels } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP, THREE_TASK_PLAN,
    ['^implement-t2', { status: 'blocked', changed_files: [], diff_summary: 'the filter registry named in the task does not exist', commit_message: '' }],
  ])
  assert.equal(result.status, 'blocked')
  assert.match(result.reason, /task t2 \(wire the filter\)/)
  assert.match(result.reason, /does not exist/)
  assert.deepEqual(has(labels, '^implement-'), ['implement-t1-a1', 'implement-t2-a1'])
})

test('a red gate names the task that broke it', async () => {
  const { result, labels } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP, THREE_TASK_PLAN,
    ['^gate:implement-t2', { passed: false, command: 'just check', log_path: '/l', failures: [{ what: 'RateLimitFilterTest', message: 'expected 429 got 200', pre_existing: false }] }],
  ])
  assert.equal(result.status, 'blocked')
  assert.match(result.reason, /task t2 \(wire the filter\)/)
  assert.equal(has(labels, '^implement-t3').length, 0)
})

test('the plan\'s commit subject becomes the PR title, not a task\'s wip message', async () => {
  const { calls } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP, THREE_TASK_PLAN,
    ['^implement-', { status: 'success', changed_files: ['A.java'], diff_summary: 'x', commit_message: 'wip: fiddling', interfaces_produced: [] }],
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }],
  ])
  const pr = calls.find(c => c.label === 'open-pr').prompt
  assert.match(pr, /feat\(domains\): rate-limit writes per tenant/)
  assert.doesNotMatch(pr, /wip: fiddling/)
})

test('a plan with no task breakdown still runs as one task', async () => {
  const { result, labels, logs } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }],
  ])
  assert.equal(result.status, 'pr_opened')
  assert.deepEqual(has(labels, '^implement-'), ['implement-t1-a1'])
  assert.ok(logs.some(l => /no task breakdown/.test(l)))
})

/* --- an externally written plan ----------------------------------- */

test('a supplied plan file is transcribed and conflict-scanned, not redesigned', async () => {
  const withPlan = { ...ARGS, planPath: '/repo/docs/plans/rate-limit.md' }
  const { calls, result } = await drive(pipelineScript, withPlan, [
    STANDARD_SETUP, THREE_TASK_PLAN,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }],
  ])
  assert.equal(result.status, 'pr_opened')
  const plan = calls.find(c => c.label === 'plan')
  assert.equal(plan.model, 'sonnet', 'the design thinking is already done - do not pay opus to redo it')
  assert.match(plan.prompt, /\/repo\/docs\/plans\/rate-limit\.md/)
  assert.match(plan.prompt, /Do not redesign it/)
  assert.match(plan.prompt, /verbatim/)
  assert.match(plan.prompt, /look for conflicts/)
})

test('without a plan file the planner designs, on opus', async () => {
  const { calls } = await drive(pipelineScript, ARGS, [STANDARD_SETUP,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  const plan = calls.find(c => c.label === 'plan')
  assert.equal(plan.model, 'opus')
  assert.doesNotMatch(plan.prompt, /Do not redesign/)
  assert.match(plan.prompt, /Decide what "done" means/)
})

test('an open question in a supplied plan halts the run just as its own would', async () => {
  const { result } = await drive(pipelineScript, { ...ARGS, planPath: '/p.md' }, [
    STANDARD_SETUP,
    ['^plan$', { summary: 's', commit_subject: 'c', acceptance_criteria: ['a'], must_not_change: ['b'], tasks: [], open_questions: ['Task 3 and Task 5 both claim to own WebConfig - which wins?'] }],
  ])
  assert.equal(result.status, 'needs_input')
  assert.match(result.open_questions[0], /both claim to own WebConfig/)
})

/* --- skills each stage loads -------------------------------------- */

test('deslop defers to the deslop skill instead of restating its rules', async () => {
  const { calls } = await drive(pipelineScript, ARGS, [STANDARD_SETUP,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  const d = calls.find(c => c.label === 'deslop').prompt
  assert.match(d, /Load the `deslop` skill/)
  assert.match(d, /authority on what counts as slop/)
  assert.match(d, /Never-cut list/)
})

test('the standards lens loads whichever skill the caller resolved for the stack', async () => {
  const { calls } = await drive(pipelineScript, { ...ARGS, standardsSkill: 'code-review-typescript' }, [
    STANDARD_SETUP,
    ['^implement-', { status: 'success', changed_files: ['AuthFilter.java'], diff_summary: 'auth', commit_message: 'm', interfaces_produced: [] }],
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }],
  ])
  assert.match(calls.find(c => c.label === 'review:standards').prompt, /`code-review-typescript`/)
  assert.match(calls.find(c => c.label === 'review:security').prompt, /`security-review`/)
  assert.doesNotMatch(calls.find(c => c.label === 'review:correctness').prompt, /load_first/)
})

/* The pipeline has to run on a repo in any language. A hardcoded
 * `code-review-java` would review a Go service against Java conventions and
 * report the mismatch as a finding. */
test('with no standards skill resolved the lens reads the repo and is warned off other stacks', async () => {
  const { calls } = await drive(pipelineScript, ARGS, [STANDARD_SETUP,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  const s = calls.find(c => c.label === 'review:standards').prompt
  assert.doesNotMatch(s, /code-review-java/)
  assert.match(s, /conventions from another language or framework/)
})

test('no stage hardcodes a language, a repo name, or an absolute home path', async () => {
  for (const { raw, name } of [{ ...pipelineScript, name: 'task-pipeline' }, { ...watchScript, name: 'watch-pr-comments' }]) {
    assert.doesNotMatch(raw, /\/Users\/|\/home\/[a-z]/, `${name} hardcodes someone's home directory`)
    assert.doesNotMatch(raw, /code-review-(java|typescript|python|go|kotlin)/, `${name} hardcodes one stack's review skill`)
    /* `gradlew` itself is not banned: setup's compile-scope instruction names it only
     * as one of two illustrative examples (Gradle, Maven) with an explicit fallback -
     * `leave compile_scope_command empty` - for every other build tool, which is the
     * stack-agnostic behavior this test exists to enforce, not a violation of it. */
    assert.doesNotMatch(raw, /\bjust check\b|messaging-config/, `${name} hardcodes one repo's build`)
  }
})

test('the pipeline fixer is told no human is reachable', async () => {
  const { calls } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^judge-c0$', { pass: false, scores: { criteria_met: 1, correctness: 0.5, fits_codebase: 1, simplicity: 1, test_value: 1 }, must_fix: [{ file: 'A', change: 'c', why: 'w' }], deferred: [], dropped: [], recheck_lenses: [], rationale: 'r' }],
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }],
  ])
  const f = calls.find(c => c.label === 'fix-c0-a1').prompt
  assert.match(f, /no human to ask/)
  assert.match(f, /`blocked`/)
  assert.doesNotMatch(f, /receiving-code-review/, 'that skill tells it to stop and ask - wrong for an unattended run')
})

/* --- test deslop -------------------------------------------------- */

test('the test pass runs after the code pass and is told the pyramid, not just to delete', async () => {
  const { calls, labels } = await drive(pipelineScript, ARGS, [STANDARD_SETUP,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  assert.ok(labels.indexOf('deslop-tests') > labels.indexOf('gate:post-deslop'),
    'cutting tests before the code is clean means judging tests against code that is about to change')
  const d = calls.find(c => c.label === 'deslop-tests').prompt
  assert.equal(calls.find(c => c.label === 'deslop-tests').agentType, 'shipit-test-deslop')
  assert.match(d, /earns its container start/, 'the integration-test bar must be stated, not implied')
  assert.match(d, /not for enumerating cases/)
})

/* An acceptance criterion is a promise to a human. A stage whose whole job is
 * deletion is the one stage most likely to break one by accident. */
test('tests named by the criteria or the test plan are put out of the deleter\'s reach', async () => {
  const { calls } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^plan$', { summary: 's', commit_subject: 'c', acceptance_criteria: ['RateLimitFilterTest proves the 101st request is refused'], must_not_change: [], files_to_change: [], open_questions: [], tasks: [], test_plan: ['DomainsControllerIT covers the wiring only'] }],
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }],
  ])
  const d = calls.find(c => c.label === 'deslop-tests').prompt
  assert.match(d, /RateLimitFilterTest/)
  assert.match(d, /DomainsControllerIT/)
  assert.match(d, /load-bearing and off limits/)
})

test('the gate is re-run only when tests were actually removed', async () => {
  const cut = await drive(pipelineScript, ARGS, [STANDARD_SETUP,
    ['^deslop-tests$', { removed: [{ file: 'FooIT.java', test: 'rejectsBlankName', why: 'unit test covers it', level: 'integration' }], kept: [], renamed: [], observations: [], tests_removed: 1, changed_files: ['FooIT.java'], gate_still_green: true }],
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  assert.ok(cut.labels.includes('gate:post-test-deslop'))

  const nothing = await drive(pipelineScript, ARGS, [STANDARD_SETUP,
    ['^deslop-tests$', { removed: [], kept: [], renamed: [], observations: [], tests_removed: 0, changed_files: [], gate_still_green: true }],
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  assert.ok(!nothing.labels.includes('gate:post-test-deslop'),
    'a pass that cut nothing cannot have broken anything - re-running the suite is pure cost')
  assert.equal(nothing.result.status, 'pr_opened')
})

/* --- judge / fix loop --------------------------------------------- */

test('must_fix triggers a fix cycle, then only the named lens is re-reviewed', async () => {
  let judged = 0
  const { result, labels } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^judge-c', () => (judged++ === 0
      ? { pass: false, scores: { criteria_met: 0.8, correctness: 0.7, fits_codebase: 1, simplicity: 1, test_value: 0.9 }, must_fix: [{ file: 'A.java', change: 'guard null', why: 'NPE on empty body' }], deferred: [], dropped: [], recheck_lenses: ['correctness'], rationale: 'one real NPE' }
      : { pass: true, scores: { criteria_met: 1, correctness: 1, fits_codebase: 1, simplicity: 1, test_value: 1 }, must_fix: [], deferred: [], dropped: [], recheck_lenses: [], rationale: 'clean' })],
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }],
  ])
  assert.equal(result.status, 'pr_opened')
  assert.deepEqual(has(labels, '^judge-c'), ['judge-c0', 'judge-c1'])
  assert.deepEqual(has(labels, '^fix-c0'), ['fix-c0-a1'])
  const rereviews = labels.slice(labels.indexOf('fix-c0-a1'))
  assert.deepEqual(has(rereviews, '^review:'), ['review:correctness'], 'only the lens the judge named should re-run')
})

/* Run 1 spent a third of its opus bill on a recheck that confirmed two fixes and
 * passed. Adjudication is the hard, once-per-run judgement; a recheck is "did the
 * two named things land". Only a fixer that pushed back is a real disagreement. */
test('a recheck drops to sonnet, unless the fixer argued with the finding', async () => {
  const judge = () => (
    { pass: false, scores: { criteria_met: 1, correctness: 0.5, fits_codebase: 1, simplicity: 1, test_value: 1 },
      must_fix: [{ file: 'A', change: 'c', why: 'w' }], deferred: [], dropped: [], recheck_lenses: ['correctness'], rationale: 'r' })

  const complied = await drive(pipelineScript, ARGS, [STANDARD_SETUP, ['^judge-c', judge]])
  const by = (calls, l) => calls.find(c => c.label === l)
  assert.equal(by(complied.calls, 'judge-c0').model, 'opus', 'the one real adjudication stays on the strongest model')
  assert.equal(by(complied.calls, 'judge-c1').model, 'sonnet')
  assert.equal(by(complied.calls, 'judge-c1').effort, 'high')

  const argued = await drive(pipelineScript, ARGS, [STANDARD_SETUP, ['^judge-c', judge],
    ['^fix-c0', { resolutions: [{ item: 'guard null', action: 'rejected', detail: 'already guarded upstream', evidence: 'A.java:12' }], out_of_scope_observations: [], changed_files: [] }]])
  assert.equal(by(argued.calls, 'judge-c1').model, 'opus', 'a rejected finding is a disagreement, and that is what opus is for')
})

test('a judge that names no lens re-runs the whole panel rather than trusting itself', async () => {
  let judged = 0
  const { labels, logs } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^judge-c', () => (judged++ === 0
      ? { pass: false, scores: { criteria_met: 1, correctness: 0.5, fits_codebase: 1, simplicity: 1, test_value: 1 }, must_fix: [{ file: 'A', change: 'c', why: 'w' }], deferred: [], dropped: [], recheck_lenses: [], rationale: 'r' }
      : { pass: true, scores: { criteria_met: 1, correctness: 1, fits_codebase: 1, simplicity: 1, test_value: 1 }, must_fix: [], deferred: [], dropped: [], recheck_lenses: [], rationale: 'ok' })],
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }],
  ])
  const after = labels.slice(labels.indexOf('fix-c0-a1'))
  assert.equal(has(after, '^review:').length, 3)
  assert.ok(logs.some(l => /no lenses to recheck/.test(l)))
})

test('a judge that never passes stops after the bounded number of fix cycles', async () => {
  const { result, labels } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^judge-c', { pass: false, scores: { criteria_met: 0.5, correctness: 0.5, fits_codebase: 1, simplicity: 1, test_value: 1 }, must_fix: [{ file: 'A', change: 'c', why: 'w' }], deferred: [], dropped: [], recheck_lenses: ['criteria'], rationale: 'still wrong' }],
  ])
  assert.equal(result.status, 'blocked')
  assert.match(result.reason, /did not pass after 2 fix cycle/)
  assert.deepEqual(has(labels, '^judge-c'), ['judge-c0', 'judge-c1', 'judge-c2'])
  assert.deepEqual(has(labels, '^fix-c'), ['fix-c0-a1', 'fix-c1-a1'])
})

test('a fix that breaks the gate blocks rather than proceeding to verification', async () => {
  const { result, labels } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^judge-c', { pass: false, scores: { criteria_met: 1, correctness: 0.5, fits_codebase: 1, simplicity: 1, test_value: 1 }, must_fix: [{ file: 'A', change: 'c', why: 'w' }], deferred: [], dropped: [], recheck_lenses: [], rationale: 'r' }],
    ['^gate:fix-c0', { passed: false, command: 'just check', log_path: '/l', failures: [{ what: 'test failed', message: 'x', pre_existing: false }] }],
  ])
  assert.equal(result.status, 'blocked')
  assert.match(result.reason, /gate red after fix cycle 0/)
  assert.equal(has(labels, '^verify').length, 0)
})

/* --- verification ------------------------------------------------- */

test('a refuted criterion is fixed and re-verified once', async () => {
  let v = 0
  const { result, labels } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^verify-a', () => (v++ === 0
      ? { passed: false, doctor_ok: true, evidence_dir: '/e', verdicts: [{ criterion: 'returns 429 over the limit', verdict: 'refuted', observed: 'got 200', evidence_file: '/e/rl.log' }], notes: 'no limiter wired' }
      : { passed: true, doctor_ok: true, evidence_dir: '/e', verdicts: [{ criterion: 'returns 429 over the limit', verdict: 'proven', observed: 'got 429', evidence_file: '/e/rl.log' }], notes: '' })],
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }],
  ])
  assert.equal(result.status, 'pr_opened')
  assert.deepEqual(has(labels, '^verify-a'), ['verify-a1', 'verify-a2'])
  assert.deepEqual(has(labels, '^fix-verify'), ['fix-verify-a1-a1'])
})

/* The judge already passed the diff before verify ran; a verify-fix edits
 * code after that, and nothing else ever re-judges it. This is the fix. */
test('a blocker in a verify-fix delta ships as needs_review, not a clean pr_opened', async () => {
  let v = 0
  let c = 0
  const { result, calls } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^verify-a', () => (v++ === 0
      ? { passed: false, doctor_ok: true, evidence_dir: '/e', verdicts: [{ criterion: 'returns 429 over the limit', verdict: 'refuted', observed: 'got 200', evidence_file: '/e/rl.log' }], notes: 'no limiter wired' }
      : { passed: true, doctor_ok: true, evidence_dir: '/e', verdicts: [{ criterion: 'returns 429 over the limit', verdict: 'proven', observed: 'got 429', evidence_file: '/e/rl.log' }], notes: '' })],
    /* Clean on the initial panel pass (cycle 0); the blocker only appears on
     * the delta re-review the verify-fix triggers. */
    ['^review:correctness$', () => (c++ === 0
      ? { lens: 'correctness', findings: [], coverage_notes: '' }
      : { lens: 'correctness', findings: [{ file: 'TokenBucket.java', line: 40, severity: 'blocker', quote: 'q', what: 'the fix leaks a connection on the refuted path', fix: 'close it' }], coverage_notes: '' })],
    ['^open-pr$', { pr_url: 'https://github.com/o/r/pull/9', branch: 'b', base: 'main' }],
  ])
  assert.equal(result.status, 'needs_review')
  assert.ok(result.pr?.pr_url, 'the PR still opens - the fix landed and gated clean')
  assert.equal(result.verify_fix_concerns.length, 1)
  const pr = calls.find(c => c.label === 'open-pr').prompt
  assert.match(pr, /A late fix was not re-judged/)
  assert.match(pr, /leaks a connection on the refuted path/)
})

test('a verify-fix with a clean delta still ships pr_opened', async () => {
  let v = 0
  const { result } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^verify-a', () => (v++ === 0
      ? { passed: false, doctor_ok: true, evidence_dir: '/e', verdicts: [{ criterion: 'c', verdict: 'refuted', observed: 'x', evidence_file: '/e/a.log' }], notes: '' }
      : { passed: true, doctor_ok: true, evidence_dir: '/e', verdicts: [{ criterion: 'c', verdict: 'proven', observed: 'y', evidence_file: '/e/a.log' }], notes: '' })],
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }],
  ])
  assert.equal(result.status, 'pr_opened')
  assert.equal(result.verify_fix_concerns.length, 0)
})

test('an unproven criterion is not retried blindly - it needs a human', async () => {
  const { result, labels, logs } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^verify-a', { passed: false, doctor_ok: true, evidence_dir: '/e', verdicts: [{ criterion: 'survives a broker restart', verdict: 'unproven', observed: 'no broker available locally', evidence_file: '' }], notes: '' }],
  ])
  assert.equal(result.status, 'blocked')
  assert.equal(has(labels, '^fix-verify').length, 0, 'nothing was refuted, so there is nothing to fix')
  assert.equal(has(labels, '^verify-a').length, 1)
  assert.ok(logs.some(l => /needs a human/.test(l)))
  assert.equal(result.unproven.length, 1)
})

test('unproven criteria never open a PR', async () => {
  const { result, labels } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^verify-a', { passed: false, doctor_ok: false, evidence_dir: '/e', verdicts: [{ criterion: 'c', verdict: 'refuted', observed: 'wrong', evidence_file: '/e/a.log' }], notes: '' }],
  ])
  assert.equal(result.status, 'blocked')
  assert.equal(has(labels, 'open-pr').length, 0)
  assert.deepEqual(has(labels, '^verify-a'), ['verify-a1', 'verify-a2'])
})

/* --- PR body ------------------------------------------------------ */

const PR_BODY_OVERRIDES = [
  STANDARD_SETUP,
  ['^plan$', { summary: 'Rate-limit the domains endpoint.', pr_summary: 'Callers can no longer hammer the domains endpoint: it now returns 429 past 100 requests a minute, counted per tenant.', acceptance_criteria: ['POST 101 times returns 429'], must_not_change: ['existing 201 on the first request'], files_to_change: [], open_questions: [], decisions: [{ decision: 'per-tenant bucket', why: 'tenants are the billing unit' }], test_plan: [] }],
  ['^verify-a', { passed: true, doctor_ok: true, evidence_dir: '/tmp/ev', verdicts: [{ criterion: 'POST 101 times returns 429', verdict: 'proven', observed: '429 on request 101', evidence_file: '/tmp/ev/rl.log' }], notes: '' }],
  ['^judge-c', { pass: true, scores: { criteria_met: 1, correctness: 0.95, fits_codebase: 1, simplicity: 0.9, test_value: 1 }, must_fix: [], deferred: [{ what: 'extract a helper', why: 'style only' }], dropped: [], recheck_lenses: [], rationale: 'sound' }],
  ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }],
]
const prBodyOf = calls => {
  const p = calls.find(c => c.label === 'open-pr').prompt
  return p.slice(p.indexOf('<pr_body_verbatim>'), p.indexOf('</pr_body_verbatim>'))
}

test('the PR body leads with what the change makes possible, not a plan recital', async () => {
  const { calls } = await drive(pipelineScript, ARGS, PR_BODY_OVERRIDES)
  const body = prBodyOf(calls)
  assert.match(body, /Callers can no longer hammer/, 'the summary a human reads first must be the prose summary')
  assert.match(body, /1\/1 acceptance criteria proven/)
  assert.match(body, /extract a helper/, 'a deferred finding is the one thing only the run knows')
  assert.match(body, /<details><summary>Decisions taken without asking/, 'detail belongs behind a fold')
  const full = calls.find(c => c.label === 'open-pr').prompt
  assert.match(full, /exactly as given/, 'the pr agent must be told the body is verbatim')
  assert.match(full, /--body-file/)
})

/* The first real run shipped a 6kB body that named the author's home directory
 * four times. Both are clamped in JS, not asked for in a prompt: a prompt that
 * says "be concise" is a request, and the run that ignored it is already public. */
test('the PR body contains no filesystem path from the machine that ran it', async () => {
  const { calls } = await drive(pipelineScript, ARGS, PR_BODY_OVERRIDES)
  const body = prBodyOf(calls)
  assert.doesNotMatch(body, /\/tmp\/runs|\/repo\b/, 'run dir and repo path must be rewritten out')
  assert.doesNotMatch(body, /\/Users\/|\/home\/|[A-Z]:\\/, 'no absolute path may reach a public PR')
})

test('the PR body stays inside one screen even when every stage is verbose', async () => {
  const long = n => 'x'.repeat(n)
  const { calls } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^plan$', { summary: long(3000), pr_summary: long(3000), acceptance_criteria: Array.from({ length: 40 }, (_, i) => `criterion ${i} ${long(200)}`), must_not_change: [], files_to_change: [], open_questions: [], decisions: Array.from({ length: 30 }, (_, i) => ({ decision: `d${i} ${long(400)}`, why: long(400) })), test_plan: [] }],
    ['^implement-', { status: 'success', changed_files: ['A'], diff_summary: 's', commit_message: 'm', interfaces_produced: [], deviations: Array.from({ length: 30 }, (_, i) => `dev${i} ${long(400)}`) }],
    ['^judge-c', { pass: true, scores: { criteria_met: 1, correctness: 1, fits_codebase: 1, simplicity: 1, test_value: 1 }, must_fix: [], deferred: [{ what: long(900), why: long(900) }], dropped: [], recheck_lenses: [], rationale: 'r' }],
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }],
  ])
  const body = prBodyOf(calls)
  assert.ok(body.length < 3500, `PR body is ${body.length} chars - a reviewer will not read it`)
  assert.match(body, /and \d+ more, in `20260902-101500-rate-limit`'s trace/,
    'a truncated list must say how much it dropped and where the rest lives')
})

/* --- prompt shape ------------------------------------------------- */

const DATA_TAGS = /<(your_task|acceptance_criteria|lens_findings|existing_plan|must_fix|comments|requested_changes|pr_body_verbatim|refuted_criteria|manifest_content)>/

test('long data comes first and the instruction last in every prompt that has both', async () => {
  const { calls } = await drive(pipelineScript, ARGS, [STANDARD_SETUP,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  const offenders = calls
    .filter(c => c.prompt.includes('<instruction>') && DATA_TAGS.test(c.prompt))
    .filter(c => c.prompt.indexOf('<instruction>') < c.prompt.search(DATA_TAGS))
    .map(c => c.label)
  assert.deepEqual(offenders, [], 'these prompts put the instruction before their data')
})

/* There is no `<record>` tag to grep for any more: persist() replaced that design
 * (see its own doc comment) with a dedicated `persist:<stage>` call the orchestrator
 * makes itself, so "did every stage's artifact actually get written, in order" is
 * exactly what the happy-path stage-order test already pins - archive is the one
 * stage that writes its own files directly instead of going through persist(). */
test('every stage is told where to write its artifact', async () => {
  const { calls } = await drive(pipelineScript, ARGS, [STANDARD_SETUP,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  for (const c of calls) assert.ok(c.prompt.includes(ARGS.runDir), `${c.label} does not name the run dir`)
})

/* 71% of run 1's $26 was context transport, not generation: every turn re-reads
 * the whole conversation, so the two things an agent controls - how many turns it
 * takes and how wide each one is - are the only real levers. Both rules live in the
 * shared context block so a new stage cannot be added without them. persist:* calls
 * are exempt: each is one already-complete, one-shot Bash command with nothing to
 * batch and no build output to inhale, so paying for the efficiency boilerplate
 * would only add the fixed-cost tokens DISCIPLINE exists to avoid. */
test('every stage is told how not to waste turns and not to inhale build output', async () => {
  const { calls } = await drive(pipelineScript, ARGS, [STANDARD_SETUP,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  for (const c of calls.filter(c => !c.label.startsWith('persist:'))) {
    assert.match(c.prompt, /<working_efficiently>/, `${c.label} was not given the efficiency rules`)
    assert.match(c.prompt, /Batch independent work into one message/, `${c.label} may serialize reads one per turn`)
    assert.match(c.prompt, /Never let build or test output into this conversation/, `${c.label} may inhale a build log`)
    assert.match(c.prompt, /2>&1; echo "exit=\$\?"/, `${c.label} has no redirect recipe to copy`)
  }
})

/* Three lenses each re-deriving the same diff is three copies of one read, plus
 * several turns of file-by-file walking before the review even starts. */
test('reviewers are pointed at the snapshot instead of re-deriving the diff', async () => {
  const { calls } = await drive(pipelineScript, ARGS, [STANDARD_SETUP,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  const lenses = calls.filter(c => /^review:/.test(c.label))
  assert.ok(lenses.length >= 3)
  for (const r of lenses) {
    assert.match(r.prompt, new RegExp(`${ARGS.runDir}/diff/`), `${r.label} is not told the patch exists`)
    assert.match(r.prompt, /do not re-derive it file by file/, `${r.label} may walk the change by hand`)
  }
})

test('reviewers are told to report everything, and only the judge filters', async () => {
  const { calls } = await drive(pipelineScript, ARGS, [STANDARD_SETUP,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  for (const r of calls.filter(c => /^review:/.test(c.label))) {
    assert.match(r.prompt, /do not filter/i, `${r.label} must not be told to self-filter`)
  }
  assert.match(calls.find(c => c.label === 'judge-c0').prompt, /filtering is yours alone/)
})

/* The first run's diffs were mostly empty and its deslop pass mostly a no-op,
 * because a feature arrives as new files and `git diff` does not show those. */
test('every stage that reads the change is told plain git diff hides new files', async () => {
  const { calls } = await drive(pipelineScript, ARGS, [STANDARD_SETUP,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  for (const c of calls.filter(c => /git diff/.test(c.prompt))) {
    assert.match(c.prompt, /add -A -N/, `${c.label} would read an empty change on a new-file feature`)
  }
  const snapshotters = calls.filter(c => /\.patch/.test(c.prompt))
  assert.ok(snapshotters.length >= 2, 'the change should be snapshotted at more than one point')
  for (const c of snapshotters) assert.match(c.prompt, /non-empty before you finish/, `${c.label} may archive a 0-byte patch`)
})

/* Our security lens did find the missing authorization check on this endpoint.
 * The judge dropped it as pre-existing, `dropped` reaches no one, and the PR
 * went out clean. Deferring instead costs one line in the body and reaches a
 * human. */
test('the judge may not drop a missing control on a surface this change introduces', async () => {
  const { calls } = await drive(pipelineScript, ARGS, [STANDARD_SETUP,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  const j = calls.find(c => c.label === 'judge-c0').prompt
  assert.match(j, /`dropped` is seen by nobody/, 'the judge must know what dropping costs')
  assert.match(j, /it is not this task's job to fix; it does not make it untrue/)
  assert.match(j, /never drop/i)
  assert.match(j, /When you are unsure which, defer/)
})

/* --- archive ------------------------------------------------------ */

/* archive.json from the first run said `security: findings 0` for a lens that
 * had filed two, and marked the plan artifact present "from the manifest" for a
 * file that was never written - then returned pr_ready: true. */
test('the archive agent is handed every number and forbidden from deriving one', async () => {
  const { calls, result } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^review:security$', { lens: 'security', findings: [{ file: 'A', line: 1, severity: 'major', quote: 'q', what: 'w', fix: 'f' }, { file: 'B', line: 2, severity: 'unknown', quote: 'q', what: 'w', fix: 'f' }], coverage_notes: '' }],
    ['^implement-', { status: 'success', changed_files: ['AuthFilter.java'], diff_summary: 'auth', commit_message: 'm', interfaces_produced: [] }],
    ['^open-pr$', { pr_url: 'https://github.com/o/r/pull/42', branch: 'b', base: 'main' }],
  ])
  const a = calls.find(c => c.label === 'archive').prompt
  assert.match(a, /Count nothing, total nothing, summarize nothing/)
  /* The count itself now lands in persist:manifest's prompt, not the archive
   * agent's - manifest.json is written deterministically by the orchestrator
   * (persist()), and archive only lists files and diffs against it. */
  const manifestWrite = calls.find(c => c.label === 'persist:manifest').prompt
  assert.match(manifestWrite, /"security":\s*2/, 'the per-lens count must be computed here, not by the agent')
  assert.equal(result.counts.findings_by_lens.security, 2)
  assert.equal(result.counts.findings_by_severity.unknown, 1)
})

test('a stage that left no artifact is reported as missing, not explained away', async () => {
  const { calls } = await drive(pipelineScript, ARGS, [STANDARD_SETUP,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  const a = calls.find(c => c.label === 'archive').prompt
  assert.match(a, /<stages_that_ran>/, 'the expected list must come from what ran, not a remembered glob')
  assert.match(a, /never mark it present "from the manifest"/)
  assert.doesNotMatch(a, /02-plan\.json/, 'a hardcoded artifact list goes stale the moment a stage is added')
})

/* --- persist / hydrate plumbing ------------------------------------ */

/* Before the stub told persist: calls to succeed, 16 of 19 happy-path log
 * lines were `persist could not confirm ...` - the archive machinery and every
 * nodes.jsonl write were exercised only by their failure path. */
test('a real run confirms every artifact write - no persist warnings on the happy path', async () => {
  const { logs } = await drive(pipelineScript, ARGS, [STANDARD_SETUP,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  assert.equal(logs.filter(l => /persist could not confirm/.test(l)).length, 0)
})

/* Both scripts assert `git diff` hides untracked files, `tee` is banned, artifacts are
 * saved with a quoted heredoc, and the same "efficiency" doctrine - one copy each,
 * inline, because workflow scripts cannot import. The four-substring greps below
 * catch a rewritten prompt; they do not catch one script's copy drifting from the
 * other's while both still contain the same substrings. This does. */
test('the two scripts\' shared prelude (xml/obj/strs/list/DISCIPLINE) stays byte-identical', () => {
  const slice = (raw, re) => { const m = re.exec(raw); if (!m) throw new Error('helper not found'); return m[0] }
  const HELPERS = [
    /const strs = .*$/m,
    /const obj = .*$/m,
    /const list = .*$/m,
    /const xml = .*$/m,
    /const j = .*$/m,
    /const bullets = .*$/m,
    /const stallKey = .*$/m,
  ]
  for (const re of HELPERS) {
    assert.equal(slice(pipelineScript.raw, re), slice(watchScript.raw, re), `${re} drifted between the two scripts`)
  }
  const disciplineOf = raw => {
    const start = raw.indexOf('const DISCIPLINE')
    const end = raw.indexOf('\n\n', raw.indexOf('].join', start))
    return raw.slice(start, end)
  }
  assert.equal(disciplineOf(pipelineScript.raw), disciplineOf(watchScript.raw))

  const announceOf = raw => {
    const start = raw.indexOf('const announce = id =>')
    const end = raw.indexOf('\n\n', start)
    return raw.slice(start, end)
  }
  assert.equal(announceOf(pipelineScript.raw), announceOf(watchScript.raw))
})

/* persist() itself is deliberately NOT byte-identical: watch's log line omits
 * "archive will show it missing" because watch has no archive stage. The
 * mechanism it shares - build the write command in JS, hand a fresh agent
 * nothing to do but run it - is what actually matters and is checked below,
 * on behavior rather than text. */
test('watch-pr-comments.js persists real orchestrator-held values, not agent recall', async () => {
  const { calls } = await drive(watchScript, WATCH_ARGS, [
    CLEAN_CHECKOUT([{ id: '1', author: 'a', body: 'nit', resolved: true }]),
  ])
  const write = calls.find(c => c.label === 'persist:collect')
  assert.ok(write, 'collect must be persisted via persist(), not left to record()')
  assert.match(write.prompt, /nothing in it for you to compute, reformat, or fill in/)
  assert.doesNotMatch(write.prompt, /\{\.\.\.your complete JSON result\.\.\.\}/, 'must not ask the agent to retype its own answer')
})

/* --- previously-uncovered terminal returns ------------------------- */

test('invalid_args names the missing keys instead of guessing', async () => {
  const { result } = await drive(pipelineScript, { ...ARGS, gateCommand: undefined })
  assert.equal(result.status, 'invalid_args')
  assert.deepEqual(result.missing, ['gateCommand'])
})

test('watch-pr-comments invalid_args names the missing keys', async () => {
  const { result } = await drive(watchScript, { ...WATCH_ARGS, repoPath: undefined })
  assert.equal(result.status, 'invalid_args')
  assert.deepEqual(result.missing, ['repoPath'])
})

test('setup returning no result blocks rather than crashing', async () => {
  const { result, labels } = await drive(pipelineScript, ARGS, [['^setup$', null]])
  assert.equal(result.status, 'blocked')
  assert.match(result.reason, /setup stage returned no result/)
  assert.ok(labels.includes('archive'))
})

test('a dead implementer blocks the run instead of crashing it', async () => {
  const { result } = await drive(pipelineScript, ARGS, [STANDARD_SETUP, ['^implement-t1-a1$', null]])
  assert.equal(result.status, 'blocked')
  assert.match(result.reason, /returned no result/)
})

test('the test cleanup pass breaking the gate blocks rather than shipping a red suite', async () => {
  const { result } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^deslop-tests$', { removed: [{ file: 'FooIT.java', test: 'x', why: 'y', level: 'integration' }], kept: [], renamed: [], observations: [], tests_removed: 1, changed_files: ['FooIT.java'], gate_still_green: true }],
    ['^gate:post-test-deslop$', { passed: false, command: 'just check', log_path: '/l', failures: [{ what: 'NoSuchMethod', message: 'x', pre_existing: false }] }],
  ])
  assert.equal(result.status, 'blocked')
  assert.match(result.reason, /test cleanup pass broke the gate/)
})

test('a dead judge blocks the run instead of crashing it', async () => {
  const { result } = await drive(pipelineScript, ARGS, [STANDARD_SETUP, ['^judge-c0$', null]])
  assert.equal(result.status, 'blocked')
  assert.match(result.reason, /judge returned no result/)
})

test('a dead verify blocks the run instead of crashing it', async () => {
  const { result } = await drive(pipelineScript, ARGS, [STANDARD_SETUP, ['^verify-a1$', null]])
  assert.equal(result.status, 'blocked')
  assert.match(result.reason, /verify stage returned no result/)
})

/* Run 2 passed the judge on the last allowed cycle after 2h51m and 8 builds -
 * one more must_fix item and all of it would have been silently discarded.
 * A `blocked` exit with real, gated code in the tree must try to land it. */
test('a blocked exit with a green gate lands the work as a draft instead of discarding it', async () => {
  const { calls, labels } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^judge-c', { pass: false, scores: { criteria_met: 0.9, correctness: 0.9, fits_codebase: 1, simplicity: 1, test_value: 1 }, must_fix: [{ file: 'A', change: 'c', why: 'w' }], deferred: [], dropped: [], recheck_lenses: ['criteria'], rationale: 'still wrong' }],
    ['^land-wip$', { landed: true, pr_url: 'https://github.com/o/r/pull/99', branch: 'shipit/wip/x', evidence: '' }],
  ])
  assert.ok(labels.includes('land-wip'))
  const wip = calls.find(c => c.label === 'land-wip').prompt
  assert.match(wip, /DRAFT pull request/)
  assert.match(wip, /shipit\/wip\//)
})

/* A stop with nothing changed - baseline_red precedes any change entirely -
 * must not spend a turn asking an agent to look for work that cannot exist. */
test('a baseline_red exit never tries to land work that was never written', async () => {
  const { labels } = await drive(pipelineScript, ARGS, [
    ['^setup$', { run_dir_ready: true, baseline_passed: false, size: 'standard', size_reason: 'x', baseline_failures: ['3 tests already failing'] }],
  ])
  assert.equal(labels.filter(l => l === 'land-wip').length, 0)
})

test('a run that already opened a PR never spawns a second, redundant land-wip', async () => {
  const { labels } = await drive(pipelineScript, ARGS, [STANDARD_SETUP,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  assert.equal(labels.filter(l => l === 'land-wip').length, 0)
})

test('a near-exhausted budget stops before Implement instead of throwing mid-gate', async () => {
  const tightBudget = { total: 100_000, spent: () => 90_000, remaining: () => 10_000 }
  const { result, labels } = await drive(pipelineScript, ARGS, [STANDARD_SETUP], tightBudget)
  assert.equal(result.status, 'budget_exhausted')
  assert.match(result.reason, /before Implement/)
  assert.equal(has(labels, '^implement-').length, 0)
  assert.ok(labels.includes('archive'))
})

test('no budget target set means no budget check ever fires', async () => {
  const { result } = await drive(pipelineScript, ARGS, [STANDARD_SETUP,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  assert.equal(result.status, 'pr_opened')
})

test('a PR that could not be opened is reported distinctly from a broken gate', async () => {
  const { result, labels } = await drive(pipelineScript, ARGS, [STANDARD_SETUP, ['^open-pr$', { pr_url: '', branch: '', base: '' }]])
  assert.equal(result.status, 'pr_failed')
  assert.match(result.reason, /complete and verified, but the PR could not be opened/)
  assert.ok(labels.includes('archive'))
})

/* A throw anywhere in the run - an unsatisfiable schema, a harness fault, the
 * budget ceiling agent() enforces - used to skip finish() entirely and lose
 * every prior stage's trace. This is exactly what happened to the run that
 * was re-invoked mid-flight and left no manifest at all. */
test('a thrown error still reaches finish() instead of losing the run\'s trace', async () => {
  const { result, labels } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^plan$', () => { throw new Error('the harness died mid-call') }],
  ])
  assert.equal(result.status, 'crashed')
  assert.match(result.reason, /the harness died mid-call/)
  assert.ok(labels.includes('archive'), 'a crash must still archive whatever ran before it')
})

test('a gate red after a verify fix blocks rather than re-verifying broken code', async () => {
  const { result } = await drive(pipelineScript, ARGS, [
    STANDARD_SETUP,
    ['^verify-a1$', { passed: false, doctor_ok: true, evidence_dir: '/e', verdicts: [{ criterion: 'c', verdict: 'refuted', observed: 'wrong', evidence_file: '/e/a.log' }], notes: '' }],
    ['^gate:fix-verify-a1', { passed: false, command: 'just check', log_path: '/l', failures: [{ what: 'x', message: 'y', pre_existing: false }] }],
  ])
  assert.equal(result.status, 'blocked')
  assert.match(result.reason, /gate red after a verification fix/)
})

/* --- resume / checkpoint / stage selection ------------------------- */

/** Builds the exact text format hydrate()'s parseHydrate() expects: one
 * marker block per artifact, then the current tree's fingerprint. */
function hydrateBlob(files, fingerprint) {
  const parts = Object.entries(files).map(([path, obj]) => `===SHIPIT_ARTIFACT:${path}===\n${JSON.stringify(obj, null, 2)}\n`)
  parts.push(`===SHIPIT_CURRENT_FINGERPRINT===\n${fingerprint}`)
  return parts.join('\n')
}
const RESUME_ARGS = { ...ARGS, resume: true }

test('a resumed run with only setup cached skips the baseline gate but implements live', async () => {
  const blob = hydrateBlob({ '00-setup.json': { run_dir_ready: true, baseline_passed: true, size: 'standard', size_reason: 'x', repo_notes: '', baseline_log: '', baseline_failures: [] } }, 'fp1')
  const { labels, logs } = await drive(pipelineScript, RESUME_ARGS, [
    ['^hydrate$', blob],
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }],
  ])
  assert.equal(has(labels, '^setup$').length, 0, 'setup must not re-run once hydrated')
  assert.ok(logs.some(l => /setup hydrated from cache/.test(l)))
  assert.ok(labels.includes('implement-t1-a1'), 'nothing cached for implement - it must run live')
})

test('a resumed run whose tree matches the latest gate hydrates setup, plan, and the cached task', async () => {
  const setupArtifact = { run_dir_ready: true, baseline_passed: true, size: 'standard', size_reason: 'x', repo_notes: '', baseline_log: '', baseline_failures: [] }
  const planArtifact = { summary: 's', pr_summary: 'p', commit_subject: 'c', acceptance_criteria: ['a'], must_not_change: ['b'], open_questions: [], tasks: [{ id: 't1', title: 'task one', files: [], steps: [], verification: 'x', consumes: [], produces: [] }] }
  const implArtifact = { status: 'success', changed_files: ['A.java'], diff_summary: 'did it', commit_message: 'feat: x', interfaces_produced: [] }
  const gateArtifact = { passed: true, command: 'just check', log_path: '/l', failures: [], tree_fingerprint: 'fp-match' }
  const blob = hydrateBlob({
    '00-setup.json': setupArtifact,
    '02-plan.json': planArtifact,
    '03-implement.t1.a1.json': implArtifact,
    'gates/01-implement-t1-a1.json': gateArtifact,
  }, 'fp-match')
  const { labels, logs } = await drive(pipelineScript, RESUME_ARGS, [
    ['^hydrate$', blob],
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }],
  ])
  assert.equal(has(labels, '^setup$').length, 0)
  assert.equal(has(labels, '^plan$').length, 0)
  assert.equal(has(labels, '^implement-t1-a1$').length, 0, 'the cached task must not re-run')
  assert.ok(logs.some(l => /tree fingerprint matches/.test(l)))
  assert.ok(logs.some(l => /implement hydrated 1\/1 task/.test(l)))
  /* Nothing cached past implement - deslop onward must still run live. */
  assert.ok(labels.includes('deslop'))
})

test('a fingerprint mismatch forces implement to re-run live even though a cached attempt exists', async () => {
  const setupArtifact = { run_dir_ready: true, baseline_passed: true, size: 'standard', size_reason: 'x', repo_notes: '', baseline_log: '', baseline_failures: [] }
  const gateArtifact = { passed: true, command: 'just check', log_path: '/l', failures: [], tree_fingerprint: 'fp-old' }
  const blob = hydrateBlob({
    '00-setup.json': setupArtifact,
    '03-implement.t1.a1.json': { status: 'success', changed_files: ['A.java'], diff_summary: 'x', commit_message: 'c', interfaces_produced: [] },
    'gates/01-implement-t1-a1.json': gateArtifact,
  }, 'fp-current-differs')
  const { labels, logs } = await drive(pipelineScript, RESUME_ARGS, [
    ['^hydrate$', blob],
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }],
  ])
  assert.equal(has(labels, '^setup$').length, 0, 'setup predates mutation - still safe to hydrate')
  assert.ok(labels.includes('implement-t1-a1'), 'the tree moved since the cached gate - implement must run live')
  assert.ok(logs.some(l => /does NOT match/.test(l)))
})

test('a fully-cached run does not re-open a duplicate PR', async () => {
  const gateArtifact = { passed: true, command: 'just check', log_path: '/l', failures: [], tree_fingerprint: 'fp-done' }
  const blob = hydrateBlob({
    '00-setup.json': { run_dir_ready: true, baseline_passed: true, size: 'standard', size_reason: 'x', repo_notes: '', baseline_log: '', baseline_failures: [] },
    '02-plan.json': { summary: 's', pr_summary: 'p', commit_subject: 'c', acceptance_criteria: ['a'], must_not_change: ['b'], open_questions: [], tasks: [] },
    '03-implement.t1.a1.json': { status: 'success', changed_files: ['A.java'], diff_summary: 'x', commit_message: 'c', interfaces_produced: [] },
    'gates/01-implement-t1-a1.json': gateArtifact,
    '04-deslop.json': { removed: [], left_alone: [], net_lines_delta: 0, changed_files: [], behavior_preserved: true },
    '04b-deslop-tests.json': { removed: [], kept: [], renamed: [], observations: [], tests_removed: 0, changed_files: [], gate_still_green: true },
    '06-judge.c0.json': { pass: true, scores: { criteria_met: 1, correctness: 1, fits_codebase: 1, simplicity: 1, test_value: 1 }, must_fix: [], deferred: [], dropped: [], recheck_lenses: [], rationale: 'r' },
    '08-verify.a1.json': { passed: true, doctor_ok: true, evidence_dir: '/e', verdicts: [], notes: '' },
    '09-pr.json': { pr_url: 'https://github.com/o/r/pull/7', branch: 'b', base: 'main' },
  }, 'fp-done')
  const { result, labels } = await drive(pipelineScript, RESUME_ARGS, [['^hydrate$', blob]])
  assert.equal(result.status, 'pr_opened')
  assert.equal(result.pr.pr_url, 'https://github.com/o/r/pull/7')
  assert.equal(has(labels, '^open-pr$').length, 0, 'a fully-hydrated run must not open a second PR')
})

test('--stop-after returns a checkpoint without running later stages', async () => {
  const { result, labels } = await drive(pipelineScript, { ...ARGS, stopAfter: 'plan' }, [STANDARD_SETUP])
  assert.equal(result.status, 'stopped_early')
  assert.equal(result.stage, 'plan')
  assert.equal(has(labels, '^implement-').length, 0)
  assert.ok(labels.includes('archive'), 'a checkpoint stop still archives')
})

test('--from without --resume is rejected before anything runs', async () => {
  const { result, labels } = await drive(pipelineScript, { ...ARGS, fromStage: 'judge' })
  assert.equal(result.status, 'invalid_args')
  assert.match(result.reason, /--from requires --resume/)
  assert.deepEqual(labels, [])
})

test('an unknown stage name is rejected rather than silently ignored', async () => {
  const { result } = await drive(pipelineScript, { ...ARGS, stopAfter: 'nonexistent-stage' })
  assert.equal(result.status, 'invalid_args')
  assert.match(result.reason, /unknown stage/)
})

/* --- static guards ------------------------------------------------ */

test('neither script uses the non-deterministic globals that break resume', () => {
  for (const s of [pipelineScript, watchScript]) {
    assert.doesNotMatch(s.raw, /Date\.now\(\)/)
    assert.doesNotMatch(s.raw, /Math\.random\(\)/)
    assert.doesNotMatch(s.raw, /new Date\(\s*\)/)
  }
})

/* One `tee` costs the rest of the conversation: a ~34k-token build log is written to
 * cache once and then re-read on every turn that follows. The gate stage did exactly
 * this eight times in run 1, and the wording is what other stages copy. */
test('no stage anywhere is told to tee a build into its own context', () => {
  for (const s of [pipelineScript, watchScript]) {
    for (const m of s.raw.matchAll(/^.*\btee\b.*$/gm)) {
      assert.match(m[0], /Never pipe a build through|Redirect, never tee|do not tee it|do not tee any of it/,
        `an instruction still asks an agent to tee: ${m[0].trim()}`)
    }
  }
})

test('no script asks for worktree isolation - the caller owns the checkout', () => {
  for (const s of [pipelineScript, watchScript]) {
    assert.doesNotMatch(s.raw, /isolation:/, 'a per-agent worktree would hide the change from the gate')
  }
})

test('meta declares a phase entry for every phase the script enters', async () => {
  const { phases } = await drive(pipelineScript, ARGS, [STANDARD_SETUP,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  const declared = [...pipelineScript.raw.matchAll(/\{ title: '([^']+)'/g)].map(m => m[1])
  for (const p of new Set(phases)) assert.ok(declared.includes(p), `phase('${p}') has no meta entry`)
})

/* --- watch-pr-comments -------------------------------------------- */

const WATCH_ARGS = { prNumber: 42, repoPath: '/repo', runDir: '/tmp/runs/pr-42', runId: 'pr-42', gateCommand: 'just check' }
const CLEAN_CHECKOUT = comments => ['^collect$', { on_branch: 'feat/rl', head_sha: 'abc', base_branch: 'main', tree_clean: true, pr_state: 'OPEN', comments, blocked_reason: '' }]

test('a dirty tree stops the PR follow-up rather than stashing someone\'s work', async () => {
  const { result, labels } = await drive(watchScript, WATCH_ARGS, [
    ['^collect$', { on_branch: 'feat/rl', tree_clean: false, comments: [], blocked_reason: 'M src/App.java' }],
  ])
  assert.equal(result.status, 'blocked')
  assert.match(result.reason, /M src\/App\.java/)
  assert.deepEqual(labels, ['collect', 'persist:collect', 'persist:manifest'])
})

test('a PR with only resolved threads exits without spending a triage', async () => {
  const { result, labels } = await drive(watchScript, WATCH_ARGS, [
    CLEAN_CHECKOUT([{ id: '1', author: 'a', body: 'nit', resolved: true }]),
  ])
  assert.equal(result.status, 'nothing_to_do')
  assert.deepEqual(labels, ['collect', 'persist:collect', 'persist:manifest'])
})

test('reply-only comments are answered without touching the code', async () => {
  const { result, labels, calls } = await drive(watchScript, WATCH_ARGS, [
    CLEAN_CHECKOUT([{ id: '1', author: 'a', body: 'why a bucket per tenant?', resolved: false }]),
    ['^triage$', { items: [{ id: '1', kind: 'question', ask: 'why per tenant', reply: 'Tenants are the billing unit — see RateLimiter.java:31.' }], summary: 'one question' }],
    ['^publish$', { pushed: false, commit_sha: '', replies_posted: 1, failures: [] }],
  ])
  assert.deepEqual(has(labels, '^(collect|triage|publish)$'), ['collect', 'triage', 'publish'])
  assert.equal(result.changed, 0)
  const pub = calls.find(c => c.label === 'publish').prompt
  assert.match(pub, /nothing to push/)
  assert.match(pub, /Tenants are the billing unit/)
})

test('requested changes are applied by a single serialized agent, then pushed', async () => {
  const { result, labels, calls } = await drive(watchScript, WATCH_ARGS, [
    CLEAN_CHECKOUT([
      { id: '1', author: 'a', body: 'this leaks a connection', resolved: false, file: 'A.java', line: 20 },
      { id: '2', author: 'b', body: 'and here too', resolved: false, file: 'B.java', line: 8 },
    ]),
    ['^triage$', { items: [
      { id: '1', kind: 'code_change', ask: 'close the connection', change: 'use try-with-resources', reply: 'Done.', file: 'A.java', line: 20 },
      { id: '2', kind: 'code_change', ask: 'same', change: 'use try-with-resources', reply: 'Done.', file: 'B.java', line: 8 },
    ], summary: 'two leaks' }],
    ['^address-a1$', { resolutions: [
      { id: '1', action: 'fixed', detail: 'wrapped in try-with-resources', evidence: '' },
      { id: '2', action: 'rejected', detail: 'this one is a field, closed in @PreDestroy', evidence: 'B.java:44' },
    ], changed_files: ['A.java'], out_of_scope_observations: [] }],
    ['^publish$', { pushed: true, commit_sha: 'ff00', replies_posted: 2, failures: [] }],
  ])
  assert.equal(result.status, 'addressed')
  assert.deepEqual(has(labels, '^address-a'), ['address-a1'], 'one agent, not one per comment - they share a branch')
  const pub = calls.find(c => c.label === 'publish').prompt
  assert.match(pub, /wrapped in try-with-resources/)
  assert.match(pub, /closed in @PreDestroy/, 'a rejection must reach the reviewer')
  assert.match(pub, /Never force-push/)
  const addr = calls.find(c => c.label === 'address-a1').prompt
  assert.match(addr, /superpowers:receiving-code-review/, 'human feedback on a live PR is what that skill is for')
  assert.match(addr, /push back with technical reasoning/)
  assert.match(addr, /you cannot/, 'its stop-and-ask step needs the no-channel adaptation')
})

test('a red gate on the PR branch pushes nothing and posts nothing', async () => {
  const { result, labels } = await drive(watchScript, WATCH_ARGS, [
    CLEAN_CHECKOUT([{ id: '1', author: 'a', body: 'fix this', resolved: false }]),
    ['^triage$', { items: [{ id: '1', kind: 'code_change', ask: 'x', change: 'y', reply: 'Done.' }], summary: 's' }],
    ['^gate-a', { passed: false, command: 'just check', log_path: '/l', failures: [{ what: 'test failed', message: 'boom', pre_existing: false }] }],
  ])
  assert.equal(result.status, 'blocked')
  assert.match(result.reason, /nothing was pushed/)
  assert.equal(has(labels, 'publish').length, 0)
  assert.deepEqual(has(labels, '^address-a'), ['address-a1', 'address-a2'])
})

/* The follow-up path runs the same expensive gate against the same repo, so it needs
 * the same two rules - and persist(), ported from task-pipeline.js, so an artifact
 * is written from the value the orchestrator already holds rather than asked of the
 * same agent that just answered it (the exact "write a file" phrasing that cost the
 * task pipeline its plan, before persist() existed). */
test('the follow-up path carries the same efficiency rules and persists the same way', async () => {
  const { calls } = await drive(watchScript, WATCH_ARGS, [
    CLEAN_CHECKOUT([{ id: '1', author: 'a', body: 'fix this', resolved: false }]),
    ['^triage$', { items: [{ id: '1', kind: 'code_change', ask: 'x', change: 'y', reply: 'Done.' }], summary: 's' }],
    ['^publish$', { pushed: true, commit_sha: 'ff', replies_posted: 1, failures: [] }],
  ])
  assert.ok(calls.length >= 3)
  for (const c of calls.filter(c => !c.label.startsWith('persist:'))) {
    assert.match(c.prompt, /<working_efficiently>/, `${c.label} was not given the efficiency rules`)
    assert.match(c.prompt, /Never let build or test output into this conversation/, `${c.label} may inhale a build log`)
  }
  for (const c of calls.filter(c => c.label.startsWith('persist:'))) {
    assert.match(c.prompt, /SHIPIT_EOF/, `${c.label} is not writing via the quoted heredoc`)
  }
})


/* --- plugin install, model choice, observability ------------------- */

/* Installed as a plugin, Claude Code scopes every agent under the plugin name
 * (`claude plugin validate .` lists them as `shipit:shipit-gate`, ...). A bare
 * agentType would then name an agent that does not exist. */
test('an agent namespace prefixes every named agent, in both scripts', async () => {
  const runs = [
    await drive(pipelineScript, { ...ARGS, agentNamespace: 'shipit:' }, [STANDARD_SETUP,
      ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]]),
    await drive(watchScript, { ...WATCH_ARGS, agentNamespace: 'shipit:' }, [
      CLEAN_CHECKOUT([{ id: '1', author: 'a', body: 'fix this', resolved: false }]),
      ['^triage$', { items: [{ id: '1', kind: 'code_change', ask: 'x', change: 'y', reply: 'Done.' }], summary: 's' }],
      ['^publish$', { pushed: true, commit_sha: 'ff', replies_posted: 1, failures: [] }],
    ]),
  ]
  for (const { calls } of runs) {
    const named = calls.filter(c => c.agentType)
    assert.ok(named.length > 5)
    for (const c of named) assert.match(c.agentType, /^shipit:shipit-[a-z-]+$/, `${c.label} ran ${c.agentType}`)
  }
  const { calls } = await drive(pipelineScript, ARGS, [STANDARD_SETUP, ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  for (const c of calls.filter(c => c.agentType)) assert.match(c.agentType, /^shipit-[a-z-]+$/, 'a copy install keeps bare names')
})

test('a malformed agent namespace is rejected before anything runs', async () => {
  for (const script of [pipelineScript, watchScript]) {
    const base = script === pipelineScript ? ARGS : WATCH_ARGS
    const { result, calls } = await drive(script, { ...base, agentNamespace: 'shipit' })
    assert.equal(result.status, 'invalid_args')
    assert.equal(calls.length, 0)
  }
})

test('the strong model is configurable, and only the adjudicating stages move to it', async () => {
  const kinds = ['NullPointerException', 'ArrayIndexOutOfBoundsException', 'ClassCastException']
  let n = 0
  const { calls, logs } = await drive(pipelineScript, { ...ARGS, strongModel: 'fable' }, [
    STANDARD_SETUP,
    ['^gate:implement', () => ({ passed: false, command: 'x', log_path: '/l', failures: [{ what: kinds[n++], message: 'boom' }] })],
  ])
  const by = l => calls.find(c => c.label === l)
  assert.equal(by('plan').model, 'fable')
  assert.equal(by('implement-t1-a3').model, 'fable')
  assert.equal(by('implement-t1-a1').model, 'sonnet')
  assert.equal(by('locate:symbols').model, 'haiku')
  assert.ok(logs.some(l => /escalating to fable/.test(l)))
  const judged = await drive(pipelineScript, { ...ARGS, strongModel: 'fable' }, [STANDARD_SETUP, ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  assert.equal(judged.calls.find(c => c.label === 'judge-c0').model, 'fable')
  const watched = await drive(watchScript, { ...WATCH_ARGS, strongModel: 'fable' }, [
    CLEAN_CHECKOUT([{ id: '1', author: 'a', body: 'why?', resolved: false }]),
  ])
  assert.equal(watched.calls.find(c => c.label === 'triage').model, 'fable')
})

test('bookkeeping agents run on the narrow recorder definition, not a generic agent', async () => {
  const { calls } = await drive(pipelineScript, { ...ARGS, resume: true }, [STANDARD_SETUP,
    ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  const bookkeeping = calls.filter(c => c.label.startsWith('persist:') || c.label === 'hydrate')
  assert.ok(bookkeeping.length > 10)
  for (const c of bookkeeping) assert.equal(c.agentType, 'shipit-recorder', `${c.label} ran as ${c.agentType}`)
})

/* Runs the exact shell a persist agent would be handed, in a temp run dir, so
 * the timeline line is checked as the JSON a reader actually gets - not as a
 * string that merely looks right. */
const commandOf = prompt => /<command>\n([\s\S]*?)\n<\/command>/.exec(prompt)[1]
function runPersistCommands(calls, dir) {
  for (const c of calls.filter(c => c.label.startsWith('persist:'))) {
    const out = execFileSync('bash', ['-c', commandOf(c.prompt)], { encoding: 'utf8' })
    assert.match(out, /PERSISTED/, `${c.label} did not write its artifact`)
  }
  const lines = f => readFileSync(join(dir, f), 'utf8').trim().split('\n').map(l => JSON.parse(l))
  return { timeline: lines('timeline.jsonl'), nodes: lines('nodes.jsonl'), manifest: JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) }
}

test('every timeline line is valid JSON carrying the stage, its artifact, model and verdict', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'shipit-test-'))
  try {
    const { calls } = await drive(pipelineScript, { ...ARGS, runDir: dir, startedAt: '2026-09-02T10:15:00Z' }, [STANDARD_SETUP,
      ['^open-pr$', { pr_url: 'https://github.com/o/r/pull/42', branch: 'b', base: 'main' }]])
    const { timeline, nodes } = runPersistCommands(calls, dir)
    for (const t of timeline) {
      assert.match(t.at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/, `${t.stage} has no timestamp`)
      assert.equal(t.event, 'completed')
      assert.ok(t.artifact, `${t.stage} names no artifact`)
    }
    const gate = timeline.find(t => t.stage === 'gate-implement-t1-a1')
    assert.deepEqual({ type: gate.type, model: gate.model, ok: gate.ok, artifact: gate.artifact },
      { type: 'gate', model: 'haiku', ok: true, artifact: 'gates/01-implement-t1-a1.json' })
    assert.equal(timeline.find(t => t.stage === 'judge-c0').ok, true)
    assert.equal(timeline.find(t => t.stage === 'plan').model, 'opus')
    assert.equal(timeline.find(t => t.stage === 'plan').ok, undefined, 'a stage with no verdict claims none')
    assert.ok(nodes.some(n => n.id === 'plan' && n.type === 'plan'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the manifest records the start time, model choice, attempts, and one record per stage', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'shipit-test-'))
  try {
    const { calls } = await drive(pipelineScript, { ...ARGS, runDir: dir, startedAt: '2026-09-02T10:15:00Z' }, [
      STANDARD_SETUP,
      ['^gate:implement-t1-a1$', { passed: false, command: 'x', log_path: '/l', failures: [{ what: 'compile', message: 'boom' }] }],
      ['^open-pr$', { pr_url: 'https://github.com/o/r/pull/42', branch: 'b', base: 'main' }],
    ], { total: 5_000_000, spent: () => 0, remaining: () => 5_000_000 })
    const { manifest: m } = runPersistCommands(calls, dir)
    assert.equal(m.status, 'pr_opened')
    assert.equal(m.started_at, '2026-09-02T10:15:00Z')
    assert.equal(m.strong_model, 'opus')
    assert.equal(m.budget_total, 5_000_000)
    assert.deepEqual(
      { g: m.counts.gate_runs, f: m.counts.gates_failed, i: m.counts.implement_attempts, v: m.counts.verify_attempts },
      { g: 2, f: 1, i: 2, v: 1 })
    const rec = id => m.stage_records.find(r => r.stage === id)
    assert.deepEqual(rec('gate-implement-t1-a1'), { stage: 'gate-implement-t1-a1', type: 'gate', model: 'haiku', effort: 'low', agent_type: 'shipit-gate', ok: false })
    assert.equal(rec('implement-t1-a1').task_id, 't1')
    assert.equal(rec('judge-c0').cycle, 0)
    assert.equal(rec('verify-a1').ok, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('an older caller that passes no start time still writes a valid manifest', async () => {
  const { calls } = await drive(pipelineScript, ARGS, [STANDARD_SETUP, ['^open-pr$', { pr_url: 'u', branch: 'b', base: 'main' }]])
  const m = JSON.parse(/<<'SHIPIT_EOF'\n([\s\S]*?)\nSHIPIT_EOF/.exec(calls.find(c => c.label === 'persist:manifest').prompt)[1])
  assert.equal(m.started_at, null)
  assert.equal(m.budget_total, null)
  assert.equal(m.schema_version, 1)
})

/* --- install surface: agent files, plugin manifest ----------------- */

const AGENTS_DIR = new URL('../.claude/agents/', import.meta.url)
const agentFiles = readdirSync(AGENTS_DIR).filter(f => f.endsWith('.md'))
const frontmatter = f => {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(readFileSync(new URL(f, AGENTS_DIR), 'utf8'))
  return Object.fromEntries(m[1].split('\n').map(l => /^([A-Za-z]+):\s*(.*)$/.exec(l)).filter(Boolean).map(x => [x[1], x[2]]))
}
/* The fields the sub-agents docs list for a plugin agent. Anything else is
 * ignored at load, or - permissionMode, hooks, mcpServers - ignored for plugin
 * agents only, which would make the plugin and the .claude/ copy behave apart. */
const PLUGIN_AGENT_FIELDS = new Set(['name', 'description', 'model', 'effort', 'maxTurns', 'autoCompactWindow', 'tools',
  'disallowedTools', 'skills', 'memory', 'background', 'omitClaudeMd', 'isolation', 'color', 'experimental'])

test('every agent a script names has a definition, and every definition loads the same as a plugin', () => {
  const named = new Set()
  for (const s of [pipelineScript, watchScript]) {
    for (const m of s.raw.matchAll(/AT\('([a-z-]+)'\)|agentType: '([a-z-]+)'/g)) named.add(m[1] ?? m[2])
  }
  const defined = new Set(agentFiles.map(f => frontmatter(f).name))
  for (const n of named) assert.ok(defined.has(n), `${n} is used but has no .claude/agents file`)
  for (const f of agentFiles) {
    const fm = frontmatter(f)
    assert.equal(`${fm.name}.md`, f, `${f}: name does not match the file`)
    for (const k of Object.keys(fm)) assert.ok(PLUGIN_AGENT_FIELDS.has(k), `${f}: \`${k}\` is not a plugin agent field`)
    assert.match(fm.model, /^(haiku|sonnet|opus|fable|inherit)$/, `${f}: pin a model alias, not a dated id`)
  }
})

test('the plugin manifest lists every agent and points at the same skills and workflows the copy install uses', () => {
  const manifest = JSON.parse(readFileSync(new URL('../.claude-plugin/plugin.json', import.meta.url), 'utf8'))
  const listed = manifest.agents.map(p => p.replace('./.claude/agents/', '')).sort()
  assert.deepEqual(listed, agentFiles.slice().sort(), 'plugin.json agents drifted from .claude/agents/')
  assert.deepEqual(manifest.skills, ['./.claude/skills/'])
  assert.equal(manifest.workflows, './.claude/workflows/')
  const market = JSON.parse(readFileSync(new URL('../.claude-plugin/marketplace.json', import.meta.url), 'utf8'))
  assert.equal(market.plugins[0].name, manifest.name)
  assert.equal(market.plugins[0].source, './')
})

test('the gate agent is never told to tee, and cannot write files', () => {
  const body = readFileSync(new URL('shipit-gate.md', AGENTS_DIR), 'utf8')
  assert.doesNotMatch(body, /^\d\. Tee/m)
  assert.doesNotMatch(frontmatter('shipit-gate.md').tools, /\bWrite\b/)
})

/* ------------------------------------------------------------------ */

let failed = 0
for (const t of tests) {
  try {
    await t.fn()
    console.log(`  ok   ${t.name}`)
  } catch (e) {
    failed++
    console.log(`  FAIL ${t.name}\n       ${String(e.message).split('\n').join('\n       ')}`)
  }
}
console.log(`\n${tests.length - failed}/${tests.length} passed`)
process.exit(failed ? 1 : 0)
