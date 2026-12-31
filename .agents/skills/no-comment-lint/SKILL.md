---
name: no-comment-lint
description: "当需要运行 pfk lint 检查禁止注释规则、解释 findings，或把说明固化到架构/类型/lint/测试时使用。"
---

# no-comment-lint：禁止注释规则

代码、配置、脚本中不得有注释（shebang 除外）。这条规则由 `pfk lint` 扫描全部 git 跟踪与未忽略文件强制。

## 运行

```bash
pfk lint              # 当前仓库；发现注释 exit 1
pfk lint <path>       # 指定目录
pfk lint --json       # 机器可读：{ ok, root, scanned, findings[] }
```

- 发现注释时输出 `no-comment lint failed: N comment finding(s)`，每条为 `file:line:column [kind] "sample"`。
- 通过时输出 `no-comment lint passed: N files scanned`。
- 该检查已接入 `pfk verify doctor`；存在任何注释都会让 verify 以 exit 2 / inconclusive 停下。

## 扫描范围

- `.ts` / `.js` / `.mjs` / `.cjs`：TypeScript AST 的行注释与块注释。
- `.yaml` / `.yml`：YAML 注释（含文档与节点上的 comment）。
- `.sh`：`#` 注释；第一行 shebang `#!` 例外。
- `.css`：`/* ... */`。
- `Dockerfile`、`.gitignore`、`.dockerignore`：以 `#` 开头的行。
- Markdown 不扫描（标题与文档说明是内容，不是代码注释）。

## 修复与固化

1. 直接删除解释性注释；代码应通过命名、类型与小函数自解释。
2. 如果注释在约束某个不能改的约定，把约束变成可执行检查：类型、运行时校验、测试或 lint 报错文案，然后删除注释。
3. 不得添加忽略规则、`@ts-ignore`、`eslint-disable` 或在扫描范围外绕过检查。
4. 修完重新运行 `pfk lint`，并在最终 `pfk verify run` 里重新取得 pass manifest。
