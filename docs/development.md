# 应用开发与发布

React + TypeScript + Vite 阅读练习 App，提供静态网页版、Capacitor Android 安装版和 Electron Windows 安装版。应用从独立的公开仓库 `french-reading-content-public` 拉取文章。

- 应用仓库：<https://github.com/dinayuil/french-reading-app>
- 内容仓库：<https://github.com/dinayuil/french-reading-content-public>

## 内容如何加载

生产构建默认从 GitHub raw 拉取：

```text
https://raw.githubusercontent.com/dinayuil/french-reading-content-public/main/
  manifest.json → days/<YYYY-MM-DD>.json → articles/<id>.json
```

`manifest.json` 只有日期清单；`days/<YYYY-MM-DD>.json` 是该日文章的元数据索引，文章正文仍在打开阅读页时下载。不再维护月份索引。

日索引中每篇来源文章有一条主记录，可用 `variants` 数组附上同日其他等级的索引条目。每个版本有独立的文章 ID、正文路径和学习记录。旧日索引没有 `variants` 时按单版本读取，旧链接继续有效。

`content-public` 只是数据仓库，不部署、不启用 Pages；只有本仓库有 Pages。
地址由构建时的 `VITE_CONTENT_BASE_URL` 决定，见 `.env.production`。本地开发不需要这个变量：`vite.config.ts` 里的小中间件把 `/data/*` 映射到同级的 `../content-public/`。文章数据留在内容仓库，`public/` 用于应用静态资源。

## 首页日期筛选与加载

手机端（宽度小于 640px）底部提供阅读、统计、单词和设置四个入口，顶部右侧菜单切换界面语言；阅读文章和做题时隐藏底部导航。首次使用提示保留完整内容，可手动关闭。帮助与许可信息从设置的“关于”进入。

手机首页直接显示等级筛选和「Filtres / 筛选」按钮；日期范围和排序在点开后的底部面板中调整，选择立即生效，点击「Afficher les articles / 显示文章」返回列表。桌面端仍直接显示全部筛选控件。

首页默认显示近 3 天（含用户本地日期的今天，不含未来），可切换近 7 天、近 30 天；默认最新在前，也可最早在前。A2/B1/B2/全部等级筛选作用于所选日期范围，某一天没有匹配等级时会继续检查后面的日期。

首页在日索引中选版本，每篇来源文章最多显示一张卡片，并保留日内顺序。选 A2、B1 或 B2 时只显示该等级的版本；选「全部」时按 B2、B1、A2 的顺序选择已有的最高等级版本。卡片链接直接指向所选版本。

多版本卡片会按 A2、B1、B2 显示全部已发布等级，并突出卡片当前打开的等级；单版本卡片仍显示原来的等级标记。阅读页在文章信息下提供同组等级入口，可直接切换文章、译文和对应练习。每个版本继续按独立文章 ID 保存阅读进度、标记和练习记录；切换只请求所选版本的正文，旧文章链接仍可直接打开。

加载按天进行：先取 manifest 的日期清单，再按当前排序逐日请求 `days/<date>.json`。首屏先显示一行卡片（手机上为一张），只有列表末尾接近视口时才补下一行或请求下一天；大屏会在列表未填满时自动补充，但列表末尾已离开视口时不会预渲染看不到的卡片。当前等级在所有已加载日期都没有匹配时，会自动继续检查后续日期，直到出现第一张卡片或日期范围用完，不需要手动点击。请求失败时保留已显示的卡片并停住，只重试失败的那一天；列表底部同时提供「Afficher plus d'articles」按钮，供不支持滚动观察的环境使用。

日期范围和排序依据日索引的 `date`（本站发布日），不是原文的 `source.publishedAt`。切换筛选、范围或排序会重置列表并忽略旧请求的返回。

```text
french-reading-practice/
├─ app/              ← 本仓库
├─ content-public/   ← 开发时读取的公开内容
├─ content-private/  ← 流水线与原文（私有）
└─ 根目录/           ← manager 文档与状态
```

单独克隆本仓库时，开发需要一个同级 `content-public/`，或设置 `VITE_CONTENT_BASE_URL` 指向线上内容。

## 命令

从应用仓库根目录运行：

```powershell
npm ci
npm run dev       # 读取 ../content-public
npm test
npm run build     # 生产构建，内容地址来自 .env.production
npm run preview
```

## Android 安装版

使用 Capacitor 8，界面资源打包进安装包；文章仍从上述公开内容地址加载，首次阅读需要联网。Android 使用固定的 `https://localhost` WebView origin，后续升级不要更改，以免使现有本地记录不可见。

构建需要 Node.js 22+、JDK 21 和 Android SDK 36（设置 `ANDROID_HOME`）。Windows 下：

