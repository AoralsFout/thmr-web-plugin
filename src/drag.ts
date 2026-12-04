const SNAP_DISTANCE = 40;
const KEYBOARD_STEP = 16;
const KEYBOARD_DIRECTIONS = new Map<string, readonly [number, number]>([
    ["ArrowLeft", [-1, 0]],
    ["ArrowRight", [1, 0]],
    ["ArrowUp", [0, -1]],
    ["ArrowDown", [0, 1]],
]);

export interface PlayerPosition {
    left: number;
    top: number;
}

export function enableDrag(
    panel: HTMLElement,
    grip: HTMLButtonElement,
    {
        canStart,
        initialPosition,
        savePosition,
    }: {
        canStart: (target: Element) => boolean;
        initialPosition: PlayerPosition | undefined;
        savePosition: (position: PlayerPosition) => void;
    },
) {
    let preferredPosition = initialPosition;
    let position: PlayerPosition | undefined;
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
        return position;
    }

    function commitPosition(next: PlayerPosition) {
        preferredPosition = next;
        savePosition(next);
    }

    if (preferredPosition) {
        panel.style.transitionProperty = "none";
        place(preferredPosition.left, preferredPosition.top);
        // 先应用恢复的坐标，避免浮窗从默认位置滑过来。
        panel.getBoundingClientRect();
        panel.style.removeProperty("transition-property");
    }

    panel.addEventListener("pointerdown", (event) => {
        if (
            !event.isPrimary ||
            event.button !== 0 ||
            gesture ||
            !(event.target instanceof Element) ||
            !canStart(event.target)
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
            commitPosition(place(position.left, position.top, true));
        }
        gesture = undefined;
    });

    grip.addEventListener("keydown", (event) => {
        const direction = KEYBOARD_DIRECTIONS.get(event.key);
        if (!direction || gesture) return;

        event.preventDefault();
        const { left, top } = position ?? panel.getBoundingClientRect();
        const [x, y] = direction;
        commitPosition(place(left + x * KEYBOARD_STEP, top + y * KEYBOARD_STEP));
    });

    window.addEventListener("resize", () => {
        const target = gesture?.moved ? position : preferredPosition;
        if (target) place(target.left, target.top);
    });
}
