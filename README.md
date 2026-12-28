# PharmaSUG 中文论文检索

在线站点：<https://elaine30329.github.io/pharmasug-search/>

这是一个纯静态的 GitHub Pages 站点，用于检索 PharmaSUG 2011–2026 美国年会论文。支持中文问题、中文标题/摘要、英文全文搜索、论文编号检索、分会场/主题筛选和排序；也可以不输关键词，只选年份、分会场或主题浏览。详情页会按需翻译英文全文，并提供相关论文与 BibTeX 引用。

## 预览

<img src="docs/preview-mobile.png" alt="手机端搜索预览" width="320">

## 数据范围（截至 2026-12-28）

| 项目 | 数量 |
| --- | --- |
| 官网论文元数据 | 3,108 条 |
| 官网 PDF 链接 404 | 30 篇 |
| 下载到的 PDF | 3,078 篇 |
| PDF 抽取不到文本 | 2 篇 |
| 可全文检索 | **3,076 篇** |
| 年份 | 2011–2026（16 年） |
| 英文全文 | 67,057,273 字符 |
| 中文标题 | 3,108 篇 |
| 中文摘要 | 3,076 篇 |

数据来自 PharmaSUG 官网公开的 proceedings 页面和 PDF。原文 PDF 链接仍指向官网；官网链接 404 或 PDF 抽不出文本的论文会保留标题、作者等元数据，并在页面上标注“官网 PDF 404”或“无全文文本”。本仓库不托管 PDF 文件。

## 功能

- 中文问题会翻成英文检索；外部翻译接口不可用时，优先使用内置中文术语表，并同时匹配中文标题/摘要。
- 中文标题和摘要附中译；结果卡片显示作者、年份、分会场、编号、主题标签和摘要片段。
- 支持论文编号检索：`DS-265`、`DS 265`、`DS265` 都能定位；`?code=DS-265` 可直接打开对应论文。
- 版本号检索会把 `SDTM4.0`、`SDTM 4.0`、`SDTMIG v4.0` 归一化匹配；中文“你/您”按同一含义处理。
- 支持按分会场/方向、主题标签、年份筛选；结果可按相关度、最新、最早排序。
- 不勾选“全文深搜”时，先搜标题和英文摘要；如果标题/摘要没有结果，会自动加载全文再搜。勾选时直接扫描全文。
- 全文扫描放在 Web Worker 中，逐年显示进度，可取消；正文分片按年份缓存在浏览器 IndexedDB。
- 详情页按“摘要 → 全文 → 相关论文”显示，另有原文 PDF、会议目录和“复制 BibTeX 引用”；从结果点“阅读全文 →”会直接定位到全文。
- 详情页提供“翻译全文（按需）”：分块请求、显示进度、可取消/继续，完成后缓存在当前浏览器。
- 页脚有“检查更新”和“手动更新（管理员）”入口，并显示当前数据更新日期。

中文问题翻译优先使用浏览器端 Google 翻译接口，失败时回退 MyMemory；两个接口都不可用时使用本地中文术语表，同时仍会匹配中文标题和摘要，不会让搜索完全失效。

## 自动更新与手动更新

线上站点不是实时推送：页面不会后台轮询数据。更新依靠 GitHub Actions：

- **每周自动**：每周一 03:00 UTC（北京时间 11:00）运行自动更新工作流，抓取官网 proceedings，按 `(year, code)` 增量补充新论文。
- **手动触发**：点页脚“手动更新（管理员）”，打开一个预填标题为 `[UPDATE] 手动更新数据` 的 GitHub issue；提交后，工作流会抓取、下载新增/缺全文论文、抽文本、补缺失翻译、重新生成带版本号的静态数据。
- **检查版本**：点页脚“检查更新”会读取 `data/version.json`；版本变化时刷新页面，未变化时显示“已是最新”。
- **限制**：公开静态站不能安全保存 GitHub Token，所以手动按钮不是直接改写线上文件，而是通过 issue 触发 GitHub Actions。只有仓库所有者创建的、标题精确为 `[UPDATE] 手动更新数据` 的 issue 才会真正运行。工作流成功后会自动留言并关闭 issue；失败时保留 issue 并留言。
- 工作流只提交 `data/` 下的数据变化；没有变化时不提交、不重建页面。推送后调用 GitHub Pages 构建 API，等构建结束后页面才会显示新数据。
- 本地 Flask/SQLite 版本不会随线上工作流自动更新；静态站的数据由 `tools/update_site.py` 独立维护。

## 为什么不做全量全文翻译

3,076 篇论文的英文正文共约 6,700 万字符。按每次约 4,500 字符分块，全部预翻译大约需要 1.5 万次请求，而且以后新增或修正论文还要重新翻译；这比“打开哪篇就翻哪篇”的成本高得多。因此中文标题全量预译（3,108 篇），有全文的论文继续预译中文摘要（3,076 篇），英文全文改为在详情页按需翻译当前论文，并把结果缓存在浏览器。

