/**
 * 本地音乐扫描 TurboModule（鸿蒙版）。
 *
 * 与 Android 版的根本差异：
 *   Android 版由 JS 指定若干「扫描根目录」，原生遍历目录树找出音频文件。
 *   鸿蒙不允许应用列出用户所选文件夹里的内容（系统文件选择器的说明：
 *   「应用仅可访问您选定的文件，无法访问文件夹其他内容」），因此无法按目录扫描。
 *   本模块改为：startScan 时打开系统文件选择器（只显示音频、可多选），由用户选定文件；
 *   在选择器里「全选」即相当于按目录全量添加，只选几首即相当于部分添加。
 *
 * 标签读取使用预编译的 TagLib（libtaglib_harmony.so）。它只接受白名单内的真实路径，
 * 不接受选择器返回的文档地址：把文档地址原样交给它时不会报错，而是返回一份全空的结果
 * （连 fileSize 都是 0），故这里把文档地址换算成真实路径，并把「fileSize 为 0」视为没有读到。
 *
 * 与 JS 侧的契约沿用 src/native/specs/NativeMediaScanner.ts：
 *   - startScan(options)：打开选择器并扫描；scanId、batchSize、minDurationSec、minSizeBytes 生效，
 *     其余与「按目录扫描」有关的参数（roots / excludedDirs / extensions / knownFingerprintsJson /
 *     legacyTagCharset）在鸿蒙上没有对应物，忽略
 *   - 用户在选择器里取消：不发任何事件，由 JS 侧按「扫描已结束、未新增」收尾（见 cancelScan）
 *   - 事件：scanProgress（分批）、scanComplete（差量结算）、scanError（整轮失败）
 */
import { TurboModule, type TurboModuleContext } from '@rnoh/react-native-openharmony/ts';
import { fileIo as fs, picker } from '@kit.CoreFileKit';
import taglib from 'libtaglib_harmony.so';

import type { NativeMediaScanner } from '../codegen/generated/turboModules/NativeMediaScanner';

type Spec = NativeMediaScanner.Spec;
type ScanOptions = NativeMediaScanner.ScanOptions;
type ScannedAudioFile = NativeMediaScanner.ScannedAudioFile;

/** 选择器里显示的音频后缀。与 JS 侧 AUDIO_EXTENSIONS 保持一致（那是曲库的收录范围） */
const AUDIO_EXTENSIONS: readonly string[] = [
  'mp3', 'flac', 'm4a', 'aac', 'ogg', 'opus', 'wav', 'wma', 'ape', 'mp4', 'oga', 'mka',
];

/** 一次最多可选中的文件数。系统建议单次不超过一万个 */
const MAX_SELECT_NUMBER = 10000;

/** 用户主动取消选择器时系统返回的错误码（不是失败，不应当作错误上报） */
const PICKER_CANCELLED_CODE = 13900042;

export class NativeMediaScannerTurboModule extends TurboModule implements Spec {
  public static readonly NAME = 'NativeMediaScanner';

  /** 当前这一轮扫描的代次；-1 表示没有进行中的扫描 */
  private activeScanId: number = -1;

  constructor(ctx: TurboModuleContext) {
    super(ctx);
  }

  // RNOH 约定：JS 用 NativeEventEmitter 订阅事件时，原生模块需提供这两个方法
  addListener(_eventName: string): void {}

  removeListeners(_count: number): void {}

