import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { chromium } from "playwright";

let browser;
let server;
let origin;

async function listenOnLoopback(server) {
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    return `http://127.0.0.1:${server.address().port}`;
}

before(async () => {
    const script = await readFile(new URL("../dist/thmr.js", import.meta.url));
    server = createServer((request, response) => {
        if (request.url === "/thmr.js") {
            response
                .writeHead(200, { "Content-Type": "text/javascript" })
                .end(script);
            return;
        }
        const headScript =
            request.url === "/early" ? '<script src="/thmr.js"></script>' : "";
        response
            .writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
            .end(
                `<!doctype html><html data-theme="host"><head>${headScript}</head><body>Host page</body></html>`,
            );
    });
    origin = await listenOnLoopback(server);
    browser = await chromium.launch({
        executablePath: process.env.THMR_CHROMIUM_EXECUTABLE,
        args: ["--autoplay-policy=no-user-gesture-required"],
    });
});

after(async () => {
    await browser?.close();
    if (server?.listening)
        await new Promise((resolve) => server.close(resolve));
});

const cors = { "Access-Control-Allow-Origin": "*" };

function respondJson(route, json, status = 200) {
    return route.fulfill({ json, status, headers: cors });
}

async function createPage(t, { hasTouch = false } = {}) {
    const page = await browser.newPage({
        viewport: { width: 800, height: 600 },
        hasTouch,
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error));
    await page.route("https://thmr.yunmoan.cn/**", (route) =>
        route.fulfill({
            contentType: "image/svg+xml",
            body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>',
        }),
    );
    t.after(async () => {
        await page.close();
        assert.deepEqual(errors, []);
    });
    return page;
}

test("the single-script embed isolates IDs and CSS from the host page", async (t) => {
    const page = await createPage(t);
    await page.route("https://radio.yunmoan.cn/api/stations", (route) =>
        respondJson(route, []),
    );
    const hostServer = createServer((_, response) => {
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`
        <!doctype html>
        <html>
            <head>
                <style id="thmr-styles">
                    body { --thmr-top: 4px; --thmr-right: 8px; --thmr-corners: 0; }
                    body > div { display: grid !important; font-size: 42px !important; }
                    button { margin: 12px; }
                </style>
                <script src="${origin}/thmr.js"></script>
            </head>
            <body>
                <div class="thmr-container" id="thmr-container">
                    <div id="thmr-settings">宿主设置</div>
                </div>
                <div id="thmr-playback-icon">宿主图标</div>
            </body>
        </html>
    `);
    });
    t.after(() => new Promise((resolve) => hostServer.close(resolve)));
    await page.goto(await listenOnLoopback(hostServer));

    const host = page.locator("[data-thmr-web-plugin]");
    const settingsButton = host.getByRole("button", {
        name: "设置",
        exact: true,
    });
    await settingsButton.waitFor();
    await page.addScriptTag({ url: `${origin}/thmr.js` });
    assert.equal(await host.count(), 1);
    assert.equal(await host.locator("style#thmr-styles").count(), 1);

    const isolation = await host.evaluate((host) => {
        const shadow = host.shadowRoot;
        const panel = getComputedStyle(shadow.getElementById("thmr-container"));
        const button = shadow.getElementById("thmr-settings-btn");
        return {
            documentPanelCount:
                document.querySelectorAll("#thmr-container").length,
            documentSettings:
                document.getElementById("thmr-settings").textContent,
            documentPanelPosition: getComputedStyle(
                document.getElementById("thmr-container"),
            ).position,
            documentIconDisplay: getComputedStyle(
                document.getElementById("thmr-playback-icon"),
            ).display,
            hostDisplay: getComputedStyle(host).display,
            panelTop: panel.top,
            panelRight: panel.right,
            panelRadius: panel.borderRadius,
            buttonMargin: getComputedStyle(button).marginTop,
            buttonFontSize: getComputedStyle(button).fontSize,
            controlsOwnSettings:
                button.ariaControlsElements[0] ===
                shadow.getElementById("thmr-settings"),
        };
    });
    assert.deepEqual(isolation, {
        documentPanelCount: 1,
        documentSettings: "宿主设置",
        documentPanelPosition: "static",
        documentIconDisplay: "grid",
        hostDisplay: "contents",
        panelTop: "100px",
        panelRight: "0px",
        panelRadius: "12px",
        buttonMargin: "0px",
        buttonFontSize: "16px",
        controlsOwnSettings: true,
    });

    await settingsButton.click();
    await host.getByRole("button", { name: "关闭设置" }).click();
    assert.equal(await settingsButton.getAttribute("aria-expanded"), "false");
});

test("dragging the panel keeps pointer capture instead of selecting page text", async (t) => {
    const page = await createPage(t);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("https://radio.yunmoan.cn/api/stations", (route) =>
        respondJson(route, []),
    );
    await page.goto(`${origin}/early`);
    const panel = page.locator("#thmr-container");
    await panel.waitFor();
    await page.evaluate(() => {
        document.documentElement.style.overflowY = "scroll";
        const text = document.createElement("p");
        text.style.cssText = "position:fixed;inset:0;margin:0";
        text.textContent = "Host page selectable text ".repeat(200);
        document.body.prepend(text);
    });
    await panel.evaluate((element) => {
        element.addEventListener("pointercancel", () => {
            element.dataset.pointerCancelled = "true";
        });
    });

    const initial = await panel.boundingBox();
    await page.mouse.move(initial.x + 30, initial.y + 8);
    await page.mouse.down();
    assert.equal(await panel.getAttribute("data-dragging"), "true");
    await page.mouse.up();
    assert.equal(await panel.getAttribute("data-dragging"), null);
    assert.deepEqual(await panel.boundingBox(), initial);
    assert.equal(
        await page.evaluate(() => localStorage.getItem("thmr-web-plugin:position")),
        null,
    );

    await page.mouse.down();
    await page.mouse.move(200, 0, { steps: 10 });
    await page.mouse.up();
    assert.equal(await panel.getAttribute("data-dragging"), null);
    assert.equal(await page.evaluate(() => getSelection().isCollapsed), true);

    await page.evaluate(() => getSelection().selectAllChildren(document.body));
    const moved = await panel.boundingBox();
    await page.mouse.move(moved.x + 30, moved.y + 8);
    await page.mouse.down();
    await page.mouse.move(350, 180, { steps: 10 });
    await page.mouse.up();
    assert.equal(await panel.getAttribute("data-pointer-cancelled"), null);
    const final = await panel.boundingBox();
    assert.equal(final.x, 320);
    const saved = await page.evaluate(() => ({
        width: document.documentElement.clientWidth,
        position: JSON.parse(localStorage.getItem("thmr-web-plugin:position")),
    }));
    assert.deepEqual(saved.position, {
        top: final.y,
        right: saved.width - final.x - final.width,
    });
});

