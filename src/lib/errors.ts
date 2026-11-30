/**
 * 把任意 thrown 值折成一句人话。
 *
 * Tauri 命令返回 Err(String) 时，Promise 被 reject 的是裸字符串而不是 Error 实例；
 * 只认 instanceof Error 会把这些真正的原因（预检不通过、一帧没录到、编码失败）
 * 换成兜底文案，用户和日志两头都看不到线索。
 */
export function errText(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error.trim()) return error;
  if (error && typeof error === 'object') {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) return message;
  }
  const text = String(error ?? '').trim();
  return text && text !== '[object Object]' ? text : fallback;
}