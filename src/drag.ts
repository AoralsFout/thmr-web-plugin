const SNAP_DISTANCE = 40;
const KEYBOARD_STEP = 16;
const KEYBOARD_DIRECTIONS = new Map<string, readonly [number, number]>([
    ["ArrowLeft", [-1, 0]],
    ["ArrowRight", [1, 0]],
    ["ArrowUp", [0, -1]],
    ["ArrowDown", [0, 1]],
]);

export interface PlayerPosition {
    top: number;
    right: number;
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
    const document = panel.ownerDocument;
    const viewport =
        document.compatMode === "BackCompat" ? document.body : document.documentElement;
    let preferredPosition = initialPosition;
    let position: PlayerPosition | undefined;
    let gesture:
        | { pointer: number; offsetRight: number; offsetY: number; moved: boolean }
        | undefined;

    function place(top: number, right: number, snap = false) {
        const { width, height } = panel.getBoundingClientRect();
        const maxTop = Math.max(0, viewport.clientHeight - height);
        const maxRight = Math.max(0, viewport.clientWidth - width);
        top = Math.max(0, Math.min(maxTop, top));
        right = Math.max(0, Math.min(maxRight, right));

        if (snap) {
            const nearest = Math.min(top, maxTop - top, maxRight - right, right);
            if (nearest <= SNAP_DISTANCE) {
                if (nearest === top) top = 0;
                else if (nearest === maxTop - top) top = maxTop;
                else if (nearest === maxRight - right) right = maxRight;
                else right = 0;
            }
        }

        const left = maxRight - right;
        const bottom = maxTop - top;
        const radius = (edgeA: number, edgeB: number) =>
            `min(var(--thmr-radius), ${Math.min(edgeA, edgeB)}px)`;
        panel.style.setProperty("--thmr-top", `${top}px`);
        panel.style.setProperty("--thmr-right", `${right}px`);
        panel.style.setProperty(
            "--thmr-corners",
            [
                radius(top, left),
                radius(top, right),
                radius(bottom, right),
                radius(bottom, left),
            ].join(" "),
        );
        position = { top, right };
        return position;
    }

    function commitPosition(next: PlayerPosition) {
        preferredPosition = next;
        savePosition(next);
    }

    if (preferredPosition) {
        panel.style.transitionProperty = "none";
        place(preferredPosition.top, preferredPosition.right);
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
            offsetRight: rect.right - event.clientX,
            offsetY: event.clientY - rect.top,
            moved: false,
        };
        panel.setPointerCapture(event.pointerId);
    });

    panel.addEventListener("pointermove", (event) => {
        if (gesture?.pointer !== event.pointerId) return;
        gesture.moved = true;
        panel.dataset.dragging = "true";
        place(
            event.clientY - gesture.offsetY,
            viewport.clientWidth - event.clientX - gesture.offsetRight,
        );
    });

    panel.addEventListener("lostpointercapture", (event) => {
        if (gesture?.pointer !== event.pointerId) return;
        if (gesture.moved && position) {
            delete panel.dataset.dragging;
            commitPosition(place(position.top, position.right, true));
        }
        gesture = undefined;
    });

    grip.addEventListener("keydown", (event) => {
        const direction = KEYBOARD_DIRECTIONS.get(event.key);
        if (!direction || gesture) return;

        event.preventDefault();
        const rect = panel.getBoundingClientRect();
        const { top, right } = position ?? {
            top: rect.top,
            right: viewport.clientWidth - rect.right,
        };
        const [x, y] = direction;
        commitPosition(place(top + y * KEYBOARD_STEP, right - x * KEYBOARD_STEP));
    });

    window.addEventListener("resize", () => {
        const target = gesture?.moved ? position : preferredPosition;
        if (target) place(target.top, target.right);
    });
}
