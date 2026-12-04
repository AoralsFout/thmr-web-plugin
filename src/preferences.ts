import type { PlayerPosition } from "./drag.ts";

const STORAGE_PREFIX = "thmr-web-plugin:";
const DEFAULT_VOLUME = 0.5;

export const appearanceOptions = {
    theme: { label: "主题", values: { light: "亮", dark: "暗" } },
    style: { label: "样式", values: { glass: "液态玻璃", solid: "固体" } },
    reduceMotion: {
        label: "减少动画效果",
        values: { true: "开", false: "关" },
    },
} as const;

export type AppearanceKey = keyof typeof appearanceOptions;
export type Appearance = {
    [Key in AppearanceKey]: Extract<
        keyof (typeof appearanceOptions)[Key]["values"],
        string
    >;
};

type PreferenceKey =
    | AppearanceKey
    | "volume"
    | "position"
    | "selection"
    | "playing";

export function createPreferences(browser: Window) {
    const dark = browser.matchMedia("(prefers-color-scheme: dark)");
    const motion = browser.matchMedia("(prefers-reduced-motion: reduce)");

    function read(key: PreferenceKey) {
        try {
            return browser.localStorage.getItem(STORAGE_PREFIX + key);
        } catch {
            return null;
        }
    }

    function write(key: PreferenceKey, value: string) {
        try {
            browser.localStorage.setItem(STORAGE_PREFIX + key, value);
        } catch {
            // 浏览器可能禁用存储，播放器仍可使用。
        }
    }

    function readChoice<Key extends AppearanceKey>(
        key: Key,
    ): Appearance[Key] | undefined {
        const value = read(key);
        if (
            value !== null &&
            Object.hasOwn(appearanceOptions[key].values, value)
        ) {
            return value as Appearance[Key];
        }
    }

    function readPosition(): PlayerPosition | undefined {
        const stored = read("position");
        if (stored === null) return;

        try {
            const value: unknown = JSON.parse(stored);
            if (value === null || typeof value !== "object") return;
            if (!("top" in value) || !("right" in value)) return;

            const { top, right } = value;
            if (
                typeof top === "number" &&
                Number.isFinite(top) &&
                top >= 0 &&
                typeof right === "number" &&
                Number.isFinite(right) &&
                right >= 0
            ) {
                return { top, right };
            }
        } catch {
            // 存储的坐标无法解析时使用默认位置。
        }
    }

    function readSelection(stored: string | null) {
        if (stored === null) return;
        try {
            const value: unknown = JSON.parse(stored);
            if (!value || typeof value !== "object") return;
            if (!("stationId" in value) || !("profileId" in value)) return;
            const { stationId, profileId } = value;
            if (
                typeof stationId === "string" &&
                stationId &&
                typeof profileId === "string" &&
                profileId
            ) {
                return { stationId, profileId };
            }
        } catch {
            // 存储的选台信息无法解析时使用默认频道和码率。
        }
    }

    const overrides: Partial<Appearance> = {
        theme: readChoice("theme"),
        style: readChoice("style"),
        reduceMotion: readChoice("reduceMotion"),
    };
    const storedVolume = read("volume")?.trim();
    const parsedVolume = storedVolume ? Number(storedVolume) : NaN;
    const initialVolume =
        parsedVolume >= 0 && parsedVolume <= 1 ? parsedVolume : DEFAULT_VOLUME;
    let savedVolume = initialVolume;
    let savedSelection = read("selection");
    let savedPlaying = read("playing");

    function appearance(): Appearance {
        return {
            theme: overrides.theme ?? (dark.matches ? "dark" : "light"),
            style: overrides.style ?? "solid",
            reduceMotion:
                overrides.reduceMotion ?? (motion.matches ? "true" : "false"),
        };
    }

    function selectAppearance<Key extends AppearanceKey>(
        key: Key,
        value: Appearance[Key],
    ) {
        overrides[key] = value;
        write(key, value);
    }

    function onSystemChange(listener: () => void) {
        dark.addEventListener("change", listener);
        motion.addEventListener("change", listener);
    }

    function saveVolume(value: number) {
        if (value === savedVolume) return;
        savedVolume = value;
        write("volume", String(value));
    }

    return {
        appearance,
        selectAppearance,
        onSystemChange,
        initialVolume,
        saveVolume,
        initialSelection: readSelection(savedSelection),
        saveSelection(stationId: string, profileId: string) {
            const value = JSON.stringify({ stationId, profileId });
            if (value === savedSelection) return;
            savedSelection = value;
            write("selection", value);
        },
        initialPlaying: savedPlaying !== "false",
        savePlaying(playing: boolean) {
            const value = String(playing);
            if (value === savedPlaying) return;
            savedPlaying = value;
            write("playing", value);
        },
        initialPosition: readPosition(),
        savePosition(position: PlayerPosition) {
            write("position", JSON.stringify(position));
        },
    };
}