test("keyboard placement restores top and right after ignoring legacy coordinates", async (t) => {
    const page = await createPage(t);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("https://radio.yunmoan.cn/api/stations", (route) =>
        respondJson(route, []),
    );
    await page.goto(origin);
    await page.evaluate(() => {
        localStorage.setItem("thmr-web-plugin:position", '{"left":48,"top":48}');
    });
    await page.goto(`${origin}/early`);

    const panel = page.locator("#thmr-container");
    const initial = await panel.boundingBox();
    assert.equal(initial.x + initial.width, 800);
    assert.equal(initial.y, 100);

    await page.getByRole("button", { name: "设置", exact: true }).click();
    const grip = page.getByRole("button", { name: /移动窗口/ });
    await grip.press("ArrowLeft");
    await grip.press("ArrowUp");
    const moved = await panel.boundingBox();
    assert.equal(moved.x, initial.x - 16);
    assert.equal(moved.y, initial.y - 16);

    await page.setViewportSize({ width: 500, height: 280 });
    await page.reload();
    const narrower = await panel.boundingBox();
    assert.equal(narrower.y, moved.y);
    assert.equal(500 - narrower.x - narrower.width, 16);

    await page.setViewportSize({ width: 390, height: 140 });
    await page.reload();
    const clamped = await panel.boundingBox();
    assert.equal(clamped.x, 0);
    assert.equal(clamped.y + clamped.height, 140);

    await page.setViewportSize({ width: 800, height: 600 });
    await page.waitForFunction(
        ([element, x, y]) => {
            const rect = element.getBoundingClientRect();
            return rect.x === x && rect.y === y;
        },
        [await panel.elementHandle(), moved.x, moved.y],
    );
    await page.reload();
    assert.deepEqual(await panel.boundingBox(), moved);
});

test(
    "settings keeps list scrolling separate from moving the panel",
    { timeout: 30_000 },
    async (t) => {
        const page = await createPage(t, { hasTouch: true });
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.route("https://radio.yunmoan.cn/api/stations", (route) =>
            respondJson(route, []),
        );
        await page.goto(`${origin}/early`);
        const open = page.getByRole("button", { name: "设置", exact: true });
        await open.click();

        const panel = page.locator("#thmr-container");
        const initial = await panel.boundingBox();
        const list = page.locator("#thmr-settings-sections");
        const listElement = await list.elementHandle();
        const { x, y, height } = await list.boundingBox();

        await page.mouse.move(x + 25, y + height / 2);
        await page.mouse.wheel(0, 120);
        await page.waitForFunction(
            (element) => element.scrollTop > 0,
            listElement,
        );
        assert.deepEqual(await panel.boundingBox(), initial);
        await list.evaluate((element) => {
            element.scrollTop = 0;
        });

        const touch = await page.context().newCDPSession(page);
        async function swipe(x, y, dx, dy) {
            await touch.send("Input.dispatchTouchEvent", {
                type: "touchStart",
                touchPoints: [{ x, y }],
            });
            for (let step = 1; step <= 6; step++) {
                await touch.send("Input.dispatchTouchEvent", {
                    type: "touchMove",
                    touchPoints: [
                        { x: x + (step * dx) / 6, y: y + (step * dy) / 6 },
                    ],
                });
            }
            await touch.send("Input.dispatchTouchEvent", {
                type: "touchEnd",
                touchPoints: [],
            });
        }
        await swipe(x + 25, y + height - 8, 0, -height);
        await page.waitForFunction(
            (element) => element.scrollTop > 0,
            listElement,
        );
        assert.deepEqual(await panel.boundingBox(), initial);

        await page.mouse.move(initial.x + 4, initial.y + initial.height / 2);
        await page.mouse.down();
        await page.mouse.move(initial.x - 50, initial.y - 40, { steps: 5 });
        await page.mouse.up();
        assert.deepEqual(await panel.boundingBox(), initial);

        const header = await page
            .locator("#thmr-settings-header")
            .boundingBox();
        await page.mouse.move(header.x + 20, header.y + 12);
        await page.mouse.down();
        await page.mouse.move(header.x - 130, header.y - 38, { steps: 8 });
        await page.mouse.up();
        const moved = await panel.boundingBox();
        assert.equal(moved.x, initial.x - 150);
        assert.equal(moved.y, initial.y - 50);

        const grip = page.getByRole("button", { name: /移动窗口/ });
        await grip.press("ArrowRight");
        assert.equal((await panel.boundingBox()).x, moved.x + 16);

        const handle = await grip.boundingBox();
        await swipe(
            handle.x + handle.width / 2,
            handle.y + handle.height / 2,
            60,
            55,
        );
        const touchMoved = await panel.boundingBox();
        assert.equal(touchMoved.x, moved.x + 76);
        assert.equal(touchMoved.y, moved.y + 55);
        await page.getByRole("button", { name: "关闭设置" }).click();
        assert.equal(await open.getAttribute("aria-expanded"), "false");
    },
);

function wave(frequency = 0) {
    const sampleRate = 8000;
    const samples = Buffer.alloc(sampleRate * 10, 128);
    if (frequency) {
        for (let index = 0; index < samples.length; index++) {
            const phase = (2 * Math.PI * frequency * index) / sampleRate;
            samples[index] = Math.round(128 + 100 * Math.sin(phase));
        }
    }
    const header = Buffer.alloc(44);
    header.write("RIFF");
    header.writeUInt32LE(samples.length + 36, 4);
    header.write("WAVEfmt ", 8);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(1, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(sampleRate, 28);
    header.writeUInt16LE(1, 32);
    header.writeUInt16LE(8, 34);
    header.write("data", 36);
    header.writeUInt32LE(samples.length, 40);
    return Buffer.concat([header, samples]);
}

function blockInitialAutoplay() {
    const play = HTMLMediaElement.prototype.play;
    let first = true;
    HTMLMediaElement.prototype.play = function () {
        if (first) {
            first = false;
            return Promise.reject(
                new DOMException("Autoplay blocked", "NotAllowedError"),
            );
        }
        return play.call(this);
    };
}

function controlAnimationFrames() {
    const pending = new Map();
    let nextId = 0;
    let time = performance.now();
    performance.now = () => time;
    window.animationFrames = {
        advance(ms = 16) {
            time += ms;
            const callbacks = [...pending.values()];
            pending.clear();
            for (const callback of callbacks) callback(time);
        },
    };
    window.requestAnimationFrame = (callback) => {
        pending.set(++nextId, callback);
        return nextId;
    };
    window.cancelAnimationFrame = (id) => pending.delete(id);
}

function serveTestStation(
    page,
    audio,
    stations = [{
        id: "station",
        enabled: true,
        bitrates: [{ id: "128k" }, { id: "192k" }],
    }],
) {
    return page.route("https://radio.yunmoan.cn/**", (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path === "/api/stations") {
            return respondJson(route, stations);
        }
        if (path.startsWith("/live/")) {
            return route.fulfill({
                body: audio,
                contentType: "audio/wav",
                headers: cors,
            });
        }
        return respondJson(route, { current: null });
    });
}

