import { useEffect, useState } from 'react';
import { getExtension } from '../../vault/path';
import type { VirtualFS } from '../../vault/types';

function isImagePath(path: string): boolean {
  return ['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif'].includes(getExtension(path));
}

function isAudioPath(path: string): boolean {
  return ['m4a', 'mp4', 'webm', 'ogg', 'mp3', 'wav'].includes(getExtension(path));
}

export function useVaultObjectUrl(fs: VirtualFS, path: string | null): { url: string | null; mimeType: string } {
  const [state, setState] = useState<{ url: string | null; mimeType: string }>({ url: null, mimeType: '' });

  useEffect(() => {
    if (!path) {
      setState({ url: null, mimeType: '' });
      return;
    }
    let active = true;
    let createdUrl: string | null = null;

    (async () => {
      try {
        const { blob, mimeType } = await fs.readBinary(path);
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setState({ url: createdUrl, mimeType });
      } catch {
        if (active) setState({ url: null, mimeType: '' });
      }
    })();

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [fs, path]);

  return state;
}

export function VaultMediaThumbnail({ fs, path }: { fs: VirtualFS; path: string }) {
  const { url } = useVaultObjectUrl(fs, isImagePath(path) ? path : null);
  if (isImagePath(path)) {
    return url ? <img src={url} alt="" className="media-strip-img" /> : null;
  }
  if (isAudioPath(path)) {
    return <span className="chip-static">Audio</span>;
  }
  return null;
}

export function VaultMediaBlock({
  fs,
  path,
  onOpenImage,
}: {
  fs: VirtualFS;
  path: string;
  onOpenImage?: (url: string) => void;
}) {
  const { url } = useVaultObjectUrl(fs, path);
  if (!url) {
    return <p className="faint mono">Media unavailable: {path}</p>;
  }
  if (isImagePath(path)) {
    return (
      <img
        src={url}
        alt={path}
        className="detail-image"
        onClick={() => onOpenImage?.(url)}
      />
    );
  }
  if (isAudioPath(path)) {
    return <audio controls src={url} className="detail-audio" preload="metadata" />;
  }
  return <p className="faint mono">{path}</p>;
}