```powershell
npm ci
npm run android:sync
cd android
.\gradlew.bat :app:assembleDebug
```

测试安装包：`android/app/build/outputs/apk/debug/app-debug.apk`；application ID 为 `cc.yosorano.frenchreading`。此命令生成可侧载的 debug APK，正式分发签名另行配置，签名密钥和 `local.properties` 不进入仓库。Android 资源构建使用根路径 `/` 和 `.env.production` 中的公开内容地址；网页 Pages 构建仍由其 workflow 指定项目路径。

Android 自动化验证默认使用后台无窗口模拟器，用户需要查看时再打开窗口。真机验收以实际设备上的结果为准。

## Windows 安装版

在 Windows 10 或 11 的 x64 电脑上，使用 Node.js 22.12+ 构建。

```powershell
npm ci
npm run windows:start  # 构建并启动桌面窗口
npm run windows:build  # 生成 x64 测试安装包
```

安装包位于 `dist-windows/FrenchReading-Setup-<version>-x64.exe`。打开安装包会显示安装向导，点击「安装」后才开始，确认前可以取消。测试安装包未做代码签名。安装后可从开始菜单打开「Lire en français」。桌面端使用固定的 `frp://desktop/` 来源保存学习数据，升级时须保留该来源和应用标识。应用界面随安装包提供，文章从公开内容仓库联网加载。

在「设置」中可导入网页或 Android 导出的备份，也可通过 HTTP 或 HTTPS 连接已有的 WebDAV 目录。文章来源与许可链接由系统默认浏览器打开。

## 发布

