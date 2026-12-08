import { join } from "node:path";

import type { DefaultTheme, LocaleSpecificConfig } from "vitepress";

import { getNavigation } from "../utils/navigation.ts";

const packageNavigation = await getNavigation(
  join(import.meta.dirname, "..", "..", "zh", "packages"),
  "/zh/packages",
);

const sidebar: DefaultTheme.Config["sidebar"] = [
  {
    text: "基础",
    items: [
      { text: "快速开始", link: "/zh/guide/getting-started" },
      {
        text: "命令",
        link: "/zh/guide/commands",
        collapsed: false,
        items: [
          { text: "子命令", link: "/zh/guide/commands/subcommands" },
          { text: "参数透传", link: "/zh/guide/commands/passthrough" },
        ],
      },
      { text: "位置参数", link: "/zh/guide/arguments" },
      { text: "选项", link: "/zh/guide/flags" },
      { text: "类型", link: "/zh/guide/types" },
      { text: "约束", link: "/zh/guide/constraints" },
    ],
  },
  {
    text: "运行时",
    items: [
      {
        text: "中间件",
        link: "/zh/guide/middleware",
        collapsed: false,
        items: [
          { text: "作用域", link: "/zh/guide/middleware/scoping" },
          { text: "值回填", link: "/zh/guide/middleware/resolve" },
          { text: "元数据", link: "/zh/guide/middleware/meta" },
        ],
      },
      { text: "上下文", link: "/zh/guide/context" },
      { text: "测试", link: "/zh/guide/testing" },
    ],
  },
  {
    text: "终端",
    items: [
      { text: "帮助文档", link: "/zh/guide/terminal/help" },
      { text: "错误处理", link: "/zh/guide/terminal/errors" },
      {
        text: "日志",
        link: "/zh/guide/terminal/logger",
        collapsed: false,
        items: [
          { text: "详细度", link: "/zh/guide/terminal/verbosity" },
          { text: "边框面板", link: "/zh/guide/terminal/boxes" },
          { text: "进度动画", link: "/zh/guide/terminal/spinners" },
        ],
      },
      { text: "交互提问", link: "/zh/guide/terminal/prompts" },
      { text: "主题", link: "/zh/guide/terminal/themes" },
    ],
  },
  {
    text: "官方包",
    items: packageNavigation,
  },
];

export const zhConfig: LocaleSpecificConfig<DefaultTheme.Config> = {
  lang: "zh-CN",
  description:
    "面向 Node.js 的强类型 CLI 框架，内置帮助输出、拼写纠错、结构化日志、Shell 补全和 MCP 支持。",
  themeConfig: {
    siteTitle: "Clerc 文档",
    nav: [
      { text: "指南", link: "/zh/guide/getting-started" },
      { text: "官方包", items: packageNavigation },
      { text: "成员", link: "/zh/members" },
    ],
    sidebar,
    editLink: {
      text: "在 GitHub 上编辑此页",
      pattern: "https://github.com/clercjs/clerc/tree/main/docs/:path",
    },
    outline: {
      label: "本页目录",
    },
    docFooter: {
      prev: "上一页",
      next: "下一页",
    },
    footer: {
      message: "基于 MIT 许可证发布",
      copyright: "版权所有 © 2023-现在 Clerc Developers",
    },
  },
};
