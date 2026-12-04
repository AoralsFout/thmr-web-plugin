const SNAP_DISTANCE = 40;

export function enableDrag(panel: HTMLElement) {
    let position: { left: number; top: number } | undefined;
    let gesture:
        | { pointer: number; offsetX: number; offsetY: number; moved: boolean }
        | undefined;

    function place(left: number, top: number, snap = false) {
        const { width, height } = panel.getBoundingClientRect();
        const rightEdge = Math.max(0, window.innerWidth - width);
        const bottomEdge = Math.max(0, window.innerHeight - height);
        left = Math.max(0, Math.min(rightEdge, left));
        top = Math.max(0, Math.min(bottomEdge, top));

        if (snap) {
            const nearest = Math.min(
                left,
                top,
                rightEdge - left,
                bottomEdge - top,
            );
            if (nearest <= SNAP_DISTANCE) {
                if (nearest === top) top = 0;
                else if (nearest === bottomEdge - top) top = bottomEdge;
                else if (nearest === left) left = 0;
                else left = rightEdge;
            }
        }

        const right = rightEdge - left;
        const bottom = bottomEdge - top;
        const radius = (edgeA: number, edgeB: number) =>
            `min(var(--thmr-radius), ${Math.min(edgeA, edgeB)}px)`;
        panel.style.setProperty("--thmr-right", `${right}px`);
        panel.style.setProperty("--thmr-bottom", `${bottom}px`);
        panel.style.setProperty(
            "--thmr-corners",
            [
                radius(top, left),
                radius(top, right),
                radius(bottom, right),
                radius(bottom, left),
            ].join(" "),
        );
        position = { left, top };
    }

    panel.addEventListener("pointerdown", (event) => {
        if (
            !event.isPrimary ||
            event.button !== 0 ||
            gesture ||
            (event.target instanceof Element &&
                event.target.closest(
                    "button, a, input, .thmr-settings-sections",
                ))
        )
            return;

        // 指针捕获无法阻止浏览器原生拖动已选中的文本。
        event.preventDefault();
        const rect = panel.getBoundingClientRect();
        gesture = {
            pointer: event.pointerId,
            offsetX: event.clientX - rect.left,
            offsetY: event.clientY - rect.top,
            moved: false,
        };
        panel.setPointerCapture(event.pointerId);
    });

    panel.addEventListener("pointermove", (event) => {
        if (gesture?.pointer !== event.pointerId) return;
        gesture.moved = true;
        panel.dataset.dragging = "true";
        place(event.clientX - gesture.offsetX, event.clientY - gesture.offsetY);
    });

    panel.addEventListener("lostpointercapture", (event) => {
        if (gesture?.pointer !== event.pointerId) return;
        if (gesture.moved && position) {
            delete panel.dataset.dragging;
            place(position.left, position.top, true);
        }
        gesture = undefined;
    });

    window.addEventListener("resize", () => {
        if (position) place(position.left, position.top);
    });
}
