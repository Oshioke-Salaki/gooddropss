"use client";
import { useEffect, useRef } from "react";
import { MapPin, X } from "lucide-react";
import { useMapCardInset } from "@/hooks/useMapCardInset";
import { track } from "@/lib/analytics";

interface Props {
  count: number;
  onOpen: () => void;
  onLater: () => void;
}

/**
 * A quiet note at the foot of the map: some places you added need a clearer
 * name. Same shape as the welcome chest card. Closing it puts it off for a few
 * days; nothing else in the game waits on it.
 */
export function FixPlacesCard({ count, onOpen, onLater }: Props) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  useMapCardInset(cardRef, true);
  useEffect(() => { track("placesfix_shown", { count }); }, [count]);

  const one = count === 1;
  return (
    <div
      ref={cardRef}
      role="region"
      aria-label="Places to rename"
      className="modal-rise fixed left-1/2 -translate-x-1/2 w-[min(440px,calc(100vw-24px))] font-sans
        bg-white rounded-3xl shadow-[0px_0px_12px_0px_#0000000A] p-4"
      style={{ bottom: "calc(env(safe-area-inset-bottom, 0px) + 12px)", zIndex: 1001 }}
    >
      <div className="flex items-center gap-3">
        <span className="w-9 h-9 shrink-0 rounded-full bg-brand text-white flex items-center justify-center">
          <MapPin className="w-4 h-4" strokeWidth={2} />
        </span>
        <p className="flex-1 min-w-0 text-base/[1.25] text-heading text-balance line-clamp-2">
          Help players find {one ? "your place" : "your places"}
        </p>
        <button
          type="button"
          onClick={onLater}
          aria-label="Later"
          className="w-7 h-7 shrink-0 rounded-full bg-surface text-nav-muted flex items-center justify-center
            cursor-pointer motion-safe:transition-colors hover:bg-nav-controls hover:text-heading"
        >
          <X className="w-3.5 h-3.5" strokeWidth={2} />
        </button>
      </div>
      <p className="text-[13px]/[145%] text-nav-muted mt-2">
        {one
          ? "A place you added has a name other players may not recognise. A clearer one takes a few seconds."
          : `${count} places you added have names other players may not recognise. A clearer name takes a few seconds each.`}
      </p>
      <div className="mt-3">
        <button
          type="button"
          onClick={() => { track("placesfix_opened", { count }); onOpen(); }}
          className="h-11 w-full rounded-full bg-brand text-white text-[15px]/none flex items-center justify-center gap-2
            cursor-pointer motion-safe:transition-colors hover:bg-brand/90"
        >
          {one ? "Rename it" : "Rename them"}
        </button>
      </div>
    </div>
  );
}
