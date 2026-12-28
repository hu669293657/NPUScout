import fs from 'node:fs'
import path from 'node:path'
import { isSubPath, redact } from './util.js'

// Only read a bounded UTF-8 excerpt from an authorized file. Never trust an origin label alone.
export function verify(e, task) {
  if (!['file', 'tool'].includes(e.origin)) return e
  const fail = (reason) => ({
    ...e,
    origin: 'agent_inference',
    summary: e.summary + '（未回验：' + reason + '）',
    confidence: 'low',
  })
  try {
    if (!e.source.file || !path.isAbsolute(e.source.file) || !e.excerpt?.trim())
      return fail('缺少绝对路径或摘录')
    const p = fs.realpathSync(e.source.file)
    const allowed =
      task.inputPaths.some((r) => isSubPath(r, p)) || isSubPath(fs.realpathSync(task.outputDir), p)
    if (!allowed || !fs.statSync(p).isFile()) return fail('超出任务范围')
    const match = /^(?:L|line )?(\d+)$/i.exec(e.source.location || '')
    if (!match || Number(match[1]) < 1) return fail('缺少有效行号')
    const fd = fs.openSync(p, 'r')
    try {
      const buf = Buffer.alloc(65536)
      let target = Number(match[1]),
        line = '',
        skipped = 0
      const matches = () => redact(line.replace(/\r$/, '')).includes(e.excerpt.trim())
      for (let offset = 0; offset < 64 * 1024 * 1024;) {
        const n = fs.readSync(fd, buf, 0, buf.length, offset)
        if (!n) break
        offset += n
        let start = 0
        for (let i = 0; i < n; i++) {
          if (buf[i] !== 10) continue
          if (target === 1) {
            line = Buffer.concat([Buffer.from(line, 'latin1'), buf.subarray(start, i)]).toString('utf8')
            return matches() ? e : fail('摘录与行内容不一致')
          }
          target--
          start = i + 1
        }
        if (target === 1) {
          line += buf.toString('latin1', start, n)
          skipped += n - start
          if (skipped > 2 * 1024 * 1024) return fail('单行超出回验上限')
        }
      }
      line = Buffer.from(line, 'latin1').toString('utf8')
      return target === 1 && matches() ? e : fail('未找到指定行或摘录')
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return fail('文件不可读')
  }
}