## 本地运行

在仓库根目录启动一个静态 HTTP 服务器：

```bash
python3 -m http.server 8000
```

然后打开 <http://localhost:8000/>。不要直接用 `file://` 打开，因为浏览器会拦截本地 `fetch`。

数据文件是 gzip 压缩的 JSON。浏览器会调用本地 `fflate` 解压；如果服务器已经自动解压，则直接按 UTF-8 解码。因此不需要额外构建步骤。

## 目录结构

```text
index.html                     页面骨架
assets/app.js                  检索、翻译、全文扫描、详情页逻辑
assets/style.css               手机端样式
assets/body-worker.js          全文扫描 Web Worker
assets/data-cache.js           按年份版本的 IndexedDB 缓存
assets/zh-glossary.js          本地中文术语表（外部翻译失败时使用）
assets/fflate.umd.js           本地解压库（MIT）
data/papers.json.gz            论文元数据 + 中英标题/摘要
data/bodies/<year>.json.gz     按年份拆分的英文全文
data/version.json              数据版本、统计和正文分片版本
tools/build_static.py          从本地 SQLite 做全量初始构建
tools/update_site.py           从官网做增量更新
tools/site_data.py             方向/标签规则、版本哈希、读写数据
tools/translate_web.py         标题/摘要翻译（Google + 火山引擎回退）
tools/requirements-update.txt  更新脚本依赖
.github/workflows/update.yml   每周/手动更新工作流
.github/workflows/test.yml     单元测试和浏览器回归
tests/test_update_site.py      更新脚本单元测试
tests/browser.cjs              浏览器回归测试
package.json                   浏览器测试依赖
.nojekyll                     关闭 GitHub Pages 的 Jekyll 处理
```

## 重新生成数据

全量初始构建从本地 SQLite 读取 `papers` 表，并用数据库同目录下的 `pdfs/<year>/<code>.pdf` 是否存在来区分“PDF 404”和“有 PDF 但抽不出文本”：

```bash
python3 tools/build_static.py \
  --db /path/to/pharmasug/pharmasug.db \
  --out .
```

数据库约 183 MB，PDF 约 1.3 GB，均不放进本仓库。构建会生成 `data/papers.json.gz`、`data/bodies/<year>.json.gz` 和 `data/version.json`；版本号由 schema、论文元数据和正文内容哈希决定，`generated` 时间不参与版本号。

日常不需要重跑全量构建。静态站自身的增量更新：

```bash
python3 -m pip install -r tools/requirements-update.txt
# 需要 poppler-utils 提供 pdftotext
python3 tools/update_site.py --repo . --dry-run
python3 tools/update_site.py --repo .
```

`update_site.py` 以站点 `data/` 为状态：

- 按 `(year, code)` 匹配官网页面和已有论文，新论文接着当前最大 id 往后分配。
- 保留已有 id、正文、标题/摘要译文；只补缺失翻译。英文标题或摘要变化时，清空对应的旧译文再重新翻译。
- 只对没有全文的论文下载 PDF；用 `pdftotext -layout` 抽取文本。
- 会校验最终页面年份和 `/proceedings/<year>/` PDF 年份；如果某年页面重定向到往年（例如 2027 曾指向 2023），整个年份会被跳过，避免把旧论文重复收成新一年。
- 支持 `--source-dir` 使用离线 HTML、`--dry-run` 只看变化、`--no-download`、`--no-translate`、`--force-write`。
- 任一已有年份的官网页面抓取或解析失败会整体非零退出，不会静默丢掉已有论文。

## 测试

```bash
python3 -m pip install -r tools/requirements-update.txt PyYAML
python3 -m unittest discover -s tests -v

npm ci
npx playwright install chromium
npm test
```

浏览器测试会自己启动临时静态服务器，并阻断外部翻译接口，覆盖检索、编号直达、筛选排序、详情、BibTeX、全文深搜缓存、取消和更新按钮。GitHub Actions 的 `Tests` 工作流会在 push 和 pull request 时运行这两组测试。

## 本地完整版

这个仓库只包含适合 GitHub Pages 的静态检索站。完整的 Flask + SQLite + 1.3 GB PDF 版本保留在本地，支持本地 PDF 链接、SQLite/FTS 全文检索，以及按需全文翻译，不在 GitHub 仓库中。

## 来源与版权

论文和摘要的版权归原作者及 PharmaSUG 所有。这里的数据来自 PharmaSUG 官网公开 proceedings，用于检索、学习和研究；如果作者或 PharmaSUG 希望移除某些内容，请通过仓库 issue 联系。`fflate` 使用 MIT 许可证，许可证文件在 `assets/` 下。
