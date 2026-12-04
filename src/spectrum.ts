const FFT_SIZE = 128;
const BAR_WIDTH = 2;
const BAR_SPACING = 3;

export function createSpectrum(
    audio: HTMLAudioElement,
    canvas: HTMLCanvasElement,
) {
    const drawing = canvas.getContext("2d");
    let analyser: AnalyserNode | undefined;
    let data: Uint8Array<ArrayBuffer> | undefined;
    let frame: number | undefined;
    let reducedMotion = false;

    function shouldDraw() {
        return !audio.paused && !audio.ended && !reducedMotion;
    }

    function stopDrawing() {
        if (frame !== undefined) {
            cancelAnimationFrame(frame);
            frame = undefined;
        }
        drawing?.clearRect(0, 0, canvas.width, canvas.height);
    }

    function draw() {
        frame = undefined;
        if (!drawing || !analyser || !data || !shouldDraw()) {
            stopDrawing();
            return;
        }
        analyser.getByteFrequencyData(data);
        const { width, height } = canvas;
        drawing.clearRect(0, 0, width, height);
        drawing.globalAlpha = 0.5;

        for (const [index, level] of data.entries()) {
            const barHeight = (height * level) / (255 * 3);
            if (barHeight === 0) continue;
            const offset = (index + 0.5) * BAR_SPACING;
            const gradient = drawing.createLinearGradient(
                0,
                height,
                0,
                height - barHeight,
            );
            gradient.addColorStop(0, "red");
            gradient.addColorStop(0.2, "red");
            gradient.addColorStop(1, "transparent");
            drawing.fillStyle = gradient;
            drawing.fillRect(
                width / 2 + offset,
                height - barHeight,
                BAR_WIDTH,
                barHeight,
            );
            drawing.fillRect(
                width / 2 - offset,
                height - barHeight,
                BAR_WIDTH,
                barHeight,
            );
        }
        update();
    }

    function update() {
        if (analyser && shouldDraw()) {
            frame ??= requestAnimationFrame(draw);
        } else {
            stopDrawing();
        }
    }

    function setAnalyser(node: AnalyserNode) {
        node.fftSize = FFT_SIZE;
        analyser = node;
        data = new Uint8Array(node.frequencyBinCount);
        update();
    }

    function setReducedMotion(value: boolean) {
        reducedMotion = value;
        update();
    }

    return { setAnalyser, setReducedMotion, update };
}
