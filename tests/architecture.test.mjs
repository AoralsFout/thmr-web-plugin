import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { posix } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseSync, Visitor } from "vite";

const sourceRoot = new URL("../src/", import.meta.url);
const imports = {
    "main.ts": ["playback.ts", "preferences.ts", "radio.ts", "widget.ts"],
    "widget.ts": [
        "html/index.html",
        "styles/style.css",
        "drag.ts",
        "preferences.ts",
        "radio.ts",
    ],
    "playback.ts": ["spectrum.ts"],
    "drag.ts": [],
    "preferences.ts": ["drag.ts"],
    "radio.ts": [],
    "spectrum.ts": [],
    "vite-env.d.ts": [],
};

test("production modules follow the declared dependency directions", () => {
    const files = readdirSync(fileURLToPath(sourceRoot), { recursive: true })
        .map((file) => file.split("\\").join("/"))
        .filter((file) => /\.(?:[cm]?[jt]s|[jt]sx)$/.test(file));
    assert.deepEqual(
        files.sort(),
        Object.keys(imports).sort(),
        "Register new source modules in the dependency rules",
    );

    for (const file of files) {
        const code = readFileSync(new URL(file, sourceRoot), "utf8");
        const { program, errors } = parseSync(file, code);
        assert.deepEqual(errors, [], file);

        function check(source, typeOnly = false) {
            const reference = source.value;
            assert.ok(
                typeof reference === "string" && reference.startsWith("."),
                `${file}: expected an explicit local import`,
            );
            const target = posix.join(
                posix.dirname(file),
                reference.split("?")[0],
            );
            assert.ok(
                imports[file].includes(target),
                `${file} cannot depend on ${target}`,
            );
            if (file === "widget.ts" && target === "radio.ts") {
                assert.ok(
                    typeOnly,
                    "The widget can use radio types and receives radio behavior from main.ts",
                );
            }
            if (file === "preferences.ts" && target === "drag.ts") {
                assert.ok(typeOnly, "Preferences only use the position type");
            }
        }

        new Visitor({
            ImportDeclaration: (node) =>
                check(node.source, node.importKind === "type"),
            ImportExpression: (node) => check(node.source),
            TSImportType: (node) => check(node.source, true),
            ExportAllDeclaration: (node) =>
                check(node.source, node.exportKind === "type"),
            ExportNamedDeclaration: (node) => {
                if (node.source) check(node.source, node.exportKind === "type");
            },
        }).visit(program);
    }
});