同一次发布使用一个版本标签和一个 [GitHub Release](https://github.com/dinayuil/french-reading-app/releases)。Windows 安装包和 Android APK 从同一个标签构建并上传到同一发布页，发布说明列出网页版入口、两种安装包及测试或签名状态。网页版由 `main` 的 Pages 工作流部署，对应线上入口为 <https://blog.yosorano.cc/french-reading-app/>。

发布前更新 `package.json` 和 `package-lock.json` 的版本，并递增 Android 的 `versionCode`。界面显示的版本、Android 的 `versionName` 和 Windows 安装包版本均取自 `package.json`。版本使用三段数字（如 `0.1.1`），发布标签使用 `v<version>`，上传 `FrenchReading-Android-v<version>.apk` 和 `FrenchReading-Setup-<version>-x64.exe`。

安装版在启动时以及「设置 → 关于」的手动检查时读取公开 Release 列表。正式版和 GitHub 标记的预发布版均可被发现。客户端只提示版本号更高且已上传对应平台安装包的版本，用户可到该版本的发布页下载。

## 统计与设置

“Statistiques / 统计”（`/stats`）集中展示今日目标进度、学习记录、趋势和分享；原 `/data` 链接自动跳转。“Paramètres / 设置”（`/settings`）提供学习目标调整、外观、备份导入导出及恢复、原生同步；“关于”中提供帮助与许可入口。

- 每日目标按交卷完成的文章篇数计算，默认每天 1 篇，可设置为 1–20 篇。同一天同一篇只计一次，不同日期重新交卷可再计入，不设正确率门槛。新记录保存交卷时的本地日期；旧记录没有交卷时间时按开始日期兼容统计。
- 学习概况提供今日目标进度、阅读与练习时长，以及最近 7／30 天的趋势、活跃天数和正确率。分享 PNG 以今日为重点，并附最近 7 天记录；网页和 Windows 保存图片，Android 使用系统分享。
- 独立单词本只收主动收藏的词或短语，支持搜索、修改中文释义、删除及返回来源文章。练习中的标记不自动入本，交卷前不解锁翻译或释义。
- 学习备份导出为 v3，保留单词本、文章标记及删除记录，仍可导入 v1/v2 旧备份。旧版本应用不能读取 v3，使用备份或 WebDAV 交换数据前应更新应用；合并同步保留本机主题与每日目标设置，替换导入恢复文件中的设置。

- 网页和安装版的学习记录保存在本机；设置页导出的版本化 JSON 可用于跨设备迁移。导入先预览，再选择合并或替换；替换前保留一份可恢复的本地备份。
- 导出包含学习记录、阅读进度和应用设置，不包含文章正文或 WebDAV 密码。重复合并相同记录不会重复累计学习时间。
- 网页和 Windows 下载 JSON 文件；Android 使用系统文件选择导入，通过系统分享面板导出到用户选择的目标。
- Android 和 Windows 安装版支持 WebDAV 同步。填写已有的 HTTP 或 HTTPS WebDAV 父目录、用户名与密码。应用读写 `french-reading/french-reading-progress.json`，首次写入前会通过 `MKCOL` 尝试创建 `french-reading/` 子目录，已有的子目录可直接复用。建目录需要相应权限，读写备份需要服务支持强 ETag 和条件写入。HTTP 会明文传输登录凭据和备份。
- 首次同步成功后，应用会记住 WebDAV 凭据，并在启动、回到前台、学习记录变动和恢复联网时自动同步。离线记录先保存在本机。设置页会显示自动同步状态，也可点「开始同步」立即同步。在设置中输入新密码并同步成功即可更新。同步会合并学习记录，保留本机设置。密码加密保存在本机，凭据不进入导出文件。
- 本阶段没有账号、付费、官方云服务或常驻后台同步。清除应用数据前请先导出或完成同步。

## 选中文本翻译

阅读与练习共用同篇文章的单词标记：选中法语词语或短语后可标记或取消，正文中相同词语会高亮，切换模式或重新打开仍保留。历史练习标词作为兼容来源读取；取消后不会被旧记录或同步副本重新带回。标记不自动加入单词本，也不改变练习成绩；交卷前只标记，不解锁翻译和释义。

点击已高亮的词语可直接选中并打开选词操作栏，无需重新划选。阅读及交卷后的练习可继续翻译或加入单词本；翻译后使用“连同译文加入单词本”保存词语与译文。

短语高亮目前支持同一句内的匹配；跨两个句子选中的整段文字可以保存为标记，但不能跨句连续高亮。

每次新练习会打乱题目和选项顺序；未交卷的草稿在本机保存顺序、答案和累计用时，返回或刷新可继续，草稿不进入备份或同步。词语标记按文章独立保存并参与备份与同步。交卷后原计时区域显示冻结的本次用时，即使练习时隐藏计时器也会显示；查看解析和翻译不增加已交卷用时。

练习页的 FR / 中文切换只控制界面按钮、提示和标签，不控制文章与题目语言。题干、选项和交卷后的解析默认使用法语；交卷后开启“中文翻译”时，正文、题干及每个选项显示中法对照，解析显示中文，关闭后恢复法语。翻译切换不会改变选项顺序、作答或评分。

旧文章未提供法语解析时，默认只显示法语证据句，开启翻译后仍可查看已有的中文解析；没有题干/选项译文的旧文章保留原法语内容。完整翻译需要内容源提供对应字段，新生成内容会校验这些字段。

阅读页（以及交卷后的练习页）选中一段法语文字后会出现翻译浮条，查询走第三方服务 **MyMemory**：

```text
GET https://api.mymemory.translated.net/get?q=<选中文本>&langpair=fr|zh-CN
```

- 实现在 `src/lib/dictionary.ts` 的 `lookupFrToZh()`：无 API key，8 秒 `AbortController` 超时；网络错误、非 2xx、空结果都静默返回 `null`，界面显示「翻译查询失败」，不阻塞阅读。
- 固定 **法语 → 简体中文**，与界面语言无关（中文是独立翻译层）。
- **隐私**：选中的文字会离开浏览器发送给 MyMemory；本地存储（`frp:` 前缀）只保存设置、答题记录和标记生词。帮助页「数据」段向读者披露了这一点。
- 已知限制：无 key 的公共端点有速率限制、译文质量不稳定；浮条位置只在桌面 Chromium 验证，移动端长按选词待真机验证。更换服务时改 `dictionary.ts`，并同步本节与帮助页文案。

## 外观

设置页支持白天、黑暗和跟随系统，默认跟随系统；偏好保存在本机，合并同步保留本机选择。各端使用同一主题配色。

Android 系统启动画面跟随系统外观，应用首个窗口及系统栏背景随后采用保存的选择。当前 Android 15 模拟器的启动器 Taskbar 在系统与应用外观相反时仍出现三键图标对比度差异；应用及 SystemUI 的明暗请求已核对，最终图标绘制待真机核验，测试 APK 不等同正式分发版。

## 许可边界

内容源可提供一张带独立许可的配图；阅读页与交卷后的练习页在正文前展示，答题时不显示。图片从运行时内容基址读取，图旁只显示摄影作者、Commons 文件页及实际许可；不展示尺寸、版本、处理记录或详情入口。图片加载失败时隐藏图片及其署名，无图文章不受影响。

来源署名区分文字原作者与法语译者：`source.authors` 是原作者，`source.translators` 存在时单独显示法语翻译署名。未采用的图片不显示图片版权，也不把摄影或素材平台署名混入摘要。

- 文章文本按 CC BY-SA 4.0 发布，逐篇署名与来源在文章 JSON 的 `source` / `adaptation` / `license` 中。
- 应用代码 © 作者，保留所有权利；本仓库公开可见，但不构成开源许可。
- 本仓库不包含原文，也不包含内部设计文档。
