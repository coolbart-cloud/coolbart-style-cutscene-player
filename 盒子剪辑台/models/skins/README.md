# models/skins — MC 服装专属皮肤库

本目录存放第111轮程序化原创生成的 Minecraft 64×64 皮肤，共 200 张 PNG 与 `manifest.json`。

## 归属边界

这些皮肤只属于 `garment=mc` 服装。选择 soldier/xbot/默认体素等其他服装时，不显示也不映射本目录的 MC 皮肤；其他服装使用各自 GLB 材质或旧 `CHARACTER_SKINS` 配色。

## 命名与索引

- 前 10 个为稳定点名 id：`hero`、`guard`、`villager`、`wizard`、`king`、`merchant`、`bartender`、`gunslinger`、`jules`、`vincent`。
- 生成池 id 格式：`<style>_<gender>_<age>_<nn>.png`，例如 `doctor_f_adult_01.png`。
- `manifest.json` 为 `mc-skin-manifest/v1.1`，每条包含：
  `id/name/gender/age/role/category/profession/style/file/sha256/aliases/tags`。
- `aliases/tags` 包含中文职业、性别、年龄和同义词，供显式名称与确定性裁决使用。
- 同步 JS 索引由生成器输出到 `js/mc-skin-catalog.generated.mjs`，供同步校验器和本地算法使用；不要手改该 JS 文件。

## 重新生成

```powershell
D:/workbuddy/_方块世界-env/Scripts/python.exe tools/mc-skins/generate_skins.py
```

生成器会清理并重建本目录受管 PNG、`manifest.json`、JS 索引和联系表 `tools/mc-skins/out/contact-sheet.png`。修改职业配额或别名时改 `tools/mc-skins/generate_skins.py`，不要手工改单张 PNG 或生成后的索引。

所有皮肤均为项目程序化原创，不包含 Mojang 官方或第三方玩家皮肤像素。
