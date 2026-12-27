# Azusa Player · Edge 版

基于 [kenmingwang/azusa-player v2.0.4](https://github.com/kenmingwang/azusa-player/tree/ca6aa1cfe61651be21aca253fd995ec4917eb73c) 的第三方 B 站音频播放器，适用于桌面版 Microsoft Edge。

**[下载最新版 2.0.4.10](https://github.com/yueguyi/azusa-player/raw/refs/heads/master/installers/Azusa-Edge-2.0.4.10.zip)**　·　[关键版本](#关键版本)　·　[文件校验值](installers/SHA256SUMS.txt)

## 安装与升级

1. 下载上方 ZIP，完整解压到准备长期保留的目录。
2. 在 Edge 打开 `edge://extensions/`，开启「开发人员模式」，点击「加载解压缩的扩展」。
3. 选择解压后内含 `manifest.json` 的「Azusa Player」文件夹。加载完成后，点浏览器工具栏里的扩展图标打开播放器。

安装不需要 Node.js。请保留加载目录，播放 B 站内容和在线查询需要联网。升级前先导出歌单备份。使用解压版时，把新版文件复制到原扩展目录，保持路径不变，然后在扩展管理页点击「重新加载」。更换目录或从商店版切换时，请先核对歌单是否需要导入。

## 使用要点

- **播放与歌词**　音频地址失效时尝试备用地址。歌词搜索框右侧的眼睛按钮可以开关歌词。
- **歌曲信息**　点击歌曲右侧的铅笔修改歌名或艺术家。点击艺术家，只筛选当前歌单。未识别的艺术家显示为「佚名」。
- **改名同步**　歌名保留在编辑的歌单里。播放栏、队列、排行榜和榜单导出采用同一首歌最近一次手动修改的名字。
- **播放排行榜**　播放到 80% 时计入一次，直接拖到结尾不会计数。年榜、月榜和周榜按本地日历统计，周一为一周的开始。点击榜单歌名播放，右上角可导出 JSON。

## 关键版本

| 版本 | 主要变化 | 加载目录 |
| --- | --- | --- |
| [2.0.4.10](https://github.com/yueguyi/azusa-player/raw/refs/heads/master/installers/Azusa-Edge-2.0.4.10.zip) | 榜单显示艺术家，点击歌名播放，改名同步到播放栏和榜单 | 解压后的「Azusa Player」文件夹 |
| [2.0.4.6](https://github.com/yueguyi/azusa-player/raw/refs/heads/master/installers/Azusa-Edge-2.0.4.6.zip) | 识别、筛选和编辑艺术家，支持编辑歌名 | 解压根目录 |
| [2.0.4.3](https://github.com/yueguyi/azusa-player/raw/refs/heads/master/installers/Azusa-Edge-2.0.4.3.zip) | 歌词开关、播放计数、年榜、月榜、周榜和导出 | 解压根目录 |
| [2.0.4.1](https://github.com/yueguyi/azusa-player/raw/refs/heads/master/installers/Azusa-Edge-2.0.4.1.zip) | 音频请求失败后重试，减少意外跳到下一首的情况 | 解压根目录 |

[installers](installers/) 保留四份原始安装包，扩展版本以包内的 `manifest.json` 为准。仓库主分支提供 2.0.4.10 源码。早期版本仅归档安装包，开发过程中的播放重试原型没有单独的发布版本号。

## 从源码构建

使用 Node.js 22 和 npm，在仓库根目录执行以下命令。

```sh
npm ci
npm run test:run
npm run build:extension
```

构建后可在 Edge 中加载 `dist`。已安装桌面版 Edge 的 Windows 环境还可运行改名与排行榜回归测试，测试使用独立的浏览器配置和模拟音频。

```sh
node tests/edge-rename-smoke.cjs dist
node tests/edge-rankings-smoke.cjs dist
```

## 项目来源

感谢 Ken Wang 及原项目贡献者。项目保留 [MIT 许可证](LICENSE) 和 [上游说明](README.upstream.md)
