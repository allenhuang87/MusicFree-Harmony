/**
 * 位图烘焙：按焦点 cover 裁剪 + 缩放到目标尺寸 + 高斯模糊，一次产出可直接渲染的位图与其平均色 / 主色调
 *
 * 鸿蒙版：此能力暂不可用。原实现依赖 @shopify/react-native-skia 做像素级的裁剪、缩放、模糊与 JPEG 编码，
 * 鸿蒙上没有可用的 Skia 移植版；纯 JS 做全屏位图的高斯模糊不现实，需要一个鸿蒙原生的图像处理模块。
 * 降级行为：调用即抛出明确错误。调用方（主题编辑器的背景设置）失败时只提示「保存失败」并保留原背景。
 */
import type { SampledColors } from '@/utils/sampleColors';

interface CoverBitmapSpec {
    /** 源图 URI（file:// 或远端） */
    readonly sourceUri: string;
    /** 目标位图尺寸，单位像素；超上限时按长边等比缩，画幅不变 */
    readonly targetWidth: number;
    readonly targetHeight: number;
    /** 裁剪焦点，0–1；0.5 为居中 */
    readonly focusX: number;
    readonly focusY: number;
    /** 相对「恰好铺满」的额外放大倍数，≥1 */
    readonly scale: number;
    /** 模糊半径，单位为**未缩放前**的目标像素；随等比缩放一起收缩，观感不变 */
    readonly blurRadius: number;
}

interface BakedBitmap extends SampledColors {
    /** JPEG base64，不含 data: 前缀 */
    readonly base64: string;
}

/** 高斯模糊的标准差 = 半径的一半，与 CSS blur 的观感对齐 */
const BLUR_SIGMA_RATIO = 0.5;
/**
 * 带 alpha 的源图被合成到的底色。
 * 对外可见：编辑器的预览层要铺同一个底，否则透明区域会透出旧背景
 */
const BAKE_BACKDROP_COLOR = '#ffffff';

/**
 * 烘焙一张背景位图（鸿蒙上暂不可用）
 * @throws 始终抛出，说明当前平台不支持
 */
async function bakeCoverBitmap(_spec: CoverBitmapSpec): Promise<BakedBitmap> {
    throw new Error('当前平台暂不支持自定义背景图');
}

export {
    bakeCoverBitmap,
    BAKE_BACKDROP_COLOR,
    BLUR_SIGMA_RATIO,
};
export type { BakedBitmap, CoverBitmapSpec };
