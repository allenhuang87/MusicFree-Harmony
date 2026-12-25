// 本文件是 react-native-screens 鸿蒙移植版 RNSScreenStack.ets 的修正副本（仅 build() 一处不同），
// 由 scripts/apply-compat.sh 覆盖到 oh_modules 中的对应位置。若上游修复了该条件，本文件即可删除。
/**
 * MIT License
 *
 * Copyright (C) 2025 Huawei Device Co., Ltd.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import { Descriptor, RNComponentContext, } from '@rnoh/react-native-openharmony';
import { RNC }  from '../generated/ts';
import { getAnimationConfig } from '../animations/AnimationHandler';
import { AnimateCallback, AnimationDefinition, CustomTransitionCoordinator } from '../animations/CustomTransition';
import { SafeAreaInsets } from '../utils/SafeAreaInsets';
import { RNSScreen } from './RNSScreen';
export type RNSScreenStackDescriptor = Descriptor<"RNSScreenStack", RNC.RNSScreenStack.Props>

@Component
export struct RNSScreenStack {
  public static readonly NAME = RNC.RNSScreenStack.NAME
  public static firstStackPerRNInstance: Map<number, number> = new Map();
  public ctx!: RNComponentContext
  public tag: number = 0
  private safeAreaInsets!: SafeAreaInsets;
  private cleanUpCallbacks: (() => void)[] = []
  private stackController: NavPathStack = new NavPathStack()
  private customTransitionCoordinator: CustomTransitionCoordinator = new CustomTransitionCoordinator()
  private eventEmitter: RNC.RNSScreenStack.EventEmitter | undefined = undefined
  @State private stack: number[] = []
  @State public topInset: number = 0;
  private statusBarHeight: number = 0;
  @State private isFirstNavigator: boolean | undefined = undefined;
  @Watch("onDescriptorChange") @State descriptor: RNSScreenStackDescriptor = {} as RNSScreenStackDescriptor
  @State replaceAnimation: string = "push";
  @State presentation: string = "push";
  static RECORD_PRESENTATION: string = "push";
  static ROOT_TAG: number = 0;
  static STATUS_BAR_HEIGHT: number = 0;
  @State isReset: boolean = false;
  @State isResetAnimationPush: boolean = true;

  updateStack(newChildren: number[]): boolean {
    if (!newChildren || this.stack.length === 0) {
      for (let i = 0; i < newChildren.length; i++) {
        this.stackController.pushPathByName(newChildren[i].toString(), null)
      }
      return false;
    }

    const differentElementIndex =
      newChildren.findIndex((value: number, index: number, obj: number[]) => {
        if (index < this.stack.length) {
          return this.stack[index] !== newChildren[index]
        } else {
          return index
        }
      })

    if (newChildren.length === this.stack.length && differentElementIndex === newChildren.length - 1) {
      this.stackController.replacePathByName(newChildren[differentElementIndex].toString(), null);
      return false;
    }

    if (newChildren.length !== -1 && differentElementIndex === -1 && JSON.stringify(newChildren) === JSON.stringify(this.stack.slice(0, newChildren.length))) {
      this.stackController.popToIndex(differentElementIndex === -1 ? newChildren.length - 1 : differentElementIndex - 1)
    }

    // 修正（鸿蒙版 MusicFree）：进入层级较深的页面时，React Navigation 会暂时卸载离当前页较远的页面
    //（例如栈底的首页），框架上报的页面名单随之少掉这些页面（如 [374, 554, 1458] → [554, 1458]），
    // 返回时它们又被重新挂载，名单恢复（→ [374, 554]）。
    // 上游的比较从名单第一项开始，第一项对不上就执行下面的 clear()：清空整个页面栈再逐页重建。
    // 重建期间屏幕上没有内容，表现为转场闪白。
    // 这里改为：名单中的页面都已在原生栈中、且顺序一致时，只移除原生栈里「名单中没有」的页面
    //（即已被卸载的页面），不清空、不重建其余页面，因此不会出现空白。
    // 其余情况（出现了新页面，或页面顺序真的变了）继续走上游的逻辑。
    if (differentElementIndex === 0 && newChildren.length > 0) {
      const nativeStack: string[] = this.stackController.getAllPathName();
      let unchangedOrder = true;
      let previousPosition = -1;
      for (const tag of newChildren) {
        const position = nativeStack.indexOf(tag.toString());
        if (position === -1 || position <= previousPosition) {
          unchangedOrder = false;
          break;
        }
        previousPosition = position;
      }
      if (unchangedOrder) {
        // 只移除原生栈里「名单中没有」的页面——它们对应的界面节点已被销毁（例如被暂时卸载的首页）。
        // 若保留，返回时系统会显示一个内容为空的页面外壳，且不会自行恢复。
        // 移除后原生栈与名单一致；之后名单恢复完整时，恢复出来的页面会由上游逻辑重新加入。
        // 自下而上收集要移除的位置，移除时从大到小，避免前面的移除改变后面的位置。
        const indexesToRemove: number[] = [];
        for (let index = 0; index < nativeStack.length; index++) {
          if (!newChildren.some(tag => tag.toString() === nativeStack[index])) {
            indexesToRemove.push(index);
          }
        }
        if (indexesToRemove.length > 0) {
          this.stackController.removeByIndexes(indexesToRemove.sort((a, b) => b - a));
        }
        return false;
      }
    }

    // 修正（鸿蒙版 MusicFree）：返回时，被冻结的底层页面（如首页）重新回到名单，名单第一项随之改变
    //（[榜单, 详情] → [首页, 榜单]）。上游遇到「第一项不同」就清空整个页面栈再逐页重建，
    // 而此时返回动画正在显示榜单页——它被当场销毁，取而代之的是内容尚未就绪的新页面，
    // 表现为返回时全屏空白且持续一段时间。
    // 这里改为：名单中「除去缺失的前几页」后，其余页面都已在原生栈中且顺序一致时，不清空、不重建——
    // 只把缺失的页面补回栈底，并调整到名单要求的顺序，全程不带动画。
    // 原生栈里原有的页面（正在显示的榜单页）自始至终不被销毁，因此不会出现空白。
    if (differentElementIndex === 0 && newChildren.length > 1) {
      const nativeStack: string[] = this.stackController.getAllPathName();
      // 缺失的页面 = 名单里有、原生栈里没有的
      const missing = newChildren.filter(tag => nativeStack.indexOf(tag.toString()) === -1);
      // 保留的页面 = 名单里已有、应留在原生栈中的
      const kept = newChildren.filter(tag => nativeStack.indexOf(tag.toString()) !== -1);
      // 保留的页面必须正好是原生栈的前几页（同样的页面、同样的顺序）。
      // 原生栈在其后多出的页面（如返回时尚未移除的详情页）可以一并移除，不必因此整体重建。
      const keptIsNativePrefix = kept.length > 0 &&
        kept.every((tag, index) => tag.toString() === nativeStack[index]);
      if (keptIsNativePrefix && missing.length > 0) {
        // 首选：一次性设置整个页面栈（不带动画）。已在栈中的页面带上其系统编号即可原样保留，
        // 不会被重建，也不会经历「被推到顶部再挪下去」——那种做法会让系统把它当成刚打开的页面，
        // 之后返回到它时出现一瞬空白。缺失的页面不带编号，系统将其作为新页面按指定位置创建。
        // setPathStack 自 API 19 起提供；工程最低支持 API 13，故先判断能否使用，不能时退回逐页操作。
        //
        // 返回时名单可能先于系统的返回处理到达，此时原生栈里还留有正在离开的页面（如详情页）。
        // 它不在新名单中，故不会被放进新的页面栈——系统随后会自行结束该页的离开过程。
        // 名单在一次返回中只上报一次，所以这里必须一次处理到位，不能推迟到下一次。
        const canSetPathStack = canIUse('SystemCapability.ArkUI.ArkUI.Full') &&
          typeof this.stackController.setPathStack === 'function';
        if (canSetPathStack) {
          const current = this.stackController.getPathStack();
          const next: NavPathInfo[] = [];
          for (const tag of newChildren) {
            const name = tag.toString();
            const existing = current.find(info => info.name === name);
            // 已在栈中的页面沿用其系统编号（保留该页面）；缺失的页面不带编号（新建）
            next.push(existing ? { name: name, navDestinationId: existing.navDestinationId } as NavPathInfo
              : { name: name } as NavPathInfo);
          }
          this.stackController.setPathStack(next, false);
          return false;
        }
        // 退路（系统低于 API 19）：补回缺失的页面（不带动画），再把原有的页面按名单顺序逐一移到最上面（不带动画）
        for (const tag of missing) {
          this.stackController.pushPathByName(tag.toString(), null, false)
        }
        for (const tag of kept) {
          const index = this.stackController.getAllPathName().indexOf(tag.toString());
          if (index >= 0) {
            this.stackController.moveIndexToTop(index, false)
          }
        }
        return false;
      }
    }

    if(differentElementIndex === 0){
      this.stackController.clear();

      for (let i = differentElementIndex; i < newChildren.length; i++) {
        this.stackController.pushPathByName(newChildren[i].toString(), null)
      }
      this.isReset = true;
      return false;
    }

    if (differentElementIndex !== -1) {
      if (newChildren.length -1 === this.stack.length && JSON.stringify(this.stack) === JSON.stringify(newChildren.slice(0, newChildren.length-1))) {
        for (let i = differentElementIndex; i < newChildren.length; i++) {
          this.stackController.pushPathByName(newChildren[i].toString(), null)
        }
      } else {
        this.stackController.popToIndex(differentElementIndex === -1 ? newChildren.length - 1 : differentElementIndex - 1)
        for (let i = differentElementIndex; i < newChildren.length; i++) {
          this.stackController.pushPathByName(newChildren[i].toString(), null)
        }
        this.isReset = true;

        if (this.stackController.getAllPathName().length === 1) {
          if (JSON.stringify(newChildren[0]) === JSON.stringify(this.stack[0])) {
            this.isResetAnimationPush = false;
          } else {
            this.isResetAnimationPush = true;
          }
        }
      }
    }
    return false;
  }

  onDescriptorChange() {
    const newChildren = this.descriptor.childrenTags;
    // 修正（鸿蒙版 MusicFree）：updateStack 返回 true 表示原生页面栈无需改动（名单只是少报了底层页面）。
    // 这种情况下不记住新名单，保持之前完整的那份；否则之后名单恢复完整时会被误判成页面顺序变了。
    if (!this.updateStack(newChildren)) {
      this.stack = [...newChildren]
    }
  }

  async aboutToAppear() {
    if (RNSScreenStack.ROOT_TAG == 0) {
      RNSScreenStack.ROOT_TAG = this.tag;
    }
    this.eventEmitter = new RNC.RNSScreenStack.EventEmitter(this.ctx.rnInstance, this.tag)
    this.descriptor = this.ctx.descriptorRegistry.getDescriptor<RNSScreenStackDescriptor>(this.tag)
    this.cleanUpCallbacks.push(this.ctx.descriptorRegistry.subscribeToDescriptorChanges(this.tag,
      (newDescriptor) => {
        this.descriptor = (newDescriptor as RNSScreenStackDescriptor)
      }
    ))
    this.safeAreaInsets = new SafeAreaInsets(this.ctx)
    if (true) {
      const insets = await this.safeAreaInsets.getSafeAreaInsets()
      this.statusBarHeight = insets.top;
      if (RNSScreenStack.STATUS_BAR_HEIGHT === 0 && insets.top > 0) {
        RNSScreenStack.STATUS_BAR_HEIGHT = insets.top;
      }
    }

    // FIXME: the approach of detecting if navigator should be moved down by the top safe area must be changed
    // we don't know if there isn't something above this navigator (although it shouldn't - but what about brownfield?)
    if (!RNSScreenStack.firstStackPerRNInstance.get(this.ctx.rnInstance.getId())) {
      RNSScreenStack.firstStackPerRNInstance.set(this.ctx.rnInstance.getId(), this.tag);
    }
    this.isFirstNavigator = RNSScreenStack.firstStackPerRNInstance.get(this.ctx.rnInstance.getId()) === this.tag;
    if (this.isFirstNavigator) {
      const insets = await this.safeAreaInsets.getSafeAreaInsets()
      this.topInset = insets.top
    }
    // 修正（鸿蒙版 MusicFree）：上游在此读取 this.stack[0]，但 stack 由 @Watch 回调 onDescriptorChange 填充，
    // 该回调要等下一个渲染周期才执行；而本方法是 async、中间有 await，执行到这里时 this.stack 仍是初始的空数组，
    // 于是 pushPathByName 收到 "undefined"，建出一个 tag 为 NaN 的空白页面，整屏没有任何内容。
    // 这里改为直接取 descriptor 中已有的子节点（上面刚读取到），并同步更新 stack，保证首个页面能被正确推入。
    const initialChildren = this.descriptor?.childrenTags ?? [];
    if (this.stack.length === 0 && initialChildren.length > 0) {
      this.stack = [...initialChildren];
    }
    if (this.stack.length > 0) {
      this.stackController.pushPathByName(this.stack[0].toString(), null)
    }
  }

  private screenPropsChange(replaceAnimation: string, presentation: string) {
    this.replaceAnimation = replaceAnimation;
    this.presentation = presentation;
  }

  aboutToDisappear() {
    this.cleanUpCallbacks.forEach(cb => cb())
  }

  @Builder
  navDestinationBuilder(tag: string) {
    RNSScreen({
      ctx: this.ctx,
      tag: Number(tag),
      isFirstScreenInStack: this.stack.indexOf(Number(tag)) === 0,
      customTransitionCoordinator: this.customTransitionCoordinator,
      topInset: this.topInset,
      statusBarHeight: this.statusBarHeight,
      screenPropsChange: this.screenPropsChange.bind(this),
    })
  }

  shouldFallbackToDefaultAnimation(operation: NavigationOperation, from: NavContentInfo, to: NavContentInfo) {
    const defaultBehaviourAnimations = ['default', 'simple_push', 'flip']
    if (operation == NavigationOperation.PUSH && to.navDestinationId &&
    defaultBehaviourAnimations.includes(this.customTransitionCoordinator.getAnimateParam(to.navDestinationId)
      .getAnimationType())) {
      return true;
    }
    if (operation != NavigationOperation.PUSH && from.navDestinationId &&
    defaultBehaviourAnimations.includes(this.customTransitionCoordinator.getAnimateParam(from.navDestinationId)
      .getAnimationType())) {
      return true;
    }
    return false;
  }

  customNavContentTransitionHandler(from: NavContentInfo, to: NavContentInfo, operation: NavigationOperation) {
    // No custom animation for the home page
    if (from.index === -1 || to.index === -1) {
      return undefined;
    }

    //    if (this.shouldFallbackToDefaultAnimation(operation, from, to)) {
    //      return undefined;
    //    }

    this.customTransitionCoordinator.operation = operation;
    if (this.customTransitionCoordinator.interactive) {
      let customAnimation: NavigationAnimatedTransition = {
        onTransitionEnd: (isSuccess: boolean) => {
          this.customTransitionCoordinator.proxy = undefined;
          this.customTransitionCoordinator.interactive = false;
        },
        transition: (transitionProxy: NavigationTransitionProxy) => {
          this.customTransitionCoordinator.proxy = transitionProxy;
          let targetIndex: string | undefined = operation == NavigationOperation.PUSH ?
            (to.navDestinationId) : (from.navDestinationId);
          if (targetIndex) {
            this.customTransitionCoordinator.fireInteractiveAnimation(targetIndex, operation);
          }
        },
        isInteractive: this.customTransitionCoordinator.interactive
      }
      return customAnimation;
    }

    return {
      timeout: 2000, // The limit duration of the transition animation
      transition: (transitionProxy: NavigationTransitionProxy) => {
        if (!from.navDestinationId || !to.navDestinationId) {
          // 修正（鸿蒙版 MusicFree）：ArkUI 要求自定义转场必须调用 finishTransition()，否则页面会一直停在
          // 「转场进行中」——生命周期回调照常触发（onShown）、可见比例也是 1，但内容永远不会被合成到屏幕上，
          // 表现为整屏空白。首页显示时 from 为空（没有 navDestinationId），上游在这里直接返回，没有结束转场。
          transitionProxy.finishTransition();
          return;
        }
        // Obtain the corresponding transition animation callback from the customTransitionCoordinator class based on the sequence of subpages.
        let fromParam: AnimateCallback = this.customTransitionCoordinator.getAnimateParam(from.navDestinationId);
        let toParam: AnimateCallback = this.customTransitionCoordinator.getAnimateParam(to.navDestinationId);
        let currentAnimation: AnimationDefinition;
        let animationType: string

        if (operation == NavigationOperation.PUSH && this.replaceAnimation === 'pop') {
          currentAnimation = toParam.detachAnimation;
          animationType = fromParam.getAnimationType();
        } else if (operation == NavigationOperation.POP && this.replaceAnimation === 'push') {
          if ((RNSScreenStack.RECORD_PRESENTATION === 'transparentModal' || RNSScreenStack.RECORD_PRESENTATION === 'containedTransparentModal' || RNSScreenStack.RECORD_PRESENTATION === 'formSheet') && RNSScreenStack.RECORD_PRESENTATION !== this.presentation) {
            RNSScreenStack.RECORD_PRESENTATION = this.presentation
            currentAnimation = toParam.showAnimation;
            animationType = fromParam.getAnimationType();
          } else {
            if(this.isReset){
              if (this.isResetAnimationPush) {
                currentAnimation = toParam.showAnimation;
                animationType = fromParam.getAnimationType();
              } else {
                currentAnimation = fromParam.hideAnimation;
                animationType = toParam.getAnimationType();
              }
              this.isReset = false;
            } else {
              currentAnimation = fromParam.hideAnimation;
              animationType = toParam.getAnimationType();
            }
          }
        } else if (operation == NavigationOperation.PUSH && this.replaceAnimation === 'push') {
          RNSScreenStack.RECORD_PRESENTATION = this.presentation;
          if (this.presentation === 'transparentModal' || this.presentation === 'containedTransparentModal' || this.presentation === 'formSheet') {
            currentAnimation = fromParam.hideAnimation;
            animationType = toParam.getAnimationType();
          } else {
            currentAnimation = toParam.showAnimation;
            animationType = fromParam.getAnimationType();
          }
        } else if (operation == NavigationOperation.POP && this.replaceAnimation === 'pop') {
          currentAnimation = fromParam.hideAnimation;
          animationType = toParam.getAnimationType();
        } else if (operation == NavigationOperation.REPLACE && this.replaceAnimation === 'push'){
          currentAnimation = toParam.showAnimation;
          animationType = fromParam.getAnimationType();
        } else if (operation == NavigationOperation.REPLACE && this.replaceAnimation === 'pop'){
          currentAnimation = toParam.attachAnimation;
          animationType = fromParam.getAnimationType();
        } else {
          currentAnimation = toParam.showAnimation;
          animationType = fromParam.getAnimationType();
        }

        const animationOptions = getAnimationConfig(animationType);

        currentAnimation.start(animationType);
        animateTo({
          duration: animationOptions.duration,
          curve: animationOptions.curve,
          tempo: animationOptions.tempo,
          onFinish: () => {
            transitionProxy.finishTransition();
            this.eventEmitter!.emit("finishTransitioning", {})
          }
        }, () => {
          currentAnimation.end(animationType);
        })
      }
    } as NavigationAnimatedTransition;
  }

  build() {
    Stack() {
      // 修正（鸿蒙版 MusicFree）：上游以「不是第一个导航栈，或状态栏 inset 不为 0」作为渲染 Navigation 的条件，
      // 并把 topInset 取自安全区域的顶部 inset。但应用采用沉浸式系统栏（状态栏隐藏）或窗口非全屏布局时，
      // 顶部 inset 为 0，于是第一个 ScreenStack 永远不渲染 Navigation，页面内容无处挂载，表现为整屏空白。
      // 导航容器是否应存在与状态栏高度无关，故这里始终渲染 Navigation；topInset 仅用于内容顶部的留白。
      Navigation(this.stackController)
          .mode(NavigationMode.Stack)
          .navDestination(this.navDestinationBuilder)
          .titleMode(NavigationTitleMode.Mini)
          .hitTestBehavior(HitTestMode.Transparent)
          .hideNavBar(true)
          .customNavContentTransition((from: NavContentInfo, to: NavContentInfo,
            operation: NavigationOperation) => this.customNavContentTransitionHandler(from, to, operation))
    }
  }
}
