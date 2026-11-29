#!/usr/bin/env node
/**
 * CI 遮蔽审计：把 `.github/workflows/*.yml` 里「加了 continue-on-error 的步」列出来。
 *
 * 为什么需要这个：`continue-on-error: true` 的步骤失败时，GitHub 仍把这个 step 记成
 * `success`，整个 job 也照样绿。也就是说，只要挂了这个开关，失败就永远不会被看见。
 * 这个项目吃过一次亏——安卓 `assembleDebug` 挂了一年没人管，日志里四个 Kotlin 编译错误
 * 一直躺着（`RESULT_OK` 没加 `Activity.` 前缀、`PinOverlay` 拿 `Activity` 调了
 * `MainActivity` 的方法），文档还写着「连续六次成功」。
 *
 * 用法：node tools/ci-audit.mjs [--strict]
 *  - 默认：列出所有被遮蔽的步，退出码 0（只当报告）
 *  - --strict：有「未声明豁免」的遮蔽就退出码 1（可塞进 CI 当守卫）
 *
 * 豁免写法：在同一个步的块里任意一行写上 `# ci-audit: allow 理由`，
 * 审计器就会把它记成「已声明豁免」，--strict 下放行。理由要写实，
 * 否则下一个人看到只会当成又一处糊过去的遮蔽。
 *
 * 只认一种写法：step 上的 `continue-on-error: true`。
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const strict = process.argv.includes('--strict');
const workflowDir = join(process.cwd(), '.github', 'workflows');

/** 极简 YAML 步扫描：只关心 `- name:` / `- uses:` / `- run:` 开头的步，以及其下的 continue-on-error。 */
function auditFile(path) {
  const lines = readFileSync(path, 'utf8').split(/\r?\n/);
  const masked = [];
  let current = null;
  let start = 0;

  // 收尾上一块：块内出现过 `# ci-audit: allow` 就算已声明豁免
  const flush = (endExclusive) => {
    if (!current) return;
    const body = lines.slice(start, endExclusive).join('\n');
    current.allowed = /#\s*ci-audit:\s*allow/i.test(body);
    if (current.masked) masked.push(current);
  };

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const line = raw.trim();
    const indent = raw.length - raw.trimStart().length;

    // 步的边界：以 "- name / - uses / - run" 开头且缩进不深（job 内的 steps 层）
    if (line.startsWith('- ') && /^-\s+(name|uses|run):/.test(line) && indent <= 8) {
      flush(i);
      current = { label: line.slice(2).trim(), line: i + 1, masked: false, allowed: false };
      start = i;
      continue;
    }
    if (current && /^continue-on-error:\s*true\s*$/i.test(line)) {
      current.masked = true;
    }
  }
  flush(lines.length);
  return masked;
}

let total = 0;
let undeclared = 0;
for (const file of readdirSync(workflowDir).filter((n) => /\.(yml|yaml)$/i.test(n))) {
  const found = auditFile(join(workflowDir, file));
  if (!found.length) {
    console.log(`OK   ${file} 没有被遮蔽的步`);
    continue;
  }
  total += found.length;
  console.log(`WAVE ${file} 有 ${found.length} 步被 continue-on-error 遮蔽：`);
  for (const step of found) {
    const tag = step.allowed ? '已声明豁免' : '未声明';
    if (!step.allowed) undeclared += 1;
    console.log(`       L${step.line}  [${tag}] ${step.label}`);
  }
}

if (total === 0) {
  console.log('\n结论：所有步都是硬判据，CI 绿=真绿。');
  process.exit(0);
}

if (undeclared === 0) {
  console.log(`\n结论：${total} 步不参与判据，但都写了豁免理由。`);
  process.exit(0);
}

console.log(`\n结论：${undeclared} 步遮蔽没写理由。它们的失败不会让 job 变红，别把它们写成「已验证」。`);
process.exit(strict ? 1 : 0);
