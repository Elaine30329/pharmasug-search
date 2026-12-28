# PharmaSUG 中文论文检索

在线站点：<https://elaine30329.github.io/pharmasug-search/>

这是一个纯静态的 GitHub Pages 站点，用于检索 PharmaSUG 2011–2026 美国年会论文。支持中文问题、中文标题/摘要、英文全文搜索；也可以不输关键词、只选年份浏览该年全部论文。搜索结果标题、整张卡片和“阅读全文”都可以点进详情页，详情页可按需翻译英文全文。

## 预览

<img src="docs/preview-mobile.png" alt="手机端搜索预览" width="320">

## 数据范围

| 项目 | 数量 |
| --- | --- |
| 官网论文元数据 | 3,108 条 |
| 官网 PDF 链接 404 | 30 篇（下载报告记录 28 个，另 2 个复核也 404） |
| 下载到的 PDF | 3,078 篇 |
| PDF 抽取不到文本 | 2 篇 |
| 最终入库/可检索 | **3,076 篇** |
| 年份 | 2011–2026（16 年） |
| 英文全文 | 67,057,273 字符 |
| 中文标题 | 3,076 篇 |
| 中文摘要 | 3,076 篇 |

数据来自 PharmaSUG 官网公开的 proceedings 页面和 PDF。原文 PDF 链接仍指向官网；如果官网链接 404，可使用会议目录链接。本仓库不托管 PDF 文件。

## 功能

- 中文问题会自动翻成英文检索，例如“DS 怎么做”会翻译成 `How to do DS` 再检索。
- 标题和摘要附中译；结果卡片显示作者、年份、分会场、编号和摘要片段。
- 点击结果标题、整张卡片或“阅读全文 →”进入详情页。
- 详情页显示中英文摘要、英文全文、原文 PDF 和会议目录链接。
- 不勾选“全文深搜”时，先搜标题和英文摘要；如果标题/摘要没有结果，会自动加载全文再搜一次。
- 勾选“全文深搜”时，直接扫描英文全文；首次需要下载约 22 MB 压缩正文（16 个年份分片），之后浏览器会缓存。
- 支持按年份筛选；不输关键词、只选年份（或直接切换年份）会列出该年全部论文。
- 有检索词时展示前 40 条结果，同时显示候选总数。
- 详情页提供“翻译全文（按需）”：分块请求、显示进度、可取消/继续，完成后用 IndexedDB 缓存在当前浏览器。
- 版本号检索会把 `SDTM4.0`、`SDTM 4.0`、`SDTMIG v4.0` 归一化匹配；中文“你/您”按同一含义匹配。

中文问题翻译优先使用浏览器端 Google 翻译接口，失败时回退 MyMemory；如果两个接口都不可用，会直接使用中文关键词匹配中文标题和摘要，不会让搜索完全失效。

## 为什么不做全量全文翻译

3,076 篇论文的英文正文共约 6,700 万字符。按每次约 4,500 字符分块，全部预翻译大约需要 1.5 万次请求，而且以后新增或修正论文还要重新翻译；这比“打开哪篇就翻哪篇”的成本高得多。因此标题和摘要继续全量预译（3,076 篇），英文全文改为在详情页按需翻译当前论文，并把结果缓存在浏览器。

## 本地运行

在仓库根目录启动一个静态 HTTP 服务器：

```bash
python3 -m http.server 8000
```

然后打开 <http://localhost:8000/>。不要直接用 `file://` 打开，因为浏览器会拦截本地 `fetch`。

数据文件是 gzip 压缩的 JSON。浏览器如果收到原始 `.gz` 会调用本地的 `fflate` 解压；如果服务器已经自动解压，则直接按 UTF-8 解码。因此不需要额外构建步骤。

## 目录结构

```text
index.html                  页面骨架
assets/app.js               检索、翻译、全文扫描、详情页逻辑
assets/style.css            移动端样式
assets/fflate.umd.js        本地解压库（MIT）
assets/LICENSE.fflate.txt   fflate 许可证
data/papers.json.gz         论文元数据 + 中英标题/摘要（约 2.9 MB）
data/bodies/2011.json.gz    按年份拆分的英文全文（16 个文件，共约 22 MB）
tools/build_static.py       从 pharmasug.db 重新生成数据
.nojekyll                   关闭 GitHub Pages 的 Jekyll 处理
```

## 重新生成数据

站点数据由本地 SQLite 索引导出。`pharmasug.db` 约 183 MB，另有 1.3 GB PDF，均不放进本仓库。

```bash
python3 tools/build_static.py \
  --db /path/to/pharmasug/pharmasug.db \
  --out .
```

脚本会读取 `papers` 表，导出 `data/papers.json.gz` 和 `data/bodies/<year>.json.gz`。如果数据库同目录下有 `papers.jsonl`、`pdfs/` 或 `download_report.json`，脚本会顺手统计官网 404 和抽取不到文本的篇数；没有这些文件时也能生成站点数据。

## 本地完整版

这个仓库只包含适合 GitHub Pages 的静态检索站。完整的 Flask + SQLite + 1.3 GB PDF 版本保留在本地，支持本地 PDF 链接、更快的全文 FTS 检索，以及同样的年份浏览和按需全文翻译，不在 GitHub 仓库中。

## 来源与版权

论文和摘要的版权归原作者及 PharmaSUG 所有。这里的数据来自 PharmaSUG 官网公开 proceedings，用于检索、学习和研究；如果作者或 PharmaSUG 希望移除某些内容，请通过仓库 issue 联系。`fflate` 使用 MIT 许可证，许可证文件在 `assets/` 下。