test("autoplay draws the spectrum without a user gesture", async (t) => {
    const page = await createPage(t);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addInitScript(() => {
        const play = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function () {
            window.playHadUserActivation = navigator.userActivation.isActive;
            return play.call(this);
        };
    });
    await serveTestStation(page, wave(440));

    await page.goto(`${origin}/early`);
    await page.getByRole("button", { name: "暂停" }).waitFor();
    assert.equal(await page.evaluate(() => window.playHadUserActivation), false);
    const canvas = await page.locator("#thmr-spectrum-canvas").elementHandle();
    await page.waitForFunction(
        (element) =>
            element.getContext("2d")
                .getImageData(0, 0, element.width, element.height).data
                .some((channel) => channel !== 0),
        canvas,
        { timeout: 2_000 },
    );
});

test("glass rim refraction follows the panel spring and leaves the lens center stable", async (t) => {
    const page = await createPage(t);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addInitScript(() => {
        localStorage.setItem("thmr-web-plugin:style", "glass");
    });
    await page.route("https://radio.yunmoan.cn/api/stations", (route) =>
        respondJson(route, []),
    );
    await page.goto(`${origin}/early`);
    await page.evaluate(controlAnimationFrames);

    const panel = page.locator("#thmr-container");
    const displacement = page.locator("#thmr-glass-displacement");
    const curve = page.locator("#thmr-glass-edge-x");
    const stops = async () => (await curve.getAttribute("tableValues")).trim().split(/\s+/).map(Number);
    const blur = () => panel.evaluate((element) =>
        Number.parseFloat(getComputedStyle(element, "::before").backdropFilter.slice(5)),
    );
    const advance = (ms) => page.evaluate((time) => window.animationFrames.advance(time), ms);
    const resting = await stops();
    const lensScale = await displacement.getAttribute("scale");
    const { x, y, width } = await panel.boundingBox();
    await page.mouse.move(x + 30, y + 8);
    assert.equal(await panel.evaluate((element) => getComputedStyle(element).boxShadow), "none");

    await page.mouse.down();
    assert.deepEqual(await stops(), resting);
    await advance(45);
    const lifting = await stops();
    assert.ok(lifting[1] < resting[1]);
    await page.mouse.up();
    assert.deepEqual(await stops(), lifting);
    await advance(16);
    assert.ok((await stops())[1] < lifting[1]);
    await advance(1_000);
    assert.deepEqual(await stops(), resting);

    await page.mouse.down();
    await advance(110);
    const earlyEdge = await stops();
    const expanded = await panel.boundingBox();
    assert.ok(expanded.width > width);
    assert.ok(expanded.x + expanded.width <= 800.01);
    await advance(60);
    const overshoot = await stops();
    assert.ok(overshoot[1] < earlyEdge[1]);
    assert.ok((await panel.boundingBox()).width < expanded.width);
    assert.ok((await blur()) > 1.5);
    await advance(700);
    const lifted = await stops();
    assert.ok(overshoot[1] < lifted[1] && lifted[1] < resting[1]);
    assert.deepEqual(lifted.slice(3, -3), resting.slice(3, -3));
    assert.equal(await displacement.getAttribute("scale"), lensScale);
    assert.equal(await blur(), 1.5);
    await page.mouse.up();
    await advance(196);
    const rebound = await stops();
    assert.ok(rebound[1] > resting[1]);
    assert.ok((await blur()) < 1);

    await page.mouse.down();
    assert.deepEqual(await stops(), rebound);
    await advance(32);
    assert.ok((await stops())[1] < rebound[1]);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.locator(".thmr-container[data-reduce-motion=true]").waitFor();
    assert.deepEqual(await stops(), lifted);
    assert.equal(await blur(), 1.5);
    assert.equal((await panel.boundingBox()).width, width);
    await advance(1_000);
    assert.deepEqual(await stops(), lifted);
    await page.mouse.up();
    assert.deepEqual(await stops(), resting);
    assert.equal(await blur(), 1);
});

test("glass highlights face the viewport center while the panel moves", async (t) => {
    const page = await createPage(t);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => {
        localStorage.setItem("thmr-web-plugin:style", "glass");
    });
    await page.route("https://radio.yunmoan.cn/api/stations", (route) =>
        respondJson(route, []),
    );
    await page.goto(`${origin}/early`);

    const panel = page.locator(".thmr-container[data-style=glass]");
    async function checkLighting() {
        const { shadows, x, y } = await panel.evaluate((element) => {
            const { left, top, width, height } = element.getBoundingClientRect();
            const shadow = getComputedStyle(element, "::after").boxShadow;
            return {
                shadows: Array.from(
                    shadow.matchAll(/(-?[\d.]+)px (-?[\d.]+)px [\d.]+px -?[\d.]+px inset/g),
                    ([, offsetX, offsetY]) => [Number(offsetX), Number(offsetY)],
                ),
                x: left + (width - document.documentElement.clientWidth) / 2,
                y: top + (height - document.documentElement.clientHeight) / 2,
            };
        });
        assert.equal(shadows.length, 4);
        for (const [highlight, reflection] of [[shadows[0], shadows[1]], [shadows[2], shadows[3]]]) {
            const [offsetX, offsetY] = highlight;
            assert.ok(Math.abs(offsetX + reflection[0]) < 0.001);
            assert.ok(Math.abs(offsetY + reflection[1]) < 0.001);
            const distance = Math.hypot(x, y);
            if (distance < 1) {
                assert.ok(Math.hypot(offsetX, offsetY) < 0.01);
            } else {
                assert.ok(offsetX * x + offsetY * y > 0);
                assert.ok(Math.abs(offsetX * y - offsetY * x) / distance < 0.001);
            }
        }
        return { x, y };
    }

    assert.ok((await checkLighting()).x > 0);
    const { x, y, width, height } = await panel.boundingBox();
    const viewport = page.viewportSize();
    const maxLeft = viewport.width - width;
    const maxTop = viewport.height - height;
    const grabX = 30;
    const grabY = 8;
    await page.mouse.move(x + grabX, y + grabY);
    await page.mouse.down();
    await page.mouse.move(maxLeft / 2 + grabX, maxTop / 2 + grabY);
    const center = await checkLighting();
    assert.ok(Math.hypot(center.x, center.y) < 1);
    // 按可移动高度选择落点，避免面板高度变化时底边比左边更近。
    await page.mouse.move(25 + grabX, maxTop * 0.75 + grabY);
    const dragged = await checkLighting();
    assert.ok(dragged.x < 0 && dragged.y > 0);
    await page.mouse.up();
    assert.equal((await panel.boundingBox()).x, 0);
    await checkLighting();

    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.locator("#thmr-settings-grip").press("ArrowRight");
    assert.equal((await panel.boundingBox()).x, 16);
    await checkLighting();

    await page.setViewportSize({ width: 1000, height: 1200 });
    await page.waitForFunction(() =>
        Number.parseFloat(document.querySelector("[data-thmr-web-plugin]").shadowRoot
            .querySelector(".thmr-container").style.getPropertyValue("--thmr-glass-light-y")) < 0,
    );
    assert.ok((await checkLighting()).y < 0);
    await page.reload();
    assert.ok((await checkLighting()).y < 0);
});

