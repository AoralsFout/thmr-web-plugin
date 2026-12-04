import template from "./html/index.html?raw";
import { enableDrag } from "./drag.ts";
import type { PlayerPosition } from "./drag.ts";
import { appearanceOptions } from "./preferences.ts";
import type { Appearance, AppearanceKey } from "./preferences.ts";
import type { Selection, StationStatus } from "./radio.ts";
import styles from "./styles/style.css?inline";

const ROOT_SELECTOR = "#thmr-container";
const WIDGET_HOST = Symbol.for("thmr-web-plugin.host");
const SITE_ORIGIN = "https://thmr.yunmoan.cn";
const FALLBACK_COVER = new URL("/assets/cover-fallback.svg", SITE_ORIGIN).href;
const BACKGROUND = new URL("/background.png", SITE_ORIGIN).href;
const PLAYBACK_ICON_DURATION_MS = 180;
const PANEL_LIFT_SPRING = { decay: 9, frequency: 20, liftSpeed: 1.4 };
const GLASS_EDGE_SPRING = { decay: 8, frequency: 16, liftSpeed: 1.15 };
const COVER_FADE_MS = 260;
const TRACK_TEXT_SLIDE_MS = 220;
const SUBTITLE_ROTATION_MS = 5_000;

function createPlaybackIcon(path: SVGPathElement) {
    const playPath = path.getAttribute("d") ?? "";
    const pausePath = path.dataset.pausePath ?? playPath;
    const svgNumber = /-?\d+(?:\.\d+)?/g;
    const pauseCoordinates = pausePath.match(svgNumber)?.map(Number) ?? [];
    let target = 0;
    let progress = 0;
    let lastTime = 0;
    let frame: number | undefined;

    function draw() {
        if (progress === 0 || progress === 1) {
            path.setAttribute("d", progress === 0 ? playPath : pausePath);
            return;
        }

        // 两种形状的路径命令顺序相同，可以逐个插值坐标。
        const eased = progress * progress * (3 - 2 * progress);
        let index = 0;
        path.setAttribute(
            "d",
            playPath.replace(svgNumber, (coordinate) => {
                const start = Number(coordinate);
                const end = pauseCoordinates[index++] ?? start;
                return (start + (end - start) * eased).toFixed(3);
            }),
        );
    }

    function advance(time: number) {
        const step = Math.max(0, time - lastTime) / PLAYBACK_ICON_DURATION_MS;
        lastTime = time;
        progress = target === 1
            ? Math.min(1, progress + step)
            : Math.max(0, progress - step);
        draw();
        frame = progress === target ? undefined : requestAnimationFrame(advance);
    }

    return (playing: boolean, reduceMotion: boolean) => {
        target = playing ? 1 : 0;
        if (reduceMotion) {
            if (frame !== undefined) cancelAnimationFrame(frame);
            frame = undefined;
            progress = target;
            draw();
        } else if (progress !== target && frame === undefined) {
            lastTime = performance.now();
            frame = requestAnimationFrame(advance);
        }
    };
}

function createLiftSpring(
    draw: (progress: number) => void,
    spring: typeof PANEL_LIFT_SPRING,
) {
    let progress = 0;
    let velocity = 0;
    let target = 0;
    let lastTime = 0;
    let frame: number | undefined;

    function advance(time: number) {
        const elapsed = Math.max(0, time - lastTime) / 1_000;
        lastTime = time;
        const speed = target === 1 ? spring.liftSpeed : 1;
        const decay = spring.decay * speed;
        const frequency = spring.frequency * speed;
        const offset = progress - target;
        // 用欠阻尼弹簧的解析解更新偏移和速度，逐帧间隔变化时也能稳定回弹。
        const sineWeight = (velocity + decay * offset) / frequency;
        const cosine = Math.cos(frequency * elapsed);
        const sine = Math.sin(frequency * elapsed);
        const envelope = Math.exp(-decay * elapsed);
        const oscillation = offset * cosine + sineWeight * sine;
        const oscillationVelocity = frequency * (sineWeight * cosine - offset * sine);
        progress = target + envelope * oscillation;
        velocity = envelope * (oscillationVelocity - decay * oscillation);

        if (Math.abs(progress - target) < 0.005 && Math.abs(velocity) < 0.08) {
            progress = target;
            velocity = 0;
            frame = undefined;
        } else {
            frame = requestAnimationFrame(advance);
        }
        draw(progress);
    }

    return (lifted: boolean, animate: boolean) => {
        const next = lifted ? 1 : 0;
        if (animate && next === target) return;
        target = next;
        if (!animate) {
            if (frame !== undefined) cancelAnimationFrame(frame);
            frame = undefined;
            velocity = 0;
            if (progress !== target) {
                progress = target;
                draw(progress);
            }
            return;
        }

        // 换方向时沿用上一帧的强度和速度。
        lastTime = performance.now();
        frame ??= requestAnimationFrame(advance);
    };
}

