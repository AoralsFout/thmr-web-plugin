import type { PlayerPosition } from "./drag.ts";

const STORAGE_PREFIX = "thmr-web-plugin:";
const DEFAULT_VOLUME = 0.5;

export const appearanceOptions = {
    theme: { label: "主题", values: { light: "亮", dark: "暗" } },
    style: { label: "样式", values: { glass: "玻璃", solid: "固体" } },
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

type PreferenceKey = AppearanceKey | "volume" | "position";

export function createPreferences(browser: Window) {
    const dark = browser.matchMedia("(prefers-color-scheme: dark)");
    const motion = browser.matchMedia("(prefers-reduced-motion: reduce)");

    function read(key: PreferenceKey) {
        try {
            const storage = browser.localStorage;
            return (
                storage.getItem(STORAGE_PREFIX + key) ??
                (key === "position" ? null : storage.getItem(key))
            );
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
            if (!("left" in value) || !("top" in value)) return;

            const { left, top } = value;
            if (
                typeof left === "number" &&
                Number.isFinite(left) &&
                left >= 0 &&
                typeof top === "number" &&
                Number.isFinite(top) &&
                top >= 0
            ) {
                return { left, top };
            }
        } catch {
            // 存储的坐标无法解析时使用默认位置。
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
        initialPosition: readPosition(),
        savePosition(position: PlayerPosition) {
            write("position", JSON.stringify(position));
        },
    };
}
