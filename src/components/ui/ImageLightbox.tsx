"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { Download, Share2, X } from "lucide-react";
import { useState, type ReactNode, type RefObject } from "react";
import { cn } from "@/lib/cn";
import { variantUrl } from "@/lib/image-variant-url";
import { slugOf } from "@/lib/language/text-logic";
import { useT } from "@/lib/locale";
import { MapPicture } from "@/components/ui/MapPicture";
import { useShare } from "@/components/share/useShare";
import { useShareCampaign } from "@/components/share/share-context";
import { pictureCard } from "@/lib/share/specs-logic";

// Build a friendly download filename: slugified caption/alt plus the file
// extension parsed from the URL, so saved portraits read "my-hero.png" rather
// than a bare UUID. Falls back to "image" and drops the extension if unknown.
function downloadName(src: string, label: string) {
  const slug = slugOf(label) || "image";
  const match = /\.(png|jpe?g|webp|gif)(?:[?#]|$)/i.exec(src);
  return match ? `${slug}.${match[1].toLowerCase()}` : slug;
}

// The enlarged picture itself, opened by whoever holds `open`: the original
// at full size, with Share, Download and Close. Esc and a press beside the
// picture close it. `children` may carry a Dialog.Trigger.
export function LightboxDialog({
  src,
  alt,
  caption,
  open,
  onOpenChange,
  returnFocus,
  below,
  map = false,
  children,
}: {
  src: string;
  alt: string;
  caption?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // What takes the focus back on closing when no Dialog.Trigger is given:
  // Radix returns it only to its own trigger.
  returnFocus?: RefObject<HTMLElement | null>;
  // Shown under the caption.
  below?: ReactNode;
  // A place's map: shown without the blank paper around it. Share and
  // Download keep the whole picture.
  map?: boolean;
  children?: ReactNode;
}) {
  const t = useT();
  const { share, dialog: shareDialog } = useShare();
  const where = useShareCampaign();
  const label = caption || alt;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      {children}
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay fixed inset-0 z-[60] bg-[#05030d]/85 backdrop-blur-sm" />
        <Dialog.Content
          data-lightbox=""
          onCloseAutoFocus={() => returnFocus?.current?.focus({ preventScroll: true })}
          // The content covers the overlay, so a press beside the picture
          // lands here and never on the overlay.
          onClick={(event) => {
            if (event.target === event.currentTarget) onOpenChange(false);
          }}
          className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-3 p-4 outline-none sm:p-8"
        >
          <Dialog.Title className="sr-only">{label}</Dialog.Title>
          {map ? (
            <MapPicture src={src} alt={alt} className="max-h-[88vh] w-[min(100%,132vh)] rounded-lg object-contain shadow-elev-1" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={src}
              alt={alt}
              className="min-h-0 max-h-[88vh] max-w-full rounded-lg object-contain shadow-elev-1"
            />
          )}
          {caption ? (
            <p className="reveal max-w-2xl text-center text-sm text-stone-400">{caption}</p>
          ) : null}
          {below}
          <div className="absolute right-3 top-[max(0.75rem,env(safe-area-inset-top))] flex items-center gap-2 sm:right-6 sm:top-6">
            <button
              type="button"
              aria-label={t("Share this picture")}
              title={t("Share this picture")}
              onClick={() =>
                share({
                  kind: "card",
                  label: caption || where?.campaignName || t("A scene"),
                  spec: pictureCard({ t, url: src, caption, campaignName: where?.campaignName, heading: caption ? undefined : where?.campaignName }),
                  sources: { picture: src },
                  campaignId: where?.campaignId,
                })
              }
              className={cn(
                "rounded-md border border-stone-700 bg-stone-950/80 p-2",
                "text-stone-400 hover:text-stone-100",
              )}
            >
              <Share2 className="size-4" />
            </button>
            <a
              href={src}
              download={downloadName(src, label)}
              aria-label={t("Download image")}
              className={cn(
                "rounded-md border border-stone-700 bg-stone-950/80 p-2",
                "text-stone-400 hover:text-stone-100",
              )}
            >
              <Download className="size-4" />
            </a>
            <Dialog.Close
              aria-label={t("Close image")}
              className={cn(
                "rounded-md border border-stone-700 bg-stone-950/80 p-2",
                "text-stone-400 hover:text-stone-100",
              )}
            >
              <X className="size-4" />
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
      {shareDialog}
    </Dialog.Root>
  );
}

// Click-to-enlarge wrapper for any stored image (DM scene art, area maps,
// character portraits). The thumbnail is the trigger, the dialog shows the
// image at full size. State lives here so opening one image never re-renders
// the caller.
export function ImageLightbox({
  src,
  alt,
  caption,
  className,
  frameClassName,
  map = false,
}: {
  src: string;
  alt: string;
  caption?: string;
  className?: string;
  // The trigger's own classes: an overflow-hidden frame lets a drifting
  // picture (.ken-burns) stay inside its corners.
  frameClassName?: string;
  map?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);

  return (
    <LightboxDialog src={src} alt={alt} caption={caption} open={open} onOpenChange={setOpen} map={map}>
      <Dialog.Trigger asChild>
        <button
          type="button"
          aria-label={t("Enlarge image: {label}", { label: caption || alt })}
          className={cn("block cursor-zoom-in transition-opacity hover:opacity-90", frameClassName)}
        >
          {/* The row shows the 1024 px copy where the server has one; the
              enlarged view and the download below keep the original. */}
          {map ? (
            <MapPicture lazy src={variantUrl(src, 1024)} alt={alt} className={className} />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={variantUrl(src, 1024)} alt={alt} loading="lazy" decoding="async" className={className} />
          )}
        </button>
      </Dialog.Trigger>
    </LightboxDialog>
  );
}
