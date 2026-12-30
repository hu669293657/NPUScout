#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { tools, serve, invoke, validateCaseNotes } from '../core/protocol.js'
import { buildCase, writeCase } from '../core/case.js'
import { location } from '../core/local.js'
import { redactDeep } from '../core/util.js'
import { randomUUID } from 'node:crypto'
import { execute } from '../core/engine.js'
import { root, home, python, check } from '../core/local.js'
import { redact } from '../core/util.js'

function config() {
  const dir = path.join(root, 'integration', 'local')
  fs.mkdirSync(dir, { recursive: true })
  const command = process.execPath,
    args = [path.join(root, 'bin', 'npuscout.js'), 'mcp']
  const env = { INSIGHT_HOME: home }
  if (python()) env.INSIGHT_PYTHON = python().exe
  if (process.env.INSIGHT_INPUT_ROOTS) env.INSIGHT_INPUT_ROOTS = process.env.INSIGHT_INPUT_ROOTS
  const json = JSON.stringify
  const lines = Object.entries(env).map(([k, v]) => k + ' = ' + json(v))
  const toml = [
    '[mcp_servers.npuscout]',
    'command = ' + json(command),
    'args = ' + json(args),
    '[mcp_servers.npuscout.env]',
    ...lines,
  ]
  const yaml = [
    '- id: mcp-npuscout',
    "  name: '@deepseek-ai/dsh-mcp-client'",
    '  config:',
    '    serverName: npuscout',
    '    transport: stdio',
    '    command: ' + json(command),
    '    args: ' + json(args),
    '    env: ' + json(env),
  ]
  const patch = ['- insert:', ...yaml.map((line) => '    ' + line)].join('\n')
  const files = {
    'trae-workbuddy.json': json({ mcpServers: { npuscout: { command, args, env } } }, null, 2),
    'codex.toml': toml.join('\n'),
    'dsh.patch.yml': patch,
  }
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text + '\n')
  return { config_dir: dir, files: Object.keys(files), data_dir: home }
}

const [cmd = 'help', param] = process.argv.slice(2)
try {
  if (cmd === 'mcp') await serve()
  else {
    let result
    if (cmd === 'case') {
      const dest = location(param, 'knowledge', randomUUID())
      const { DatabaseSync } = await import('node:sqlite')
      const db = new DatabaseSync(path.join(home,'insight.db'),{readOnly:true})
      let row
      try { row = db.prepare('SELECT body FROM cases WHERE id=?').get(param) }
      finally { db.close() }
      check(row,'案例不存在')
      const c = JSON.parse(row.body)
      const file = process.argv[4]
      const notes = file ? redactDeep(JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''))) : c.caseNotes || {}
      validateCaseNotes(notes)
      const model = buildCase(c,notes)
      result = {case_id:param,maturity:model.maturity,quality_gaps:model.quality_gaps,case_files:writeCase(dest,model)}
    }
    else if (cmd === 'config') result = config()
    else if (cmd === 'doctor') {
      result = await execute('doctor')
      if (!result.ok) process.exitCode = 1
    }
    else if (cmd === 'schema') result = tools
    else if (cmd === 'help' || cmd === '--help')
      result = {
        commands: [
          'doctor',
          'config',
          'mcp',
          'schema',
          'list',
          'skills',
          'analyze',
          'status',
          'case CASE-ID [notes.json]',
          'plan',
          'claim',
          'heartbeat',
          'submit',
          'review',
        ],
        usage:
          'node bin/npuscout.js <command> [@input.json | - | JSON]，status 可直接传 CASE 编号，- 表示标准输入',
      }
    else {
      const raw =
        param === '-'
          ? fs.readFileSync(0, 'utf8')
          : param?.startsWith('@')
            ? fs.readFileSync(param.slice(1), 'utf8')
            : param || '{}'
      check(cmd !== 'status' || raw, '需要编号')
      const args =
        cmd === 'status' && raw.startsWith('CASE-') ? { case_id: raw } : JSON.parse(raw.replace(/^\uFEFF/, ''))
      result = await invoke('insight_' + cmd, args)
    }
    console.log(JSON.stringify(result, null, 2))
  }
} catch (e) {
  console.error(JSON.stringify({ error: redact(e.message) }))
  process.exitCode = 1
}
