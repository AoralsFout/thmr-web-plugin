import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";

import pkg from "./package.json" with { type: "json" };

const license = readFileSync(new URL("./LICENSE", import.meta.url), "utf8")
    .replaceAll("\r\n", "\n")
    .trimEnd();

function gitCommit() {
    try {
        return execFileSync("git", ["rev-parse", "--short", "HEAD"], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
        }).trim();
    } catch {
        return "unknown";
    }
}

export default defineConfig({
    // 版本注入
    define: {
        __APP_VERSION__: JSON.stringify(pkg.version),
        __GIT_COMMIT__: JSON.stringify(gitCommit()),
    },
    build: {
        rolldownOptions: {
            output: {
                postBanner: `/*!\n${license}\n*/`,
            },
        },
        lib: {
            entry: resolve(import.meta.dirname, "src/main.ts"),
            // 全局变量名，script 引入后可通过 window.ThmrWebPlugin 访问
            name: "ThmrWebPlugin",
            fileName: () => "thmr.js",
            // 生成可通过 <script> 直接引入的 UMD 格式
            formats: ["umd"],
        },
    },
});
