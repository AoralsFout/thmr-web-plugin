const SNAP_DISTANCE = 40;
const KEYBOARD_STEP = 16;
const GLASS_LIGHT_SOFTEN_DISTANCE = 24;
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
        onDraggingChange,
        savePosition,
    }: {
        canStart: (target: Element) => boolean;
        initialPosition: PlayerPosition | undefined;
        onDraggingChange: () => void;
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

    function layoutPosition(): PlayerPosition {
        const style = getComputedStyle(panel);
        return { top: parseFloat(style.top), right: parseFloat(style.right) };
    }

    function updatePanelGeometry(top: number, right: number, width: number, height: number) {
        const viewportWidth = viewport.clientWidth;
        const viewportHeight = viewport.clientHeight;
        const left = Math.max(0, viewportWidth - width - right);
        const bottom = Math.max(0, viewportHeight - height - top);
        panel.style.setProperty("--thmr-left", `${left}px`);
        panel.style.setProperty("--thmr-bottom", `${bottom}px`);
        panel.style.setProperty(
            "--thmr-max-scale-x",
            String(Math.max(1, viewportWidth / Math.max(1, width))),
        );
        panel.style.setProperty(
            "--thmr-max-scale-y",
            String(Math.max(1, viewportHeight / Math.max(1, height))),
        );

        // 内阴影沿偏移的反方向照亮边缘，靠近视口中心时逐渐减小偏移。
        const offsetX = (viewportWidth - width) / 2 - right;
        const offsetY = top - (viewportHeight - height) / 2;
        const distance = Math.max(GLASS_LIGHT_SOFTEN_DISTANCE, Math.hypot(offsetX, offsetY));
        panel.style.setProperty("--thmr-glass-light-x", String(offsetX / distance));
        panel.style.setProperty("--thmr-glass-light-y", String(offsetY / distance));
    }

    function place(top: number, right: number, snap = false) {
        // 吸附和保存使用布局尺寸，避免把放大的视觉尺寸算进位置。
        const { offsetWidth: width, offsetHeight: height } = panel;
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
        updatePanelGeometry(top, right, width, height);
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
    } else {
        const { top, right } = layoutPosition();
        updatePanelGeometry(top, right, panel.offsetWidth, panel.offsetHeight);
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
        const { top, right } = layoutPosition();
        updatePanelGeometry(top, right, panel.offsetWidth, panel.offsetHeight);
        gesture = {
            pointer: event.pointerId,
            offsetRight: viewport.clientWidth - right - event.clientX,
            offsetY: event.clientY - top,
            moved: false,
        };
        panel.setPointerCapture(event.pointerId);
        panel.dataset.dragging = "true";
        onDraggingChange();
    });

    panel.addEventListener("pointermove", (event) => {
        if (gesture?.pointer !== event.pointerId) return;
        gesture.moved = true;
        place(
            event.clientY - gesture.offsetY,
            viewport.clientWidth - event.clientX - gesture.offsetRight,
        );
    });

    panel.addEventListener("lostpointercapture", (event) => {
        if (gesture?.pointer !== event.pointerId) return;
        delete panel.dataset.dragging;
        if (gesture.moved && position) {
            commitPosition(place(position.top, position.right, true));
        }
        gesture = undefined;
        onDraggingChange();
    });

    grip.addEventListener("keydown", (event) => {
        const direction = KEYBOARD_DIRECTIONS.get(event.key);
        if (!direction || gesture) return;

        event.preventDefault();
        const { top, right } = position ?? layoutPosition();
        const [x, y] = direction;
        commitPosition(place(top + y * KEYBOARD_STEP, right - x * KEYBOARD_STEP));
    });

    window.addEventListener("resize", () => {
        const target = gesture?.moved ? position : preferredPosition;
        if (target) {
            place(target.top, target.right);
        } else {
            const { top, right } = layoutPosition();
            updatePanelGeometry(top, right, panel.offsetWidth, panel.offsetHeight);
        }
    });
}
