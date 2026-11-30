// Radix 和 Lucide 标记了 React 服务端组件的客户端边界。工作台、Panel 和桌面端都只在浏览器渲染。
const clientDirective = /^((?:["']use strict["'];\s*)?)["']use client["'];/

export const browserDirectives = {
  name: "sofia-browser-directives",
  apply: "build" as const,
  transform: {
    filter: { id: /\/node_modules\/(?:@radix-ui|lucide-react)\//, code: clientDirective },
    handler(code: string) {
      return { code: code.replace(clientDirective, "$1"), map: null }
    },
  },
}