test("the solid panel lifts without shifting the saved drag coordinates", async (t) => {
    const page = await createPage(t);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addInitScript(() => {
        localStorage.setItem("thmr-web-plugin:position", '{"top":105,"right":125}');
    });
    await page.route("https://radio.yunmoan.cn/api/stations", (route) =>
        respondJson(route, []),
    );
    await page.goto(`${origin}/early`);
    await page.evaluate(controlAnimationFrames);

    const panel = page.locator('#thmr-container[data-style="solid"]');
    const advance = (ms) => page.evaluate((time) => window.animationFrames.advance(time), ms);
    const initial = await panel.boundingBox();
    const pointer = { x: initial.x + 30, y: initial.y + 8 };
    await page.mouse.move(pointer.x, pointer.y);
    await page.mouse.down();
    await advance(110);
    const expanded = await panel.boundingBox();
    assert.ok(expanded.width > initial.width && expanded.height > initial.height);
    await page.mouse.move(pointer.x - 66, pointer.y + 20);
    const dragged = await panel.boundingBox();
    assert.ok(Math.abs(dragged.x - (expanded.x - 66)) < 0.01);
    assert.ok(Math.abs(dragged.y - (expanded.y + 20)) < 0.01);
    await page.mouse.up();
    await advance(1_000);
    assert.deepEqual(await panel.boundingBox(), {
        ...initial,
        x: initial.x - 66,
        y: initial.y + 20,
    });
    assert.deepEqual(
        await page.evaluate(() => JSON.parse(localStorage.getItem("thmr-web-plugin:position"))),
        { top: 125, right: 191 },
    );

    await page.setViewportSize({ width: 340, height: 430 });
    await page.waitForFunction(
        (element) => element.getBoundingClientRect().left === 0,
        await panel.elementHandle(),
        { polling: 25 },
    );
    const narrow = await panel.boundingBox();
    await page.mouse.move(narrow.x + 30, narrow.y + 8);
    await page.mouse.down();
    await advance(110);
    const liftedNarrow = await panel.boundingBox();
    assert.equal(liftedNarrow.x, 0);
    assert.equal(liftedNarrow.width, narrow.width);
    assert.ok(liftedNarrow.height > narrow.height);
    await page.mouse.up();
    await advance(1_000);
    assert.deepEqual(await panel.boundingBox(), narrow);
});

test("playback icon morphs, reverses and respects reduced motion", async (t) => {
    const page = await createPage(t);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addInitScript(blockInitialAutoplay);
    await serveTestStation(page, wave());
    await page.goto(`${origin}/early`);
    await page.evaluate(controlAnimationFrames);

    const icon = page.locator("#thmr-playback-icon");
    const media = page.locator("#thmr-radio");
    const play = page.getByRole("button", { name: "播放", exact: true });
    const pause = page.getByRole("button", { name: "暂停", exact: true });
    const playPath = await icon.getAttribute("d");
    const pausePath = await icon.getAttribute("data-pause-path");
    const commands = (path) => path.match(/[MLQZ]/g);
    assert.deepEqual(commands(playPath), commands(pausePath));

    const advance = (time) => page.evaluate((ms) => window.animationFrames.advance(ms), time);
    await play.click();
    await pause.waitFor();
    await advance(90);
    const halfway = await icon.getAttribute("d");
    assert.notEqual(halfway, playPath);
    assert.notEqual(halfway, pausePath);
    assert.ok(!halfway.includes("NaN"));

    await media.evaluate((audio) => audio.pause());
    await play.waitFor();
    assert.equal(await icon.getAttribute("d"), halfway);
    await advance(45);
    assert.notEqual(await icon.getAttribute("d"), playPath);
    await advance(45);
    assert.equal(await icon.getAttribute("d"), playPath);

    await play.click();
    await pause.waitFor();
    await advance(180);
    assert.equal(await icon.getAttribute("d"), pausePath);
    await media.evaluate((audio) => audio.pause());
    await play.waitFor();
    await advance(90);
    assert.equal(await icon.getAttribute("d"), halfway);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.locator('.thmr-container[data-reduce-motion="true"]').waitFor();
    assert.equal(await icon.getAttribute("d"), playPath);
    await advance(180);
    assert.equal(await icon.getAttribute("d"), playPath);
    await play.click();
    await pause.waitFor();
    assert.equal(await icon.getAttribute("d"), pausePath);

    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByRole("group", { name: "减少动画效果" })
        .getByRole("button", { name: "开", exact: true }).click();
    await page.getByRole("button", { name: "关闭设置" }).click();
    await media.evaluate((audio) => audio.pause());
    await play.waitFor();
    assert.equal(await icon.getAttribute("d"), playPath);
});

