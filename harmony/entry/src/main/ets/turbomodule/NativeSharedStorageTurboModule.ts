/**
 * NativeSharedStorage 的鸿蒙实现。
 *
 * 这个桥在 Android 上是为了绕过 scoped storage（content:// URI ↔ 真实路径、MediaStore 写入下载目录）。
 * 鸿蒙没有 content:// URI 与 MediaStore：应用通过 FilePicker / 用户选择的文件拿到的是可直接读取的
 * file:// URI。因此这里按「最接近的语义」实现：
 *   - findReadableFilePath：去掉 file:// 前缀后校验可读；file://media/ 形式指向公共媒体库，
 *     普通应用无法还原为真实路径，返回空串（与 Android 上「定位不到是预期结果」一致）
 *   - findDisplayName：取路径末段并解码
 *   - saveToDownloads：鸿蒙的公共「下载」目录不允许应用直接写入，改用系统的文件保存选择器
 *     （DocumentViewPicker.save）让用户决定保存位置；它需要用户交互，只能在应用前台时调用
 */

import { TurboModule, type TurboModuleContext } from '@rnoh/react-native-openharmony/ts';
import type { NativeSharedStorage } from '../codegen/generated/turboModules/NativeSharedStorage';
import { fileIo as fs, picker } from '@kit.CoreFileKit';

type Spec = NativeSharedStorage.Spec;

export class NativeSharedStorageTurboModule extends TurboModule implements Spec {
  public static readonly NAME = 'NativeSharedStorage';

  constructor(ctx: TurboModuleContext) {
    super(ctx);
  }

  async saveToDownloads(sourcePath: string, fileName: string, _mimeType: string): Promise<string> {
    const documentSaveOptions = new picker.DocumentSaveOptions();
    documentSaveOptions.newFileNames = [fileName];
    const documentPicker = new picker.DocumentViewPicker(this.ctx.uiAbilityContext);
    const saves = await documentPicker.save(documentSaveOptions);
    if (saves.length === 0) {
      throw new Error('E_CANCELLED: 用户取消了保存');
    }
    const destination = saves[0];
    const source = this.toRealPath(sourcePath);
    const file = fs.openSync(destination, fs.OpenMode.READ_WRITE | fs.OpenMode.CREATE | fs.OpenMode.TRUNC);
    try {
      fs.copyFileSync(source, file.fd);
    } finally {
      fs.closeSync(file);
    }
    return destination;
  }

  async findReadableFilePath(fileLocation: string): Promise<string> {
    const path = this.toRealPath(fileLocation);
    if (path.length === 0) {
      return '';
    }
    try {
      fs.accessSync(path);
      return path;
    } catch (_e) {
      return '';
    }
  }

  async findDisplayName(fileLocation: string): Promise<string> {
    const path = this.toRealPath(fileLocation);
    const lastSegment = path.substring(path.lastIndexOf('/') + 1);
    try {
      return decodeURIComponent(lastSegment);
    } catch (_e) {
      return lastSegment;
    }
  }

  /** 把 file:// URI 还原为绝对路径；裸绝对路径原样返回；无法还原的返回空串 */
  private toRealPath(fileLocation: string): string {
    if (!fileLocation.startsWith('file://')) {
      return fileLocation;
    }
    const rest = fileLocation.substring('file://'.length);
    if (rest.startsWith('media/')) {
      return '';
    }
    try {
      return decodeURIComponent(rest);
    } catch (_e) {
      return rest;
    }
  }
}
