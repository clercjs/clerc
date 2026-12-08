import { join } from "node:path";

import type { DefaultTheme, LocaleSpecificConfig } from "vitepress";

import { getNavigation } from "../utils/navigation.ts";

const packageNavigation = await getNavigation(
  join(import.meta.dirname, "..", "..", "packages"),
  "/packages",
);

const sidebar: DefaultTheme.Config["sidebar"] = [
  {
    text: "Guide",
    items: [
      { text: "Getting Started", link: "/guide/getting-started" },
      {
        text: "Commands",
        link: "/guide/commands",
        collapsed: false,
        items: [
          { text: "Subcommands", link: "/guide/commands/subcommands" },
          { text: "Passthrough", link: "/guide/commands/passthrough" },
        ],
      },
      { text: "Arguments", link: "/guide/arguments" },
      { text: "Flags", link: "/guide/flags" },
      { text: "Types", link: "/guide/types" },
      { text: "Constraints", link: "/guide/constraints" },
    ],
  },
  {
    text: "Runtime",
    items: [
      {
        text: "Middleware",
        link: "/guide/middleware",
        collapsed: false,
        items: [
          { text: "Scoping", link: "/guide/middleware/scoping" },
          { text: "Input Resolution", link: "/guide/middleware/resolve" },
          { text: "Metadata", link: "/guide/middleware/meta" },
        ],
      },
      { text: "Context", link: "/guide/context" },
      { text: "Testing", link: "/guide/testing" },
    ],
  },
  {
    text: "Terminal",
    items: [
      { text: "Help", link: "/guide/terminal/help" },
      { text: "Errors", link: "/guide/terminal/errors" },
      {
        text: "Logger",
        link: "/guide/terminal/logger",
        collapsed: false,
        items: [
          { text: "Verbosity", link: "/guide/terminal/verbosity" },
          { text: "Boxes", link: "/guide/terminal/boxes" },
          { text: "Spinners", link: "/guide/terminal/spinners" },
        ],
      },
      { text: "Prompts", link: "/guide/terminal/prompts" },
      { text: "Themes", link: "/guide/terminal/themes" },
    ],
  },
  {
    text: "Packages",
    items: packageNavigation,
  },
];

export const enConfig: LocaleSpecificConfig<DefaultTheme.Config> = {
  lang: "en-US",
  description:
    "Typed CLI framework for Node.js with built-in help, diagnostics, logger, completions, and MCP.",
  themeConfig: {
    siteTitle: "Clerc",
    nav: [
      { text: "Guide", link: "/guide/getting-started" },
      { text: "Packages", items: packageNavigation },
      { text: "Members", link: "/members" },
    ],
    sidebar,
    editLink: {
      text: "Edit this page on GitHub",
      pattern: "https://github.com/clercjs/clerc/tree/main/docs/:path",
    },
    outline: {
      label: "On this page",
    },
    docFooter: {
      prev: "Previous",
      next: "Next",
    },
    footer: {
      message: "Released under the MIT License",
      copyright: "Copyright © 2023-present Clerc Developers",
    },
  },
};
