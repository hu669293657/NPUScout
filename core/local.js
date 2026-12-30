import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash, randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { parseFrontmatter } from './frontmatter.js'
import { isSubPath } from './util.js'

export const root = path.resolve(import.meta.dirname, '..')
export const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'))).version
export const home = path.resolve(
  process.env.INSIGHT_HOME ||
    path.join(
      process.env.LOCALAPPDATA || process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'),
      'InsightLocal',
    ),
)
export function check(ok, msg) {
  if (!ok) throw Error(msg)
}
export const id = () =>
  'CASE-' + new Date().toISOString().slice(0, 10).replaceAll('-', '') + '-' + randomBytes(5).toString('hex')
export function location(caseId, ...more) {
  check(/^CASE-\d{8}-[0-9a-f]{10}$/.test(caseId), '案例编号无效')
  return path.join(home, 'cases', caseId, ...more)
}

export function catalog() {
  const base = path.join(root, 'skills'),
    result = new Map()
  for (const name of fs.readdirSync(base).sort()) {
    const dir = path.join(base, name)
    if (!fs.existsSync(path.join(dir, 'SKILL.md'))) continue
    check(fs.lstatSync(dir).isDirectory() && /^[a-z0-9-]+$/.test(name), '非法技能目录')
    const hash = createHash('sha256')
    let scripts = 0
    function walk(folder) {
      for (const file of fs.readdirSync(folder).sort()) {
        if (['__pycache__', '.venv', '.git', '.pytest_cache'].includes(file) || file.endsWith('.pyc')) continue
        const p = path.join(folder, file),
          st = fs.lstatSync(p)
        check(!st.isSymbolicLink(), '技能目录不可使用符号链接')
        if (st.isDirectory()) {
          walk(p)
          continue
        }
        if (file.endsWith('.py')) scripts++
        hash
          .update(JSON.stringify([path.relative(dir, p).split(path.sep).join('/'), st.size]))
          .update(fs.readFileSync(p))
      }
    }
    walk(dir)
    const meta = parseFrontmatter(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'))
    check(!meta.error && meta.data.name === name && meta.data.description, '无效 Skill 元数据 ' + name)
    const heavy = ['cluster-analysis', 'cluster-compare', 'cpu-host-performance', 'prof-compare'].includes(name)
    result.set(name, {
      name,
      dir,
      description: meta.data.description,
      scripts,
      digest: hash.digest('hex'),
      inferred: { heavy: { value: heavy } },
    })
  }
  check(result.size, '找不到专业 Skill')
  return result
}

let interpreter
export function python() {
  if (interpreter !== undefined) return interpreter
  for (const command of [
    process.env.INSIGHT_PYTHON,
    'python3',
    'python',
    'py',
    ...(process.platform === 'win32' ? [path.join(os.homedir(), 'AppData/Local/Python/bin/python.exe')] : []),
  ].filter(Boolean)) {
    const p = spawnSync(
      command,
      ['-I', '-B', '-c', 'import sys;print(sys.executable);print(sys.version.split()[0])'],
      { encoding: 'utf8', timeout: 4000, windowsHide: true },
    )
    if (p.status === 0 && p.stdout?.trim().includes('\n')) {
      const [exe, version] = p.stdout.trim().split(/\r?\n/)
      if (version.startsWith('3.')) return (interpreter = { exe, version })
    }
  }
  return (interpreter = null)
}

export function inputPath(raw) {
  check(typeof raw === 'string' && path.isAbsolute(raw), '请传入已授权的绝对路径')
  const p = fs.realpathSync(raw)
  check(p !== path.parse(p).root, '请选择具体数据目录')
  check(!isSubPath(home, p) && !isSubPath(p, home), '输入与案例库不得相互包含')
  const roots = process.env.INSIGHT_INPUT_ROOTS?.split(path.delimiter).filter(Boolean)
  if (roots?.length)
    check(
      roots.some((r) => isSubPath(fs.realpathSync(r), p)),
      '路径不在允许的输入目录中',
    )
  const st = fs.statSync(p)
  check(st.isFile() || st.isDirectory(), '只支持普通文件或目录')
  return p
}

// One atomic snapshot per revision. No model or user interaction while holding a DB lock.
export async function openStore() {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 })
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(path.join(home, 'insight.db'))
  db.exec(
    'PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS cases(id TEXT PRIMARY KEY, revision INTEGER, body TEXT, updated TEXT)',
  )
  return {
    get(key) {
      const row = db.prepare('SELECT body FROM cases WHERE id=?').get(key)
      check(row, '未找到案例，请检查 INSIGHT_HOME 或案例编号')
      return JSON.parse(row.body)
    },
    *history(exclude) {
      const query = db.prepare("SELECT body FROM cases WHERE id <> ? AND json_extract(body,'$.status')='concluded' ORDER BY updated DESC, id LIMIT 100")
      for (const row of query.iterate(exclude)) yield JSON.parse(row.body)
    },
    list() {
      return db
        .prepare(
          "SELECT id,revision,updated,json_extract(body,'$.title') AS title,json_extract(body,'$.status') AS status FROM cases ORDER BY updated DESC LIMIT 30",
        )
        .all()
    },
    save(c, prev) {
      c.revision = prev + 1
      c.updatedAt = new Date().toISOString()
      const body = JSON.stringify(c)
      if (!prev) db.prepare('INSERT INTO cases VALUES(?,?,?,?)').run(c.id, c.revision, body, c.updatedAt)
      else {
        const changes = db.prepare('UPDATE cases SET revision=?,body=?,updated=? WHERE id=? AND revision=?')
          .run(c.revision, body, c.updatedAt, c.id, prev).changes
        if (changes !== 1) throw Object.assign(Error('案例已被其他客户端更新，请重新调用 insight_status 获取最新 revision'),
          { code: 'REVISION_CONFLICT' })
      }
    },
    close() {
      db.close()
    },
  }
}
