"use client";
import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { MAP_STYLE } from "@/components/map/style";
import { haversineM, type Area, type AreaStatus } from "@/lib/coverage";

export const STATUS_COLOR: Record<AreaStatus, string> = {
  needs: "#E8453C",
  low: "#FF9825",
  oversupplied: "#8E95A3",
  healthy: "#13995E",
};

/**
 * Where to look first: the first area in the list (the biggest need) and
 * everything within ~800 km of it, so the map opens on one region you can
 * read rather than a continent-wide view. Areas elsewhere are a tap away in
 * the list (which flies there).
 */
export function coreBounds(areas: Area[], withinM = 800_000): [[number, number], [number, number]] | null {
  if (!areas.length) return null;
  const lead = areas[0];
  const near = areas.filter((a) => haversineM(lead, a) <= withinM);
  const lats = near.map((a) => a.lat), lngs = near.map((a) => a.lng);
  return [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]];
}

/**
 * Every area as one circle: colour by status, size by demand. One GeoJSON
 * layer rather than a marker per area, so a busy country stays smooth.
 * Tap a circle to select it; selecting from the list flies here.
 */
export function CoverageMap({
  areas, focus, selected, onSelect,
}: {
  areas: Area[];
  /** The areas being looked at (the current filter): the map frames these. */
  focus: Area[];
  selected: string | null;
  onSelect: (key: string) => void;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const ready = useRef(false);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  const data = (sel: string | null): GeoJSON.FeatureCollection => ({
    type: "FeatureCollection",
    features: areas.map((a) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [a.lng, a.lat] },
      properties: {
        key: a.key,
        color: STATUS_COLOR[a.status],
        // sqrt so a huge area doesn't swallow the map
        r: Math.min(26, 6 + Math.sqrt(a.players * 3 + a.finds + a.live) * 1.6),
        sel: a.key === sel ? 1 : 0,
      },
    })),
  });

  // Build once per set of areas.
  useEffect(() => {
    if (!box.current || areas.length === 0) return;
    const map = new maplibregl.Map({
      container: box.current, style: MAP_STYLE, attributionControl: false, dragRotate: false, pitchWithRotate: false,
    });
    mapRef.current = map;
    map.on("load", () => {
      map.addSource("areas", { type: "geojson", data: data(selected) });
      map.addLayer({
        id: "areas", type: "circle", source: "areas",
        paint: {
          "circle-color": ["get", "color"],
          "circle-radius": ["get", "r"],
          "circle-opacity": 0.78,
          "circle-stroke-color": "#FFFFFF",
          "circle-stroke-width": ["case", ["==", ["get", "sel"], 1], 3.5, 1.5],
        },
      });
      map.on("click", "areas", (e) => {
        const key = e.features?.[0]?.properties?.key;
        if (typeof key === "string") onSelectRef.current(key);
      });
      map.on("mouseenter", "areas", () => { map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", "areas", () => { map.getCanvas().style.cursor = ""; });
      map.resize(); // the box may still be settling when the map loads
      const b = coreBounds(focus.length ? focus : areas);
      if (b) map.fitBounds(b, { padding: 56, maxZoom: 11, duration: 0 });
      ready.current = true;
    });
    return () => { ready.current = false; map.remove(); mapRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuilt only when the areas change
  }, [areas]);

  // A different filter: frame its areas.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready.current) return;
    const b = coreBounds(focus.length ? focus : areas);
    if (b) map.fitBounds(b, { padding: 56, maxZoom: 11, duration: 700 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-frame only when the filter's set changes
  }, [focus]);

  // Selection: restyle, and fly to it.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready.current) return;
    (map.getSource("areas") as maplibregl.GeoJSONSource | undefined)?.setData(data(selected));
    const a = areas.find((x) => x.key === selected);
    if (a) map.flyTo({ center: [a.lng, a.lat], zoom: Math.max(map.getZoom(), 12.5), duration: 900 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- data() reads areas, which the effect above owns
  }, [selected]);

  return <div ref={box} className="w-full h-full" />;
}
