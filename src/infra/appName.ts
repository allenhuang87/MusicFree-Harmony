import { Platform } from 'react-native';

/**
 * 产品名（固定写法，不随界面语言变化）
 *
 * 只用于**不随语言切换的固定文本**，目前仅错误报告——报告其余内容（「版本」「页面」等）本就是固定中文。
 * 界面上显示的产品名不要用这里：请用 i18n 的 `about.appName`（简体「我的音乐」/ 繁体「我的音樂」/ 英文「My Music」）。
 * i18n 依赖 infra，故这个叶子模块不能反过来引入 i18n。
 *
 * 鸿蒙版是原项目的移植作品，使用自己的名字；其余平台沿用原名。
 *
 * 注意区分：指向**原项目**的文字与链接（开源许可、二次开发约定、原作者的话、原仓库地址）
 * 仍然写作 MusicFree，那是原项目的出处，不随本产品的名字变化。
 *
 * 判断平台直接读 Platform.OS，不引入 @/infra/device 的 os：那个模块在被加载时还会初始化
 * 应用版本号等需要真实设备信息的内容，核心逻辑层（如 errorLog）引入它会让单元测试在加载阶段就失败
 */
export const APP_NAME: string =
    (Platform.OS as string) === 'harmony' ? '我的音乐' : 'MusicFree';
