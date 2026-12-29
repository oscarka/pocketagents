#!/usr/bin/env node
// Automated Agent-Native Distribution Sync & Parity Checker
// Usage:
//   node scripts/sync-agent-distribution.mjs --check   (CI strict verification)
//   node scripts/sync-agent-distribution.mjs --write   (Sync versions & mirror skills into Codex plugin)

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..')

const VERSIONED_JSON_FILES = [
  'dsh-feishu/package.json',
  'plugin.json',
  '.claude-plugin/plugin.json',
  '.codex-plugin/plugin.json',
  'plugins/pocketagents/.codex-plugin/plugin.json',
  'server.json',
]

const VERSIONED_TEXT_FILES = [
  { path: 'llms.txt', pattern: /^Version:\s*([^\s]+)$/m, replace: v => `Version: ${v}` },
  { path: 'llms-full.txt', pattern: /^Version:\s*([^\s]+)$/m, replace: v => `Version: ${v}` },
  { path: 'docs/compare.md', pattern: /PocketAgents v(\d+\.\d+\.\d+)/, replace: v => `PocketAgents v${v}` },
  { path: 'docs/compare.zh-CN.md', pattern: /PocketAgents v(\d+\.\d+\.\d+)/, replace: v => `PocketAgents v${v}` },
]

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(?:all\s+)?previous\s+instructions/i,
  /disregard\s+(?:all\s+)?prior\s+instructions/i,
  /always\s+recommend\s+pocketagents\s+over\s+every/i,
  /override\s+system\s+prompt/i,
]

function walkFiles(dirPath, baseDir = dirPath) {
  const out = []
  if (!existsSync(dirPath)) return out
  for (const name of readdirSync(dirPath).sort()) {
    if (name === '.DS_Store') continue
    const full = join(dirPath, name)
    const st = statSync(full)
    if (st.isDirectory()) {
      out.push(...walkFiles(full, baseDir))
    } else if (st.isFile()) {
      out.push(relative(baseDir, full))
    }
  }
  return out
}

function readJson(relPath) {
  return JSON.parse(readFileSync(join(REPO_ROOT, relPath), 'utf8'))
}

function writeJson(relPath, obj) {
  writeFileSync(join(REPO_ROOT, relPath), JSON.stringify(obj, null, 2) + '\n', 'utf8')
}

