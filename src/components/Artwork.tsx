import { useState } from "react";
import { Disc3 } from "lucide-react";

interface ArtworkProps {
  src: string | null | undefined;
  alt: string;
  className?: string;
  rounded?: string;
}

export function Artwork({ src, alt, className = "w-10 h-10", rounded = "rounded-md" }: ArtworkProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`${className} ${rounded} bg-zinc-900 border border-white/10 flex items-center justify-center shrink-0 text-zinc-600`}
        aria-label={alt}
      >
        <Disc3 className="w-1/2 h-1/2" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(true)}
      className={`${className} ${rounded} object-cover bg-zinc-900 shrink-0 select-none`}
    />
  );
}

interface PlaylistCollageProps {
  urls: string[];
  alt: string;
  className?: string;
}

export function PlaylistCollage({ urls, alt, className = "w-44 h-44" }: PlaylistCollageProps) {
  const tiles = urls.slice(0, 4);

  if (tiles.length === 0) {
    return (
      <div className={`${className} rounded-lg bg-zinc-900 border border-white/10 flex items-center justify-center shrink-0 text-zinc-600`}>
        <Disc3 className="w-12 h-12" />
      </div>
    );
  }

  if (tiles.length === 1) {
    return <Artwork src={tiles[0]} alt={alt} className={className} rounded="rounded-lg" />;
  }

  return (
    <div className={`${className} rounded-lg overflow-hidden grid grid-cols-2 grid-rows-2 bg-zinc-900 border border-white/10 shrink-0`}>
      {[0, 1, 2, 3].map((idx) => (
        <Artwork
          key={idx}
          src={tiles[idx] ?? tiles[idx % tiles.length]}
          alt={`${alt} cover ${idx + 1}`}
          className="w-full h-full"
          rounded="rounded-none"
        />
      ))}
    </div>
  );
}