test("track text slides and decoded covers fade with the latest metadata", async (t) => {
    const page = await createPage(t);
    await page.clock.install();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addInitScript(blockInitialAutoplay);
    await page.addInitScript(() => {
        const animate = Element.prototype.animate;
        Element.prototype.animate = function (...args) {
            const animation = animate.apply(this, args);
            animation.pause();
            animation.currentTime = 0;
            return animation;
        };
        const decode = HTMLImageElement.prototype.decode;
        HTMLImageElement.prototype.decode = function () {
            const url = this.src;
            return decode.call(this).then(() => {
                if (url.endsWith("/late.svg")) window.lateCoverDecoded = true;
            });
        };
    });
    await serveTestStation(page, wave());
    let track = { title: "第一首", artist: "第一位", coverUrl: "/covers/first.svg" };
    await page.route("https://radio.yunmoan.cn/api/stations/*/status", (route) =>
        respondJson(route, { current: track }),
    );
    const secondCover = Promise.withResolvers();
    const lateCover = Promise.withResolvers();
    await page.route("https://radio.yunmoan.cn/covers/*.svg", async (route) => {
        const url = route.request().url();
        if (url.endsWith("/second.svg")) await secondCover.promise;
        if (url.endsWith("/late.svg")) await lateCover.promise;
        if (url.endsWith("/broken.svg")) return route.fulfill({ status: 404 });
        const color = url.endsWith("/first.svg") ? "red" : "blue";
        return route.fulfill({
            contentType: "image/svg+xml",
            body: `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="${color}"/></svg>`,
        });
    });

    const panel = page.locator("#thmr-container");
    const cover = page.locator("#thmr-cover-img");
    const covers = page.locator(".thmr-cover-img");
    const title = page.locator("#thmr-title");
    const artist = page.locator("#thmr-subtitle");
    async function changeTrack(next) {
        track = next;
        await page.clock.fastForward(10_000);
        await page.getByText(next.title, { exact: true }).waitFor({ state: "attached" });
        assert.equal(await title.textContent(), next.title);
        assert.equal(await artist.textContent(), next.artist);
    }

    try {
        await page.goto(`${origin}/early`);
        await page.locator('#thmr-cover-img[src$="/first.svg"]').waitFor();
        await panel.evaluate((element) => {
            for (const animation of element.getAnimations({ subtree: true })) {
                animation.finish();
            }
        });
        await covers.nth(1).waitFor({ state: "detached" });

        await changeTrack({
            title: "第二首", artist: "第二位", coverUrl: "/covers/second.svg",
        });
        assert.match(await cover.getAttribute("src"), /\/first\.svg$/);
        const slides = await page.locator(".thmr-track-text").evaluateAll((lanes) =>
            lanes.map((lane) => {
                for (const animation of lane.getAnimations({ subtree: true })) {
                    animation.currentTime = 110;
                }
                const offset = (element) =>
                    new DOMMatrixReadOnly(getComputedStyle(element).transform).m42;
                return {
                    outgoing: offset(lane.querySelector('[aria-hidden="true"]')),
                    incoming: offset(lane.querySelector("[id]")),
                };
            }),
        );
        assert.equal(slides.length, 2);
        assert.ok(slides.every(({ outgoing, incoming }) => outgoing < 0 && incoming > 0));

        secondCover.resolve();
        await page.locator('#thmr-cover-img[src$="/second.svg"]').waitFor();
        assert.equal(await covers.count(), 2);
        assert.deepEqual(await covers.evaluateAll((images) => images.map((image) => {
            image.getAnimations()[0].currentTime = 130;
            return Number(getComputedStyle(image).opacity);
        })), [0.5, 0.5]);

        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.locator('.thmr-container[data-reduce-motion="true"]').waitFor();
        assert.equal(await covers.count(), 1);
        assert.equal(await page.locator('.thmr-track-text > [aria-hidden="true"]').count(), 0);
        assert.equal(await cover.evaluate((image) => getComputedStyle(image).opacity), "1");

        await changeTrack({
            title: "第三首", artist: "第三位", coverUrl: "/covers/late.svg",
        });
        assert.match(await cover.getAttribute("src"), /\/second\.svg$/);
        await changeTrack({
            title: "第四首", artist: "第四位", coverUrl: "/covers/broken.svg",
        });
        await page.locator('#thmr-cover-img[src$="/cover-fallback.svg"]').waitFor();
        lateCover.resolve();
        await page.waitForFunction(() => window.lateCoverDecoded);
        assert.match(await cover.getAttribute("src"), /\/cover-fallback\.svg$/);
        assert.equal(await covers.count(), 1);
        assert.equal(await panel.evaluate((element) => element.getAnimations({ subtree: true }).length), 0);
    } finally {
        secondCover.resolve();
        lateCover.resolve();
    }
});

test("the subtitle rotates between the artist and channel listener total", async (t) => {
    const page = await createPage(t);
    await page.clock.install();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addInitScript(blockInitialAutoplay);
    await page.addInitScript(() => {
        const animate = Element.prototype.animate;
        Element.prototype.animate = function (...args) {
            const animation = animate.apply(this, args);
            if (this.parentElement?.classList.contains("thmr-subtitle")) {
                animation.pause();
                animation.currentTime = 0;
            }
            return animation;
        };
    });
    await serveTestStation(page, wave());
    const statusUrl = "https://radio.yunmoan.cn/api/stations/station/status";
    const status = {
        current: { title: "当前曲目", artist: "当前艺术家" },
        totals: { listeners: 42 },
        profiles: [{ id: "128k", listeners: 9 }],
    };
    await page.route(statusUrl, (route) => respondJson(route, status));

    await page.goto(`${origin}/early`);
    const subtitle = page.locator("#thmr-subtitle");
    await page.getByText("当前艺术家", { exact: true }).waitFor({ state: "attached" });
    assert.equal(await subtitle.textContent(), "当前艺术家");

    await page.clock.fastForward(5_000);
    assert.equal(await subtitle.textContent(), "42人在听");
    const slide = await subtitle.evaluate((element) => {
        const outgoing = element.parentElement.querySelector('[aria-hidden="true"]');
        return {
            previous: outgoing.textContent,
            outgoing: outgoing.getAnimations()[0].effect.getKeyframes().at(-1).transform,
            incoming: element.getAnimations()[0].effect.getKeyframes()[0].transform,
        };
    });
    assert.deepEqual(slide, {
        previous: "当前艺术家",
        outgoing: "translateY(-100%)",
        incoming: "translateY(100%)",
    });

    status.totals.listeners = 0;
    const refreshed = page.waitForResponse(statusUrl);
    await page.clock.fastForward(5_000);
    await (await refreshed).finished();
    assert.equal(await subtitle.textContent(), "当前艺术家");

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.locator('.thmr-container[data-reduce-motion="true"]').waitFor();
    await page.clock.fastForward(5_000);
    assert.equal(await subtitle.textContent(), "0人在听");
    assert.equal(await subtitle.evaluate((element) => element.getAnimations().length), 0);

    status.totals.listeners = -1;
    const invalid = page.waitForResponse(statusUrl);
    await page.clock.fastForward(5_000);
    await (await invalid).finished();
    await page.clock.fastForward(5_000);
    assert.equal(await subtitle.textContent(), "当前艺术家");
});

