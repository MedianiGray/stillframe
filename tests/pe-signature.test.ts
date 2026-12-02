// 签名判据的单元测试：只喂人手拼出来的 PE 头，不读真实二进制。
// 这套判据一旦偏了（比如数据目录索引写成 3），脚本会对所有文件都说「没签名」，
// 而 CI 里那是静默的——所以用构造的字节把它钉住。

import { expect, test } from 'vitest';

// @ts-expect-error 纯 JS 工具脚本，没有类型声明；测试只关心运行时行为
import { hasSignature, readPeCertificateTable } from '../tools/pe-signature.mjs';

/** 拼一个最小可用的 PE 头：MZ + 0x80 处的 PE 签名 + 可选头 + 数据目录。 */
function makePe(magic: 0x10b | 0x20b, certOffset: number, certSize: number, size = 0x200) {
  const buf = Buffer.alloc(size);
  buf.write('MZ', 0, 'latin1');
  buf.writeUInt32LE(0x80, 0x3c);
  buf.writeUInt32LE(0x00004550, 0x80); // 'PE\0\0'
  const optional = 0x80 + 24;
  buf.writeUInt16LE(magic, optional);
  const dirs = optional + (magic === 0x10b ? 96 : 112);
  buf.writeUInt32LE(certOffset, dirs + 32); // 数据目录索引 4 = 证书表
  buf.writeUInt32LE(certSize, dirs + 36);
  return buf;
}

test('非 PE 文件直接判否', () => {
  expect(readPeCertificateTable(Buffer.from('not a pe at all'))).toEqual({ pe: false });
  expect(hasSignature({ pe: false })).toBe(false);
});

test('PE32 没有证书表 → 未签名', () => {
  const header = readPeCertificateTable(makePe(0x10b, 0, 0));
  expect(header.pe).toBe(true);
  expect(header.arch).toBe('PE32');
  expect(hasSignature(header)).toBe(false);
});

test('PE32+ 带证书表 → 已签名', () => {
  const header = readPeCertificateTable(makePe(0x20b, 0x12345, 1528));
  expect(header.pe).toBe(true);
  expect(header.arch).toBe('PE32+');
  expect(header.certOffset).toBe(0x12345);
  expect(header.certSize).toBe(1528);
  expect(hasSignature(header)).toBe(true);
});

test('8 字节以内的填充不算签名', () => {
  expect(hasSignature(readPeCertificateTable(makePe(0x20b, 0x200, 8)))).toBe(false);
});

test('截断的文件不会抛异常', () => {
  const full = makePe(0x20b, 0x200, 1528);
  expect(readPeCertificateTable(full.subarray(0, 0x60))).toEqual({ pe: false });
});