function createGlassEdge(curve: SVGComponentTransferFunctionElement, liftedStops: number[]) {
    const source = curve.getAttribute("tableValues") ?? "";
    const restingStops = source.trim().split(/\s+/);
    const edgeStops = liftedStops.map((lifted, index) => {
        const resting = Number(restingStops[index]);
        return { resting, delta: lifted - resting };
    });

    return (progress: number) => {
        if (progress === 0) {
            curve.setAttribute("tableValues", source);
            return;
        }
        const stops = restingStops.slice();
        // 对称调整采样表两端，让拖动反馈集中在边缘。
        for (const [index, { resting, delta }] of edgeStops.entries()) {
            const value = Math.max(0, resting + delta * progress);
            stops[index] = value.toFixed(4);
            stops[stops.length - index - 1] = (1 - value).toFixed(4);
        }
        curve.setAttribute("tableValues", stops.join(" "));
    };
}

function createTrackTransition() {
    let active:
        | { previous: HTMLElement; outgoing: Animation; incoming: Animation }
        | undefined;

    function finish() {
        if (!active) return;
        const { previous, outgoing, incoming } = active;
        active = undefined;
        incoming.onfinish = null;
        incoming.cancel();
        outgoing.cancel();
        previous.remove();
    }

    function start(
        previous: HTMLElement,
        current: HTMLElement,
        outgoingFrames: PropertyIndexedKeyframes,
        incomingFrames: PropertyIndexedKeyframes,
        duration: number,
    ) {
        const options: KeyframeAnimationOptions = {
            duration,
            easing: "ease-in-out",
            fill: "both",
        };
        const outgoing = previous.animate(outgoingFrames, options);
        const incoming = current.animate(incomingFrames, options);
        active = { previous, outgoing, incoming };
        incoming.onfinish = finish;
    }

    return { start, finish };
}

function createTrackText(current: HTMLElement) {
    const transition = createTrackTransition();

    function update(text: string, animate: boolean) {
        const previousText = current.textContent;
        if (text === previousText) return;
        transition.finish();
        current.textContent = text;
        if (!animate || !previousText) return;

        const previous = document.createElement("span");
        previous.setAttribute("aria-hidden", "true");
        previous.textContent = previousText;
        current.after(previous);
        transition.start(
            previous,
            current,
            { transform: ["translateY(0%)", "translateY(-100%)"] },
            { transform: ["translateY(100%)", "translateY(0%)"] },
            TRACK_TEXT_SLIDE_MS,
        );
    }

    return { update, finish: transition.finish };
}

