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
  /** 鸿蒙系统桌面歌词：总开关与锁定态（见 NativeSessionLyric.setDesktopLyric） */
  private static desktopEnabled: boolean = false;
  private static desktopLocked: boolean = false;
  private static line: LyricLine | null = null;
  private static whole: WholeLyric | null = null;
  private static listeners: Set<() => void> = new Set();

  /**
   * 系统侧关闭了桌面歌词（用户点了歌词窗口上的关闭按钮）。
   * 由引擎在收到系统的可见性变化通知（visible=false）时调用：先把原生侧的开关置为关，保持与系统一致，
   * 再由引擎发事件通知 JS 把设置项同步关掉
   */
  static closeDesktopLyricFromSystem(): void {
    if (!SessionLyricState.desktopEnabled) {
      return;
    }
    SessionLyricState.desktopEnabled = false;
    SessionLyricState.clearIfUnused();
    SessionLyricState.notify();
  }

  /** 车载开关：关掉时清空已有内容，引擎随后会把会话元数据还原成不带歌词的样子 */
  static setEnabled(enabled: boolean): void {
    if (SessionLyricState.enabled === enabled) {
      return;
    }
    SessionLyricState.enabled = enabled;
    SessionLyricState.clearIfUnused();
    SessionLyricState.notify();
  }

  static isEnabled(): boolean {
    return SessionLyricState.enabled;
  }

  /**
   * 鸿蒙系统桌面歌词的开关与锁定态。两者任一变化都通知引擎：
   * 引擎据此调 enableDesktopLyric / setDesktopLyricVisible / setDesktopLyricState
   */
  static setDesktopLyric(enabled: boolean, locked: boolean): void {
    if (SessionLyricState.desktopEnabled === enabled && SessionLyricState.desktopLocked === locked) {
      return;
    }
    SessionLyricState.desktopEnabled = enabled;
    SessionLyricState.desktopLocked = locked;
    SessionLyricState.clearIfUnused();
    SessionLyricState.notify();
  }

  static isDesktopLyricEnabled(): boolean {
    return SessionLyricState.desktopEnabled;
  }

  static isDesktopLyricLocked(): boolean {
    return SessionLyricState.desktopLocked;
  }

  /** 车载与桌面歌词都关着时，整首歌词与当前句都没有消费者，清掉以免残留 */
  private static clearIfUnused(): void {
    if (!SessionLyricState.enabled && !SessionLyricState.desktopEnabled) {
      SessionLyricState.line = null;
      SessionLyricState.whole = null;
    }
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

  /**
   * 整首歌词：车载或鸿蒙桌面歌词任一开着、且内容属于指定的曲目时返回，否则返回空串
   * 两者都读会话元数据的 lyric 字段，只是消费方不同（车机 / 锁屏卡片 与 系统桌面歌词窗口）
   */
  static wholeFor(platform: string, id: string): string {
    if (!SessionLyricState.enabled && !SessionLyricState.desktopEnabled) {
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