test("the selected channel, bitrate and playback preference survive reloads", async (t) => {
    const page = await createPage(t);
    await page.addInitScript(() => {
        const play = HTMLMediaElement.prototype.play;
        window.playAttempts = 0;
        HTMLMediaElement.prototype.play = function () {
            window.playAttempts++;
            if (sessionStorage.getItem("block-autoplay")) {
                sessionStorage.removeItem("block-autoplay");
                return Promise.reject(
                    new DOMException("Autoplay blocked", "NotAllowedError"),
                );
            }
            return play.call(this);
        };
    });
    await serveTestStation(page, wave(), [
        { id: "first", enabled: true, bitrates: [{ id: "128k" }] },
        {
            id: "other",
            enabled: true,
            bitrates: [{ id: "128k" }, { id: "192k" }],
        },
    ]);

    const pause = page.getByRole("button", { name: "暂停", exact: true });
    const play = page.getByRole("button", { name: "播放", exact: true });
    const settings = page.getByRole("button", { name: "设置", exact: true });
    const close = page.getByRole("button", { name: "关闭设置" });
    const channels = page.getByRole("group", { name: "频道" });
    const bitrates = page.getByRole("group", { name: "码率" });
    const selectedSource = page.locator('#thmr-radio[src$="/other/192k"]');
    const savedPlaying = () => page.evaluate(() =>
        localStorage.getItem("thmr-web-plugin:playing"),
    );

    await page.goto(`${origin}/early`);
    await pause.waitFor();
    await settings.click();
    await channels.getByRole("button", { name: "other" }).click();
    await bitrates.getByRole("button", { name: "192k" }).click();
    await close.click();
    await pause.click();
    assert.equal(await savedPlaying(), "false");

    await page.reload();
    await selectedSource.waitFor({ state: "attached" });
    assert.equal(await selectedSource.evaluate((audio) => audio.paused), true);
    assert.equal(await page.evaluate(() => window.playAttempts), 0);
    await settings.click();
    assert.equal(
        await channels.getByRole("button", { pressed: true }).textContent(),
        "other",
    );
    assert.equal(
        await bitrates.getByRole("button", { pressed: true }).textContent(),
        "192k",
    );
    await close.click();
    await play.click();
    await pause.waitFor();
    assert.equal(await savedPlaying(), "true");

    await page.evaluate(() => sessionStorage.setItem("block-autoplay", "1"));
    await page.reload();
    await selectedSource.waitFor({ state: "attached" });
    assert.equal(await selectedSource.evaluate((audio) => audio.paused), true);
    assert.equal(await page.evaluate(() => window.playAttempts), 1);
    assert.equal(await savedPlaying(), "true");

    await page.reload();
    await selectedSource.waitFor({ state: "attached" });
    await pause.waitFor();
    assert.equal(await page.evaluate(() => window.playAttempts), 1);
});

test("saved selections fall back to available options after catalog changes", async (t) => {
    const page = await createPage(t);
    await page.addInitScript(() => {
        if (sessionStorage.getItem("seeded")) return;
        sessionStorage.setItem("seeded", "1");
        localStorage.setItem("thmr-web-plugin:playing", "false");
        localStorage.setItem("thmr-web-plugin:selection", JSON.stringify({
            stationId: "saved",
            profileId: "removed",
        }));
    });
    const first = { id: "first", enabled: true, bitrates: [{ id: "128k" }] };
    const saved = { id: "saved", enabled: true, bitrates: [{ id: "96k" }] };
    let catalog = [first, saved];
    await page.route("https://radio.yunmoan.cn/api/stations", (route) =>
        respondJson(route, catalog),
    );
    await page.route("https://radio.yunmoan.cn/api/stations/*/status", (route) =>
        respondJson(route, { current: null }),
    );

    await page.goto(`${origin}/early`);
    await page.locator('#thmr-radio[src$="/saved/96k"]').waitFor({ state: "attached" });
    catalog = [];
    await page.reload();
    await page.getByText("暂无标题").waitFor();
    assert.equal(await page.locator("#thmr-radio").getAttribute("src"), null);
    assert.deepEqual(
        await page.evaluate(() =>
            JSON.parse(localStorage.getItem("thmr-web-plugin:selection")),
        ),
        { stationId: "saved", profileId: "96k" },
    );

    catalog = [first];
    await page.reload();
    const fallback = page.locator('#thmr-radio[src$="/first/128k"]');
    await fallback.waitFor({ state: "attached" });
    assert.equal(await fallback.evaluate((audio) => audio.paused), true);
});

for (const useWebAudio of [true, false]) {
    const mode = useWebAudio ? "Web Audio" : "native audio";
    test(`pause fades ${mode} and preserves the selected volume`, async (t) => {
        const page = await createPage(t);
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.addInitScript((enabled) => {
            localStorage.setItem("thmr-web-plugin:volume", "0.6");
            const pause = HTMLMediaElement.prototype.pause;
            HTMLMediaElement.prototype.pause = function () {
                window.outputAtPause = window.fadeGain?.value ?? this.volume;
                return pause.call(this);
            };
            if (!enabled) {
                window.AudioContext = undefined;
                return;
            }
            const createGain = AudioContext.prototype.createGain;
            AudioContext.prototype.createGain = function () {
                const node = createGain.call(this);
                window.fadeGain = node.gain;
                return node;
            };
        }, useWebAudio);
        await serveTestStation(page, wave(440));
        await page.goto(`${origin}/early`);
        const media = await page.locator("#thmr-radio").elementHandle();
        await page.waitForFunction(
            (audio) => audio.currentTime > 0,
            media,
            { timeout: 2_000 },
        );

        const fade = await media.evaluate((audio) => {
            const button = audio.getRootNode().getElementById("thmr-controls-play");
            const output = () => window.fadeGain?.value ?? audio.volume;
            const initial = output();
            let fadedWhilePlaying = false;
            button.click();
            const pausedImmediately = audio.paused;

            return new Promise((resolve) => {
                function sample() {
                    if (audio.paused) {
                        resolve({
                            initial,
                            pausedImmediately,
                            fadedWhilePlaying,
                            atPause: window.outputAtPause,
                            after: output(),
                        });
                        return;
                    }
                    const value = output();
                    fadedWhilePlaying ||= value > 0 && value < initial;
                    setTimeout(sample, 20);
                }
                sample();
            });
        });
        const initial = useWebAudio ? 1 : 0.6;
        assert.deepEqual(fade, {
            initial,
            pausedImmediately: false,
            fadedWhilePlaying: true,
            atPause: 0,
            after: 0,
        });
        assert.equal(
            await page.getByRole("slider", { name: "音量" }).inputValue(),
            "0.6",
        );
        assert.equal(
            await page.evaluate(() => localStorage.getItem("thmr-web-plugin:volume")),
            "0.6",
        );

        await page.getByRole("button", { name: "播放", exact: true }).click();
        const resumedAt = await media.evaluate((audio) => {
            const button = audio.getRootNode().getElementById("thmr-controls-play");
            button.click();
            button.click();
            return audio.currentTime;
        });
        await page.waitForFunction(
            ({ audio, time, level }) =>
                audio.currentTime > time + 0.35 && !audio.paused &&
                (window.fadeGain?.value ?? audio.volume) === level,
            { audio: media, time: resumedAt, level: initial },
            { timeout: 2_000 },
        );
        assert.equal(
            await page.evaluate(() => localStorage.getItem("thmr-web-plugin:playing")),
            "true",
        );

        await media.evaluate((audio) => {
            const root = audio.getRootNode();
            root.getElementById("thmr-controls-play").click();
            root.getElementById("thmr-settings-btn").click();
            [...root.querySelectorAll(".thmr-settings-slide-option")]
                .find((option) => option.textContent === "192k")
                .click();
        });
        await page.waitForFunction(
            (audio) =>
                audio.currentSrc.endsWith("/192k") && audio.currentTime > 0.35 && !audio.paused,
            media,
            { timeout: 2_000 },
        );
    });
}

