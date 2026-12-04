import { createSpectrum } from "./spectrum.ts";

const VOLUME_STEP = 0.05;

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
    let lastAudibleVolume = initialVolume || 1;

    function reportPlayback() {
        onPlaying(!audio.paused);
        spectrum.update();
    }

    audio.crossOrigin = "anonymous";
    audio.volume = initialVolume;
    for (const event of ["play", "pause", "ended", "emptied"]) {
        audio.addEventListener(event, reportPlayback);
    }
    audio.addEventListener("volumechange", () => {
        onVolume(audio.volume);
    });
    onVolume(audio.volume);

    function play(fromUserGesture: boolean) {
        if (!audio.hasAttribute("src")) return;
        if (fromUserGesture) void spectrum.activate();
        void audio.play().catch(reportPlayback);
    }

    function setSource(url: string) {
        audio.src = url;
        play(navigator.userActivation?.isActive ?? false);
    }

    function togglePlayback() {
        if (audio.paused) play(true);
        else audio.pause();
    }

    function setVolume(value: number) {
        if (!Number.isFinite(value)) return;
        const next = Math.max(0, Math.min(1, value));
        if (next === 0 && audio.volume > 0) lastAudibleVolume = audio.volume;
        audio.volume = next;
    }

    function toggleMute() {
        setVolume(audio.volume === 0 ? lastAudibleVolume : 0);
    }

    function scrollVolume(delta: number) {
        setVolume(audio.volume - Math.sign(delta) * VOLUME_STEP);
    }

    return {
        setSource,
        togglePlayback,
        setVolume,
        toggleMute,
        scrollVolume,
        setReducedMotion: spectrum.setReducedMotion,
    };
}
