#!/usr/bin/env node
/**
 * 判断一个 Windows 产物（exe / NSIS 安装包）到底有没有 Authenticode 签名。
 *
 * 为什么不直接看文件名或大小：签名是 PE 头里的「证书表」（Security Directory，数据目录索引 4），
 * 有没有签名只能读这个字段。`Get-AuthenticodeSignature` 要 Windows，`osslsigncode` 要额外装，
 * 所以先用纯 Node 读 PE 头判「有没有」，再用 osslsigncode（若装了）判「证书链能不能过」。
 *
 * 退出码：0 = 已签名且证书链可信；1 = 有签名但校验不过 / 工具报错；2 = 没有签名。
 * 用法：node tools/signature-check.mjs <文件> [--expect signed|unsigned|any] [--allow-untrusted]
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { hasSignature, readPeCertificateTable } from './pe-signature.mjs';

const file = process.argv[2];
const expect = (process.argv.find((a) => a.startsWith('--expect=') ?? '') || '').split('=')[1]
  || (process.argv.includes('--expect') ? process.argv[process.argv.indexOf('--expect') + 1] : '');
const allowUntrusted = process.argv.includes('--allow-untrusted');

if (!file) {
  console.error('用法：node tools/signature-check.mjs <文件> [--expect signed|unsigned|any] [--allow-untrusted]');
  process.exit(1);
}

const buf = readFileSync(file);
const header = readPeCertificateTable(buf);
if (!header.pe) {
  console.error(`[签名] ${path.basename(file)} 不是 PE 文件，判不了签名`);
  process.exit(1);
}

/**
 * 证书表的大小是判据：没签名时这个字段恒为 0（有的工具会留一个 8 字节的填充，也仍算没签）。
 * 有签名时它指向文件尾部的一块 PKCS#7，大小至少几百字节。
 */
const signed = hasSignature(header);
console.log(`[签名] 文件      ${path.basename(file)}（${header.arch}，${(buf.length / 1024 / 1024).toFixed(2)} MB）`);
console.log(`[签名] 证书表    offset=${header.certOffset} size=${header.certSize} → ${signed ? '有' : '无'}`);

let chainOk = null;
let detail = '';
if (signed) {
  try {
    // osslsigncode 的输出会分块打印（signer / timestamp / 证书链），只认最后那句结论
    const out = execFileSync('osslsigncode', ['verify', '-in', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    detail = out;
    chainOk = /Succeeded/i.test(out) && !/Failed/i.test(out);
  } catch (error) {
    // 没装 osslsigncode 时抛 ENOENT，此时证书表的存在仍是硬事实
    if (error.code === 'ENOENT') {
      console.log('[签名] 提示     未安装 osslsigncode，只做了「有没有」判断，没验证书链');
    } else {
      detail = `${error.stdout ?? ''}${error.stderr ?? ''}`;
      chainOk = /Succeeded/i.test(detail) && !/Failed/i.test(detail);
    }
  }
  const ts = /timestamp/i.test(detail) && !/No timestamp/i.test(detail);
  console.log(`[签名] 时间戳   ${detail ? (ts ? '有' : '未确认/无') : '未检查'}`);
  const subject = (detail.match(/Subject\s*:\s*(.+)/i) ?? [])[1];
  if (subject) console.log(`[签名] 主体     ${subject.trim()}`);
  if (chainOk !== null) console.log(`[签名] 证书链   ${chainOk ? '可信' : '不可信（自签或缺少根证书）'}`);
}

/**
 * 三种状态分开报：没有签名（2）、有签名但校验不过（1）、有签名（0，链校验不到也算）。
 * 「链校验不到」不算失败：Windows runner 上没装 osslsigncode，证书链本来就无从验；
 * 能判的是「签名在不在」，那才是发布时会不会出现「未知发布者」的判据。
 */
const state = signed ? (chainOk === false && !allowUntrusted ? 'untrusted' : chainOk === true ? 'trusted' : 'signed') : 'unsigned';

if (expect === 'signed' && !signed) {
  console.error(`[签名] 失败：期望已签名，实际 ${state}`);
  process.exit(1);
}
if (expect === 'unsigned' && signed) {
  console.error(`[签名] 失败：期望未签名，实际 ${state}`);
  process.exit(1);
}
if (state === 'untrusted') {
  console.error('[签名] 失败：签名存在但证书校验不通过（自签证书或缺根，加 --allow-untrusted 只做存在性判断）');
  process.exit(1);
}

process.exit(!signed ? 2 : 0);
