/**
 * MusicFree 的入口 Ability：继承 RNOH 的 RNAbility，由其负责 RNOH 运行时的初始化与销毁。
 */

import { RNAbility } from '@rnoh/react-native-openharmony';

export default class EntryAbility extends RNAbility {
  override getPagePath() {
    return 'pages/Index';
  }

  override getRNOHWorkerScriptUrl() {
    return 'entry/ets/workers/RNOHWorker.ets';
  }
}
