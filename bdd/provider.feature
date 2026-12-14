# @bdd-source: src/provider.ts
# @bdd-anchor: ProviderVerdict
# @bdd-anchor: ClassifyOptions
# @bdd-anchor: BUILTIN_OFFICIAL_IDS
# @bdd-anchor: BUILTIN_OFFICIAL_ENDPOINTS
# @bdd-anchor: DEFAULT_OFFICIAL_HOSTS
# @bdd-anchor: MATCHED_BY
# @bdd-hash: 44d0bc6e42b0

Feature: provider
  作为本仓维护者
  我需要 src/provider.ts 的对外行为被规格化描述
  以便版本切片发布时复核该文件的外部契约是否被无意破坏

  Scenario: 【现状】provider 的导出面与锚点一致
    Given 源码文件 "src/provider.ts" 存在于当前工作树
    And 其导出面包含 `ProviderVerdict`、`ClassifyOptions`、`BUILTIN_OFFICIAL_IDS`、`BUILTIN_OFFICIAL_ENDPOINTS`、`DEFAULT_OFFICIAL_HOSTS`、`MATCHED_BY`
    When 运行本仓门禁测试（含 bdd-anchors 核对）
    Then 镜像 bdd/provider.feature 的锚点与源码导出一一对应

  Scenario: 【现状】provider 的外部契约未被无意破坏
    Given 镜像指纹对应源码内容（STAR_VERSION 字面量归一化后计算）
    When 该文件所属版本切片发布
    Then 镜像随同一 commit 进入发布物，且 bdd-anchors 门禁保持全绿
