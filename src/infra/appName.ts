import { Platform } from 'react-native';

/**
 * 产品名（显示给用户的名称）
 *
 * 不进 i18n：它是标识本身，任何语言下都读作同一个名字。
 *
 * 鸿蒙版是原项目的移植作品，使用自己的名字；其余平台沿用原名。
 * 界面上所有显示产品名的地方都从这里取，不要各处各写一遍——改名字时只改这里。
 *
 * 注意区分：指向**原项目**的文字与链接（开源许可、二次开发约定、原作者的话、原仓库地址）
 * 仍然写作 MusicFree，那是原项目的出处，不随本产品的名字变化。
 *
 * 判断平台直接读 Platform.OS，不引入 @/infra/device 的 os：那个模块在被加载时还会初始化
 * 应用版本号等需要真实设备信息的内容，核心逻辑层（如 errorLog）引入它会让单元测试在加载阶段就失败
 */
export const APP_NAME: string =
    (Platform.OS as string) === 'harmony' ? 'mymusic' : 'MusicFree';
