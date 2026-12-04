const RADIO_ORIGIN = "https://radio.yunmoan.cn";
const STATUS_INTERVAL_MS = 10_000;
const REQUEST_TIMEOUT_MS = 10_000;

interface Station {
    readonly id: string;
    readonly name: string;
    readonly profiles: readonly [string, ...string[]];
}

export interface Selection {
    readonly stations: readonly Station[];
    readonly station: Station;
    readonly profileId: string;
    readonly streamUrl: string;
}

export interface Track {
    readonly title: string;
    readonly artist: string;
    readonly coverUrl: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null;
}

function readCatalog(body: unknown): Station[] {
    if (!Array.isArray(body)) return [];

    const stations = new Map<string, Station>();
    for (const entry of body) {
        if (
            !isRecord(entry) ||
            entry.enabled !== true ||
            typeof entry.id !== "string" ||
            !entry.id ||
            stations.has(entry.id) ||
            !Array.isArray(entry.bitrates)
        )
            continue;

        const profiles = new Set<string>();
        for (const bitrate of entry.bitrates) {
            if (
                isRecord(bitrate) &&
                bitrate.enabled !== false &&
                typeof bitrate.id === "string" &&
                bitrate.id
            )
                profiles.add(bitrate.id);
        }

        const [first, ...rest] = profiles;
        if (first !== undefined) {
            stations.set(entry.id, {
                id: entry.id,
                name:
                    typeof entry.name === "string" && entry.name
                        ? entry.name
                        : entry.id,
                profiles: [first, ...rest],
            });
        }
    }
    return [...stations.values()];
}

function coverUrl(value: unknown): string {
    if (typeof value !== "string" || !value) return "";
    try {
        const url = new URL(value, RADIO_ORIGIN);
        return url.protocol === "https:" || url.protocol === "http:"
            ? url.href
            : "";
    } catch {
        return "";
    }
}

function readTrack(body: unknown): Track | null {
    if (!isRecord(body) || !isRecord(body.current)) return null;
    const { title, artist, coverUrl: cover } = body.current;
    return {
        title: typeof title === "string" ? title : "",
        artist: typeof artist === "string" ? artist : "",
        coverUrl: coverUrl(cover),
    };
}

async function requestJson(
    path: string,
    signal?: AbortSignal,
): Promise<unknown> {
    signal?.throwIfAborted();
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    const timeout = setTimeout(abort, REQUEST_TIMEOUT_MS);

    try {
        const response = await fetch(new URL(path, RADIO_ORIGIN), {
            signal: controller.signal,
            cache: "no-store",
        });
        if (!response.ok)
            throw new Error(`Radio ${path} returned ${response.status}`);
        return await response.json();
    } finally {
        clearTimeout(timeout);
        signal?.removeEventListener("abort", abort);
    }
}

function pollTrack(stationId: string, onTrack: (track: Track | null) => void) {
    const controller = new AbortController();
    const { signal } = controller;
    const path = `/api/stations/${encodeURIComponent(stationId)}/status`;
    let pending: ReturnType<typeof setTimeout> | undefined;
    let first = true;

    async function refresh() {
        let track: Track | null | undefined;
        try {
            track = readTrack(await requestJson(path, signal));
        } catch {
            if (first) track = null;
        }

        if (signal.aborted) return;
        first = false;
        pending = setTimeout(refresh, STATUS_INTERVAL_MS);
        if (track !== undefined) onTrack(track);
    }

    void refresh();
    return () => {
        controller.abort();
        clearTimeout(pending);
    };
}

export function createRadio({
    onSelection,
    onTrack,
}: {
    onSelection: (selection: Selection, initial: boolean) => void;
    onTrack: (track: Track | null) => void;
}) {
    let stations: readonly Station[] = [];
    let selection: Selection | undefined;
    let stopPolling: (() => void) | undefined;

    function select(station: Station, profileId: string) {
        const previousStation = selection?.station;
        if (previousStation === station && selection?.profileId === profileId)
            return;

        const path = `/live/${encodeURIComponent(station.id)}/${encodeURIComponent(profileId)}`;
        selection = {
            stations,
            station,
            profileId,
            streamUrl: new URL(path, RADIO_ORIGIN).href,
        };
        if (station !== previousStation) {
            stopPolling?.();
            if (previousStation) onTrack(null);
            stopPolling = pollTrack(station.id, onTrack);
        }
        onSelection(selection, previousStation === undefined);
    }

    function selectStation(id: string) {
        const station = stations.find((item) => item.id === id);
        if (!station) return;
        const profileId = station.profiles.find(
            (id) => id === selection?.profileId,
        );
        select(station, profileId ?? station.profiles[0]);
    }

    function selectProfile(id: string) {
        if (selection?.station.profiles.includes(id))
            select(selection.station, id);
    }

    async function load(preferred?: { stationId: string; profileId: string }) {
        try {
            stations = readCatalog(await requestJson("/api/stations"));
        } catch {
            onTrack(null);
            return;
        }
        const [first] = stations;
        if (!first) {
            onTrack(null);
            return;
        }
        const saved = stations.find(
            (station) => station.id === preferred?.stationId,
        );
        const station = saved ?? first;
        const profile = saved?.profiles.find((id) => id === preferred?.profileId);
        select(station, profile ?? station.profiles[0]);
    }

    return { load, selectStation, selectProfile };
}
