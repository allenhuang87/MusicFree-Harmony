/**
 * 车机 / 蓝牙歌词在原生侧的共享状态。
 *
 * 歌词模块（SessionLyricTurboModule）负责写入，播放引擎（NativeAudioEngineTurboModule）在更新媒体会话
 * 元数据时读取。两者是各自独立创建的 TurboModule，彼此没有引用，所以用这个模块级对象交接数据。
 *
 * 行与整首歌词都带着「属于哪首歌」（platform + id）：JS 按当前曲推送，但推送与引擎的切歌之间没有先后保证，
 * 引擎只采用与当前曲身份相同的内容，避免把上一首的歌词写到下一首的会话里。
 *
 * 全部状态只在主线程读写（TurboModule 的方法调用与引擎的命令队列都在主线程），不需要加锁。
 */
interface LyricTrackRef {
  platform: string;
  id: string;
}

interface LyricLine {
  ref: LyricTrackRef;
  /** 去掉首尾空白后的当前句；空串表示此刻没有可显示的行 */
  text: string;
}

interface WholeLyric {
  ref: LyricTrackRef;
  /** 行级 LRC（每行 `[mm:ss.xx]正文`）；空串表示没有带时间轴的词 */
  lrc: string;
}

/** 整首歌词的长度上限：元数据每次更新都会整份跨进程发给系统，超长的不下发 */
const MAX_WHOLE_LYRIC_CHARS = 16000;

export class SessionLyricState {
  private static enabled: boolean = false;
  private static line: LyricLine | null = null;
  private static whole: WholeLyric | null = null;
  private static listeners: Set<() => void> = new Set();

  /** 开关：关掉时清空已有内容，引擎随后会把会话元数据还原成不带歌词的样子 */
  static setEnabled(enabled: boolean): void {
    if (SessionLyricState.enabled === enabled) {
      return;
    }
    SessionLyricState.enabled = enabled;
    if (!enabled) {
      SessionLyricState.line = null;
      SessionLyricState.whole = null;
    }
    SessionLyricState.notify();
  }

  static isEnabled(): boolean {
    return SessionLyricState.enabled;
  }

  /** 当前曲的当前句；line 为 null 或空白表示此刻没有可显示的行。内容没变时不通知 */
  static setLine(platform: string, id: string, text: string | null): void {
    const next: LyricLine = {
      ref: { platform, id },
      text: text !== null ? text.trim() : '',
    };
    const current = SessionLyricState.line;
    if (current !== null && current.text === next.text && current.ref.platform === platform && current.ref.id === id) {
      return;
    }
    SessionLyricState.line = next;
    SessionLyricState.notify();
  }

  /** 当前曲的整首歌词。内容没变时不通知 */
  static setWholeLyric(platform: string, id: string, lrc: string | null): void {
    let content = lrc !== null ? lrc.trim() : '';
    if (content.length > MAX_WHOLE_LYRIC_CHARS) {
      content = '';
    }
    const next: WholeLyric = { ref: { platform, id }, lrc: content };
    const current = SessionLyricState.whole;
    if (current !== null && current.lrc === next.lrc && current.ref.platform === platform && current.ref.id === id) {
      return;
    }
    SessionLyricState.whole = next;
    SessionLyricState.notify();
  }

  /**
   * 当前句：开关开着、且这一行属于指定的曲目时返回其文字，否则返回空串。
   * 调用方按「引擎实际在播」决定是否把它写进标题
   */
  static lineFor(platform: string, id: string): string {
    if (!SessionLyricState.enabled) {
      return '';
    }
    const line = SessionLyricState.line;
    if (line === null || line.ref.platform !== platform || line.ref.id !== id) {
      return '';
    }
    return line.text;
  }

  /** 整首歌词：条件同 lineFor，没有时返回空串 */
  static wholeFor(platform: string, id: string): string {
    if (!SessionLyricState.enabled) {
      return '';
    }
    const whole = SessionLyricState.whole;
    if (whole === null || whole.ref.platform !== platform || whole.ref.id !== id) {
      return '';
    }
    return whole.lrc;
  }

  /** 订阅歌词内容变化，返回退订函数 */
  static subscribe(listener: () => void): () => void {
    SessionLyricState.listeners.add(listener);
    return () => {
      SessionLyricState.listeners.delete(listener);
    };
  }

  private static notify(): void {
    SessionLyricState.listeners.forEach(listener => {
      listener();
    });
  }
}
