/**
 * FlashList 的 ArkTS 侧接入。
 *
 * @shopify/flash-list 的鸿蒙移植版只提供两个 ArkTS 组件（RNAutoLayoutView / RNCellContainer），
 * 不带包类，也没有 autolinking 配置，因此由本工程在其 RNOHPackage 里注册。
 * 组件名与 JS 侧一致（flash-list 源码中的 "AutoLayoutView" / requireNativeComponent("CellContainer")）。
 *
 * 本文件必须是 .ets：wrapped builder 只能在 ArkTS 文件中使用。
 */

import { RNOHPackage } from '@rnoh/react-native-openharmony';
import type { ComponentBuilderContext } from '@rnoh/react-native-openharmony';
// WrappedBuilder 是 ArkTS 的全局类型，无需导入
import { RNCellContainer } from '@react-native-oh-tpl/flash-list';
import { RNAutoLayoutView } from '@react-native-oh-tpl/flash-list';

/**
 * 组件的子节点交给 RNOH 的标准子树 builder 渲染。
 * 入参是要构建的那个子节点自己的上下文（带它自己的 tag），因此必须用入参的 tag，
 * 不能用外层组件的 tag——否则所有子节点都会落到同一个 tag 上。
 */
function buildFlashListChildren(childCtx: ComponentBuilderContext): void {
    childCtx.rnComponentContext.wrappedRNChildrenBuilder.builder(
        childCtx.rnComponentContext,
        childCtx.tag,
    );
}

@Builder
function buildFlashListAutoLayoutView(ctx: ComponentBuilderContext) {
    RNAutoLayoutView({
        ctx: ctx.rnComponentContext,
        tag: ctx.tag,
        buildCustomComponent: buildFlashListChildren,
    })
}

@Builder
function buildFlashListCellContainer(ctx: ComponentBuilderContext) {
    RNCellContainer({
        ctx: ctx.rnComponentContext,
        tag: ctx.tag,
        buildCustomComponent: buildFlashListChildren,
    })
}

export class FlashListPackage extends RNOHPackage {
    override createWrappedCustomRNComponentBuilderByComponentNameMap(): Map<
        string,
        WrappedBuilder<[ComponentBuilderContext]>
    > {
        return new Map<string, WrappedBuilder<[ComponentBuilderContext]>>([
            ['AutoLayoutView', wrapBuilder(buildFlashListAutoLayoutView)],
            ['CellContainer', wrapBuilder(buildFlashListCellContainer)],
        ]);
    }
}
