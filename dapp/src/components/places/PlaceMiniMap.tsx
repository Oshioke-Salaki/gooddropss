"use client";
import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { MAP_STYLE } from "@/components/map/style";
import { landmarkBadgeHTML, landmarkBadgeSize, PIN_TIP } from "@/components/map/markers";
import { isLightDevice } from "@/lib/deviceTier";
import type { Landmark } from "@/types";

interface Props {
  /** The place being renamed; the map centres on it. */
  place: Landmark;
  /** What its pill says: the name being typed, or its current one. */
  label: string;
  /** Other places nearby, drawn faded for orientation. */
  around: Landmark[];
}

const ZOOM = 16.2;

function pill(name: string, faded: boolean): HTMLDivElement {
  const el = document.createElement("div");
  el.style.pointerEvents = "none";
  if (faded) el.style.opacity = "0.55";
  el.innerHTML = landmarkBadgeHTML({ name, dropCount: 0, aggregate: false });
  return el;
}

/**
 * A small still map of one place, with the same pill the main map draws, so a
 * player can tell which spot "Dd19" was. Not draggable: it's a picture, not a
 * picker. One map serves every step; it glides from place to place.
 */
export default function PlaceMiniMap({ place, label, around }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const focusRef = useRef<{ marker: maplibregl.Marker; el: HTMLDivElement } | null>(null);
  const aroundRef = useRef<maplibregl.Marker[]>([]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const light = isLightDevice();
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: MAP_STYLE,
      center: [place.lng, place.lat],
      zoom: ZOOM,
      interactive: false,
      attributionControl: false,
      ...(light ? { pixelRatio: Math.min(window.devicePixelRatio, 1.5), fadeDuration: 0 } : {}),
    });
    map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
    mapRef.current = map;
    // The sheet is still sliding in when the map starts: follow the box's size.
    const box = containerRef.current;
    const ro = new ResizeObserver(() => { map.resize(); });
    ro.observe(box);
    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      focusRef.current = null;
      aroundRef.current = [];
    };
    // Only the first place seeds the map; later ones glide (below).
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Move to the place, and draw it and its neighbours.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    // The pin's tip marks the spot and its label runs off to the right: shift the
    // view so the whole label sits in the middle, not half off the edge.
    const half = landmarkBadgeSize(place.name, false).w / 2 - PIN_TIP.x;
    const room = (containerRef.current?.clientWidth ?? 320) / 2 - 24;
    map.easeTo({ center: [place.lng, place.lat], zoom: ZOOM, offset: [-Math.min(half, room), 12], duration: 600 });

    for (const m of aroundRef.current) m.remove();
    aroundRef.current = around.map((l) =>
      new maplibregl.Marker({ element: pill(l.name, true), anchor: "top-left", offset: [-PIN_TIP.x, -PIN_TIP.y] })
        .setLngLat([l.lng, l.lat])
        .addTo(map),
    );

    focusRef.current?.marker.remove();
    const el = pill(label, false);
    el.style.zIndex = "2";
    const marker = new maplibregl.Marker({ element: el, anchor: "top-left", offset: [-PIN_TIP.x, -PIN_TIP.y] })
      .setLngLat([place.lng, place.lat])
      .addTo(map);
    focusRef.current = { marker, el };
    // The label is refreshed by its own effect; redrawing here on every keystroke
    // would rebuild every neighbour too.
  }, [place, around]); // eslint-disable-line react-hooks/exhaustive-deps

  // The pill reads whatever is being typed, so the player sees the new name on the map.
  useEffect(() => {
    const f = focusRef.current;
    if (f) f.el.innerHTML = landmarkBadgeHTML({ name: label, dropCount: 0, aggregate: false });
  }, [label]);

  // Inline, not a class: MapLibre gives its container `position: relative`,
  // which would beat `absolute inset-0` and leave the map a default 300px tall.
  return <div ref={containerRef} style={{ position: "absolute", inset: 0 }} aria-hidden />;
}