test(
    "the spectrum clears when a frame runs before the pause event",
    { timeout: 30_000 },
    async (t) => {
        const page = await createPage(t);
        await page.emulateMedia({ reducedMotion: "no-preference" });
        await page.addInitScript(blockInitialAutoplay);
        await serveTestStation(page, wave());

        await page.goto(`${origin}/early`);
        await page.evaluate(controlAnimationFrames);
        await page.evaluate(() => {
            AnalyserNode.prototype.getByteFrequencyData = (levels) => {
                levels.fill(192);
            };
        });
        await page.getByRole("button", { name: "播放" }).click();

        const canvas = await page.locator("#thmr-spectrum-canvas").elementHandle();
        await page.waitForFunction(
            (element) => {
                window.animationFrames.advance();
                return element.getContext("2d")
                    .getImageData(0, 0, element.width, element.height).data
                    .some((channel) => channel !== 0);
            },
            canvas,
            { polling: 25 },
        );
        const hasResidualPixels = await canvas.evaluate((element) => {
            // pause() 立即更新媒体状态，pause 事件稍后派发。
            element.getRootNode().getElementById("thmr-radio").pause();
            window.animationFrames.advance();
            const pixels = element
                .getContext("2d")
                .getImageData(0, 0, element.width, element.height).data;
            return pixels.some((channel) => channel !== 0);
        });
        assert.equal(hasResidualPixels, false);
        await page.getByRole("button", { name: "播放" }).waitFor();
    },
);

test(
    "the UMD embed mounts once and shares one selection, playback and volume path",
    { timeout: 30_000 },
    async (t) => {
        const page = await createPage(t);
        const requests = [];
        const audio = wave();
        await page.emulateMedia({
            colorScheme: "light",
            reducedMotion: "no-preference",
        });
        await page.addInitScript(() => {
            localStorage.setItem("volume", "0");
            localStorage.setItem("theme", "dark");
            localStorage.setItem("style", "glass");
            localStorage.setItem("reduceMotion", "true");
        });
        await page.addInitScript(blockInitialAutoplay);
        await page.route("https://radio.yunmoan.cn/**", (route) => {
            const { pathname } = new URL(route.request().url());
            requests.push(pathname);
            if (pathname === "/api/stations") {
                return respondJson(route, [
                    {
                        id: "disabled",
                        enabled: false,
                        bitrates: [{ id: "64k" }],
                    },
                    {
                        id: "empty",
                        enabled: true,
                        bitrates: [{ id: "64k", enabled: false }],
                    },
                    {
                        id: "north station",
                        name: "<b>北方电台</b>",
                        enabled: true,
                        bitrates: [{ id: "128k" }, { id: "192k" }],
                    },
                    {
                        id: "south",
                        name: "南方",
                        enabled: true,
                        bitrates: [{ id: "96k" }, { id: "192k" }],
                    },
                    {
                        id: "solo",
                        name: "独奏",
                        enabled: true,
                        bitrates: [{ id: "96k" }],
                    },
                ]);
            }
            if (pathname.endsWith("/status")) {
                const title = pathname.includes("north")
                    ? "北方曲目"
                    : "南方曲目";
                return respondJson(route, {
                    current: pathname.includes("solo")
                        ? null
                        : { title, coverUrl: "/cover.svg" },
                });
            }
            if (pathname.startsWith("/live/")) {
                return route.fulfill({
                    body: audio,
                    contentType: "audio/wav",
                    headers: cors,
                });
            }
            return route.fulfill({ status: 404, headers: cors });
        });

        await page.goto(origin);
        await page.addScriptTag({ url: `${origin}/thmr.js` });
        await page.addScriptTag({ url: `${origin}/thmr.js` });
        await page.getByText("北方曲目").waitFor();
        const panel = page.locator(".thmr-container");
        assert.equal(await panel.count(), 1);
        assert.equal(await page.locator("style#thmr-styles").count(), 1);
        assert.equal(
            await page.locator("html").getAttribute("data-theme"),
            "host",
        );
        assert.equal(await panel.getAttribute("data-theme"), "light");
        assert.equal(await panel.getAttribute("data-style"), "solid");
        assert.equal(await panel.getAttribute("data-reduce-motion"), "false");
        assert.equal(
            requests.filter((path) => path === "/api/stations").length,
            1,
        );
        assert.equal(
            requests.filter(
                (path) => path === "/api/stations/north%20station/status",
            ).length,
            1,
        );
        assert.equal(
            await page.locator("#thmr-radio").getAttribute("src"),
            "https://radio.yunmoan.cn/live/north%20station/128k",
        );

        const slider = page.getByRole("slider", { name: "音量" });
        assert.equal(await slider.inputValue(), "0.5");
        await slider.press("End");
        await page.getByRole("button", { name: "静音", exact: true }).click();
        await page.getByRole("button", { name: "取消静音" }).click();
        await page.getByRole("button", { name: "静音", exact: true }).waitFor();
        assert.equal(await slider.inputValue(), "1");
        assert.equal(
            await page.evaluate(() =>
                localStorage.getItem("thmr-web-plugin:volume"),
            ),
            "1",
        );

        await page.getByRole("button", { name: "播放" }).click();
        await page.getByRole("button", { name: "暂停" }).click();
        await page.getByRole("button", { name: "播放" }).waitFor();

        const open = page.getByRole("button", { name: "设置", exact: true });
        await open.press("Enter");
        const stations = page.getByRole("group", { name: "频道" });
        const profiles = page.getByRole("group", { name: "码率" });
        assert.equal(await stations.getByRole("button").count(), 3);
        assert.match(
            await stations.getByRole("button", { pressed: true }).textContent(),
            /<b>北方电台\s*<\/b>/,
        );
        assert.equal(await stations.locator("b").count(), 0);
        await profiles.getByRole("button", { name: "192k" }).click();
        assert.equal(
            requests.filter(
                (path) => path === "/api/stations/north%20station/status",
            ).length,
            1,
        );

        await stations.getByRole("button", { name: "南方" }).click();
        assert.equal(
            await profiles.getByRole("button", { pressed: true }).textContent(),
            "192k",
        );
        assert.equal(
            await page.locator("#thmr-radio").getAttribute("src"),
            "https://radio.yunmoan.cn/live/south/192k",
        );
        await stations.getByRole("button", { name: "独奏" }).click();
        assert.equal(
            await profiles.getByRole("button", { pressed: true }).textContent(),
            "96k",
        );
        assert.equal(
            await page.locator("#thmr-radio").getAttribute("src"),
            "https://radio.yunmoan.cn/live/solo/96k",
        );

        await page
            .getByRole("group", { name: "样式" })
            .getByRole("button", { name: "液态玻璃", exact: true })
            .click();
        await page.keyboard.press("Escape");
        assert.equal(
            await open.evaluate(
                (button) => button.getRootNode().activeElement === button,
            ),
            true,
        );
        await page.getByText("暂无标题").waitFor();

        const { x, y } = await panel.boundingBox();
        await page.mouse.move(x + 8, y + 5);
        await page.mouse.down();
        await page.mouse.move(18, 160, { steps: 8 });
        await page.mouse.up();
        await page.waitForFunction(
            (element) => {
                const rect = element.getBoundingClientRect();
                return rect.left === 0 && rect.width === element.offsetWidth;
            },
            await panel.elementHandle(),
        );
        const draggedPosition = await panel.boundingBox();

        await page.goto(`${origin}/early`);
        assert.equal(await panel.getAttribute("data-style"), "glass");
        assert.equal(await slider.inputValue(), "1");
        assert.deepEqual(await panel.boundingBox(), draggedPosition);
    },
);

