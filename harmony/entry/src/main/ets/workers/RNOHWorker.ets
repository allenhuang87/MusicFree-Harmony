/**
 * RNOH 后台 Worker：供需要独立线程的工作使用。
 * 注意：不能从包入口导入 setupRNOHWorker（ArkTS 限制），须按路径直接导入。
 */

import { setupRNOHWorker } from '@rnoh/react-native-openharmony/src/main/ets/setupRNOHWorker';
import { getRNOHPackages } from '../PackageProvider';

setupRNOHWorker({
  createWorkerRNInstanceConfig: (_rnInstanceName) => {
    return { thirdPartyPackagesFactory: getRNOHPackages }
  }
});