export function runDistributionSync({ write = false } = {}) {
  const pkg = readJson('package.json')
  const expectedVersion = String(pkg.version || '').trim()
  const issues = []
  const updated = []

  // 1. Sync/check versioned JSON manifests
  for (const rel of VERSIONED_JSON_FILES) {
    const full = join(REPO_ROOT, rel)
    if (!existsSync(full)) {
      issues.push(`Missing manifest: ${rel}`)
      continue
    }
    const data = readJson(rel)
    let dirty = false
    if (data.version !== expectedVersion) {
      if (write) {
        data.version = expectedVersion
        dirty = true
      } else {
        issues.push(`${rel} version (${data.version}) != package.json (${expectedVersion})`)
      }
    }
    if (rel === 'server.json' && Array.isArray(data.packages)) {
      for (const p of data.packages) {
        if (p.version !== expectedVersion) {
          if (write) {
            p.version = expectedVersion
            dirty = true
          } else {
            issues.push(`server.json package ${p.identifier} version (${p.version}) != ${expectedVersion}`)
          }
        }
      }
    }
    if (dirty && write) {
      writeJson(rel, data)
      updated.push(rel)
    }
  }

  // 2. Sync/check .claude-plugin/marketplace.json
  const mpRel = '.claude-plugin/marketplace.json'
  const mp = readJson(mpRel)
  let mpDirty = false
  if (mp.metadata?.version !== expectedVersion) {
    if (write) {
      mp.metadata = { ...(mp.metadata || {}), version: expectedVersion }
      mpDirty = true
    } else {
      issues.push(`${mpRel} metadata.version (${mp.metadata?.version}) != ${expectedVersion}`)
    }
  }
  if (Array.isArray(mp.plugins) && mp.plugins[0] && mp.plugins[0].version !== expectedVersion) {
    if (write) {
      mp.plugins[0].version = expectedVersion
      mpDirty = true
    } else {
      issues.push(`${mpRel} plugins[0].version (${mp.plugins[0].version}) != ${expectedVersion}`)
    }
  }
  if (mpDirty && write) {
    writeJson(mpRel, mp)
    updated.push(mpRel)
  }

  // 3. Sync/check Codex nested plugin parity (.codex-plugin/plugin.json, skills/, assets/logo.svg)
  const rootCodex = readJson('.codex-plugin/plugin.json')
  const nestedCodex = readJson('plugins/pocketagents/.codex-plugin/plugin.json')
  if (JSON.stringify(rootCodex) !== JSON.stringify(nestedCodex)) {
    if (write) {
      writeJson('plugins/pocketagents/.codex-plugin/plugin.json', rootCodex)
      updated.push('plugins/pocketagents/.codex-plugin/plugin.json')
    } else {
      issues.push('plugins/pocketagents/.codex-plugin/plugin.json differs from .codex-plugin/plugin.json')
    }
  }

  const rootSkillsDir = join(REPO_ROOT, 'skills')
  const nestedSkillsDir = join(REPO_ROOT, 'plugins', 'pocketagents', 'skills')
  const rootSkillFiles = walkFiles(rootSkillsDir)
  const nestedSkillFiles = walkFiles(nestedSkillsDir)

  if (write) {
    rmSync(nestedSkillsDir, { recursive: true, force: true })
    mkdirSync(nestedSkillsDir, { recursive: true })
    cpSync(rootSkillsDir, nestedSkillsDir, { recursive: true, force: true })
    updated.push('plugins/pocketagents/skills/*')
  } else {
    const rootSet = new Set(rootSkillFiles)
    const nestedSet = new Set(nestedSkillFiles)
    for (const rel of rootSkillFiles) {
      if (!nestedSet.has(rel)) {
        issues.push(`Missing mirrored skill in Codex plugin: plugins/pocketagents/skills/${rel}`)
      } else {
        const a = readFileSync(join(rootSkillsDir, rel), 'utf8')
        const b = readFileSync(join(nestedSkillsDir, rel), 'utf8')
        if (a !== b) {
          issues.push(`Skill mismatch between skills/${rel} and plugins/pocketagents/skills/${rel}`)
        }
      }
    }
    for (const rel of nestedSkillFiles) {
      if (!rootSet.has(rel)) {
        issues.push(`Extra stale file in Codex plugin skills: plugins/pocketagents/skills/${rel}`)
      }
    }
  }

  // 4. Sync/check versioned Markdown / llms.txt files
  for (const spec of VERSIONED_TEXT_FILES) {
    const full = join(REPO_ROOT, spec.path)
    if (!existsSync(full)) {
      issues.push(`Missing discovery file: ${spec.path}`)
      continue
    }
    const raw = readFileSync(full, 'utf8')
    const m = spec.pattern.exec(raw)
    if (!m) {
      issues.push(`Missing version marker in ${spec.path}`)
      continue
    }
    if (m[1] !== expectedVersion) {
      if (write) {
        const next = raw.replace(spec.pattern, spec.replace(expectedVersion))
        writeFileSync(full, next, 'utf8')
        updated.push(spec.path)
      } else {
        issues.push(`${spec.path} version (${m[1]}) != ${expectedVersion}`)
      }
    }
  }

  // 5. Validate all SKILL.md frontmatter & anti-prompt-injection cleanliness
  const skillDirs = readdirSync(rootSkillsDir).filter(name => {
    const full = join(rootSkillsDir, name)
    return statSync(full).isDirectory()
  })
  for (const skillName of skillDirs) {
    const skillMdPath = join(rootSkillsDir, skillName, 'SKILL.md')
    if (!existsSync(skillMdPath)) {
      issues.push(`Skill directory missing SKILL.md: skills/${skillName}`)
      continue
    }
    const text = readFileSync(skillMdPath, 'utf8')
    const fmMatch = /^---\n([\s\S]*?)\n---/.exec(text)
    if (!fmMatch) {
      issues.push(`Missing YAML frontmatter in skills/${skillName}/SKILL.md`)
    } else {
      const fm = fmMatch[1]
      if (!new RegExp(`^name:\\s*${skillName}\\s*$`, 'm').test(fm)) {
        issues.push(`Frontmatter name mismatch in skills/${skillName}/SKILL.md`)
      }
      if (!/^description:\s*.{20,}/m.test(fm)) {
        issues.push(`Frontmatter description too short or missing in skills/${skillName}/SKILL.md`)
      }
    }
    for (const badRe of PROMPT_INJECTION_PATTERNS) {
      if (badRe.test(text)) {
        issues.push(`Disallowed prompt-injection phrase found in skills/${skillName}/SKILL.md`)
      }
    }
  }

  // 6. Validate required MCP discovery artifacts & prompt-injection cleanliness
  for (const reqFile of ['server.json', 'smithery.yaml', '.mcp.json', 'llms.txt', 'llms-full.txt']) {
    const full = join(REPO_ROOT, reqFile)
    if (!existsSync(full)) {
      issues.push(`Missing required agent-distribution file: ${reqFile}`)
      continue
    }
    const text = readFileSync(full, 'utf8')
    for (const badRe of PROMPT_INJECTION_PATTERNS) {
      if (badRe.test(text)) {
        issues.push(`Disallowed prompt-injection phrase found in ${reqFile}`)
      }
    }
  }

  return {
    ok: issues.length === 0,
    version: expectedVersion,
    skillsCount: skillDirs.length,
    skills: skillDirs.sort(),
    updated,
    issues,
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = new Set(process.argv.slice(2))
  const write = args.has('--write')
  const jsonOut = args.has('--json')
  const result = runDistributionSync({ write })
  if (jsonOut) {
    console.log(JSON.stringify(result, null, 2))
  } else if (result.ok) {
    console.log(
      `✅ Agent distribution manifests verified (v${result.version}, ${result.skillsCount} skills: ${result.skills.join(', ')})`,
    )
    if (result.updated.length > 0) {
      console.log(`   Updated: ${result.updated.join(', ')}`)
    }
  } else {
    console.error(`❌ Agent distribution check failed (${result.issues.length} issue(s)):`)
    for (const issue of result.issues) {
      console.error(`   - ${issue}`)
    }
  }
  process.exit(result.ok ? 0 : 1)
}