function createTrackCover(
    initial: HTMLImageElement,
    shouldAnimate: () => boolean,
) {
    const transition = createTrackTransition();
    const id = initial.id;
    let current = initial;
    let requestedCover = FALLBACK_COVER;
    let latestRequest = 0;
    initial.src = FALLBACK_COVER;

    function load(image: HTMLImageElement, url: string) {
        image.src = url;
        return image.decode().then(() => true, () => false);
    }

    async function update(url: string) {
        if (url === requestedCover) return;
        requestedCover = url;
        const request = ++latestRequest;
        if (url === current.src && current.naturalWidth > 0) return;

        const next = new Image();
        next.alt = "";
        next.className = "thmr-cover-img";
        if (!(await load(next, url))) {
            if (request !== latestRequest || url === FALLBACK_COVER) return;
            if (!(await load(next, FALLBACK_COVER))) return;
        }
        if (request !== latestRequest) return;
        const hasCurrentCover = current.naturalWidth > 0;
        if (hasCurrentCover && next.src === current.src) return;

        transition.finish();
        const previous = current;
        previous.removeAttribute("id");
        next.id = id;
        current = next;
        if (!shouldAnimate() || !hasCurrentCover) {
            previous.replaceWith(next);
            return;
        }

        previous.after(next);
        transition.start(
            previous,
            next,
            { opacity: [1, 0] },
            { opacity: [0, 1] },
            COVER_FADE_MS,
        );
    }

    return { update, finish: transition.finish };
}

interface Option<Value extends string> {
    value: Value;
    label: string;
}

function createOptionGroup<Value extends string>(
    parent: HTMLElement,
    label: string,
    choose: (value: Value) => void,
) {
    const section = document.createElement("div");
    section.className = "thmr-settings-section";
    const title = document.createElement("div");
    title.className = "thmr-settings-section-title";
    title.textContent = label;
    const slide = document.createElement("div");
    slide.className = "thmr-settings-slide";
    slide.setAttribute("role", "group");
    slide.setAttribute("aria-label", label);
    const thumb = document.createElement("div");
    thumb.className = "thmr-settings-slide-option-bg";
    thumb.hidden = true;
    slide.append(thumb);
    section.append(title, slide);
    parent.append(section);

    const buttons = new Map<Value, HTMLButtonElement>();
    let selected: HTMLButtonElement | undefined;

    function positionThumb() {
        thumb.hidden = !selected;
        if (selected) {
            thumb.style.left = `${selected.offsetLeft}px`;
            thumb.style.width = `${selected.offsetWidth}px`;
        }
    }

    const observer = new ResizeObserver(positionThumb);
    observer.observe(slide);

    function setOptions(options: readonly Option<Value>[]) {
        if (selected) observer.unobserve(selected);
        selected = undefined;
        buttons.clear();
        slide.replaceChildren(thumb);
        for (const { value, label } of options) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "thmr-settings-slide-option";
            button.setAttribute("aria-pressed", "false");
            button.textContent = label;
            button.addEventListener("click", () => choose(value));
            buttons.set(value, button);
            slide.append(button);
        }
        positionThumb();
    }

    function select(value: Value) {
        const next = buttons.get(value);
        if (next === selected) return;
        if (selected) {
            selected.setAttribute("aria-pressed", "false");
            observer.unobserve(selected);
        }
        selected = next;
        if (selected) {
            selected.setAttribute("aria-pressed", "true");
            observer.observe(selected);
        }
        positionThumb();
    }

    return { setOptions, select };
}

function bindAppearanceGroup<Key extends AppearanceKey>(
    parent: HTMLElement,
    key: Key,
    choose: (key: Key, value: Appearance[Key]) => void,
) {
    const { label, values } = appearanceOptions[key];
    const group = createOptionGroup<Appearance[Key]>(parent, label, (value) =>
        choose(key, value),
    );
    const options = Object.entries(values) as [Appearance[Key], string][];
    group.setOptions(options.map(([value, label]) => ({ value, label })));
    return (appearance: Appearance) => group.select(appearance[key]);
}

interface Actions {
    initialPosition: PlayerPosition | undefined;
    savePosition: (position: PlayerPosition) => void;
    togglePlayback: () => void;
    setVolume: (value: number) => void;
    toggleMute: () => void;
    scrollVolume: (delta: number) => void;
    selectStation: (id: string) => void;
    selectProfile: (id: string) => void;
    selectAppearance: <Key extends AppearanceKey>(
        key: Key,
        value: Appearance[Key],
    ) => void;
}

