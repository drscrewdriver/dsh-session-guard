/** 按 HoldInfo 生成一条 hold 通知消息。 */
export function buildHoldNoticeMessage(info) {
    const reason = info && info.manual
        ? '手动暂停'
        : (info && info.why === 'peak' ? '高峰拦截' : `门控(${(info && info.why) || 'hold'})`);
    const text = `⏳ session-guard：${reason} — 本回合已在 step 边界挂起`
        + `（step ${(info && info.step) || '?'}）。/guard status 查看，/guard resume 继续。`;
    return {
        id: `guard-${(info && info.since) || Date.now()}`,
        role: 'user',
        content: [{ type: 'text', text }],
        source: { kind: 'plugin:session-guard', form: 'notice' },
    };
}