test(
    "switching stations cancels an in-flight status and ignores its late result",
    { timeout: 30_000 },
    async (t) => {
        const page = await createPage(t);
        await page.clock.install();
        const requested = Promise.withResolvers();
        const sendOldStatus = Promise.withResolvers();
        const first = "https://radio.yunmoan.cn/api/stations/first/status";

        await page.addInitScript((first) => {
            const fetchNative = window.fetch;
            window.fetch = async (url, options) => {
                if (String(url) !== first) return fetchNative(url, options);
                options.signal.addEventListener("abort", () => {
                    document.body.dataset.cancelled = "true";
                });
                // 模拟传输层未能及时取消请求，旧响应仍会到达。
                const response = await fetchNative(url, {
                    ...options,
                    signal: undefined,
                });
                const json = response.json.bind(response);
                response.json = async () => {
                    const result = await json();
                    setTimeout(() => {
                        document.body.dataset.lateStatusDelivered = "true";
                    }, 0);
                    return result;
                };
                return response;
            };
        }, first);
        await page.route("https://radio.yunmoan.cn/**", async (route) => {
            const url = route.request().url();
            if (url.endsWith("/api/stations")) {
                return respondJson(
                    route,
                    ["first", "second"].map((id) => ({
                        id,
                        enabled: true,
                        bitrates: [{ id: "128k" }],
                    })),
                );
            }
            if (url === first) {
                requested.resolve();
                await sendOldStatus.promise;
                return respondJson(route, {
                    current: { title: "旧频道曲目" },
                    totals: { listeners: 5 },
                });
            }
            if (url.endsWith("/status"))
                return respondJson(route, {
                    current: { title: "新频道曲目" },
                    totals: { listeners: 12 },
                });
            return route.abort();
        });

        try {
            await page.goto(`${origin}/early`);
            await requested.promise;
            await page
                .getByRole("button", { name: "设置", exact: true })
                .click();
            await page.getByRole("button", { name: "second" }).click();
            await page
                .getByText("新频道曲目", { exact: true })
                .waitFor({ state: "attached" });
            assert.equal(
                await page.locator("body").getAttribute("data-cancelled"),
                "true",
            );
            sendOldStatus.resolve();
            await page
                .locator('body[data-late-status-delivered="true"]')
                .waitFor();
            assert.equal(
                await page.locator("#thmr-title").textContent(),
                "新频道曲目",
            );
            await page.clock.fastForward(5_000);
            assert.equal(await page.locator("#thmr-subtitle").textContent(), "12人在听");
        } finally {
            sendOldStatus.resolve();
        }
    },
);

test(
    "settings work with an unavailable catalog and blocked storage",
    { timeout: 30_000 },
    async (t) => {
        const page = await createPage(t);
        await page.emulateMedia({
            colorScheme: "light",
            reducedMotion: "reduce",
        });
        await page.addInitScript(() => {
            Object.defineProperty(window, "localStorage", {
                get() {
                    throw new DOMException("Storage blocked", "SecurityError");
                },
            });
        });
        await page.route("https://radio.yunmoan.cn/api/stations", (route) =>
            respondJson(route, {}, 503),
        );

        await page.goto(`${origin}/early`);
        await page.getByText("暂无标题").waitFor();
        assert.equal(
            await page.getByRole("button", { name: "播放" }).isDisabled(),
            true,
        );
        const panel = page.locator(".thmr-container");
        assert.equal(await panel.getAttribute("data-reduce-motion"), "true");
        await page.emulateMedia({ colorScheme: "dark" });
        await page.locator('.thmr-container[data-theme="dark"]').waitFor();
        await page.getByRole("button", { name: "设置", exact: true }).click();
        const { x } = await panel.boundingBox();
        await page.getByRole("button", { name: /移动窗口/ }).press("ArrowLeft");
        assert.equal((await panel.boundingBox()).x, x - 16);
        await page.getByRole("button", { name: "亮" }).click();
        await page.emulateMedia({ reducedMotion: "no-preference" });
        await page
            .locator('.thmr-container[data-reduce-motion="false"]')
            .waitFor();
        assert.equal(await panel.getAttribute("data-theme"), "light");
    },
);
