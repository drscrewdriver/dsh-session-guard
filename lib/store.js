/**
 * dsh-session-guard — 每会话持久化状态存储（学 dsh-task-control 的独立存储模式，D4）。
 *
 * 暂停/锁定状态不写 session log（harness 持久化 reader 只认已知事件类型），
 * 改为插件自有 JSON 文件：`$DSH_HOME/session-guard/<sessionId>.json`
 * （DSH_HOME 缺省为 `~/.dsh`，即 `~/.dsh/session-guard/...`；可用 DSH_SESSION_GUARD_STATE_DIR 覆盖根目录）。原子写：tmp + rename。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
/** 状态根目录（DSH_HOME 即 dsh 家目录本身，缺省 ~/.dsh；不要再叠一层 .dsh）。 */
export function storeRoot() {
    if (process.env.DSH_SESSION_GUARD_STATE_DIR)
        return process.env.DSH_SESSION_GUARD_STATE_DIR;
    const dshHome = process.env.DSH_HOME || join(process.env.HOME || process.cwd(), '.dsh');
    return join(dshHome, 'session-guard');
}
/** 会话 id → 安全文件名。 */
function encodeSessionId(id) {
    return String(id).replace(/[^a-zA-Z0-9._-]/g, '_');
}
/** 每会话状态文件路径。 */
export function stateFilePath(id) {
    return join(storeRoot(), `${encodeSessionId(id)}.json`);
}
/** 未锁定基线。 */
export function idleState(id) {
    return { sessionId: String(id), queueLocked: false, lockReason: null, updatedAt: null };
}
/**
 * 创建存储（内存缓存 + 磁盘持久化）。
 */
export function createStore() {
    const cache = new Map();
    return {
        get(id) {
            const hit = cache.get(id);
            if (hit !== undefined)
                return hit;
            try {
                const f = stateFilePath(id);
                if (!existsSync(f))
                    return null;
                const v = JSON.parse(readFileSync(f, 'utf8'));
                cache.set(id, v);
                return v;
            }
            catch {
                return null;
            }
        },
        set(id, value) {
            cache.set(id, value);
            try {
                const f = stateFilePath(id);
                mkdirSync(dirname(f), { recursive: true });
                const tmp = `${f}.tmp`;
                writeFileSync(tmp, JSON.stringify(value, null, 2));
                renameSync(tmp, f);
            }
            catch (e) {
                // 落盘失败仅影响重启恢复，内存态仍可用。
                console.error(`[session-guard] store write failed: ${String(e?.message || e)}`);
            }
        },
        clear(id) {
            cache.delete(id);
            try {
                rmSync(stateFilePath(id), { force: true });
            }
            catch {
                /* ignore */
            }
        },
    };
}
