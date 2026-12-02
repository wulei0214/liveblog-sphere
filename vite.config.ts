import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    // 默认只监听本机回环地址：避免同一网络内其他设备访问开发服务器，
    // 也避免 Vite 已知的 server.fs.deny 绕过类漏洞（路径穿越读取本机文件）被远端利用。
    // 确需用手机或同局域网设备联调时，显式设置 VITE_DEV_HOST=0.0.0.0 临时开启。
    host: process.env.VITE_DEV_HOST || "localhost",
    port: 8080,
    // 开发服务器文件访问限制：显式白名单 + 黑名单。
    // allow：仅 permit 项目根目录与 public；strict 会把 fs 白名单应用到所有请求。
    // deny：显式排除版本库元数据、环境变量与私钥。
    // 注意：仅设置 strict:true 不足以阻止 /../../.git/config 一类路径穿越；
    // allow 包含项目根目录时 .git 也在其内，必须再用 deny 兜底。
    fs: {
      strict: true,
      allow: [path.resolve(__dirname), path.resolve(__dirname, 'public')],
      deny: ['.env', '.env.*', '*.{crt,pem,key}', '**/.git/**', '**/.env*', '**/*.{crt,pem,key}'],
    },
  },
  plugins: [
    react(),
    mode === 'development' &&
    componentTagger(),
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
