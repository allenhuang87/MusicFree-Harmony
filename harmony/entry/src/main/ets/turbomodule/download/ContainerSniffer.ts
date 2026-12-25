/**
 * 容器嗅探：读取音频文件头的 magic bytes，识别真实容器并映射到扩展名。
 *
 * 移植自 Android 版的 ContainerSniffer.kt，逻辑与之一致。
 *
 * 覆盖本地库允许的音频格式：mp3 / flac / m4a / aac / wav / ogg / opus / ape / wma。
 * 含前置 ID3v2 时按 mp3 回退。
 *
 * 结果是三态而非「扩展名 / 空」两态，因为「认不出」与「这根本不是音频」要区别对待：
 * 前者可能是本嗅探器没覆盖的冷门容器，得放行；后者（服务端 200 却返回错误页 / 风控 JSON）
 * 必须拦在发布之前，否则会存成一个扩展名为 mp3、内容是文本的假音频。
 *
 * 这道闸只挡得住**文本**，不是通用的「是不是音频」校验：图片 / 视频仍会落入 Unknown 而被放行。
 *
 * ID3v2 是前置元数据而非容器标识（FLAC / APE 也可能带 ID3v2），因此必须先跳过整个 tag，
 * 再嗅探真实文件头。
 */
import { fileIo as fs } from '@kit.CoreFileKit';

export enum SniffKind {
  /** 认出了已知容器；只代表容器头匹配，未校验里面真有音轨 */
  Audio = 'audio',
  /** 明确不是音频（头部是文本：JSON / HTML / 纯文本提示） */
  NotAudio = 'notAudio',
  /** 认不出：可能是本嗅探器没覆盖的容器，由调用方按 Content-Type / URL 回退 */
  Unknown = 'unknown',
}

export interface SniffResult {
  kind: SniffKind;
  /** 仅 kind 为 Audio 时有意义 */
  ext: string;
}

/** 读取足以覆盖 ftyp@4、RIFF…WAVE@8 以及 Ogg 首页 OpusHead（约 28 字节）的头部字节数 */
const HEADER_BYTES = 64;

/** 从文件指定偏移循环读取，直到读满 n 字节或到文件末尾；读不到内容时返回 null */
export function readAt(file: string, offset: number, n: number): Uint8Array | null {
  let fd: number | null = null;
  try {
    if (offset > 0 && offset >= fs.statSync(file).size) {
      return null;
    }
    fd = fs.openSync(file, fs.OpenMode.READ_ONLY).fd;
    const buf = new ArrayBuffer(n);
    let got = 0;
    // 单次 read 可能少于请求长度，故循环读取
    while (got < n) {
      const r = fs.readSync(fd, buf, { offset: offset + got, length: n - got });
      if (r <= 0) {
        break;
      }
      got += r;
    }
    if (got === 0) {
      return null;
    }
    return new Uint8Array(buf, 0, got);
  } catch (e) {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch (e) {
        // 关闭失败不影响已读取的内容
      }
    }
  }
}

/** 嗅探文件容器；前置 ID3v2 路径按 mp3 回退，读不到内容按 Unknown 处理（交回退链决定） */
export function sniffContainer(file: string): SniffResult {
  const head = readAt(file, 0, HEADER_BYTES);
  if (head === null) {
    return { kind: SniffKind.Unknown, ext: '' };
  }
  // 跳过前置 ID3v2 的整个 tag 后再嗅探真实文件头；无法解析或读取 tag 时按 mp3 回退
  if (matchAt(head, 0, [0x49, 0x44, 0x33])) {
    const tagSize = id3v2TotalSize(head);
    if (tagSize === null) {
      return { kind: SniffKind.Audio, ext: 'mp3' };
    }
    const inner = readAt(file, tagSize, HEADER_BYTES);
    if (inner === null) {
      return { kind: SniffKind.Audio, ext: 'mp3' };
    }
    // 跳过 tag 后仍无法识别时按 mp3 回退
    const innerExt = detectContainer(inner);
    return { kind: SniffKind.Audio, ext: innerExt ?? 'mp3' };
  }
  const ext = detectContainer(head);
  if (ext !== null) {
    return { kind: SniffKind.Audio, ext };
  }
  return { kind: looksLikeText(head) ? SniffKind.NotAudio : SniffKind.Unknown, ext: '' };
}

/**
 * 头部是否明显是文本：把「HTTP 200 但返回错误页 / 风控 JSON」挡在发布之前。
 *
 * 只做负向判定，且只在所有已知容器都没匹配上之后才问它：认不出的二进制一律放行，
 * 宁可偶尔存错扩展名，也不能误杀一首合法但格式冷门的歌。
 */
