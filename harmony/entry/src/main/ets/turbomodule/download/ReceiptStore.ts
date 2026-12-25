/**
 * 完成回执持久化：下载完成在发出 onComplete 之前先落盘一份回执，JS 入账后 ackCompletion 清除。
 *
 * 移植自 Android 版的 ReceiptStore.kt，逻辑与之一致。
 *
 * 进程在「发出事件之后、JS 入账之前」被结束时回执留存，应用重启经 getUnackedCompletions 重放，
 * 实现至少一次投递 + JS 幂等入账。
 * 每个回执一个 JSON 文件（按 taskId 命名，独立写 / 删、无需整表锁）。
 */
import { fileIo as fs } from '@kit.CoreFileKit';

export interface CompletionReceiptRecord {
  taskId: string;
  contentKey: string;
  path: string;
  extension: string;
  sizeBytes: number;
  taggedOk: boolean;
}

const DIR_NAME = 'download-receipts';
const TMP_SUFFIX = '.tmp';
const MAX_NAME_BYTES = 255;

export class ReceiptStore {
  private readonly dir: string;

  constructor(filesDir: string) {
    this.dir = `${filesDir}/${DIR_NAME}`;
    try {
      if (!fs.accessSync(this.dir)) {
        fs.mkdirSync(this.dir);
      }
    } catch (e) {
      // 目录建不出来时回执无法落盘：仅失去补偿能力，不影响下载本身
    }
  }

  /** 写入回执（覆盖同 taskId）；先写临时文件再重命名为正式文件，避免中途被结束留下半截 JSON。失败不抛出 */
  write(receipt: CompletionReceiptRecord): void {
    const file = this.fileFor(receipt.taskId);
    if (file === null) {
      return;
    }
    const tmp = `${file}${TMP_SUFFIX}`;
    try {
      const record: Record<string, Object> = {
        'taskId': receipt.taskId,
        'contentKey': receipt.contentKey,
        'path': receipt.path,
        'extension': receipt.extension,
        'sizeBytes': receipt.sizeBytes,
        'taggedOk': receipt.taggedOk,
      };
      const text = JSON.stringify(record);
      const handle = fs.openSync(tmp, fs.OpenMode.READ_WRITE | fs.OpenMode.CREATE | fs.OpenMode.TRUNC);
      try {
        fs.writeSync(handle.fd, text);
      } finally {
        fs.closeSync(handle);
      }
      // 重命名失败则清理临时文件，不留残缺
      try {
        fs.renameSync(tmp, file);
      } catch (e) {
        this.deleteQuietly(tmp);
      }
    } catch (e) {
      // 写入失败仅失去补偿能力，不影响完成本身
      this.deleteQuietly(tmp);
    }
  }

  /** 列出所有未入账回执；跳过临时文件与解析失败项（不因一条坏数据拖垮重放） */
  list(): CompletionReceiptRecord[] {
    const out: CompletionReceiptRecord[] = [];
    let names: string[] = [];
    try {
      names = fs.listFileSync(this.dir);
    } catch (e) {
      return out;
    }
    for (const name of names) {
      if (name.endsWith(TMP_SUFFIX)) {
        continue;
      }
      try {
        const text = fs.readTextSync(`${this.dir}/${name}`);
        const json = JSON.parse(text) as Record<string, Object>;
        const taskId = json['taskId'];
        const contentKey = json['contentKey'];
        const path = json['path'];
        const extension = json['extension'];
        const sizeBytes = json['sizeBytes'];
        const taggedOk = json['taggedOk'];
        if (typeof taskId !== 'string' || typeof contentKey !== 'string' || typeof path !== 'string' ||
          typeof extension !== 'string' || typeof sizeBytes !== 'number' || typeof taggedOk !== 'boolean') {
          continue;
        }
        out.push({
          taskId: taskId,
          contentKey: contentKey,
          path: path,
          extension: extension,
          sizeBytes: sizeBytes,
          taggedOk: taggedOk,
        });
      } catch (e) {
        // 解析失败：跳过这一条
      }
    }
    return out;
  }

  /** 删除已入账回执；非法名或删除失败均无害：下次仍会重放，JS 入账幂等 */
  remove(taskId: string): void {
    const file = this.fileFor(taskId);
    if (file === null) {
      return;
    }
    this.deleteQuietly(file);
  }

  /**
   * 把 taskId 解析成回执目录下的单段文件；非法名（空 / 相对段 / 含路径分隔符 / 临时后缀 / 超文件名字节上限）
   * 返回 null，调用方不做任何处理。
   * 文件边界的纵深防御：模块入口已对 taskId 做安全名校验，此处再挡一层，杜绝 ackCompletion 等入口的路径穿越删除。
   */
  private fileFor(taskId: string): string | null {
    if (taskId.length === 0 || taskId === '.' || taskId === '..') {
      return null;
    }
    if (taskId.endsWith(TMP_SUFFIX)) {
      return null;
    }
    for (const ch of taskId) {
      if (ch === '/' || ch === '\\' || ch === '\u0000') {
        return null;
      }
    }
    if (utf8Length(taskId) > MAX_NAME_BYTES) {
      return null;
    }
    return `${this.dir}/${taskId}`;
  }

  private deleteQuietly(path: string): void {
    try {
      if (fs.accessSync(path)) {
        fs.unlinkSync(path);
      }
    } catch (e) {
      // 删除失败下次重放由 JS 幂等吸收
    }
  }
}

/** 字符串的 UTF-8 字节长度（文件名上限按字节计，而不是按字符数） */
function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) {
      bytes += 1;
    } else if (c < 0x800) {
      bytes += 2;
    } else if (c >= 0xD800 && c <= 0xDBFF) {
      // 代理对：按 4 字节计，并跳过低半部分
      bytes += 4;
      i++;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}
