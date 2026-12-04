import { createPlayback } from "./playback.ts";
import { createPreferences } from "./preferences.ts";
import { createRadio } from "./radio.ts";
import { mountWidget } from "./widget.ts";

function start() {
    const widget = mountWidget(
        `THMR-web-plugin-${__APP_VERSION__}-${__GIT_COMMIT__}`,
    );
    if (!widget) return;

    const preferences = createPreferences(window);
    const playback = createPlayback(
        widget.audio,
        widget.canvas,
        preferences.initialVolume,
        {
            onPlaying: widget.renderPlaying,
            onVolume(volume) {
                widget.renderVolume(volume);
                preferences.saveVolume(volume);
            },
        },
    );
    const radio = createRadio({
        onSelection(selection) {
            view.renderSelection(selection);
            playback.setSource(selection.streamUrl);
        },
        onTrack: widget.renderTrack,
    });
    const view = widget.bind({
        initialPosition: preferences.initialPosition,
        savePosition: preferences.savePosition,
        togglePlayback: playback.togglePlayback,
        setVolume: playback.setVolume,
        toggleMute: playback.toggleMute,
        scrollVolume: playback.scrollVolume,
        selectStation: radio.selectStation,
        selectProfile: radio.selectProfile,
        selectAppearance(key, value) {
            preferences.selectAppearance(key, value);
            renderAppearance();
        },
    });

    function renderAppearance() {
        const appearance = preferences.appearance();
        view.renderAppearance(appearance);
        playback.setReducedMotion(appearance.reduceMotion === "true");
    }

    preferences.onSystemChange(renderAppearance);
    renderAppearance();
    void radio.load();
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
} else {
    start();
}
