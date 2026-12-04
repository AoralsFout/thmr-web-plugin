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
        onVolume,
    }: {
        onPlaying: (playing: boolean) => void;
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

    function cancelFade() {
        if (fadeTimer === undefined) return;
        clearTimeout(fadeTimer);
        fadeTimer = undefined;
        if (context && fadeGain) {
            fadeGain.cancelScheduledValues(0);
            fadeGain.setValueAtTime(1, context.currentTime);
        }
        nativeFadeLevel = 1;
        applyNativeVolume();
    }

    function reportPlayback() {
        if (audio.paused || audio.ended) cancelFade();
        onPlaying(!audio.paused);
        spectrum.update();
    }

    audio.crossOrigin = "anonymous";
    applyNativeVolume();
    for (const event of ["play", "pause", "ended", "emptied"]) {
        audio.addEventListener(event, reportPlayback);
    }
    audio.addEventListener("playing", activateAudio);
    onVolume(volume);

    function play(fromUserGesture: boolean) {
        if (!audio.hasAttribute("src")) return;
        if (fromUserGesture) void activateAudio();
        void audio.play().catch(reportPlayback);
    }

    function setSource(url: string) {
        cancelFade();
        audio.src = url;
        play(navigator.userActivation?.isActive ?? false);
    }

    function finishFade() {
        audio.pause();
        cancelFade();
    }

    function fadeOut() {
        if (volume === 0 || audio.readyState < audio.HAVE_CURRENT_DATA) {
            audio.pause();
            return;
        }

        void activateAudio();
        if (context?.state === "running" && fadeGain) {
            const start = context.currentTime;
            fadeGain.setValueAtTime(1, start);
            fadeGain.linearRampToValueAtTime(0, start + STOP_FADE_MS / 1000);
            fadeTimer = setTimeout(finishFade, STOP_FADE_MS + FADE_STEP_MS);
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
            cancelFade();
            play(true);
        } else if (fadeTimer !== undefined) {
            cancelFade();
        } else {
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
