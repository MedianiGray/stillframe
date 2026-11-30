import { describe, expect, it } from 'vitest';
import { toMarkdown } from '../src/lib/ocr';

describe('取字结果导出 Markdown', () => {
  it('段落之间空一行，标题是一级', () => {
    expect(toMarkdown(['第一段内容', '第二段内容'])).toBe('# 取字结果\n\n第一段内容\n\n第二段内容\n');
  });

  it('空行与纯空白段被丢掉，不产生连续空行', () => {
    expect(toMarkdown(['第一段', '   ', '', '第二段'])).toBe('# 取字结果\n\n第一段\n\n第二段\n');
  });

  it('没有任何内容时只出标题，不输出空正文', () => {
    expect(toMarkdown([])).toBe('# 取字结果\n');
    expect(toMarkdown(['  '])).toBe('# 取字结果\n');
  });

  it('标题可自定义，空白标题退回默认', () => {
    expect(toMarkdown(['内容'], '课程表')).toBe('# 课程表\n\n内容\n');
    expect(toMarkdown(['内容'], '   ')).toBe('# 取字结果\n\n内容\n');
  });
});