  startScan(options: ScanOptions): void {
    const scanId = Number(options.scanId);
    // 新一轮扫描取代上一轮：上一轮若还在读标签，它后续的事件会因代次不符被丢弃
    this.activeScanId = scanId;
    const batchSize = Number(options.batchSize) > 0 ? Number(options.batchSize) : 50;
    const minDurationMs = Number(options.minDurationSec) * 1000;
    const minSizeBytes = Number(options.minSizeBytes);
    this.#pickAndScan(scanId, batchSize, minDurationMs, minSizeBytes).catch((e: Error) => {
      this.#emitError(scanId, 'E_UNKNOWN', e.message ?? String(e));
    });
  }

  cancelScan(scanId: number): void {
    if (this.activeScanId === Number(scanId)) {
      this.activeScanId = -1;
    }
  }

  /** 打开选择器 → 对每个选中的文件读标签 → 分批回传 → 报告完成 */
  async #pickAndScan(
    scanId: number,
    batchSize: number,
    minDurationMs: number,
    minSizeBytes: number,
  ): Promise<void> {
    const uris = await this.#pickAudioFiles();
    if (this.activeScanId !== scanId) {
      return; // 等待选择期间被取消或被新一轮扫描取代
    }
    if (uris.length === 0) {
      // 用户没有选任何文件。这不是错误：按「扫描完成、没有新增」收尾，
      // 让 JS 侧把界面从「扫描中」恢复过来；本次没有扫任何目录，故不报告任何「已消失」的文件
      this.ctx.rnInstance.emitDeviceEvent('scanComplete', {
        scanId: scanId,
        removedPaths: [],
        failedPaths: [],
        tagsRead: 0,
        reused: 0,
      });
      this.activeScanId = -1;
      return;
    }

    let batch: ScannedAudioFile[] = [];
    let processed = 0;
    let tagsRead = 0;
    const failedPaths: string[] = [];
    for (const uri of uris) {
      if (this.activeScanId !== scanId) {
        return; // 读到一半被取消：不再回传
      }
      processed += 1;
      const file = await this.#readFile(uri, minDurationMs, minSizeBytes);
      if (file === null) {
        // 没能读到（瞬时读失败，或文件不属于可读范围）：保留在失败名单里，JS 侧不删除它已有的缓存
        failedPaths.push(this.#toLibraryPath(uri));
      } else if (file !== undefined) {
        tagsRead += 1;
        batch.push(file);
      }
      // file 为 undefined 表示文件被过滤条件排除（时长 / 大小不达标），既不入库也不算失败
      if (batch.length >= batchSize) {
        this.#emitProgress(scanId, batch, processed, uris.length, uris[processed - 1]);
        // 换一个新数组开始下一批。事件是异步送达 JS 的，若继续使用同一个数组并清空它，
        // JS 收到的可能是清空之后的内容
        batch = [];
      }
    }
    if (this.activeScanId !== scanId) {
      return;
    }
    if (batch.length > 0) {
      this.#emitProgress(scanId, batch, processed, uris.length, uris[uris.length - 1]);
    }
    // 鸿蒙版每次只扫描用户这次选中的文件，没有「扫过的目录范围」的概念，
    // 故不能据此判断库里的其他文件「已消失」——removedPaths 恒为空，已有条目一律保留
    this.ctx.rnInstance.emitDeviceEvent('scanComplete', {
      scanId: scanId,
      removedPaths: [],
      failedPaths: failedPaths,
      tagsRead: tagsRead,
      reused: 0,
    });
    this.activeScanId = -1;
  }

  /** 打开系统文件选择器；用户取消时返回空数组 */
  async #pickAudioFiles(): Promise<string[]> {
    const options = new picker.DocumentSelectOptions();
    options.fileSuffixFilters = ['音频文件|' + AUDIO_EXTENSIONS.map(ext => '.' + ext).join(',')];
    options.maxSelectNumber = MAX_SELECT_NUMBER;
    const viewPicker = new picker.DocumentViewPicker(this.ctx.uiAbilityContext);
    try {
      return await viewPicker.select(options);
    } catch (e) {
      const code = (e as Record<string, Object>)['code'];
      if (Number(code) === PICKER_CANCELLED_CODE) {
        return [];
      }
      throw e as Error;
    }
  }

  /**
   * 读取一个文件并组装成曲库条目。
   * 返回 null 表示没能读到；undefined 表示文件不符合过滤条件；其余为读到的条目
   */
  async #readFile(
    uri: string,
    minDurationMs: number,
    minSizeBytes: number,
  ): Promise<ScannedAudioFile | null | undefined> {
    const realPath = this.#toRealPath(uri);
    let stat: fs.Stat | null = null;
    try {
      stat = await fs.stat(uri);
    } catch (_e) {
      // 取不到属性时继续：以标签库读到的文件大小为准
    }
    const sizeBytes = stat !== null ? stat.size : 0;
    if (minSizeBytes > 0 && sizeBytes > 0 && sizeBytes < minSizeBytes) {
      return undefined;
    }
    if (realPath.length === 0) {
      return null;
    }
    let meta: taglib.AudioMetadata | null = null;
    try {
      meta = await taglib.readAudioMetadata(realPath);
    } catch (_e) {
      return null;
    }
    // 标签库对读不到的地址不报错、只返回全空结果；文件大小为 0 即说明没有读到文件
    if (meta === null || meta.fileSize === 0) {
      return null;
    }
    if (minDurationMs > 0 && meta.durationMs < minDurationMs) {
      return undefined;
    }
    const libraryPath = this.#toLibraryPath(uri);
    // 文件名要从「还原中文之后」的路径里取（realPath 已在读取标签时算出）：
    // 文档地址里的中文是百分号编码的，直接截取会把「未命名录音 3」当成一串 %E6%9C%AA...
    const name = realPath.substring(realPath.lastIndexOf('/') + 1);
    const dot = name.lastIndexOf('.');
    const extension = dot >= 0 ? name.substring(dot + 1).toLowerCase() : '';
    const fallbackTitle = dot > 0 ? name.substring(0, dot) : name;
    return {
      // 与 Android 版一致：身份由路径的 MD5 得出。这里的 MD5 由 JS 侧补算（见 mediaScanner.ts）
      id: '',
      path: libraryPath,
      title: meta.title !== '' ? meta.title : fallbackTitle,
      artist: meta.artist,
      album: meta.album,
      albumArtist: meta.albumArtist,
      durationMs: meta.durationMs,
      sizeBytes: meta.fileSize,
      mtimeMs: stat !== null ? stat.mtime * 1000 : meta.modifyTime * 1000,
      // 所在文件夹用还原中文后的真实路径：「文件夹」分类页显示的是它的最后一段，
      // 用文档地址的话中文会显示成百分号编码
      folderPath: realPath.substring(0, realPath.lastIndexOf('/')),
      extension: extension,
      hasCoverArt: meta.coverImage !== null && meta.coverImage !== undefined &&
        meta.coverImage.byteLength > 0,
      mfMusicItem: '',
    };
  }

  /**
   * 把选择器返回的文档地址换算成标签库能读取的真实路径。
   * 实测可用的形式：file://docs/storage/Users/currentUser/<其余部分> → /storage/Users/currentUser/<其余部分>
   * 其余形式的地址返回空串（调用方按「读不到」处理）
   */
  #toRealPath(uri: string): string {
    const marker = '/storage/';
    const at = uri.indexOf(marker);
    if (at < 0) {
      return '';
    }
    // 地址里的文件名是百分号编码的（中文名等），标签库需要解码后的路径
    try {
      return decodeURIComponent(uri.substring(at));
    } catch (_e) {
      return uri.substring(at);
    }
  }

  /**
   * 交给曲库的路径：曲库以它作为条目的身份与播放地址（JS 侧拼成 file:// 交给播放器）。
   * 播放器用 fs.openSync 打开它，而它能直接接受选择器返回的文档地址，故原样保留文档地址
   */
  #toLibraryPath(uri: string): string {
    return uri;
  }

  #emitProgress(
    scanId: number,
    batch: ScannedAudioFile[],
    processed: number,
    total: number,
    currentUri: string,
  ): void {
    this.ctx.rnInstance.emitDeviceEvent('scanProgress', {
      scanId: scanId,
      batch: batch,
      processed: processed,
      total: total,
      currentPath: decodeURIComponent(currentUri.substring(currentUri.lastIndexOf('/') + 1)),
    });
  }

  #emitError(scanId: number, code: string, message: string): void {
    if (this.activeScanId !== scanId) {
      return;
    }
    this.ctx.rnInstance.emitDeviceEvent('scanError', { scanId: scanId, code: code, message: message });
    this.activeScanId = -1;
  }
}
