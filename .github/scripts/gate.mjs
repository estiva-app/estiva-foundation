// Which checks a change needs, and whether they all passed. Run by
// .github/workflows/gate.yml, which says why.
//
//   node gate.mjs applies   prints `<check>=true|false` per check, for GITHUB_OUTPUT
//   node gate.mjs verdict   exits 1 unless every check that applies succeeded

import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'

// A check runs when a changed file is one of these, or under one ending in `/`.
const PATHS = {
  conversation: ['packages/conversation/', 'packages/protocol/', 'tsconfig.base.json', 'tsconfig.base.test.json'],
  hello: ['packages/hello/', 'tsconfig.base.json'],
  identity: ['packages/identity/', 'tsconfig.base.json'],
  'install-action': ['.github/actions/install/'],
  interop: ['packages/interop/', 'packages/conversation/', 'packages/protocol/', 'tsconfig.base.json', 'tsconfig.base.test.json'],
  // Builds on protocol, conversation and interop, so a change to any runs it.
  launcher: ['packages/launcher/', 'packages/interop/', 'packages/conversation/', 'packages/protocol/', 'tsconfig.base.json'],
  platform: ['packages/platform/', 'tsconfig.base.json', 'tsconfig.base.test.json'],
  protocol: ['packages/protocol/', 'tsconfig.base.json', 'tsconfig.base.test.json'],
}

// A change to the gate itself runs everything.
const GATE = ['.github/workflows/gate.yml', '.github/scripts/gate.mjs']

const matches = (file, paths) => paths.some((p) => (p.endsWith('/') ? file.startsWith(p) : file === p))

function changedFiles() {
  // --no-renames, so a file moved out of a package counts as a change to it.
  return execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', process.env.BASE, 'HEAD'], {
    encoding: 'utf8',
  })
    .split('\0')
    .filter(Boolean)
}

const mode = process.argv[2]

if (mode === 'applies') {
  const files = changedFiles()
  const all = files.some((f) => matches(f, GATE))
  for (const [check, paths] of Object.entries(PATHS)) {
    const own = [...paths, `.github/workflows/check-${check}.yml`]
    console.log(`${check}=${all || files.some((f) => matches(f, own))}`)
  }
} else if (mode === 'verdict') {
  const needs = JSON.parse(process.env.NEEDS)
  const problems = []
  if (needs.changes?.result !== 'success') problems.push('could not tell which checks apply')

  // From the files, not only from PATHS: `interop` once shipped four releases
  // with no check, and nothing reported it. A package without a check fails
  // here, and so does a workflow nobody calls.
  const packages = readdirSync('packages', { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
  const workflows = readdirSync('.github/workflows')
    .map((f) => /^check-(.+)\.ya?ml$/.exec(f)?.[1])
    .filter(Boolean)
  for (const check of new Set([...packages, ...workflows, ...Object.keys(PATHS)])) {
    const result = needs[check]?.result
    const applies = needs.changes?.outputs?.[check]
    if (!result || !applies) problems.push(`${check}: not wired into gate.yml and gate.mjs`)
    else if (applies === 'true' ? result !== 'success' : result !== 'skipped') problems.push(`${check}: ${result}`)
    else console.log(`${check}: ${applies === 'true' ? 'passed' : 'does not apply'}`)
  }
  for (const p of problems) console.log(`::error::${p}`)
  if (problems.length) process.exit(1)
} else {
  throw new Error(`unknown mode: ${mode}`)
}
