/**
 * 读 PE 头的证书表（Security Directory，数据目录索引 4）。
 *
 * 单独成一个模块是为了能单测：签名判据本质就是「这个字段是不是 0」，
 * 一旦有人改坏了偏移量，脚本会对任何文件都说「没有签名」——那种错误在 CI 里是静默的。
 */

/**
 * @param {Buffer} buf 整个文件的字节
 * @returns {{pe: boolean, arch?: 'PE32' | 'PE32+', certOffset?: number, certSize?: number}}
 */
export function readPeCertificateTable(buf) {
  if (buf.length < 0x40 || buf[0] !== 0x4d || buf[1] !== 0x5a) return { pe: false };
  const peOffset = buf.readUInt32LE(0x3c);
  if (peOffset + 24 > buf.length) return { pe: false };
  if (buf.readUInt16LE(peOffset) !== 0x4550) return { pe: false };
  const optional = peOffset + 24;
  if (optional + 2 > buf.length) return { pe: false };
  const magic = buf.readUInt16LE(optional);
  if (magic !== 0x10b && magic !== 0x20b) return { pe: false };
  const dirs = optional + (magic === 0x10b ? 96 : 112);
  // 数据目录 16 项 × 8 字节；索引 4 就是证书表（偏移 32）
  if (dirs + 8 > buf.length) return { pe: false };
  const certOffset = buf.readUInt32LE(dirs + 4 * 8);
  const certSize = buf.readUInt32LE(dirs + 4 * 8 + 4);
  return { pe: true, arch: magic === 0x10b ? 'PE32' : 'PE32+', certOffset, certSize };
}

/** 没有签名时该字段恒为 0；个别工具会留 8 字节填充，也仍按未签名处理。 */
export function hasSignature(header) {
  return Boolean(header.pe && header.certOffset > 0 && header.certSize > 8);
}
