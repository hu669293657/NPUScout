import fs from 'node:fs'
import path from 'node:path'
import { root, check } from './local.js'
import { isSubPath } from './util.js'
import { bindChild } from './scheduler.js'

const prompts = path.join(root, 'integration', 'insight-diagnosis')
export const expert = fs.readFileSync(path.join(prompts, 'expert.md'), 'utf8').trim()
const worker = fs.readFileSync(path.join(prompts, 'subagent.md'), 'utf8').trim()
const performance = new Set(['cluster-analysis', 'cluster-compare', 'prof-compare', 'cpu-host-performance'])
const profKinds = new Set(['profiling', 'gpu-trace', 'cluster-analysis-output', 'compare-result'])

export function needsChild(task, data, requested) {
  if (!task.skill) return false
  return requested || performance.has(task.skill) || data.items.some(item =>
    task.inputPaths.includes(item.path) && item.datasets.some(ds => profKinds.has(ds.kind)))
}

// Emit only this task's inputs. Do not forward the case conversation or write credentials.
export function describeTask(t, python, skills) {
  const job = {
    task_id: t.id,
    ref: t.ref,
    attempt: t.attempts,
    skill: t.skill,
    skill_file: t.skill ? path.join(skills.get(t.skill).dir, 'SKILL.md') : null,
    objective: t.objective,
    focus: t.focus,
    input_paths: t.inputPaths,
    output_dir: t.outputDir,
  }
  if (!t.delegate) return { ...job, execution_mode: 'host' }
  return {
    ...job,
    execution_mode: 'subagent',
    assignment: {
      ...job,
      role: t.skill + ' 专项分析专家',
      python,
      allow_delegation: false,
      instructions: worker,
    },
  }
}

// Host-reported execution provenance. The local MCP service cannot attest host identities.
export function checkExecution(c, task, a) {
  const exec = a.execution
  if (!task.delegate) {
    check(!exec, '主控任务无需 execution')
    return
  }
  check(exec?.assessment?.trim(), '专项任务须由主专家提交 execution 和非空 assessment')
  if (exec.mode === 'subagent') {
    const id = exec.agent_id?.trim()
    check(id && !exec.fallback_reason, '请提供宿主创建的子 Agent ID，不要填写回退原因')
    bindChild(c, task, id)
    exec.agent_id = id
  } else {
    check(exec.mode === 'host_fallback' && !task.childId && !exec.agent_id && exec.fallback_reason?.trim(),
      '宿主回退须说明 fallback_reason，不能填写子 Agent ID')
  }
  for (const file of a.output_files || []) {
    check(path.isAbsolute(file) && fs.existsSync(file) && fs.statSync(file).isFile() &&
      isSubPath(fs.realpathSync(task.outputDir), fs.realpathSync(file)),
      '专项产物须是当前任务输出目录内已生成文件的绝对路径')
  }
  task.execution = exec
  task.childId = exec.agent_id || null
}