function looksLikeText(b: Uint8Array): boolean {
  const start = matchAt(b, 0, [0xEF, 0xBB, 0xBF]) ? 3 : 0; // 跳过 UTF-8 BOM
  let i = start;
  while (i < b.length && isAsciiSpace(b[i])) {
    i++;
  }
  if (i >= b.length) {
    return true; // 读到的全是 BOM / 空白，同样不可能是音频
  }
  // JSON / HTML / XML：没有任何音频容器以这三个字符开头
  const first = b[i];
  if (first === 0x7B || first === 0x5B || first === 0x3C) {
    return true; // '{' '[' '<'
  }
  // 整段头部都可打印 → 纯文本提示（此时已排除全部可识别容器）
  // 从 start 起算：BOM 自身不是可打印 ASCII，连它一起检查会把带 BOM 的文本放过去
  for (let j = start; j < b.length; j++) {
    if (!isAsciiPrintable(b[j]) && !isAsciiSpace(b[j])) {
      return false;
    }
  }
  return true;
}

function isAsciiSpace(x: number): boolean {
  return x === 0x20 || x === 0x09 || x === 0x0A || x === 0x0D;
}

function isAsciiPrintable(x: number): boolean {
  return x >= 0x20 && x <= 0x7E;
}

/** 识别容器（不处理前置 ID3v2，供跳过 tag 后复用）；认不出返回 null */
function detectContainer(b: Uint8Array): string | null {
  if (b.length < 4) {
    return null;
  }
  if (matchAt(b, 0, [0x66, 0x4C, 0x61, 0x43])) {
    return 'flac'; // "fLaC"
  }
  if (matchAt(b, 0, [0x4F, 0x67, 0x67, 0x53])) { // "OggS"
    return containsAscii(b, 'OpusHead') ? 'opus' : 'ogg';
  }
  // RIFF....WAVE：WAVE 标识位于偏移 8
  if (b.length >= 12 && matchAt(b, 0, [0x52, 0x49, 0x46, 0x46]) && matchAt(b, 8, [0x57, 0x41, 0x56, 0x45])) {
    return 'wav';
  }
  // ....ftyp：ISO-BMFF box 名位于偏移 4；音频下载场景统一记为 m4a
  if (b.length >= 8 && matchAt(b, 4, [0x66, 0x74, 0x79, 0x70])) {
    return 'm4a';
  }
  if (matchAt(b, 0, [0x4D, 0x41, 0x43, 0x20])) {
    return 'ape'; // "MAC "
  }
  // ASF header object GUID 前缀 → WMA
  if (matchAt(b, 0, [0x30, 0x26, 0xB2, 0x75, 0x8E, 0x66, 0xCF, 0x11])) {
    return 'wma';
  }
  // MPEG 音频帧同步：byte0 = 0xFF，且 byte1 高 3 位 sync 全为 1，组成 11 位 sync
  // byte1 的 version 与 layer 位用于区分格式：ADTS AAC 的 layer == 00，MP3 为 Layer III（layer == 01）
  if (b.length >= 2 && b[0] === 0xFF) {
    const b1 = b[1];
    if ((b1 & 0xE0) === 0xE0) {
      // ADTS AAC：top 4 位为 1111 且 layer（bits 2-1）== 00；(b1 & 0xF6) == 0xF0，兼容带 / 不带 CRC
      if ((b1 & 0xF6) === 0xF0) {
        return 'aac';
      }
      // MP3：Layer III，即 layer（bits 2-1）== 01；version（bits 4-3）不能为保留值 01
      if ((b1 & 0x06) === 0x02 && (b1 & 0x18) !== 0x08) {
        return 'mp3';
      }
    }
  }
  return null;
}

/**
 * 解析 ID3v2 头（10 字节：`ID3` + 主/次版本 + flags + synchsafe size4），返回整个 tag 占用的字节数。
 * 版本非法，或 size 字节的高位非 0（即不是 synchsafe size）时返回 null。
 */
function id3v2TotalSize(head: Uint8Array): number | null {
  if (head.length < 10) {
    return null;
  }
  if (head[3] === 0xFF) {
    return null; // 主版本非法
  }
  for (let i = 6; i <= 9; i++) {
    if ((head[i] & 0x80) !== 0) {
      return null; // 非 synchsafe
    }
  }
  const size = ((head[6] & 0x7F) << 21) | ((head[7] & 0x7F) << 14) | ((head[8] & 0x7F) << 7) | (head[9] & 0x7F);
  const footer = (head[5] & 0x10) !== 0 ? 10 : 0; // flags bit4：footer present 时追加 10 字节
  return 10 + size + footer;
}

/** 在 offset 处按无符号字节逐一比对 magic bytes */
function matchAt(b: Uint8Array, offset: number, sig: number[]): boolean {
  if (b.length < offset + sig.length) {
    return false;
  }
  for (let i = 0; i < sig.length; i++) {
    if (b[offset + i] !== sig[i]) {
      return false;
    }
  }
  return true;
}

/** 在 buffer 中查找 ASCII 子串，用于在 Ogg 封装中区分 Opus 与其他格式 */
function containsAscii(haystack: Uint8Array, needle: string): boolean {
  if (needle.length === 0 || haystack.length < needle.length) {
    return false;
  }
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle.charCodeAt(j)) {
        continue outer;
      }
    }
    return true;
  }
  return false;
}
