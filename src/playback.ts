import { createSpectrum } from "./spectrum.ts";

const VOLUME_STEP = 0.05;
const STOP_FADE_MS = 300;
const FADE_STEP_MS = 16;

export function createPlayback(
    audio: HTMLAudioElement,
    canvas: HTMLCanvasElement,
    initialVolume: number,
    {
        onPlaying,
        onPlaybackPreference,
        onVolume,
    }: {
        onPlaying: (playing: boolean) => void;
        onPlaybackPreference: (playing: boolean) => void;
        onVolume: (volume: number) => void;
    },
) {
    const spectrum = createSpectrum(audio, canvas);
    let context: AudioContext | undefined;
    let fadeGain: AudioParam | undefined;
    let fadeTimer: ReturnType<typeof setTimeout> | undefined;
    let nativeFadeLevel = 1;
    let volume = initialVolume;
    let lastAudibleVolume = initialVolume || 1;

    async function activateAudio() {
        if (typeof AudioContext === "undefined") return;
        try {
            context ??= new AudioContext();
            if (context.state !== "running") await context.resume();
            if (fadeGain || context.state !== "running") return;

            // 音频上下文能运行后再接管输出，避免受限时中断原生播放。
            const analyser = context.createAnalyser();
            const gain = context.createGain();
            gain.connect(analyser).connect(context.destination);
            context.createMediaElementSource(audio).connect(gain);
            fadeGain = gain.gain;
            spectrum.setAnalyser(analyser);
        } catch {
            // Web Audio 不可用时继续使用原生播放器。
        }
    }

    function applyNativeVolume() {
        audio.volume = volume * nativeFadeLevel;
    }

    function clearFadeTimer() {
        clearTimeout(fadeTimer);
        fadeTimer = undefined;
    }

    function restoreOutput() {
        clearFadeTimer();
        if (context && fadeGain) {
            fadeGain.cancelScheduledValues(0);
            fadeGain.setValueAtTime(1, context.currentTime);
        }
        nativeFadeLevel = 1;
        applyNativeVolume();
    }

    function reportPlayback() {
        if (audio.paused || audio.ended) clearFadeTimer();
        onPlaying(!audio.paused);
        spectrum.update();
    }

    audio.crossOrigin = "anonymous";
    applyNativeVolume();
    audio.addEventListener("play", () => {
        if (!audio.paused && fadeTimer === undefined) restoreOutput();
        reportPlayback();
    });
    for (const event of ["pause", "ended", "emptied"]) {
        audio.addEventListener(event, reportPlayback);
    }
    audio.addEventListener("playing", activateAudio);
    onVolume(volume);

    function play(fromUserGesture: boolean) {
        if (!audio.hasAttribute("src")) return;
        onPlaybackPreference(true);
        clearFadeTimer();
        if (fromUserGesture) void activateAudio();
        void audio.play().catch(reportPlayback);
    }

    function setSource(url: string, shouldPlay: boolean) {
        audio.src = url;
        if (shouldPlay) play(navigator.userActivation?.isActive ?? false);
        else clearFadeTimer();
    }

    function finishFade() {
        // 暂停后保持静音，避免仍在输出的音频回到正常音量。
        fadeTimer = undefined;
        audio.pause();
    }

    function fadeOut() {
        if (volume === 0 || audio.readyState < audio.HAVE_CURRENT_DATA) {
            audio.pause();
            return;
        }

        void activateAudio();
        const clock = context;
        const gain = fadeGain;
        if (clock?.state === "running" && gain) {
            const start = clock.currentTime;
            const end = start + STOP_FADE_MS / 1000;
            gain.setValueAtTime(1, start);
            gain.linearRampToValueAtTime(0, end);

            const pauseAfterRamp = () => {
                const remainingMs = (end - clock.currentTime) * 1000;
                if (clock.state === "running" && remainingMs > 0) {
                    fadeTimer = setTimeout(
                        pauseAfterRamp,
                        Math.max(FADE_STEP_MS, remainingMs),
                    );
                } else {
                    if (remainingMs > 0) {
                        gain.cancelScheduledValues(0);
                        gain.setValueAtTime(0, clock.currentTime);
                    }
                    finishFade();
                }
            };
            fadeTimer = setTimeout(pauseAfterRamp, STOP_FADE_MS + FADE_STEP_MS);
            return;
        }

        const start = performance.now();
        function fadeNativeVolume() {
            const progress = Math.min(
                (performance.now() - start) / STOP_FADE_MS,
                1,
            );
            nativeFadeLevel = 1 - progress;
            applyNativeVolume();
            if (progress === 1) finishFade();
            else fadeTimer = setTimeout(fadeNativeVolume, FADE_STEP_MS);
        }
        fadeTimer = setTimeout(fadeNativeVolume, FADE_STEP_MS);
    }

    function togglePlayback() {
        if (audio.paused) {
            play(true);
        } else if (fadeTimer !== undefined) {
            onPlaybackPreference(true);
            restoreOutput();
        } else {
            onPlaybackPreference(false);
            fadeOut();
        }
    }

    function setVolume(value: number) {
        if (!Number.isFinite(value)) return;
        const next = Math.max(0, Math.min(1, value));
        if (next === volume) return;
        if (next === 0) lastAudibleVolume = volume;
        volume = next;
        applyNativeVolume();
        onVolume(volume);
    }

    function toggleMute() {
        setVolume(volume === 0 ? lastAudibleVolume : 0);
    }

    function scrollVolume(delta: number) {
        setVolume(volume - Math.sign(delta) * VOLUME_STEP);
    }

    return {
        setSource,
        togglePlayback,
        setVolume,
        toggleMute,
        scrollVolume,
        setReducedMotion(value: boolean) {
            spectrum.setReducedMotion(value);
            if (!value && !audio.paused && navigator.userActivation?.isActive)
                void activateAudio();
        },
    };
}