export function mountWidget(version: string) {
    const page: Document & { [WIDGET_HOST]?: HTMLElement } = document;
    if (page[WIDGET_HOST]?.isConnected) return;

    const markup = document.createElement("template");
    markup.innerHTML = template;
    const root = markup.content.querySelector<HTMLElement>(ROOT_SELECTOR);
    if (!root) throw new Error("THMR widget template has no root");
    const panel = root;

    function element<ElementType extends Element>(id: string) {
        const match = panel.querySelector<ElementType>(`#${id}`);
        if (!match) throw new Error(`Missing THMR widget element: ${id}`);
        return match;
    }

    const audio = element<HTMLAudioElement>("thmr-radio");
    const canvas = element<HTMLCanvasElement>("thmr-spectrum-canvas");
    const main = element<HTMLElement>("thmr-main");
    const settings = element<HTMLElement>("thmr-settings");
    const settingsHeader = element<HTMLElement>("thmr-settings-header");
    const grip = element<HTMLButtonElement>("thmr-settings-grip");
    const open = element<HTMLButtonElement>("thmr-settings-btn");
    const close = element<HTMLButtonElement>("thmr-settings-close");
    const settingsOptions = element<HTMLElement>("thmr-settings-options");
    const shouldAnimate = () => panel.dataset.reduceMotion === "false";
    const renderPanelLift = createLiftSpring(
        (progress) => panel.style.setProperty("--thmr-lift", String(progress)),
        PANEL_LIFT_SPRING,
    );
    const drawHorizontalGlassEdge = createGlassEdge(
        element<SVGFEFuncRElement>("thmr-glass-edge-x"),
        [0.02, 0.105, 0.28],
    );
    const drawVerticalGlassEdge = createGlassEdge(
        element<SVGFEFuncGElement>("thmr-glass-edge-y"),
        [0.165, 0.315, 0.427],
    );
    const renderGlassLift = createLiftSpring((progress) => {
        drawHorizontalGlassEdge(progress);
        drawVerticalGlassEdge(progress);
        panel.style.setProperty("--thmr-glass-lift", String(progress));
    }, GLASS_EDGE_SPRING);
    const cover = createTrackCover(
        element<HTMLImageElement>("thmr-cover-img"),
        shouldAnimate,
    );
    const title = createTrackText(element<HTMLElement>("thmr-title"));
    const subtitle = createTrackText(element<HTMLElement>("thmr-subtitle"));
    const play = element<HTMLButtonElement>("thmr-controls-play");
    const renderPlaybackIcon = createPlaybackIcon(
        element<SVGPathElement>("thmr-playback-icon"),
    );
    const mute = element<HTMLButtonElement>("thmr-controls-volume-icon");
    const volume = element<HTMLInputElement>("thmr-volume-slider");
    const volumeTrack = element<HTMLElement>("thmr-controls-volume-prog");
    const volumeValue = element<HTMLElement>("thmr-controls-volume-value");

    element<HTMLImageElement>("thmr-background-img").src = BACKGROUND;
    element("thmr-version").textContent = version;

    const stylesheet = document.createElement("style");
    stylesheet.id = "thmr-styles";
    stylesheet.textContent = styles;

    const host = document.createElement("div");
    host.setAttribute("data-thmr-web-plugin", "");
    const shadow = host.attachShadow({ mode: "open" });
    shadow.append(stylesheet, panel);
    document.body.append(host);
    page[WIDGET_HOST] = host;

    function setSettingsOpen(isOpen: boolean) {
        open.setAttribute("aria-expanded", String(isOpen));
        main.inert = isOpen;
        settings.inert = !isOpen;
        (isOpen ? close : open).focus();
    }

    open.addEventListener("click", () => setSettingsOpen(true));
    close.addEventListener("click", () => setSettingsOpen(false));
    settings.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
            event.preventDefault();
            setSettingsOpen(false);
        }
    });

    function updatePlaybackIcon() {
        renderPlaybackIcon(
            play.dataset.playing === "true",
            panel.dataset.reduceMotion !== "false",
        );
    }

    function updatePanelMotion() {
        const lifted = panel.hasAttribute("data-dragging");
        const animate = shouldAnimate();
        const glass = panel.dataset.style === "glass";
        renderPanelLift(lifted, animate);
        renderGlassLift(glass && lifted, glass && animate);
    }

    function renderPlaying(playing: boolean) {
        play.dataset.playing = String(playing);
        play.setAttribute("aria-label", playing ? "暂停" : "播放");
        updatePlaybackIcon();
    }

    function renderVolume(value: number) {
        const percent = Math.round(value * 100);
        volume.valueAsNumber = value;
        volumeTrack.style.setProperty("--progress", `${percent}%`);
        volumeValue.textContent = String(percent);
        mute.setAttribute("aria-label", value === 0 ? "取消静音" : "静音");
    }

    let trackTitle = "";
    let artistName = "";
    let listeners: number | null = null;
    let showingListeners = false;
    let subtitleTimer: number | undefined;

    function renderSubtitle() {
        const text =
            showingListeners && listeners !== null
                ? `${listeners}人在听`
                : artistName;
        subtitle.update(text, shouldAnimate());
        if (listeners === null || subtitleTimer !== undefined || !host.isConnected)
            return;

        subtitleTimer = window.setTimeout(() => {
            subtitleTimer = undefined;
            if (!host.isConnected) return;
            showingListeners = !showingListeners;
            renderSubtitle();
        }, SUBTITLE_ROTATION_MS);
    }

    function renderStatus({ track, listeners: count }: StationStatus) {
        const nextTitle = track?.title || "暂无标题";
        const nextArtist = track?.artist || "佚名";
        if (count === null || nextTitle !== trackTitle || nextArtist !== artistName) {
            window.clearTimeout(subtitleTimer);
            subtitleTimer = undefined;
            showingListeners = false;
        }
        trackTitle = nextTitle;
        artistName = nextArtist;
        listeners = count;
        title.update(trackTitle, shouldAnimate());
        renderSubtitle();
        void cover.update(track?.coverUrl || FALLBACK_COVER);
    }

    function bind(actions: Actions) {
        enableDrag(panel, grip, {
            initialPosition: actions.initialPosition,
            onDraggingChange: updatePanelMotion,
            savePosition: actions.savePosition,
            canStart(target) {
                if (!settings.inert && !settingsHeader.contains(target)) {
                    return false;
                }
                const control = target.closest("button, a, input");
                return !control || control === grip;
            },
        });
        play.addEventListener("click", actions.togglePlayback);
        mute.addEventListener("click", actions.toggleMute);
        mute.addEventListener(
            "wheel",
            (event) => {
                event.preventDefault();
                actions.scrollVolume(event.deltaY);
            },
            { passive: false },
        );
        volume.addEventListener("input", () =>
            actions.setVolume(volume.valueAsNumber),
        );

        const stationGroup = createOptionGroup(
            settingsOptions,
            "频道",
            actions.selectStation,
        );
        const profileGroup = createOptionGroup(
            settingsOptions,
            "码率",
            actions.selectProfile,
        );
        const renderAppearanceOptions = (
            Object.keys(appearanceOptions) as AppearanceKey[]
        ).map((key) =>
            bindAppearanceGroup(settingsOptions, key, actions.selectAppearance),
        );
        let previousSelection: Selection | undefined;

        function renderSelection(selection: Selection) {
            if (selection.stations !== previousSelection?.stations) {
                stationGroup.setOptions(
                    selection.stations.map((station) => ({
                        value: station.id,
                        label: station.name.replace("电台", "电台\n"),
                    })),
                );
            }
            if (selection.station !== previousSelection?.station) {
                profileGroup.setOptions(
                    selection.station.profiles.map((id) => ({
                        value: id,
                        label: id,
                    })),
                );
            }
            stationGroup.select(selection.station.id);
            profileGroup.select(selection.profileId);
            previousSelection = selection;
            play.disabled = false;
        }

        function renderAppearance(appearance: Appearance) {
            Object.assign(panel.dataset, appearance);
            updatePlaybackIcon();
            updatePanelMotion();
            if (!shouldAnimate()) {
                cover.finish();
                title.finish();
                subtitle.finish();
            }
            for (const render of renderAppearanceOptions) render(appearance);
        }

        return { renderSelection, renderAppearance };
    }

    return { audio, canvas, bind, renderPlaying, renderVolume, renderStatus };
}
