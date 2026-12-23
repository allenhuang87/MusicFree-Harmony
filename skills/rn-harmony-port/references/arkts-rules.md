# ArkTS 编写规则

ArkTS（` .ets` 文件）在 TypeScript 的基础上增加了限制。以下规则均在 HarmonyOS SDK 的编译中确认。

## 文件类型

| 规则 | 说明 | 做法 |
|---|---|---|
| `.ts` 文件不能引用 `.ets` 文件 | 编译报 `Importing ArkTS files in JS and TS files is forbidden`。反向允许 | 不含界面语法的工具类、TurboModule 实现写成 `.ts`；需要界面构建语法的写成 `.ets` |
| `@Builder` 函数中不能访问实例成员 | 违反时编译报 10905204 | 把需要的数据作为参数传入 |

## 类型

| 规则 | 说明 | 做法 |
|---|---|---|
| 赋给变量的函数必须显式写返回类型 | 规则 `arkts-no-implicit-return-types`。作为函数实参直接传入的箭头函数不受此限 | `const f = (x: T): void => { ... };` |
| 不允许交叉类型断言 | `x as A & B` 报错 | 定义子类：`class X extends Error { readonly code: string; }` |
| `import type` 引入的命名空间只能作为类型使用 | 用它读取常量时报 `cannot be used as a value because it was imported using 'import type'` | 需要运行时常量时改用普通 `import`，或直接写字面量并核对取值 |
| 避免元组类型 | `Array<[a, b]>` 在 ArkTS 中应避免 | 使用对象数组 |
| 不使用 `abstract readonly` 属性 | ArkTS 中无此先例 | 用抽象方法：`protected abstract getFoo(): string;` |
| 跨文件使用的接口要导出 | 否则在其他文件中不可见 | `export interface ...` |

## Kit 与 API

- 系统能力通过 Kit 引入，例如 `import { connection } from '@kit.NetworkKit';`。可用模块以本地 SDK 的 `ets/kits/` 目录为准。
- 键值存储可用 `@kit.ArkData` 的首选项（preferences）接口。需要同步语义时使用同步版本（`getPreferencesSync`、`putSync`、`getSync` 等），之后调用 `flush()` 落盘。
- 首选项按默认值的类型读取，无法区分“键不存在”与“值的类型不同”。键名中加类型前缀（如 `s:`、`n:`、`b:`）。

## 提交前自检

对新增或修改的 ArkTS 文件执行以下检查，结果均应为 0：

```bash
grep -cE ' as [A-Za-z]+ & ' <文件>            # 交叉类型断言
grep -cE 'abstract readonly' <文件>             # 抽象只读属性
grep -nE "^import type" <文件>                 # 确认 import type 的模块没有被当作值使用
```

## 编译日志的判读

- 日志提示的错误数量与实际列出的条目数不一致时，多出的那条属于另一种错误，需要主动查找。
- 编译遇到错误即停止，一次只暴露一个翻译单元的错误。同类问题分散在多个文件时，需要多轮编译。对尚未编译过的文件做静态检查可以提前发现问题。
