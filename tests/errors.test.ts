import { describe, expect, it } from 'vitest';
import { errText } from '../src/lib/errors';

describe('errText', () => {
  it('Error 取 message', () => {
    expect(errText(new Error('爆了'), '兜底')).toBe('爆了');
  });

  it('Tauri 的 Err(String) 裸字符串原样透出', () => {
    // 这是这次修的核心：桌面壳的命令失败时 reject 的是字符串，
    // 只认 instanceof Error 的写法会把它换成兜底文案。
    expect(errText('一帧都没录到：目标窗口或显示器可能不可见', '停止录制失败')).toBe(
      '一帧都没录到：目标窗口或显示器可能不可见',
    );
  });

  it('带 message 的对象取 message', () => {
    expect(errText({ message: '封装退出码 1' }, '兜底')).toBe('封装退出码 1');
  });

  it('空串、null、普通对象都退回兜底，不吐 [object Object]', () => {
    expect(errText('', '兜底')).toBe('兜底');
    expect(errText('   ', '兜底')).toBe('兜底');
    expect(errText(null, '兜底')).toBe('兜底');
    expect(errText(undefined, '兜底')).toBe('兜底');
    expect(errText({}, '兜底')).toBe('兜底');
  });

  it('数字能转成文本', () => {
    expect(errText(500, '兜底')).toBe('500');
  });
});